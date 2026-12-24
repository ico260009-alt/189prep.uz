// Query helpers for the admin views. user_id and admin_id columns reference auth.users, not
// public.profiles, so PostgREST cannot embed profiles(...) next to them: names are read in a
// second query.

const chunks = (list, size) => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, (i + 1) * size));

// Map of user id -> profile, for the ids that have one.
export async function profilesById(supabase, ids, columns = 'id, full_name') {
  const wanted = [...new Set(ids.filter(Boolean))];
  const found = new Map();
  for (const part of chunks(wanted, 100)) {
    const { data, error } = await supabase.from('profiles').select(columns).in('id', part);
    if (error) throw error;
    for (const p of data || []) found.set(p.id, p);
  }
  return found;
}

// All rows of a query, past the API's limit of 1000 per request. makeQuery must return a
// new, consistently ordered query each time.
export async function allRows(makeQuery, size = 1000) {
  const rows = [];
  for (let from = 0; ; from += size) {
    const { data, error } = await makeQuery().range(from, from + size - 1);
    if (error) throw error;
    rows.push(...(data || []));
    if (!data || data.length < size) return rows;
  }
}
