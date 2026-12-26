// The one place that calls Groq (essay grading, progress analysis, the AI tutor and AI
// explanations). Nothing of a request or an answer is ever put in an error: callers log
// err.message, so it holds only the kind of failure and the HTTP status.
//
// GROQ_MODEL replaces the model without a code change. llama-3.3-70b-versatile, used before,
// was shut down on 16 August 2026 (https://console.groq.com/docs/deprecations); Groq names
// openai/gpt-oss-120b as its replacement.
import { extractGroqText } from './aiResponse.js';

const URL_ = 'https://api.groq.com/openai/v1/chat/completions';
export const DEFAULT_GROQ_MODEL = 'openai/gpt-oss-120b';
export const groqModel = () => process.env.GROQ_MODEL?.trim() || DEFAULT_GROQ_MODEL;

// code: no_key | timeout | network | rate_limited | provider_down | refused (key, model or
// request not accepted) | invalid_response
export class GroqError extends Error {
  constructor(code, status = null) {
    super(`groq_${code}${status ? ` (${status})` : ''}`);
    this.code = code; this.providerStatus = status;
  }
}

// The gpt-oss models reason before they answer. Only they take a schema that is enforced while
// the answer is written, and only they are sent these two parameters: other models may refuse
// them. Reasoning counts towards max_completion_tokens but is not returned.
const isGptOss = (model) => model.startsWith('openai/gpt-oss');

// json: the answer is parsed. schema (with json): a JSON schema where the model supports one.
// Returns { text, data, model, usage: { input, output } }.
export async function askGroq({ messages, temperature, json = false, schema = null, effort = 'medium', maxTokens = null, timeoutMs = 50_000 }) {
  const key = process.env.GROQ_API_KEY;
  if (!key) throw new GroqError('no_key');
  const model = groqModel();
  const body = {
    model, messages, temperature,
    ...(json ? { response_format: schema && isGptOss(model) ? { type: 'json_schema', json_schema: { name: 'answer', strict: true, schema } } : { type: 'json_object' } } : {}),
    ...(maxTokens ? { max_completion_tokens: maxTokens } : {}),
    ...(isGptOss(model) ? { reasoning_effort: effort, include_reasoning: false } : {}),
  };

  let response; let reply;
  try {
    // The signal also covers reading the body.
    response = await fetch(URL_, {
      method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(timeoutMs),
    });
    reply = await response.json().catch((err) => { if (err?.name === 'SyntaxError') return null; throw err; });
  } catch (err) {
    throw new GroqError(['TimeoutError', 'AbortError'].includes(err?.name) ? 'timeout' : 'network');
  }
  if (!response.ok) {
    // 400 json_validate_failed: the model wrote something that is not the requested JSON.
    const code = reply?.error?.code === 'json_validate_failed' ? 'invalid_response'
      : response.status === 429 ? 'rate_limited' : response.status >= 500 ? 'provider_down' : 'refused';
    throw new GroqError(code, response.status);
  }
  // Cut off at the token limit: half an answer.
  if (reply?.choices?.[0]?.finish_reason === 'length') throw new GroqError('invalid_response');
  try {
    const text = extractGroqText(reply);
    if (!text.trim()) throw new Error('empty');
    return { text, data: json ? JSON.parse(text) : null, model, usage: { input: reply.usage?.prompt_tokens ?? null, output: reply.usage?.completion_tokens ?? null } };
  } catch { throw new GroqError('invalid_response'); }
}
