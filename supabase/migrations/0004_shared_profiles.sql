-- =============================================================================
-- 0004: Shared profiles with no login.
-- Run once in: Supabase Dashboard -> SQL Editor -> New query -> Run
--
-- Profile 1 keeps its existing data (account 8c4fd0a4-...), nothing is moved or deleted.
-- Profile 2 is a fresh profile with the six starter categories.
-- Anyone with the link can open either profile. Access is by profile ID only.
-- =============================================================================

-- 1. Profiles -----------------------------------------------------------------
create table if not exists public.profiles (
  id          uuid primary key,
  name        text not null check (char_length(trim(name)) between 1 and 40),
  created_at  timestamptz not null default now()
);

insert into public.profiles (id, name) values
  ('8c4fd0a4-9e2e-43ac-a822-9f8f4272c1fe', 'Profile 1'),
  ('dc9b0be3-66c0-41a4-9dec-c31ff312b03d', 'Profile 2')
on conflict (id) do nothing;

grant select on public.profiles to anon, authenticated;

create or replace function public.is_profile(p uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (select 1 from public.profiles where id = p);
$$;
grant execute on function public.is_profile(uuid) to anon, authenticated;

-- 2. Data no longer requires a login account -----------------------------------
alter table public.monthly_allowances   drop constraint if exists monthly_allowances_user_id_fkey;
alter table public.categories           drop constraint if exists categories_user_id_fkey;
alter table public.expenses             drop constraint if exists expenses_user_id_fkey;
alter table public.savings_transactions drop constraint if exists savings_transactions_user_id_fkey;
alter table public.month_closures       drop constraint if exists month_closures_user_id_fkey;
alter table public.recurring_expenses   drop constraint if exists recurring_expenses_user_id_fkey;
alter table public.savings_goals        drop constraint if exists savings_goals_user_id_fkey;

-- 3. Starter categories for Profile 2 (Profile 1 already has its own) -----------
insert into public.categories (user_id, name, icon, color, sort_order) values
  ('dc9b0be3-66c0-41a4-9dec-c31ff312b03d', 'Food & Dining',       'utensils',       '#8B5CF6', 1),
  ('dc9b0be3-66c0-41a4-9dec-c31ff312b03d', 'Transport & Gas',     'fuel',           '#7C3AED', 2),
  ('dc9b0be3-66c0-41a4-9dec-c31ff312b03d', 'Bills & Utilities',   'receipt',        '#A78BFA', 3),
  ('dc9b0be3-66c0-41a4-9dec-c31ff312b03d', 'Personal & Shopping', 'shopping-bag',   '#C4B5FD', 4),
  ('dc9b0be3-66c0-41a4-9dec-c31ff312b03d', 'Dates & Leisure',     'heart',          '#DDD6FE', 5),
  ('dc9b0be3-66c0-41a4-9dec-c31ff312b03d', 'Miscellaneous',       'circle-ellipsis','#EDE9FE', 6)
on conflict (user_id, name) do nothing;

-- 4. Access rules: any profile row, by profile ID, for anon and signed-in roles ----
grant select, insert, update, delete on
  public.monthly_allowances, public.categories, public.expenses,
  public.savings_transactions, public.month_closures,
  public.recurring_expenses, public.savings_goals
  to anon, authenticated;

do $$
declare
  t text;
  pol record;
begin
  foreach t in array array['monthly_allowances','categories','expenses','savings_transactions',
                           'month_closures','recurring_expenses','savings_goals']
  loop
    for pol in select policyname from pg_policies where schemaname = 'public' and tablename = t
    loop
      execute format('drop policy if exists %I on public.%I', pol.policyname, t);
    end loop;
    execute format('create policy %I on public.%I for all to anon, authenticated using (public.is_profile(user_id)) with check (public.is_profile(user_id))', t || '_profile_access', t);
  end loop;
end $$;

-- 5. Database functions take the profile ID instead of reading the login ---------
drop function if exists public.run_month_rollovers(text);
drop function if exists public.generate_recurring_expenses(text, date);
drop function if exists public.withdraw_savings(numeric, text, text, uuid, text, text, date);

create or replace function public.run_month_rollovers(p_user uuid, p_current_month text)
returns integer
language plpgsql
security invoker
set search_path = public
as $$
declare
  m          record;
  v_alloc    numeric(12,2);
  v_spent    numeric(12,2);
  v_unspent  numeric(12,2);
  v_label    text;
  v_count    integer := 0;
begin
  if not public.is_profile(p_user) then raise exception 'Unknown profile'; end if;
  if p_current_month !~ '^\d{4}-(0[1-9]|1[0-2])$' then raise exception 'Invalid month: %', p_current_month; end if;

  for m in
    select distinct month from (
      select month from public.monthly_allowances where user_id = p_user
      union
      select to_char(spent_on, 'YYYY-MM') from public.expenses where user_id = p_user
    ) src
    where month < p_current_month
      and not exists (select 1 from public.month_closures c where c.user_id = p_user and c.month = src.month)
    order by month
  loop
    select coalesce(sum(amount), 0) into v_alloc
      from public.monthly_allowances where user_id = p_user and month = m.month;
    select coalesce(sum(amount), 0) into v_spent
      from public.expenses
      where user_id = p_user
        and spent_on >= (m.month || '-01')::date
        and spent_on <  ((m.month || '-01')::date + interval '1 month');

    v_unspent := v_alloc - v_spent;
    insert into public.month_closures (user_id, month, unspent) values (p_user, m.month, v_unspent);

    if v_unspent > 0 then
      v_label := to_char((m.month || '-01')::date, 'Mon YYYY');
      insert into public.savings_transactions (user_id, kind, amount, note, source_month)
        values (p_user, 'rollover', v_unspent, 'Rollover from ' || v_label, m.month)
        on conflict do nothing;
    end if;
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;

create or replace function public.generate_recurring_expenses(p_user uuid, p_current_month text, p_today date)
returns integer
language plpgsql
security invoker
set search_path = public
as $$
declare
  r        record;
  v_date   date;
  v_count  integer := 0;
begin
  if not public.is_profile(p_user) then raise exception 'Unknown profile'; end if;
  if p_current_month !~ '^\d{4}-(0[1-9]|1[0-2])$' then raise exception 'Invalid month'; end if;

  for r in
    select * from public.recurring_expenses
     where user_id = p_user and active
       and (last_generated_month is null or last_generated_month < p_current_month)
  loop
    v_date := (p_current_month || '-' || lpad(r.day_of_month::text, 2, '0'))::date;
    if v_date <= p_today and v_date >= r.created_at::date then
      insert into public.expenses (user_id, category_id, amount, payment_method, note, spent_on)
        values (r.user_id, r.category_id, r.amount, r.payment_method,
                case when r.note = '' then 'Recurring' else r.note end, v_date);
      update public.recurring_expenses set last_generated_month = p_current_month where id = r.id;
      v_count := v_count + 1;
    end if;
  end loop;
  return v_count;
end;
$$;

create or replace function public.withdraw_savings(
  p_user          uuid,
  p_amount        numeric,
  p_note          text,
  p_destination   text,
  p_category_id   uuid,
  p_payment       text,
  p_current_month text,
  p_spent_on      date default current_date
)
returns void
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_bal numeric(12,2);
begin
  if not public.is_profile(p_user) then raise exception 'Unknown profile'; end if;
  if p_amount is null or p_amount <= 0 then raise exception 'Amount must be positive'; end if;
  if p_destination not in ('expense','allowance') then raise exception 'Bad destination'; end if;

  select coalesce(sum(case when kind = 'withdrawal' then -amount else amount end), 0)
    into v_bal from public.savings_transactions where user_id = p_user;
  if p_amount > v_bal then
    raise exception 'Insufficient savings (balance %)', v_bal;
  end if;

  insert into public.savings_transactions (user_id, kind, amount, note)
    values (p_user, 'withdrawal', p_amount,
            coalesce(nullif(trim(p_note), ''),
                     case when p_destination = 'expense' then 'Used for expense' else 'Moved to allowance' end));

  if p_destination = 'expense' then
    insert into public.expenses (user_id, category_id, amount, payment_method, note, spent_on)
      values (p_user, p_category_id, p_amount, coalesce(p_payment, 'Cash'),
              coalesce(nullif(trim(p_note), ''), 'From savings'), coalesce(p_spent_on, current_date));
  else
    insert into public.monthly_allowances (user_id, month, amount, kind, note)
      values (p_user, p_current_month, p_amount, 'savings_transfer',
              coalesce(nullif(trim(p_note), ''), 'From savings'));
  end if;
end;
$$;

grant execute on function public.run_month_rollovers(uuid, text) to anon, authenticated;
grant execute on function public.generate_recurring_expenses(uuid, text, date) to anon, authenticated;
grant execute on function public.withdraw_savings(uuid, numeric, text, text, uuid, text, text, date) to anon, authenticated;

-- 6. Receipt photos: same folder rule, by profile ID instead of login ----------
drop policy if exists "receipts_select_own" on storage.objects;
drop policy if exists "receipts_insert_own" on storage.objects;
drop policy if exists "receipts_update_own" on storage.objects;
drop policy if exists "receipts_delete_own" on storage.objects;
create policy "receipts_select_profile" on storage.objects for select to anon, authenticated
  using (bucket_id = 'receipts' and public.is_profile(((storage.foldername(name))[1])::uuid));
create policy "receipts_insert_profile" on storage.objects for insert to anon, authenticated
  with check (bucket_id = 'receipts' and public.is_profile(((storage.foldername(name))[1])::uuid));
create policy "receipts_update_profile" on storage.objects for update to anon, authenticated
  using (bucket_id = 'receipts' and public.is_profile(((storage.foldername(name))[1])::uuid));
create policy "receipts_delete_profile" on storage.objects for delete to anon, authenticated
  using (bucket_id = 'receipts' and public.is_profile(((storage.foldername(name))[1])::uuid));
