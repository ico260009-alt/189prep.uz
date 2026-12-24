// The Supabase project a web build talks to is part of the build. There is no default: with a
// missing or malformed setting the build stops, instead of producing a site that signs
// students in to some other project.
export const REQUIRED_WEB_ENV = ['VITE_SUPABASE_URL', 'VITE_SUPABASE_PUBLISHABLE_KEY'];

export function webConfigProblem(env) {
  const missing = REQUIRED_WEB_ENV.filter((k) => !String(env[k] ?? '').trim());
  if (missing.length) return `${missing.join(' and ')} not set. Set the Supabase project of this environment before building.`;
  let url;
  try { url = new URL(env.VITE_SUPABASE_URL); } catch { return 'VITE_SUPABASE_URL is not a URL.'; }
  return ['http:', 'https:'].includes(url.protocol) ? null : 'VITE_SUPABASE_URL is not a URL.';
}
