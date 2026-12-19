-- ==============================================================================
-- 010 — Fixed search_path on the two constant exam helpers from 009
-- ==============================================================================
-- Clears the Supabase advisor warning "function_search_path_mutable" for
-- exam_max_pauses() and exam_pause_allowance_seconds(). Both only return a constant
-- and are executable by service_role only; this aligns them with every other 009
-- function. No data is touched.
-- Rollback: ALTER FUNCTION ... RESET search_path on both functions.
-- ==============================================================================

ALTER FUNCTION public.exam_max_pauses() SET search_path = public;
ALTER FUNCTION public.exam_pause_allowance_seconds() SET search_path = public;
