-- =============================================================================
-- 0005: Simplify. Payment methods become Cash / GCash / Bank, the allowance is
-- split per wallet, and Savings + Recurring expenses are removed.
-- Run once in: Supabase Dashboard -> SQL Editor -> New query -> Run
--
-- WARNING: this permanently deletes all savings data (savings_transactions,
-- savings_goals, month_closures) and all recurring expense rules
-- (recurring_expenses). Expenses already logged from recurring stay in history.
-- =============================================================================

-- 1. Payment methods: Cash / GCash / Bank ----------------------------------------
-- The old check must go first, or the new labels are rejected while rewriting rows.
alter table public.expenses drop constraint if exists expenses_payment_method_check;

update public.expenses set payment_method = 'GCash' where payment_method = 'GCash / E-Wallet';
update public.expenses set payment_method = 'Bank'  where payment_method = 'Debit / Bank';
update public.expenses set payment_method = 'Cash'
 where payment_method not in ('Cash', 'GCash', 'Bank');

alter table public.expenses
  add constraint expenses_payment_method_check
  check (payment_method in ('Cash', 'GCash', 'Bank'));
alter table public.expenses alter column payment_method set default 'Cash';

-- 2. Allowance per wallet ----------------------------------------------------------
-- Savings transfers become plain top-ups (the money stays in the allowance).
update public.monthly_allowances set kind = 'topup' where kind = 'savings_transfer';

alter table public.monthly_allowances drop constraint if exists monthly_allowances_kind_check;
alter table public.monthly_allowances
  add constraint monthly_allowances_kind_check
  check (kind in ('base', 'topup', 'adjustment'));

-- Existing amounts go to Cash. Change them per wallet in Settings afterwards.
alter table public.monthly_allowances
  add column if not exists wallet text not null default 'Cash';
alter table public.monthly_allowances
  drop constraint if exists monthly_allowances_wallet_check;
alter table public.monthly_allowances
  add constraint monthly_allowances_wallet_check
  check (wallet in ('Cash', 'GCash', 'Bank'));

-- One starting amount per wallet per month (was: one per month).
drop index if exists public.monthly_allowances_one_base_per_month;
create unique index if not exists monthly_allowances_one_base_per_wallet_month
  on public.monthly_allowances (user_id, month, wallet) where kind = 'base';

-- 3. Remove Savings and Recurring expenses -----------------------------------------
drop function if exists public.run_month_rollovers(uuid, text);
drop function if exists public.generate_recurring_expenses(uuid, text, date);
drop function if exists public.withdraw_savings(uuid, numeric, text, text, uuid, text, text, date);
drop function if exists public.run_month_rollovers(text);
drop function if exists public.generate_recurring_expenses(text, date);
drop function if exists public.withdraw_savings(numeric, text, text, uuid, text, text, date);

drop table if exists public.savings_transactions;
drop table if exists public.savings_goals;
drop table if exists public.month_closures;
drop table if exists public.recurring_expenses;
