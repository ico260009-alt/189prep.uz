// One Gemini call for the admin PDF import, with a few retries for overload (429/503) and
// network errors. The total time stays below the platform's 60 s limit: past it the
// function is killed and the browser gets no usable answer. When the provider stays busy
// this throws { status: 503, code: 'ai_busy', retryAfter } so the import can wait and
// resume with the same page.
const URL_ = 'https://generativelanguage.googleapis.com/v1beta/models/gemini-flash-latest:generateContent';

export class GeminiError extends Error {
  constructor(message, { status, code, retryAfter }) {
    super(message);
    Object.assign(this, { status, code, retryAfter });
  }
}

export async function askGeminiAboutImage({ apiKey, prompt, imageBase64, budgetMs = 50_000, firstDelayMs = 3000, fetchImpl = fetch, now = Date.now }) {
  const deadline = now() + budgetMs;
  let delay = firstDelayMs;
  for (;;) {
    let status = 0;
    try {
      const response = await fetchImpl(URL_, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ text: prompt }, { inline_data: { mime_type: 'image/jpeg', data: imageBase64 } }] }],
        }),
        signal: AbortSignal.timeout(Math.max(1, deadline - now())),
      });
      const data = await response.json();
      if (response.ok) return data;
      status = response.status;
    } catch (err) {
      console.warn('Gemini request failed:', err.name);
    }
    const retryable = status === 0 || status === 429 || status >= 500;
    if (!retryable) throw new GeminiError(`Gemini refused the request (${status})`, { status: 502, code: 'ai_refused' });
    // Another try needs the wait plus a few seconds to answer.
    if (now() + delay + 5000 > deadline) {
      throw new GeminiError(`Gemini is busy (${status})`, { status: 503, code: 'ai_busy', retryAfter: 30 });
    }
    await new Promise((r) => { setTimeout(r, delay); });
    delay = Math.min(delay * 2, 15_000);
  }
}

// Sends a failed import step to the browser with what it needs to decide on a retry.
export function sendGeminiError(res, error, fallback) {
  if (error instanceof GeminiError) {
    if (error.retryAfter) res.set('Retry-After', String(error.retryAfter));
    return res.status(error.status).json({ error: fallback, code: error.code });
  }
  return res.status(500).json({ error: fallback });
}
