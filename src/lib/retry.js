// The server could not read or reach something it needs and changed nothing. Submitting is
// safe to repeat: a session is graded once, a repeat gets the stored result. Starting is too:
// a repeat resumes the session the first call created.
const RETRY_STATUS = [0, 502, 503, 504];
export const RETRY_WAITS_MS = [1000, 3000, 6000];
export async function withRetry(call, { waits = RETRY_WAITS_MS, sleep = (ms) => new Promise((r) => { setTimeout(r, ms); }) } = {}) {
  for (let i = 0; ; i += 1) {
    try {
      return await call();
    } catch (err) {
      if (!RETRY_STATUS.includes(err?.status) || i >= waits.length) throw err;
      await sleep(waits[i]);
    }
  }
}
