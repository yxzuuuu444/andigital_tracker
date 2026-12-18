-- =============================================================================
-- 0006: Remove category monthly limits and limit modes (no budget alerts).
-- Run once in: Supabase Dashboard -> SQL Editor -> New query -> Run
-- Categories and their expenses are kept; only the limit columns are dropped.
-- =============================================================================

alter table public.categories drop column if exists monthly_limit;
alter table public.categories drop column if exists limit_mode;
