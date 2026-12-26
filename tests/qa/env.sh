# Source from the repo root:  SB=<dir with the supabase project> . tests/qa/env.sh
eval "$(cd "$SB" && npx supabase status -o env 2>/dev/null | grep -E '^(API_URL|PUBLISHABLE_KEY|SECRET_KEY|DB_URL|MAILPIT_URL)=' | sed 's/^/QA_/')"
export VITE_SUPABASE_URL="$QA_API_URL" VITE_SUPABASE_PUBLISHABLE_KEY="$QA_PUBLISHABLE_KEY" SUPABASE_SECRET_KEY="$QA_SECRET_KEY" QA_DB_URL QA_MAILPIT_URL
