// Unsaved questions of the admin editor. They live in this browser (localStorage), one
// entry per question, until they are saved to the database: a refresh, an approval or a
// second tab cannot lose them. The key holds the admin's id, so another account on the same
// device does not see them.

export function draftStore(storage, adminId, testId) {
  const prefix = `admin_draft:${adminId}:${testId}:`;
  const jobKey = (hash) => `admin_import:${adminId}:${testId}:${hash}`;
  const editKey = `admin_edit:${adminId}:${testId}`;
  const get = (key) => { try { return JSON.parse(storage.getItem(key)); } catch { return null; } };
  const set = (key, value) => { try { storage.setItem(key, JSON.stringify(value)); return true; } catch { return false; } };
  const drop = (key) => { try { storage.removeItem(key); } catch { /* storage unavailable */ } };
  return {
    load() {
      const found = [];
      try {
        for (let i = 0; i < storage.length; i += 1) {
          const key = storage.key(i);
          if (key?.startsWith(prefix)) found.push(get(key));
        }
      } catch { /* storage unavailable */ }
      return found.filter((q) => q && q.id && q.isNew).sort((a, b) => (a.draftOrder || 0) - (b.draftOrder || 0));
    },
    put: (q) => set(prefix + q.id, q),
    remove: (id) => drop(prefix + id),
    // A change made by another tab: { id, draft } (draft null when removed), or null.
    fromEvent(event) {
      if (!event.key?.startsWith(prefix)) return null;
      const id = event.key.slice(prefix.length);
      return { id, draft: event.newValue === null ? null : get(event.key) };
    },
    loadJob: (hash) => get(jobKey(hash)),
    saveJob: (hash, job) => set(jobKey(hash), job),
    loadEdit: () => get(editKey),
    saveEdit: (edit) => (edit ? set(editKey, edit) : drop(editKey)),
  };
}

// Database rows replace database rows; drafts that are not in the database stay.
export function mergeQuestions(rows, current) {
  const saved = new Set(rows.map((r) => r.id));
  return [...rows, ...current.filter((q) => q.isNew && !saved.has(q.id))];
}

// Fields an admin edits. Only changed ones are written, so two admins changing different
// fields of a question do not undo each other.
const FIELDS = ['text', 'options', 'correct_option_index', 'correct_answer_text', 'answer_tolerance', 'explanation_uz', 'explanation_ru',
  'topic', 'subtopic', 'difficulty', 'question_type', 'image_url', 'points', 'order_num', 'status'];
const KEY_FIELDS = ['correct_option_index', 'correct_answer_text', 'answer_tolerance'];
const blankToNull = (v) => (v === '' || v === undefined ? null : v);

export function changedFields(original, edited) {
  const out = {};
  for (const f of FIELDS) {
    if (f in edited && JSON.stringify(blankToNull(edited[f])) !== JSON.stringify(blankToNull(original[f]))) out[f] = edited[f];
  }
  // A new type always comes with its whole key and says so (key_type, migration 012). The
  // database clears a key that was not written for the new type.
  if ('question_type' in out && 'key_type' in original) {
    for (const f of KEY_FIELDS) out[f] = blankToNull(edited[f]);
    out.key_type = edited.question_type;
  }
  return out;
}

// A question of another type: no answer key is carried over. The same text or option number
// means something else there.
export function withType(q, type) {
  let options = [...(q.options || [])];
  if (type === 'matching') while (options.length < 6) options.push('');
  if (type === 'multi_select') while (options.length < 4) options.push('');
  if (type === 'mcq') {
    while (options.length < 4) options.push('');
    options = options.slice(0, 4);
  }
  if (type === 'true_false') options = ['To‘g‘ri', 'Noto‘g‘ri'];
  if (type === q.question_type) return { ...q, options };
  return { ...q, question_type: type, options, correct_option_index: null, correct_answer_text: '', answer_tolerance: null };
}

// A stable UUID for an imported question: a repeated or resumed import, or a save repeated
// after a lost reply, gives the same row instead of a second one.
export async function uuidFrom(text) {
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))).slice(0, 16);
  bytes[6] = (bytes[6] & 0x0f) | 0x80;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export async function fileHash(buffer) {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', buffer));
  return [...digest.slice(0, 12)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
