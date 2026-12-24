// The AI import of a PDF, one page and one question at a time. Everything read so far is
// handed over at once (onQuestion) and recorded in `job`, so a failure, a closed tab or a
// rate limit costs at most the request in hand. Running again with the same job continues
// where it stopped and never reads the same box twice.
//
// job: { id, pages: { [page]: { boxes, done: { [box]: 'read' | 'failed' } , failed } }, completed }

import { readDifficulty } from './excel.js';
import { questionError } from '../validate.js';

export const PAUSE_MS = 4000; // the AI provider's free tier allows 15 requests a minute
const MAX_BUSY = 3;

export const newJob = (id) => ({ id, pages: {}, completed: false });

const coordinate = (v) => Number.isFinite(v) && v >= 0 && v <= 1000;
export const isUsableBox = (b) => !!b && b.isValid !== false && [b.xmin, b.ymin, b.xmax, b.ymax].every(coordinate) && b.xmax > b.xmin && b.ymax > b.ymin;

// Turns the AI's reply into a draft question, or null when it holds no question. Anything
// unclear is marked instead of guessed.
export function normalizeAiQuestion(raw, box = {}) {
  const text = typeof raw?.text === 'string' ? raw.text.trim() : '';
  if (!text) return null;
  const list = Array.isArray(raw.options) ? raw.options : [];
  const options = list.slice(0, 6).map((o) => (o === null || o === undefined || typeof o === 'object' ? '' : String(o)));
  const errors = [];
  if (options.filter((o) => o.trim() !== '').length < 2) errors.push('kamida ikkita variant kerak');
  while (options.length < 2) options.push('');
  const i = typeof raw.correct_option_index === 'string' && /^\d$/.test(raw.correct_option_index) ? Number(raw.correct_option_index) : raw.correct_option_index;
  const keyOk = Number.isInteger(i) && i >= 0 && i < options.length && options[i].trim() !== '';
  if (!keyOk) errors.push('AI to‘g‘ri javobni aniqlay olmadi');
  const incomplete = errors.length ? null : questionError({ question_type: 'mcq', text, options, correct_option_index: i });
  if (incomplete) errors.push(incomplete);
  const str = (v) => (typeof v === 'string' ? v.trim() : '');
  return {
    text,
    options,
    correct_option_index: keyOk ? i : null,
    explanation_uz: str(raw.explanation_uz),
    explanation_ru: str(raw.explanation_ru),
    topic: str(raw.topic),
    difficulty: readDifficulty(raw.difficulty) || 'medium',
    importErrors: errors.length ? errors : undefined,
    importNote: [
      box.hasImage && 'Savolda rasm yoki jadval bor. Uni qo‘lda biriktiring.',
      options.length < 4 && `AI ${options.length} ta variant o‘qidi. PDF bilan solishtiring.`,
    ].filter(Boolean).join(' ') || undefined,
  };
}

export class ImportStopped extends Error {
  constructor(message, reason) { super(message); this.reason = reason; }
}

// deps:
//   pageCount, renderPage(page) -> { image, crop(box) } (base64 JPEG)
//   post(path, body) -> { status, data, retryAfter } (status 0: no connection)
//   onQuestion(question, key), onStatus(text), saveJob(job)
//   sleep(ms), isCancelled()
// Returns { read, skipped: [{ page, box, reason }] } or throws ImportStopped; the job is
// kept either way.
export async function runAiImport(job, deps) {
  const { pageCount, renderPage, post, onQuestion, onStatus, saveJob, sleep, isCancelled } = deps;
  let read = 0;
  const skipped = [];
  const stopIfCancelled = () => { if (isCancelled()) throw new ImportStopped('Import to‘xtatildi.', 'cancelled'); };

  const wait = async (seconds, why) => {
    for (let left = seconds; left > 0; left -= 1) {
      stopIfCancelled();
      onStatus(`${why} ${left} soniyadan keyin davom etadi.`);
      await sleep(1000);
    }
  };

  // Returns the reply's data, or null when this item cannot be read. Throws ImportStopped
  // when going on makes no sense now.
  const ask = async (path, body, label) => {
    let busy = 0;
    let bad = 0;
    for (;;) {
      stopIfCancelled();
      onStatus(label);
      const { status, data, retryAfter } = await post(path, body);
      if (status >= 200 && status < 300) return data;
      if (status === 429) {
        // The API's own limit: wait as long as it says, then go on.
        await wait(Math.min(900, Math.max(1, retryAfter || 60)), 'So‘rovlar chegarasiga yetildi.');
      } else if (status === 503 || status === 504) {
        busy += 1;
        if (busy >= MAX_BUSY) throw new ImportStopped('AI xizmati band.', 'busy');
        await wait(Math.min(120, retryAfter || 30), 'AI xizmati band.');
      } else if (status === 502 || status === 400 || status === 413) {
        bad += 1;
        if (bad >= 2 || status !== 502) return null;
        await sleep(PAUSE_MS);
      } else if (status === 0) {
        throw new ImportStopped('Server bilan aloqa uzildi.', 'network');
      } else {
        throw new ImportStopped(data?.error || `Server xatosi (${status})`, 'server');
      }
    }
  };

  for (let n = 1; n <= pageCount; n += 1) {
    const page = (job.pages[n] ||= { boxes: null, done: {} });
    const pending = (p) => p.boxes.filter((b, i) => isUsableBox(b) && p.done[i] !== 'read').length;
    let rendered = null;
    if (!page.boxes) {
      stopIfCancelled();
      onStatus(`Sahifa ${n} / ${pageCount} tayyorlanmoqda…`);
      rendered = await renderPage(n);
      const data = await ask('/api/detect-boxes', { pageBase64: rendered.image }, `Sahifa ${n} / ${pageCount}: AI savollarni qidirmoqda…`);
      if (!data || !Array.isArray(data.boxes)) {
        skipped.push({ page: n, reason: 'sahifa o‘qilmadi' });
        continue;
      }
      page.boxes = data.boxes.filter((b) => b && typeof b === 'object').sort((a, b) => (a.ymin || 0) - (b.ymin || 0));
      saveJob(job);
    }
    page.boxes.forEach((b, i) => { if (!isUsableBox(b)) skipped.push({ page: n, box: b.questionNumber ?? i + 1, reason: 'savol to‘liq ko‘rinmaydi' }); });
    if (pending(page) === 0) continue;
    rendered ||= await renderPage(n);

    for (let i = 0; i < page.boxes.length; i += 1) {
      const box = page.boxes[i];
      if (!isUsableBox(box) || page.done[i] === 'read') continue;
      const data = await ask('/api/parse-cropped', { imageBase64: rendered.crop(box) }, `Sahifa ${n} / ${pageCount}: savol ${i + 1} / ${page.boxes.length} o‘qilmoqda…`);
      const question = data && normalizeAiQuestion(data.question, box);
      if (question) {
        await onQuestion(question, `${job.id}:${n}:${i}`);
        page.done[i] = 'read';
        read += 1;
      } else {
        page.done[i] = 'failed';
        skipped.push({ page: n, box: box.questionNumber ?? i + 1, reason: 'AI javobini o‘qib bo‘lmadi' });
      }
      saveJob(job);
      await sleep(PAUSE_MS);
    }
  }
  // Pages and questions that failed stay open, so running again tries only those.
  job.completed = Object.values(job.pages).every((p) => p.boxes && p.boxes.every((b, i) => !isUsableBox(b) || p.done[i] === 'read'));
  saveJob(job);
  return { read, skipped };
}
