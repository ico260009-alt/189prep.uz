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
