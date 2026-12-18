# Production migration 003-006, 2026-12-18

Project: Supabase "test" (`huypttxfusayjkacsuod`), the database behind https://189prep.uz.

## Before
- Production had no recorded migrations; its schema matched the repo's 001+002 except that the
  tier check also allowed `plus` (one user is on plus). Function bodies differed only in line endings.
- Row checksums (md5 of every row, ordered by id): profiles 62 `645c78d3…`, test_sessions 94 `1010e3ce…`,
  attempts 2450 `51b014f0…`, questions 497 `dcd10a39…`, mock_tests 15 `d58f6e70…`, bookmarks 7 `72d6b372…`.

## Backup
- `2026-12-18_rollback_003-006.sql`: production's own pre-migration definitions of every object 003-006
  replace, plus drops of everything they add. The migrations change no rows, so this schema rollback is the
  relevant backup; no copy of user data was taken out of the database.

## Staging
- `staging_rehearsal.mjs` builds 001+002 with production's tier constraint, seeds production-shaped data
  (62 profiles: 59 free, 1 plus, 2 pro; 50 completed sessions), applies 003-006, checks the data is
  unchanged and the new functions exist, runs the rollback and checks schema and data return exactly.
  Result: 15/15 pass. The full `npm test` (184) also runs against 001-006.

## Applied
- 003, 004, 005, 006 with the Supabase migration tool; recorded in `supabase_migrations.schema_migrations`.
- After: all six checksums identical to before; `essay_graded_at` added and empty; 8 new functions present.

## Recovery
Run `2026-12-18_rollback_003-006.sql` in the SQL editor. Lost on rollback: rows written after the migration
to `user_presence` and `subscription_renewals`, and `test_sessions.essay_graded_at` values.
