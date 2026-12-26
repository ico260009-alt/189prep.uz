// A stand-in for the AI provider in tests: requests to Groq never leave the process. The answer
// is built from the request, so it is the same every time and fits the question asked.
//
//   const ai = installAiMock();
//   ai.calls            what was sent (body, headers)
//   ai.fault = 'http_429'   the next answers fail; null: normal again
//   ai.delayMs = 200
//   ai.restore()
//
// Faults: http_<status>, network, timeout (waits until the caller gives up), invalid_json,
// cut_off, wrong_answer, wrong_language, no_steps.
// AI_MOCK_FAULT and AI_MOCK_DELAY_MS set the start values (tests/e2e/learning_stack.mjs).
const PROVIDER = 'https://api.groq.com/';

const TEXT = {
  uz: {
    steps: (d) => ['Avval savolda nima so‘ralganini aniqlaymiz va berilganlarni alohida yozib olamiz.',
      `Shart: ${d.question}`,
      `Berilganlarni qoidaga qo‘yib, hisoblaymiz va javobni tekshiramiz: ${d.shown}.`],
    why: (d) => [`Siz «${d.given}» deb javob bergansiz. Ehtimol, hisoblashning oxirgi qadamida xato ketgan.`,
      `Amallarni qaytadan bajarsak, to‘g‘ri javob chiqadi: ${d.shown}.`],
    key: 'Javobni yozishdan oldin uni shartga qo‘yib tekshiring: $a + b = c$ bo‘lsa, $c - b = a$ ham bajariladi.',
  },
  ru: {
    steps: (d) => ['Сначала выясним, что спрашивают в задаче, и отдельно выпишем данные.',
      `Условие задачи: ${d.question}`,
      `Подставим данные в правило, посчитаем и проверим ответ задачи: ${d.shown}.`],
    why: (d) => [`Вы ответили «${d.given}». Вероятно, ошибка появилась на последнем шаге вычислений.`,
      `Если выполнить действия ещё раз, получится правильный ответ: ${d.shown}.`],
    key: 'Перед тем как записать ответ, подставьте его в условие: если $a + b = c$, то и $c - b = a$.',
  },
};

function explanation(body, fault) {
  const system = body.messages[0].content;
  const data = JSON.parse(body.messages[1].content);
  const lang = /in Russian/.test(system) ? 'ru' : 'uz';
  const t = TEXT[fault === 'wrong_language' ? (lang === 'ru' ? 'uz' : 'ru') : lang];
  const named = (list) => list.map((a) => data.options?.find((o) => o.letter === a)?.text ?? a).join(', ');
  // The accepted answers of a written key are a list; a student writes one.
  const answer = data.type === 'written' ? [data.verifiedAnswer[0].split(/,\s/)[0]] : data.verifiedAnswer;
  const d = { question: data.question, shown: named(data.verifiedAnswer), given: named(data.studentAnswer || []) };
  // A picture is mentioned the way the prompt asks for it.
  const missing = data.hasImage ? { uz: 'Savoldagi rasm menga ko‘rinmaydi.', ru: 'Рисунок к вопросу мне не виден.' }[lang] : '';
  const wrong = data.options ? [data.options.find((o) => !data.verifiedAnswer.includes(o.letter)).letter] : answer.map(() => '-98765');
  return { answer: fault === 'wrong_answer' ? wrong : answer, steps: fault === 'no_steps' ? [] : data.studentAnswer ? t.why(d) : t.steps(d), keyPoint: t.key, missing };
}

function content(body, fault) {
  if (fault === 'invalid_json') return 'Kechirasiz, {"steps": [';
  if (body.response_format?.type === 'json_schema' || /approvedExplanation/.test(body.messages[0].content)) return JSON.stringify(explanation(body, fault));
  if (body.response_format) return JSON.stringify({ score: '18', feedback: 'Fikr izchil bayon qilingan.', mistakes: [], analysis: 'Geometriya mavzusini takrorlang.' });
  return 'Keling, birinchi qadamdan boshlaymiz.';
}

export function installAiMock(options = {}) {
  const real = globalThis.fetch;
  const ai = { calls: [], fault: process.env.AI_MOCK_FAULT || null, delayMs: Number(process.env.AI_MOCK_DELAY_MS) || 0, ...options, restore: () => { globalThis.fetch = real; } };
  const reply = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  globalThis.fetch = async (input, init = {}) => {
    const url = String(input?.url || input);
    if (!url.startsWith(PROVIDER)) return real(input, init);
    const body = JSON.parse(init.body); const { fault, delayMs } = ai;
    ai.calls.push({ body, headers: init.headers });
    if (fault === 'timeout') {
      return new Promise((_, reject) => {
        const alive = setInterval(() => {}, 1000); // AbortSignal.timeout alone does not keep the process running
        init.signal.addEventListener('abort', () => { clearInterval(alive); reject(init.signal.reason); });
      });
    }
    if (delayMs) await new Promise((r) => { setTimeout(r, delayMs); });
    if (fault === 'network') throw new TypeError('fetch failed');
    if (fault?.startsWith('http_')) return reply(Number(fault.slice(5)), { error: { message: 'mock failure', code: fault === 'http_400' ? 'json_validate_failed' : 'mock' } });
    return reply(200, { model: body.model, choices: [{ message: { role: 'assistant', content: content(body, fault) }, finish_reason: fault === 'cut_off' ? 'length' : 'stop' }], usage: { prompt_tokens: 900, completion_tokens: 300 } });
  };
  return ai;
}
