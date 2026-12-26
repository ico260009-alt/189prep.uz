// AI explanations ("Hali ham tushunmadim").
//
//   POST /api/learning/explain            { questionId, sessionId, mode, lang }
//   GET  /api/learning/explain/allowance  how many are left
//
// The request only names a question. Whether this student may ask, the question, the key and the
// student's answer are read here. The database counts (ai_explanation_claim / _finish): a claim
// is taken before the provider is called and given back when no explanation could be shown.
import { GroqError, askGroq, groqModel } from '../groq.js';
import { isUuid } from '../validate.js';
import { EXPLAIN_LANGS, EXPLAIN_MODES, RESPONSE_SCHEMA, buildMessages, canExplain, checkExplanation, explanationCacheKey, imageMissing } from './explain.js';

// Reasoning and answer together. Groq counts it against the tokens-per-minute limit of the account.
const MAX_TOKENS = Number(process.env.AI_EXPLAIN_MAX_TOKENS) || 2500;
const TIMEOUT_MS = Math.min(Number(process.env.AI_EXPLAIN_TIMEOUT_MS) || 25_000, 45_000); // the platform ends the function at 60 s
const WAIT_MS = 1000;
const WAITS = 8;             // how long a second identical request waits here before the browser asks again
const GRACE_MS = 60_000;     // as in answer_key_locked_for()
const PAUSE_MS = 300_000;    // exam_pause_allowance_seconds(): a pause is added to the end when the exam resumes

const FAILURES = {
  timeout: [504, 'ai_timeout'], rate_limited: [503, 'ai_busy'],
  invalid_response: [502, 'ai_failed'], answer_mismatch: [502, 'ai_failed'],
}; // anything else: 503 ai_unavailable

const sleep = (ms) => new Promise((r) => { setTimeout(r, ms); });

export function registerExplainApi(ctx, { aiLimiter }) {
  const { supabaseAdmin: db, read, rpc, get, post, bad } = ctx;
  const running = new Map(); // cache key -> call in progress: students asking the same at once share it

  // The question as it was given in that session and the student's answer to it, or { refuse }.
  async function answeredQuestion(userId, sessionId, questionId) {
    const session = await read('session', db.from('test_sessions').select('id, status, session_type, content_state').eq('id', sessionId).eq('user_id', userId).maybeSingle());
    if (!session) return { refuse: bad('Session not found', 'not_found', 404) };

    // Nothing is explained while an exam is running, whichever exam the question is from.
    const now = Date.now();
    const exams = await read('open exam', db.from('test_sessions').select('expires_at, paused_at').eq('user_id', userId).eq('session_type', 'exam').eq('status', 'in_progress')
      .gt('expires_at', new Date(now - GRACE_MS - PAUSE_MS).toISOString()));
    if (exams?.some((e) => Date.parse(e.expires_at) + GRACE_MS + (e.paused_at ? PAUSE_MS : 0) > now)) return { refuse: bad('An exam is in progress', 'exam_in_progress', 403) };

    const [given, attempts] = await Promise.all([
      session.session_type === 'exam' ? null : read('session question', db.from('session_questions').select('is_answered').eq('session_id', sessionId).eq('question_id', questionId).maybeSingle()),
      read('answer', db.from('attempts').select('user_answer, is_correct').eq('session_id', sessionId).eq('user_id', userId).eq('question_id', questionId).order('created_at', { ascending: false }).limit(1)),
    ]);
    // A finished exam shows all its keys, so a question left blank may be explained too. In
    // practice every question opens with its own answer.
    const attempt = attempts?.[0] || null;
    if (!(session.status === 'completed' && session.session_type === 'exam') && !(given && attempt && (given.is_answered || session.status === 'completed'))) {
      return { refuse: bad('Answer the question first', 'not_answered', 403) };
    }

    let question;
    if (session.content_state === 'legacy') {
      question = attempt && await read('question', db.from('questions').select('*').eq('id', questionId).maybeSingle());
    } else {
      const paper = await rpc('exam_session_paper', { p_session_id: sessionId });
      question = paper?.questions?.find((q) => q.id === questionId);
    }
    if (!question) return { refuse: bad('Question not found in this session', 'not_found', 404) };
    if (question.test_id && await rpc('answer_key_locked_for', { p_user_id: userId, p_test_id: question.test_id })) {
      return { refuse: bad('This question is locked until its exam is over', 'answer_locked', 403) };
    }
    return { question, answer: attempt?.user_answer ?? null, wrong: attempt?.is_correct === false && attempt.user_answer !== null };
  }

  // One call to the provider. Resolves to { content, model, usage } or { error, usage }.
  async function generate({ question, answer, mode, lang }) {
    const place = await read('topic', db.from('learning_questions').select('subject').eq('id', question.id).maybeSingle());
    try {
      const { data, model, usage } = await askGroq({
        messages: buildMessages({ question, subject: place?.subject, topic: question.topic, mode, lang, answer }),
        json: true, schema: RESPONSE_SCHEMA, temperature: 0.2, effort: 'low', maxTokens: MAX_TOKENS, timeoutMs: TIMEOUT_MS,
      });
      return { ...checkExplanation(data, { question, lang }), model, usage };
    } catch (err) {
      if (err instanceof GroqError) return { error: err.code, httpStatus: err.providerStatus };
      throw err;
    }
  }
  function shared(key, input) {
    if (!running.has(key)) running.set(key, generate(input).finally(() => running.delete(key)));
    return running.get(key);
  }

  const withLimits = async (allowance) => ({ ...allowance, premiumDaily: (await ctx.settings()).ai_premium_daily });

  get('explain/allowance', async (req) => ({
    ...await withLimits(await rpc('ai_explanation_allowance', { p_user_id: req.user.id })), available: !!process.env.GROQ_API_KEY,
  }));

  post('explain', async (req) => {
    const { questionId, sessionId, mode, lang } = req.body || {};
    if (!isUuid(questionId) || !isUuid(sessionId) || !EXPLAIN_MODES.includes(mode) || !EXPLAIN_LANGS.includes(lang)) return bad('Invalid request');
    const userId = req.user.id;

    const { refuse, question, answer, wrong } = await answeredQuestion(userId, sessionId, questionId);
    if (refuse) return refuse;
    if (mode === 'why_wrong' && !wrong) return bad('The answer was not wrong', 'not_wrong', 400);
    if (!canExplain(question)) return bad('This question cannot be explained', 'unsupported_question', 422);
    // Before the claim: nobody is sent to the price list while the service is switched off.
    if (!process.env.GROQ_API_KEY) return bad('AI explanations are not available', 'ai_unavailable', 503);

    const key = explanationCacheKey({ question, mode, lang, answer, model: groqModel() });
    const claim = () => rpc('ai_explanation_claim', { p_user_id: userId, p_question_id: questionId, p_session_id: sessionId, p_cache_key: key, p_mode: mode, p_lang: lang });
    const shown = (content, allowance) => ({ status: 'ready', mode, explanation: content, imageMissing: imageMissing(question), allowance });

    let c = await claim();
    for (let i = 0; c.status === 'pending' && i < WAITS; i += 1) { await sleep(WAIT_MS); c = await claim(); }
    if (c.status === 'pending') return { status: 202, body: { status: 'pending', retryAfterMs: 2000 } };
    if (c.status === 'limit') return { status: 403, body: { error: 'No AI explanations left', code: 'ai_limit', allowance: await withLimits(c.allowance) } };
    if (c.status === 'ready') return shown(c.content, c.allowance);

    const finish = (r) => rpc('ai_explanation_finish', { p_request_id: c.requestId, p_content: r.content ?? null, p_model: r.model ?? groqModel(), p_error: r.error ?? null,
      p_input_tokens: r.usage?.input ?? null, p_output_tokens: r.usage?.output ?? null });
    let out;
    try {
      out = await shared(key, { question, answer, mode, lang });
    } catch (err) {
      await finish({ error: 'internal' }).catch(() => {}); // else it expires by itself after two minutes
      throw err;
    }
    const allowance = await finish(out);
    if (out.content) return shown(out.content, allowance);
    console.error('learning explain:', out.error, out.httpStatus ?? '');
    const [status, code] = FAILURES[out.error] || [503, 'ai_unavailable'];
    return { status, body: { error: 'No explanation could be made', code, allowance } };
  }, aiLimiter);
}
