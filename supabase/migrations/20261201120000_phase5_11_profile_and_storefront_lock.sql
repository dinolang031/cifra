-- CIFRA Phase 5.11: case-preserved profile names and minimal current-day lock state.
begin;

do $migration_preflight$
declare
  v_conflicts text;
begin
  if exists (select 1 from public.profiles where username is null) then
    raise exception 'phase5_11_null_username: repair NULL profile usernames before applying this migration';
  end if;

  select string_agg(format('%s (%s)', conflict.username, conflict.profile_ids), '; ')
    into v_conflicts
  from (
    select
      lower(btrim(profiles.username)) as normalized_username,
      min(profiles.username) as username,
      string_agg(profiles.id::text, ', ' order by profiles.id) as profile_ids
    from public.profiles as profiles
    where profiles.username is not null
    group by lower(btrim(profiles.username))
    having count(*) > 1
  ) as conflict;

  if v_conflicts is not null then
    raise exception 'phase5_11_username_conflict: resolve case-insensitive duplicates before applying this migration: %', v_conflicts;
  end if;
end;
$migration_preflight$;

-- Existing Phase 2-valid legacy usernames are deliberately not rewritten or
-- constrained by the newer UI format; the client and trigger validate changes.
create unique index profiles_username_case_insensitive_uidx
  on public.profiles (lower(btrim(username)));

create or replace function public.phase5_validate_profile_username()
returns trigger
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
begin
  if tg_op = 'UPDATE' then
    if new.username is not distinct from old.username then
      return new;
    end if;
  end if;

  new.username := btrim(new.username);
  if new.username is null
     or char_length(new.username) not between 3 and 32
     or new.username !~ '^[A-Za-z0-9_-]+$' then
    raise exception 'invalid_public_username';
  end if;
  return new;
end;
$$;

create trigger phase5_validate_profile_username
  before insert or update of username
  on public.profiles
  for each row execute procedure public.phase5_validate_profile_username();

revoke all on function public.phase5_validate_profile_username() from public, anon, authenticated;

create or replace function public.handle_new_cifra_user()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_username text;
  v_display_name text;
begin
  v_username := nullif(btrim(new.raw_user_meta_data ->> 'username'), '');
  if v_username is null then
    v_username := 'igrac-' || left(replace(new.id::text, '-', ''), 26);
  elsif char_length(v_username) not between 3 and 32
     or v_username !~ '^[A-Za-z0-9_-]+$' then
    raise exception 'invalid_public_username';
  end if;

  v_display_name := nullif(new.raw_user_meta_data ->> 'display_name', '');
  insert into public.profiles (id, username, display_name)
  values (new.id, v_username, v_display_name)
  on conflict (id) do nothing;
  insert into public.user_statistics (user_id) values (new.id) on conflict (user_id) do nothing;
  return new;
end;
$$;

revoke all on function public.handle_new_cifra_user() from public, anon, authenticated;

create or replace function public.phase5_get_storefront_lock_state(
  p_challenge_date date,
  p_claim_token text
)
returns table (lock_status text)
language plpgsql
security definer
set search_path = pg_catalog, public, auth, pg_temp
as $$
declare
  v_user_id uuid := auth.uid();
  v_claim_id uuid;
  v_challenge_id uuid;
  v_reservation public.daily_browser_attempts%rowtype;
begin
  if v_user_id is null then
    raise exception 'authentication_required';
  end if;
  if p_challenge_date is distinct from (clock_timestamp() at time zone 'Europe/Zagreb')::date then
    raise exception 'challenge_date_must_be_today_in_europe_zagreb';
  end if;

  -- Reuse Phase 4's token hash, expiry, revocation, claim revocation, and
  -- authenticated-user binding checks; this informational RPC never authorizes gameplay.
  v_claim_id := public.phase4_browser_claim_id(p_claim_token);

  select challenges.id
    into v_challenge_id
  from public.daily_challenges as challenges
  where challenges.challenge_date = p_challenge_date;

  if v_challenge_id is null then
    return query select 'unknown_other'::text;
    return;
  end if;

  select reservations.*
    into v_reservation
  from public.daily_browser_attempts as reservations
  where reservations.challenge_id = v_challenge_id
    and reservations.claim_id = v_claim_id;

  if not found or v_reservation.user_id is null then
    return query select 'unknown_other'::text;
    return;
  end if;
  if v_reservation.user_id = v_user_id then
    return query select null::text;
    return;
  end if;

  if exists (
    select 1
    from public.game_results as results
    where results.user_id = v_reservation.user_id
      and results.challenge_id = v_challenge_id
  ) then
    return query select 'completed_other'::text;
  elsif v_reservation.attempt_id is not null and exists (
    select 1
    from public.challenge_attempts as attempts
    where attempts.id = v_reservation.attempt_id
      and attempts.user_id = v_reservation.user_id
      and attempts.challenge_id = v_challenge_id
      and attempts.submitted_at is null
  ) then
    return query select 'unfinished_other'::text;
  else
    return query select 'unknown_other'::text;
  end if;
end;
$$;

revoke all on function public.phase5_get_storefront_lock_state(date, text) from public, anon, authenticated;
grant execute on function public.phase5_get_storefront_lock_state(date, text) to authenticated;

commit;
