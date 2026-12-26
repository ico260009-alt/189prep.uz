// Text and topic of questions the student has answered or bookmarked. The questions table is
// closed to students (it holds the answer keys), so this goes through a function that
// returns only these fields (migration 016).
const CHUNK = 500;

export async function questionTexts(supabase, ids) {
  const wanted = [...new Set(ids)];
  const found = new Map();
  for (let i = 0; i < wanted.length; i += CHUNK) {
    const { data, error } = await supabase.rpc('get_my_question_texts', { p_question_ids: wanted.slice(i, i + CHUNK) });
    if (error) {
      console.error('Question texts are not available:', error);
      return found;
    }
    for (const q of data || []) found.set(q.id, q);
  }
  return found;
}

// Adds or removes a bookmark; throws when the database refused it.
export async function saveBookmark(supabase, userId, questionId, on) {
  const { error } = on
    ? await supabase.from('bookmarks').insert([{ user_id: userId, question_id: questionId }])
    : await supabase.from('bookmarks').delete().match({ user_id: userId, question_id: questionId });
  if (error && !(on && error.code === '23505')) throw error; // 23505: it is already there
}
