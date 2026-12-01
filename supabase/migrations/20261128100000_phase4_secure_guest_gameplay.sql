begin;

alter table public.gameplay_settings
  add column question_source_mode text not null default 'demo'
  check (question_source_mode in ('demo', 'verified'));

alter table public.questions
  drop constraint if exists questions_price_type_check;
alter table public.questions
  add constraint questions_price_type_check
  check (price_type in (
    'regular', 'promotional', 'loyalty', 'online-only', 'discounted',
    'delivery-app', 'illustrative', 'average', 'advertised-minimum'
  ));

create table public.question_verification_policy (
  category text primary key,
  max_age_days integer not null check (max_age_days > 0),
  updated_at timestamptz not null default now()
);

alter table public.question_verification_policy enable row level security;
revoke all on public.question_verification_policy from public, anon, authenticated;

alter table public.challenge_questions
  add column question_text_snapshot text,
  add column item_name_snapshot text,
  add column category_snapshot text,
  add column unit_snapshot text,
  add column location_snapshot text,
  add column explanation_snapshot text,
  add column source_name_snapshot text,
  add column source_url_snapshot text,
  add column verification_date_snapshot date,
  add column price_type_snapshot text,
  add column is_promotional_snapshot boolean;

alter table public.challenge_attempts
  add column leaderboard_eligible boolean not null default false;
alter table public.game_results
  add column leaderboard_eligible boolean not null default false;

create table public.browser_claims (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  revoked_at timestamptz
);

create table public.browser_claim_tokens (
  id uuid primary key default gen_random_uuid(),
  claim_id uuid not null references public.browser_claims(id) on delete cascade,
  token_hash text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  revoked_at timestamptz,
  check (expires_at > created_at)
);

create unique index browser_claim_tokens_one_unrevoked_idx
  on public.browser_claim_tokens (claim_id)
  where revoked_at is null;

create table public.browser_claim_users (
  claim_id uuid not null references public.browser_claims(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  bound_at timestamptz not null default now(),
  primary key (claim_id, user_id)
);

create table public.browser_claim_handoffs (
  id uuid primary key default gen_random_uuid(),
  claim_id uuid not null references public.browser_claims(id) on delete cascade,
  source_user_id uuid not null references auth.users(id) on delete cascade,
  token_hash text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  consumed_at timestamptz,
  revoked_at timestamptz,
  check (expires_at > created_at)
);

create unique index browser_claim_handoffs_one_pending_idx
  on public.browser_claim_handoffs (claim_id)
  where consumed_at is null and revoked_at is null;

create table public.daily_browser_attempts (
  challenge_id uuid not null references public.daily_challenges(id) on delete cascade,
  claim_id uuid not null references public.browser_claims(id) on delete cascade,
  user_id uuid references auth.users(id) on delete set null,
  attempt_id uuid references public.challenge_attempts(id) on delete set null,
  first_reveal_at timestamptz,
  claimed_at timestamptz not null default now(),
  primary key (challenge_id, claim_id),
  check (attempt_id is null or user_id is not null)
);

alter table public.browser_claims enable row level security;
alter table public.browser_claim_tokens enable row level security;
alter table public.browser_claim_users enable row level security;
alter table public.browser_claim_handoffs enable row level security;
alter table public.daily_browser_attempts enable row level security;
revoke all on public.browser_claims, public.browser_claim_tokens,
  public.browser_claim_users, public.browser_claim_handoffs, public.daily_browser_attempts
  from public, anon, authenticated;

alter table public.challenge_attempts
  add column competitive_disqualified boolean not null default false;
alter table public.game_results
  add column competitive_disqualified boolean not null default false;

create or replace function public.phase4_set_attempt_leaderboard_eligibility()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, auth, pg_temp
as $$
declare
  v_is_anonymous boolean;
begin
  select users.is_anonymous into v_is_anonymous
  from auth.users as users
  where users.id = new.user_id;
  new.leaderboard_eligible := coalesce(not v_is_anonymous, false);
  return new;
end;
$$;

create trigger phase4_attempt_leaderboard_eligibility
  before insert on public.challenge_attempts
  for each row execute procedure public.phase4_set_attempt_leaderboard_eligibility();

create or replace function public.phase4_guard_attempt_leaderboard_eligibility()
returns trigger
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
begin
  if new.leaderboard_eligible is distinct from old.leaderboard_eligible then
    raise exception 'attempt_leaderboard_eligibility_is_immutable';
  end if;
  if old.competitive_disqualified and not new.competitive_disqualified then
    raise exception 'attempt_competitive_disqualification_is_immutable';
  end if;
  return new;
end;
$$;

create trigger phase4_guard_attempt_leaderboard_eligibility
  before update on public.challenge_attempts
  for each row execute procedure public.phase4_guard_attempt_leaderboard_eligibility();

create or replace function public.phase4_set_result_leaderboard_eligibility()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
begin
  select attempts.leaderboard_eligible into new.leaderboard_eligible
  from public.challenge_attempts as attempts
  where attempts.user_id = new.user_id
    and attempts.challenge_id = new.challenge_id;
  new.leaderboard_eligible := coalesce(new.leaderboard_eligible, false);
  select attempts.competitive_disqualified into new.competitive_disqualified
  from public.challenge_attempts as attempts
  where attempts.user_id = new.user_id
    and attempts.challenge_id = new.challenge_id;
  new.competitive_disqualified := coalesce(new.competitive_disqualified, false);
  return new;
end;
$$;

create trigger phase4_result_leaderboard_eligibility
  before insert on public.game_results
  for each row execute procedure public.phase4_set_result_leaderboard_eligibility();

create or replace function public.phase4_guard_result_leaderboard_eligibility()
returns trigger
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
begin
  if new.leaderboard_eligible is distinct from old.leaderboard_eligible then
    raise exception 'result_leaderboard_eligibility_is_immutable';
  end if;
  if old.competitive_disqualified and not new.competitive_disqualified then
    raise exception 'result_competitive_disqualification_is_immutable';
  end if;
  return new;
end;
$$;

create trigger phase4_guard_result_leaderboard_eligibility
  before update on public.game_results
  for each row execute procedure public.phase4_guard_result_leaderboard_eligibility();

create or replace function public.phase4_recompute_user_statistics(p_user_id uuid)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_today date := (clock_timestamp() at time zone 'Europe/Zagreb')::date;
  v_last_date date;
  v_current_streak integer;
  v_best_streak integer;
  v_total_games integer;
  v_total_points bigint;
  v_best_score integer;
  v_exact_guesses integer;
begin
  with ordered as (
    select results.challenge_date,
      row_number() over (order by results.challenge_date)::integer as row_number
    from public.game_results as results
    where results.user_id = p_user_id
  ), streak_groups as (
    select ordered.challenge_date,
      ordered.challenge_date - ordered.row_number as streak_group
    from ordered
  ), streak_sizes as (
    select streak_groups.streak_group, count(*)::integer as streak_size,
      max(streak_groups.challenge_date) as last_date
    from streak_groups
    group by streak_groups.streak_group
  )
  select
    (select max(results.challenge_date) from public.game_results as results where results.user_id = p_user_id),
    (select coalesce(sum(results.total_score), 0)::bigint from public.game_results as results where results.user_id = p_user_id),
    (select coalesce(max(results.total_score), 0) from public.game_results as results where results.user_id = p_user_id),
    (select coalesce(sum(results.exact_guesses), 0)::integer from public.game_results as results where results.user_id = p_user_id),
    (select count(*)::integer from public.game_results as results where results.user_id = p_user_id),
    (select coalesce(max(streak_sizes.streak_size), 0) from streak_sizes),
    (select coalesce(streak_sizes.streak_size, 0)
      from streak_sizes
      where streak_sizes.last_date = (
        select max(results.challenge_date)
        from public.game_results as results
        where results.user_id = p_user_id
      ))
  into v_last_date, v_total_points, v_best_score, v_exact_guesses,
    v_total_games, v_best_streak, v_current_streak;

  if v_last_date is null or v_last_date < v_today - 1 then
    v_current_streak := 0;
  end if;

  insert into public.user_statistics (
    user_id, current_streak, best_streak, last_completed_date,
    total_games, total_points, best_score, exact_guesses, updated_at
  ) values (
    p_user_id, coalesce(v_current_streak, 0), coalesce(v_best_streak, 0),
    v_last_date, coalesce(v_total_games, 0), coalesce(v_total_points, 0),
    coalesce(v_best_score, 0), coalesce(v_exact_guesses, 0), clock_timestamp()
  )
  on conflict (user_id) do update set
    current_streak = excluded.current_streak,
    best_streak = greatest(excluded.best_streak, excluded.current_streak),
    last_completed_date = excluded.last_completed_date,
    total_games = excluded.total_games,
    total_points = excluded.total_points,
    best_score = excluded.best_score,
    exact_guesses = excluded.exact_guesses,
    updated_at = excluded.updated_at;
end;
$$;

create or replace function public.phase4_create_browser_claim()
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, extensions, pg_temp
as $$
declare
  v_user_id uuid := auth.uid();
  v_claim_id uuid;
  v_token text;
  v_expires_at timestamptz := clock_timestamp() + interval '30 days';
begin
  if v_user_id is null then raise exception 'authentication_required'; end if;
  v_token := encode(extensions.gen_random_bytes(32), 'hex');
  insert into public.browser_claims default values returning id into v_claim_id;
  insert into public.browser_claim_tokens (claim_id, token_hash, expires_at)
  values (v_claim_id, encode(extensions.digest(v_token, 'sha256'), 'hex'), v_expires_at);
  insert into public.browser_claim_users (claim_id, user_id)
  values (v_claim_id, v_user_id);
  return jsonb_build_object(
    'claim_id', v_claim_id,
    'token', v_token,
    'expires_at', v_expires_at
  );
end;
$$;

create or replace function public.phase4_rotate_browser_claim(
  p_claim_id uuid,
  p_current_token text,
  p_force boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, extensions, pg_temp
as $$
declare
  v_user_id uuid := auth.uid();
  v_token text;
  v_expires_at timestamptz;
  v_current public.browser_claim_tokens%rowtype;
begin
  if v_user_id is null then raise exception 'authentication_required'; end if;
  if p_claim_id is null then raise exception 'browser_claim_id_required'; end if;
  if p_current_token is null or p_current_token !~ '^[0-9a-f]{64}$' then
    raise exception 'valid_browser_claim_required';
  end if;

  perform 1
  from public.browser_claims as claims
  where claims.id = p_claim_id
  for update;
  if not found then raise exception 'browser_claim_invalid'; end if;
  if exists (
    select 1 from public.browser_claims as claims
    where claims.id = p_claim_id and claims.revoked_at is not null
  ) then
    raise exception 'browser_claim_revoked';
  end if;
  if not exists (
    select 1 from public.browser_claim_users as claim_users
    where claim_users.claim_id = p_claim_id
      and claim_users.user_id = v_user_id
  ) then
    raise exception 'browser_claim_not_bound_to_user';
  end if;
  if not exists (
    select 1 from public.browser_claim_tokens as tokens
    where tokens.claim_id = p_claim_id
      and tokens.token_hash = encode(extensions.digest(p_current_token, 'sha256'), 'hex')
      and tokens.revoked_at is null
  ) then
    raise exception 'browser_claim_credential_stale';
  end if;

  select tokens.* into v_current
  from public.browser_claim_tokens as tokens
  where tokens.claim_id = p_claim_id
    and tokens.revoked_at is null
  for update;
  if found and v_current.token_hash <> encode(extensions.digest(p_current_token, 'sha256'), 'hex') then
    raise exception 'browser_claim_credential_stale';
  end if;
  if found
    and v_current.token_hash = encode(extensions.digest(p_current_token, 'sha256'), 'hex')
    and not coalesce(p_force, false)
    and v_current.expires_at > clock_timestamp() + interval '7 days' then
    return jsonb_build_object(
      'claim_id', p_claim_id,
      'token', null,
      'expires_at', v_current.expires_at
    );
  end if;

  update public.browser_claim_tokens as tokens
  set revoked_at = clock_timestamp()
  where tokens.claim_id = p_claim_id
    and tokens.revoked_at is null;

  v_token := encode(extensions.gen_random_bytes(32), 'hex');
  v_expires_at := clock_timestamp() + interval '30 days';
  insert into public.browser_claim_tokens (claim_id, token_hash, expires_at)
  values (
    p_claim_id,
    encode(extensions.digest(v_token, 'sha256'), 'hex'),
    v_expires_at
  );
  return jsonb_build_object(
    'claim_id', p_claim_id,
    'token', v_token,
    'expires_at', v_expires_at
  );
end;
$$;

create or replace function public.phase4_revoke_browser_claim(p_claim_id uuid)
returns boolean
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_user_id uuid := auth.uid();
begin
  if v_user_id is null then raise exception 'authentication_required'; end if;
  if p_claim_id is null then raise exception 'browser_claim_id_required'; end if;
  perform 1
  from public.browser_claims as claims
  where claims.id = p_claim_id
  for update;
  if not found then raise exception 'browser_claim_invalid'; end if;
  if not exists (
    select 1 from public.browser_claim_users as claim_users
    where claim_users.claim_id = p_claim_id
      and claim_users.user_id = v_user_id
  ) then
    raise exception 'browser_claim_not_bound_to_user';
  end if;
  update public.browser_claims as claims
  set revoked_at = coalesce(claims.revoked_at, clock_timestamp())
  where claims.id = p_claim_id;
  update public.browser_claim_tokens as tokens
  set revoked_at = clock_timestamp()
  where tokens.claim_id = p_claim_id
    and tokens.revoked_at is null;
  update public.browser_claim_handoffs as handoffs
  set revoked_at = clock_timestamp()
  where handoffs.claim_id = p_claim_id
    and handoffs.consumed_at is null
    and handoffs.revoked_at is null;
  return true;
end;
$$;

create or replace function public.phase4_authorize_browser_claim_handoff(p_claim_id uuid)
returns text
language plpgsql
security definer
set search_path = pg_catalog, public, extensions, pg_temp
as $$
declare
  v_user_id uuid := auth.uid();
  v_token text;
  v_now timestamptz := clock_timestamp();
begin
  if v_user_id is null then raise exception 'authentication_required'; end if;
  if p_claim_id is null then raise exception 'browser_claim_id_required'; end if;
  perform 1
  from public.browser_claims as claims
  where claims.id = p_claim_id
  for update;
  if not found then raise exception 'browser_claim_invalid'; end if;
  if exists (
    select 1 from public.browser_claims as claims
    where claims.id = p_claim_id and claims.revoked_at is not null
  ) then
    raise exception 'browser_claim_revoked';
  end if;
  if not exists (
    select 1 from public.browser_claim_users as claim_users
    where claim_users.claim_id = p_claim_id
      and claim_users.user_id = v_user_id
  ) then
    raise exception 'browser_claim_not_bound_to_user';
  end if;
  if not exists (
    select 1 from public.browser_claim_tokens as tokens
    where tokens.claim_id = p_claim_id
      and tokens.revoked_at is null
      and tokens.expires_at > v_now
  ) then
    raise exception 'browser_claim_expired_or_revoked';
  end if;

  update public.browser_claim_handoffs as handoffs
  set revoked_at = v_now
  where handoffs.claim_id = p_claim_id
    and handoffs.consumed_at is null
    and handoffs.revoked_at is null;
  v_token := encode(extensions.gen_random_bytes(32), 'hex');
  insert into public.browser_claim_handoffs (
    claim_id, source_user_id, token_hash, expires_at
  ) values (
    p_claim_id,
    v_user_id,
    encode(extensions.digest(v_token, 'sha256'), 'hex'),
    v_now + interval '10 minutes'
  );
  return v_token;
end;
$$;

create or replace function public.phase4_bind_browser_claim(
  p_claim_token text,
  p_handoff_token text default null
)
returns boolean
language plpgsql
security definer
set search_path = pg_catalog, public, extensions, pg_temp
as $$
declare
  v_user_id uuid := auth.uid();
  v_claim_id uuid;
  v_token public.browser_claim_tokens%rowtype;
  v_handoff public.browser_claim_handoffs%rowtype;
begin
  if v_user_id is null then raise exception 'authentication_required'; end if;
  if p_claim_token is null or p_claim_token !~ '^[0-9a-f]{64}$' then
    raise exception 'valid_browser_claim_required';
  end if;
  select tokens.claim_id into v_claim_id
  from public.browser_claim_tokens as tokens
  where tokens.token_hash = encode(extensions.digest(p_claim_token, 'sha256'), 'hex');
  if not found then raise exception 'browser_claim_invalid'; end if;
  perform 1
  from public.browser_claims as claims
  where claims.id = v_claim_id
  for update;
  if not found then raise exception 'browser_claim_invalid'; end if;
  if exists (
    select 1 from public.browser_claims as claims
    where claims.id = v_claim_id and claims.revoked_at is not null
  ) then
    raise exception 'browser_claim_revoked';
  end if;
  select tokens.* into v_token
  from public.browser_claim_tokens as tokens
  join public.browser_claims as claims on claims.id = tokens.claim_id
  where tokens.token_hash = encode(extensions.digest(p_claim_token, 'sha256'), 'hex')
    and claims.revoked_at is null
    and tokens.claim_id = v_claim_id
  for update;
  if not found then raise exception 'browser_claim_invalid'; end if;
  if exists (
    select 1 from public.browser_claim_users as claim_users
    where claim_users.claim_id = v_claim_id
      and claim_users.user_id = v_user_id
  ) then
    if p_handoff_token is not null and p_handoff_token ~ '^[0-9a-f]{64}$' then
      select handoffs.* into v_handoff
      from public.browser_claim_handoffs as handoffs
      where handoffs.claim_id = v_claim_id
        and handoffs.token_hash = encode(extensions.digest(p_handoff_token, 'sha256'), 'hex')
        and handoffs.consumed_at is null
        and handoffs.revoked_at is null
        and handoffs.expires_at > clock_timestamp()
      for update;
      if found then
        update public.browser_claim_handoffs as handoffs
        set consumed_at = clock_timestamp()
        where handoffs.id = v_handoff.id
          and handoffs.consumed_at is null
          and handoffs.revoked_at is null;
        if not found then raise exception 'browser_claim_handoff_already_consumed'; end if;
      end if;
    end if;
    return true;
  end if;
  if p_handoff_token is null or p_handoff_token !~ '^[0-9a-f]{64}$' then
    raise exception 'browser_claim_binding_requires_authorized_handoff';
  end if;
  if v_token.revoked_at is not null or v_token.expires_at <= clock_timestamp() then
    raise exception 'browser_claim_credential_stale';
  end if;

  select handoffs.* into v_handoff
  from public.browser_claim_handoffs as handoffs
  where handoffs.claim_id = v_claim_id
    and handoffs.token_hash = encode(extensions.digest(p_handoff_token, 'sha256'), 'hex')
    and handoffs.consumed_at is null
    and handoffs.revoked_at is null
    and handoffs.expires_at > clock_timestamp()
  for update;
  if not found then raise exception 'browser_claim_handoff_invalid_or_expired'; end if;
  if not exists (
    select 1 from public.browser_claim_users as claim_users
    where claim_users.claim_id = v_claim_id
      and claim_users.user_id = v_handoff.source_user_id
  ) then
    raise exception 'browser_claim_handoff_source_is_not_bound';
  end if;

  insert into public.browser_claim_users (claim_id, user_id)
  values (v_claim_id, v_user_id)
  on conflict (claim_id, user_id) do nothing;
  update public.browser_claim_handoffs as handoffs
  set consumed_at = clock_timestamp()
  where handoffs.id = v_handoff.id
    and handoffs.consumed_at is null
    and handoffs.revoked_at is null;
  if not found then raise exception 'browser_claim_handoff_already_consumed'; end if;
  return true;
end;
$$;

create or replace function public.phase4_browser_claim_id(p_claim_token text)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog, public, extensions, pg_temp
as $$
declare
  v_user_id uuid := auth.uid();
  v_claim_id uuid;
begin
  if v_user_id is null then raise exception 'authentication_required'; end if;
  if p_claim_token is null or p_claim_token !~ '^[0-9a-f]{64}$' then
    raise exception 'valid_browser_claim_required';
  end if;
  select tokens.claim_id into v_claim_id
  from public.browser_claim_tokens as tokens
  join public.browser_claim_users as claim_users
    on claim_users.claim_id = tokens.claim_id
  join public.browser_claims as claims
    on claims.id = tokens.claim_id
  where tokens.token_hash = encode(extensions.digest(p_claim_token, 'sha256'), 'hex')
    and claims.revoked_at is null
    and tokens.revoked_at is null
    and tokens.expires_at > clock_timestamp()
    and claim_users.user_id = v_user_id;
  if not found then raise exception 'browser_claim_expired_revoked_or_unbound'; end if;
  return v_claim_id;
end;
$$;

create or replace function public.phase4_assert_browser_attempt(
  p_challenge_date date,
  p_claim_token text
)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_today date := (clock_timestamp() at time zone 'Europe/Zagreb')::date;
  v_claim_id uuid;
  v_attempt_id uuid;
  v_claim_user_id uuid;
begin
  if p_challenge_date is distinct from v_today then
    raise exception 'challenge_date_must_be_today_in_europe_zagreb';
  end if;
  v_claim_id := public.phase4_browser_claim_id(p_claim_token);
  perform 1 from public.browser_claims as claims
  where claims.id = v_claim_id
  for share;
  if not found then raise exception 'browser_claim_invalid'; end if;
  perform public.phase4_browser_claim_id(p_claim_token);
  select browser_attempts.attempt_id, browser_attempts.user_id
  into v_attempt_id, v_claim_user_id
  from public.daily_browser_attempts as browser_attempts
  join public.daily_challenges as challenges
    on challenges.id = browser_attempts.challenge_id
  where browser_attempts.claim_id = v_claim_id
    and challenges.challenge_date = p_challenge_date;
  if not found then raise exception 'daily_attempt_not_reserved_by_browser'; end if;
  if v_claim_user_id is distinct from auth.uid() then
    raise exception 'daily_attempt_owned_by_another_account';
  end if;
  if v_attempt_id is not null and not exists (
    select 1 from public.challenge_attempts as attempts
    where attempts.id = v_attempt_id
      and attempts.user_id = auth.uid()
  ) then
    raise exception 'daily_attempt_owned_by_another_account';
  end if;
  return v_attempt_id;
end;
$$;

create or replace function public.phase4_record_browser_reveal(
  p_challenge_date date,
  p_claim_token text,
  p_attempt_id uuid
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_claim_id uuid := public.phase4_browser_claim_id(p_claim_token);
begin
  update public.daily_browser_attempts as browser_attempts
  set first_reveal_at = least(
    browser_attempts.first_reveal_at,
    (
      select min(timed_questions.resolved_at)
      from public.challenge_attempt_questions as timed_questions
      where timed_questions.attempt_id = p_attempt_id
        and timed_questions.status <> 'active'
    )
  )
  where browser_attempts.claim_id = v_claim_id
    and browser_attempts.user_id = auth.uid()
    and browser_attempts.attempt_id = p_attempt_id
    and browser_attempts.challenge_id = (
      select challenges.id
      from public.daily_challenges as challenges
      where challenges.challenge_date = p_challenge_date
    )
    and exists (
      select 1 from public.challenge_attempt_questions as timed_questions
      where timed_questions.attempt_id = p_attempt_id
        and timed_questions.status <> 'active'
    );
end;
$$;

create or replace function public.phase4_prepare_browser_attempt(
  p_challenge_date date,
  p_claim_token text
)
returns boolean
language plpgsql
security definer
set search_path = pg_catalog, public, auth, pg_temp
as $$
declare
  v_user_id uuid := auth.uid();
  v_challenge_id uuid;
  v_claim_id uuid;
  v_reservation public.daily_browser_attempts%rowtype;
  v_reservation_exists boolean;
  v_claim_attempt public.challenge_attempts%rowtype;
  v_user_attempt public.challenge_attempts%rowtype;
  v_user_result public.game_results%rowtype;
  v_source_result public.game_results%rowtype;
  v_claim_owner_is_anonymous boolean;
  v_first_reveal_at timestamptz;
  v_rows_updated integer;
begin
  if v_user_id is null then raise exception 'authentication_required'; end if;
  if p_challenge_date is distinct from (clock_timestamp() at time zone 'Europe/Zagreb')::date then
    raise exception 'challenge_date_must_be_today_in_europe_zagreb';
  end if;

  v_claim_id := public.phase4_browser_claim_id(p_claim_token);
  perform 1
  from public.browser_claims as claims
  where claims.id = v_claim_id
  for update;
  if not found then raise exception 'browser_claim_invalid'; end if;
  perform public.phase4_browser_claim_id(p_claim_token);

  perform * from public.get_today_challenge();
  select challenges.id into v_challenge_id
  from public.daily_challenges as challenges
  where challenges.challenge_date = p_challenge_date and challenges.published;
  if not found then raise exception 'challenge_not_available'; end if;

  select browser_attempts.* into v_reservation
  from public.daily_browser_attempts as browser_attempts
  where browser_attempts.challenge_id = v_challenge_id
    and browser_attempts.claim_id = v_claim_id
  for update;
  v_reservation_exists := found;

  if v_reservation_exists
    and v_reservation.user_id is not null
    and v_reservation.user_id <> v_user_id then
    if v_reservation.user_id < v_user_id then
      perform pg_advisory_xact_lock(hashtextextended('phase4-user:' || v_reservation.user_id::text, 0));
      perform pg_advisory_xact_lock(hashtextextended('phase4-user:' || v_user_id::text, 0));
    else
      perform pg_advisory_xact_lock(hashtextextended('phase4-user:' || v_user_id::text, 0));
      perform pg_advisory_xact_lock(hashtextextended('phase4-user:' || v_reservation.user_id::text, 0));
    end if;
  end if;

  select attempts.* into v_user_attempt
  from public.challenge_attempts as attempts
  where attempts.user_id = v_user_id
    and attempts.challenge_id = v_challenge_id
  for update;
  select results.* into v_user_result
  from public.game_results as results
  where results.user_id = v_user_id
    and results.challenge_id = v_challenge_id;

  if not v_reservation_exists then
    if v_user_attempt.id is not null then
      insert into public.daily_browser_attempts (
        challenge_id, claim_id, user_id, attempt_id, first_reveal_at
      ) values (
        v_challenge_id, v_claim_id, v_user_id, v_user_attempt.id,
        (select min(timed_questions.resolved_at)
         from public.challenge_attempt_questions as timed_questions
         where timed_questions.attempt_id = v_user_attempt.id
           and timed_questions.status <> 'active')
      );
    elsif v_user_result.id is not null then
      insert into public.daily_browser_attempts (challenge_id, claim_id, user_id)
      values (v_challenge_id, v_claim_id, v_user_id);
    end if;
    return true;
  end if;

  if v_reservation.user_id = v_user_id then
    if v_reservation.attempt_id is null then
      if v_user_attempt.id is not null then
        update public.daily_browser_attempts as browser_attempts
        set attempt_id = v_user_attempt.id,
            first_reveal_at = least(browser_attempts.first_reveal_at, (
              select min(timed_questions.resolved_at)
              from public.challenge_attempt_questions as timed_questions
              where timed_questions.attempt_id = v_user_attempt.id
                and timed_questions.status <> 'active'
            ))
        where browser_attempts.challenge_id = v_challenge_id
          and browser_attempts.claim_id = v_claim_id
          and browser_attempts.user_id = v_user_id
          and browser_attempts.attempt_id is null;
        get diagnostics v_rows_updated = row_count;
        if v_rows_updated <> 1 then raise exception 'daily_attempt_mapping_conflict'; end if;
      elsif v_user_result.id is null then
        raise exception 'daily_attempt_already_claimed';
      end if;
    end if;
    return true;
  end if;

  if v_reservation.user_id is null then
    raise exception 'daily_attempt_claim_is_invalid';
  end if;

  if v_reservation.attempt_id is not null then
    select attempts.* into v_claim_attempt
    from public.challenge_attempts as attempts
    where attempts.id = v_reservation.attempt_id
    for update;
    if not found or v_claim_attempt.user_id <> v_reservation.user_id then
      raise exception 'daily_attempt_claim_is_invalid';
    end if;
    select min(timed_questions.resolved_at) into v_first_reveal_at
    from public.challenge_attempt_questions as timed_questions
    where timed_questions.attempt_id = v_claim_attempt.id
      and timed_questions.status <> 'active';
  end if;
  v_first_reveal_at := least(v_reservation.first_reveal_at, v_first_reveal_at);

  select users.is_anonymous into v_claim_owner_is_anonymous
  from auth.users as users
  where users.id = v_reservation.user_id;
  select results.* into v_source_result
  from public.game_results as results
  where results.user_id = v_reservation.user_id
    and results.challenge_id = v_challenge_id;

  if v_user_attempt.id is not null or v_user_result.id is not null then
    if v_first_reveal_at is not null then
      if v_user_attempt.id is not null then
        update public.challenge_attempts as attempts
        set competitive_disqualified = true
        where attempts.id = v_user_attempt.id
          and not attempts.competitive_disqualified;
      end if;
      if v_user_result.id is not null
        and v_user_result.completed_at >= v_first_reveal_at then
        update public.game_results as results
        set competitive_disqualified = true
        where results.id = v_user_result.id
          and not results.competitive_disqualified;
      end if;
    end if;
    update public.daily_browser_attempts as browser_attempts
    set user_id = v_user_id,
        attempt_id = v_user_attempt.id,
        first_reveal_at = least(browser_attempts.first_reveal_at, v_first_reveal_at)
    where browser_attempts.challenge_id = v_challenge_id
      and browser_attempts.claim_id = v_claim_id
      and browser_attempts.user_id = v_reservation.user_id;
    get diagnostics v_rows_updated = row_count;
    if v_rows_updated <> 1 then raise exception 'daily_attempt_mapping_conflict'; end if;
    return true;
  end if;

  if not coalesce(v_claim_owner_is_anonymous, false) then
    raise exception 'daily_attempt_owned_by_another_account';
  end if;

  if v_claim_attempt.id is not null then
    update public.challenge_attempts as attempts
    set user_id = v_user_id
    where attempts.id = v_claim_attempt.id
      and attempts.user_id = v_reservation.user_id;
    get diagnostics v_rows_updated = row_count;
    if v_rows_updated <> 1 then raise exception 'daily_attempt_transfer_conflict'; end if;
  end if;
  if v_source_result.id is not null then
    update public.game_results as results
    set user_id = v_user_id
    where results.id = v_source_result.id
      and results.user_id = v_reservation.user_id;
    get diagnostics v_rows_updated = row_count;
    if v_rows_updated <> 1 then raise exception 'daily_result_transfer_conflict'; end if;
  end if;
  update public.daily_browser_attempts as browser_attempts
  set user_id = v_user_id,
      first_reveal_at = least(browser_attempts.first_reveal_at, v_first_reveal_at)
  where browser_attempts.challenge_id = v_challenge_id
    and browser_attempts.claim_id = v_claim_id
    and browser_attempts.user_id = v_reservation.user_id
    and browser_attempts.attempt_id is not distinct from v_reservation.attempt_id;
  get diagnostics v_rows_updated = row_count;
  if v_rows_updated <> 1 then raise exception 'daily_attempt_mapping_conflict'; end if;

  perform public.phase4_recompute_user_statistics(v_reservation.user_id);
  perform public.phase4_recompute_user_statistics(v_user_id);
  return true;
end;
$$;

create or replace function public.phase4_start_timed_daily_attempt(p_challenge_date date, p_claim_token text)
returns table (
  attempt_token text,
  question_position smallint,
  question_id text,
  question_text text,
  item_name text,
  category text,
  unit text,
  location text,
  outcome text,
  started_at timestamptz,
  deadline_at timestamptz,
  server_now timestamptz,
  guess numeric,
  actual_price numeric,
  question_score integer,
  explanation text,
  duplicate boolean
)
language plpgsql
security definer
set search_path = pg_catalog, public, auth, pg_temp
as $$
declare
  v_user_id uuid := auth.uid();
  v_today date := (clock_timestamp() at time zone 'Europe/Zagreb')::date;
  v_challenge_id uuid;
  v_claim_id uuid;
  v_reservation public.daily_browser_attempts%rowtype;
  v_reservation_exists boolean;
  v_created_reservation boolean := false;
  v_rows_updated integer;
  v_started record;
  v_attempt public.challenge_attempts%rowtype;
begin
  if v_user_id is null then raise exception 'authentication_required'; end if;
  if p_challenge_date is distinct from v_today then
    raise exception 'challenge_date_must_be_today_in_europe_zagreb';
  end if;
  v_claim_id := public.phase4_browser_claim_id(p_claim_token);

  perform public.phase4_prepare_browser_attempt(p_challenge_date, p_claim_token);
  perform 1
  from public.browser_claims as claims
  where claims.id = v_claim_id
  for update;
  if not found then raise exception 'browser_claim_invalid'; end if;
  perform public.phase4_browser_claim_id(p_claim_token);

  perform * from public.get_today_challenge();
  select challenges.id into v_challenge_id
  from public.daily_challenges as challenges
  where challenges.challenge_date = v_today and challenges.published;
  if not found then raise exception 'challenge_not_available'; end if;

  select browser_attempts.* into v_reservation
  from public.daily_browser_attempts as browser_attempts
  where browser_attempts.challenge_id = v_challenge_id
    and browser_attempts.claim_id = v_claim_id
  for update;
  v_reservation_exists := found;
  if not v_reservation_exists then
    insert into public.daily_browser_attempts (challenge_id, claim_id, user_id)
    values (v_challenge_id, v_claim_id, v_user_id)
    returning * into v_reservation;
    v_created_reservation := true;
  end if;
  if v_reservation.user_id is distinct from v_user_id then
    raise exception 'daily_attempt_owned_by_another_account';
  end if;
  if not v_created_reservation and v_reservation.attempt_id is null then
    if exists (
      select 1 from public.game_results as results
      where results.user_id = v_user_id
        and results.challenge_id = v_challenge_id
    ) then
      raise exception 'daily_challenge_already_completed';
    end if;
    raise exception 'daily_attempt_already_claimed';
  end if;

  perform set_config('cifra.phase4_claim_id', v_claim_id::text, true);
  select * into v_started
  from public.start_timed_daily_attempt(p_challenge_date);
  select attempts.* into v_attempt
  from public.challenge_attempts as attempts
  where attempts.user_id = v_user_id
    and attempts.challenge_id = v_challenge_id
  for update;
  if not found or v_attempt.id is null then
    raise exception 'daily_attempt_not_available';
  end if;
  update public.daily_browser_attempts as browser_attempts
  set user_id = v_user_id,
      attempt_id = v_attempt.id
  where browser_attempts.challenge_id = v_challenge_id
    and browser_attempts.claim_id = v_claim_id
    and browser_attempts.user_id = v_user_id
    and (
      browser_attempts.attempt_id is null
      or browser_attempts.attempt_id = v_attempt.id
    );
  get diagnostics v_rows_updated = row_count;
  if v_rows_updated <> 1 then raise exception 'daily_attempt_mapping_conflict'; end if;
  if not exists (
    select 1 from public.daily_browser_attempts as browser_attempts
    where browser_attempts.challenge_id = v_challenge_id
      and browser_attempts.claim_id = v_claim_id
      and browser_attempts.user_id = v_user_id
      and browser_attempts.attempt_id = v_attempt.id
  ) then
    raise exception 'daily_attempt_mapping_conflict';
  end if;

  return query select v_started.attempt_token, v_started.question_position,
    v_started.question_id, v_started.question_text, v_started.item_name,
    v_started.category, v_started.unit, v_started.location, v_started.outcome,
    v_started.started_at, v_started.deadline_at, v_started.server_now,
    v_started.guess, v_started.actual_price, v_started.question_score,
    v_started.explanation, v_started.duplicate;
end;
$$;

create or replace function public.phase4_get_timed_attempt_progress(
  p_challenge_date date,
  p_claim_token text
)
returns setof public.cifra_timed_question_result
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_attempt_id uuid;
begin
  v_attempt_id := public.phase4_assert_browser_attempt(p_challenge_date, p_claim_token);
  return query select * from public.get_timed_attempt_progress(p_challenge_date);
  perform public.phase4_record_browser_reveal(p_challenge_date, p_claim_token, v_attempt_id);
end;
$$;

create or replace function public.phase4_start_timed_question(
  p_challenge_date date, p_question_position smallint,
  p_attempt_token text, p_claim_token text
)
returns setof public.cifra_timed_question_result
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_attempt_id uuid;
begin
  v_attempt_id := public.phase4_assert_browser_attempt(p_challenge_date, p_claim_token);
  return query select * from public.start_timed_question(
    p_challenge_date, p_question_position, p_attempt_token
  );
  perform public.phase4_record_browser_reveal(p_challenge_date, p_claim_token, v_attempt_id);
end;
$$;

create or replace function public.phase4_submit_timed_answer(
  p_challenge_date date, p_question_position smallint,
  p_guess numeric, p_attempt_token text, p_claim_token text
)
returns setof public.cifra_timed_question_result
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_attempt_id uuid;
begin
  v_attempt_id := public.phase4_assert_browser_attempt(p_challenge_date, p_claim_token);
  return query select * from public.submit_timed_answer(
    p_challenge_date, p_question_position, p_guess, p_attempt_token
  );
  perform public.phase4_record_browser_reveal(p_challenge_date, p_claim_token, v_attempt_id);
end;
$$;

create or replace function public.phase4_expire_timed_question(
  p_challenge_date date, p_question_position smallint,
  p_attempt_token text, p_claim_token text
)
returns setof public.cifra_timed_question_result
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_attempt_id uuid;
begin
  v_attempt_id := public.phase4_assert_browser_attempt(p_challenge_date, p_claim_token);
  return query select * from public.expire_timed_question(
    p_challenge_date, p_question_position, p_attempt_token
  );
  perform public.phase4_record_browser_reveal(p_challenge_date, p_claim_token, v_attempt_id);
end;
$$;

create or replace function public.phase4_submit_timed_daily_result(
  p_challenge_date date, p_attempt_token text, p_claim_token text
)
returns table (
  result_id uuid, total_score integer, question_scores integer[],
  guesses numeric[], exact_guesses smallint, average_error_percent numeric,
  current_streak integer, best_streak integer, duplicate boolean
)
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_attempt_id uuid;
begin
  v_attempt_id := public.phase4_assert_browser_attempt(p_challenge_date, p_claim_token);
  return query select * from public.submit_timed_daily_result(
    p_challenge_date, p_attempt_token
  );
  perform public.phase4_record_browser_reveal(p_challenge_date, p_claim_token, v_attempt_id);
end;
$$;

create or replace function public._get_timed_question_state(
  p_attempt_id uuid,
  p_question_position smallint,
  p_duplicate boolean default false
)
returns setof public.cifra_timed_question_result
language sql
volatile
security definer
set search_path = pg_catalog, public, pg_temp
as $$
  select
    timed_questions.question_position,
    challenge_questions.question_id,
    coalesce(challenge_questions.question_text_snapshot, questions.question),
    coalesce(challenge_questions.item_name_snapshot, questions.item_name),
    coalesce(challenge_questions.category_snapshot, questions.category),
    coalesce(challenge_questions.unit_snapshot, questions.unit),
    coalesce(challenge_questions.location_snapshot, questions.location),
    timed_questions.status,
    timed_questions.started_at,
    timed_questions.deadline_at,
    clock_timestamp(),
    case when timed_questions.status = 'answered' then timed_questions.guess else null end,
    case when timed_questions.status <> 'active' then challenge_questions.actual_price_snapshot else null end,
    timed_questions.score,
    case when timed_questions.status <> 'active'
      then coalesce(challenge_questions.explanation_snapshot, questions.explanation)
      else null end,
    p_duplicate
  from public.challenge_attempt_questions as timed_questions
  join public.challenge_attempts as attempts
    on attempts.id = timed_questions.attempt_id
  join public.challenge_questions as challenge_questions
    on challenge_questions.challenge_id = attempts.challenge_id
    and challenge_questions.position = timed_questions.question_position
  join public.questions as questions
    on questions.id = challenge_questions.question_id
  where timed_questions.attempt_id = p_attempt_id
    and timed_questions.question_position = p_question_position;
$$;

create or replace function public.get_today_challenge()
returns table (challenge_id uuid, challenge_date date, question_ids text[], is_demo boolean)
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
#variable_conflict error
declare
  v_today date := (clock_timestamp() at time zone 'Europe/Zagreb')::date;
  v_source_mode text;
  v_challenge public.daily_challenges%rowtype;
  v_valid_count integer;
begin
  if auth.uid() is null then raise exception 'authentication_required'; end if;

  select challenges.* into v_challenge
  from public.daily_challenges as challenges
  where challenges.challenge_date = v_today;
  if not found then
    perform pg_advisory_xact_lock(hashtextextended('cifra-daily-challenge:' || v_today::text, 0));
    select challenges.* into v_challenge
    from public.daily_challenges as challenges
    where challenges.challenge_date = v_today;
  end if;
  if found and not v_challenge.published then raise exception 'challenge_not_published'; end if;

  if not found then
    select settings.question_source_mode into v_source_mode
    from public.gameplay_settings as settings
    where settings.singleton;
    if v_source_mode is null then raise exception 'question_source_mode_not_configured'; end if;

    insert into public.daily_challenges (challenge_date, published, is_demo)
    values (v_today, false, v_source_mode = 'demo')
    returning * into v_challenge;

    with usage as (
      select assignments.question_id, count(*) as appearances,
        max(challenges.challenge_date) as last_appeared
      from public.challenge_questions as assignments
      join public.daily_challenges as challenges on challenges.id = assignments.challenge_id
      where challenges.published and challenges.challenge_date < v_today
      group by assignments.question_id
    ), eligible as (
      select questions.*,
        coalesce(usage.appearances, 0) as appearances,
        usage.last_appeared,
        md5(v_today::text || ':' || questions.id) as stable_order
      from public.questions as questions
      left join usage on usage.question_id = questions.id
      left join public.question_verification_policy as policy
        on policy.category = questions.category
      where questions.active
        and (
          (v_source_mode = 'demo'
            and questions.is_demo
            and questions.verification_status = 'unverified')
          or
          (v_source_mode = 'verified'
            and not questions.is_demo
            and questions.verification_status = 'verified'
            and questions.price_type <> 'illustrative'
            and nullif(btrim(questions.source_name), '') is not null
            and questions.source_url ~ '^https?://[^[:space:]]+$'
            and questions.verification_date is not null
            and questions.verification_date <= v_today
            and policy.max_age_days is not null
            and questions.verification_date >= v_today - policy.max_age_days)
        )
    ), ranked as (
      select eligible.*,
        row_number() over (
          partition by eligible.category
          order by
            case when eligible.appearances = 0 then 0 else 1 end,
            case when eligible.last_appeared = v_today - 1 then 1 else 0 end,
            eligible.last_appeared nulls first,
            eligible.appearances,
            eligible.stable_order,
            eligible.id
        ) as category_rank
      from eligible
    ), category_choices as (
      select ranked.*
      from ranked
      where ranked.category_rank = 1
      order by
        case when ranked.appearances = 0 then 0 else 1 end,
        case when ranked.last_appeared = v_today - 1 then 1 else 0 end,
        ranked.last_appeared nulls first,
        ranked.appearances,
        md5(v_today::text || ':category:' || ranked.category),
        ranked.category
      limit 5
    ), fill_choices as (
      select ranked.*
      from ranked
      where not exists (select 1 from category_choices where category_choices.id = ranked.id)
      order by
        case when ranked.appearances = 0 then 0 else 1 end,
        case when ranked.last_appeared = v_today - 1 then 1 else 0 end,
        ranked.last_appeared nulls first,
        ranked.appearances,
        ranked.stable_order,
        ranked.id
      limit greatest(0, 5 - (select count(*) from category_choices))
    ), selected as (
      select category_choices.* from category_choices
      union all
      select fill_choices.* from fill_choices
    )
    insert into public.challenge_questions (
      challenge_id, question_id, position, actual_price_snapshot,
      currency_snapshot, is_demo_snapshot, verification_status_snapshot,
      question_text_snapshot, item_name_snapshot, category_snapshot,
      unit_snapshot, location_snapshot, explanation_snapshot,
      source_name_snapshot, source_url_snapshot, verification_date_snapshot,
      price_type_snapshot, is_promotional_snapshot
    )
    select v_challenge.id, selected.id,
      row_number() over (order by selected.stable_order, selected.id)::smallint,
      selected.actual_price, selected.currency, selected.is_demo,
      selected.verification_status, selected.question, selected.item_name,
      selected.category, selected.unit, selected.location, selected.explanation,
      selected.source_name, selected.source_url, selected.verification_date,
      selected.price_type, selected.is_promotional
    from selected;

    select count(*) into v_valid_count
    from public.challenge_questions as assignments
    where assignments.challenge_id = v_challenge.id
      and assignments.actual_price_snapshot > 0
      and assignments.currency_snapshot = 'EUR'
      and assignments.is_demo_snapshot = v_challenge.is_demo
      and assignments.question_text_snapshot is not null
      and assignments.item_name_snapshot is not null
      and assignments.category_snapshot is not null
      and assignments.unit_snapshot is not null
      and assignments.location_snapshot is not null
      and (
        (v_source_mode = 'demo'
          and assignments.verification_status_snapshot = 'unverified')
        or
        (v_source_mode = 'verified'
          and assignments.verification_status_snapshot = 'verified'
          and assignments.source_name_snapshot is not null
          and assignments.source_url_snapshot is not null
          and assignments.verification_date_snapshot is not null)
      );
    if v_valid_count <> 5 then
      if v_source_mode = 'verified' then
        raise exception 'verified_questions_unavailable';
      end if;
      raise exception 'demo_questions_unavailable';
    end if;

    update public.daily_challenges as challenges
    set published = true, published_at = clock_timestamp()
    where challenges.id = v_challenge.id
    returning * into v_challenge;
  end if;

  select count(*) into v_valid_count
  from public.challenge_questions as assignments
  where assignments.challenge_id = v_challenge.id
    and assignments.actual_price_snapshot > 0
    and assignments.currency_snapshot = 'EUR'
    and assignments.is_demo_snapshot = v_challenge.is_demo;
  if not v_challenge.published or v_valid_count <> 5 then
    raise exception 'daily_challenge_is_invalid';
  end if;

  return query
    select v_challenge.id, v_challenge.challenge_date,
      array_agg(assignments.question_id order by assignments.position),
      v_challenge.is_demo
    from public.challenge_questions as assignments
    where assignments.challenge_id = v_challenge.id
    group by v_challenge.id, v_challenge.challenge_date, v_challenge.is_demo
    having count(*) = 5;
end;
$$;

revoke all on function public.phase4_set_attempt_leaderboard_eligibility() from public, anon, authenticated;
revoke all on function public.phase4_guard_attempt_leaderboard_eligibility() from public, anon, authenticated;
revoke all on function public.phase4_set_result_leaderboard_eligibility() from public, anon, authenticated;
revoke all on function public.phase4_guard_result_leaderboard_eligibility() from public, anon, authenticated;
revoke all on function public.phase4_recompute_user_statistics(uuid) from public, anon, authenticated;
revoke all on function public.phase4_browser_claim_id(text) from public, anon, authenticated;
revoke all on function public.phase4_assert_browser_attempt(date, text) from public, anon, authenticated;
revoke all on function public.phase4_record_browser_reveal(date, text, uuid) from public, anon, authenticated;
revoke all on function public.phase4_prepare_browser_attempt(date, text) from public, anon, authenticated;
revoke all on function public._get_timed_question_state(uuid, smallint, boolean) from public, anon, authenticated;
revoke all on function public.phase4_create_browser_claim() from public, anon, authenticated;
revoke all on function public.phase4_rotate_browser_claim(uuid, text, boolean) from public, anon, authenticated;
revoke all on function public.phase4_revoke_browser_claim(uuid) from public, anon, authenticated;
revoke all on function public.phase4_authorize_browser_claim_handoff(uuid) from public, anon, authenticated;
revoke all on function public.phase4_bind_browser_claim(text, text) from public, anon, authenticated;
revoke all on function public.phase4_start_timed_daily_attempt(date, text) from public, anon, authenticated;
revoke all on function public.phase4_get_timed_attempt_progress(date, text) from public, anon, authenticated;
revoke all on function public.phase4_start_timed_question(date, smallint, text, text) from public, anon, authenticated;
revoke all on function public.phase4_submit_timed_answer(date, smallint, numeric, text, text) from public, anon, authenticated;
revoke all on function public.phase4_expire_timed_question(date, smallint, text, text) from public, anon, authenticated;
revoke all on function public.phase4_submit_timed_daily_result(date, text, text) from public, anon, authenticated;

revoke all on function public.get_today_challenge() from public, anon, authenticated;
revoke all on function public.start_daily_attempt(date) from public, anon, authenticated;
revoke all on function public.get_daily_attempt_progress(date) from public, anon, authenticated;
revoke all on function public.submit_daily_answer(date, smallint, numeric, text) from public, anon, authenticated;
revoke all on function public.submit_daily_result(date, numeric[], text) from public, anon, authenticated;
revoke all on function public.get_timed_attempt_progress(date) from public, anon, authenticated;
revoke all on function public.start_timed_daily_attempt(date) from public, anon, authenticated;
revoke all on function public.start_timed_question(date, smallint, text) from public, anon, authenticated;
revoke all on function public.submit_timed_answer(date, smallint, numeric, text) from public, anon, authenticated;
revoke all on function public.expire_timed_question(date, smallint, text) from public, anon, authenticated;
revoke all on function public.submit_timed_daily_result(date, text) from public, anon, authenticated;

grant execute on function public.phase4_create_browser_claim() to authenticated;
grant execute on function public.phase4_rotate_browser_claim(uuid, text, boolean) to authenticated;
grant execute on function public.phase4_revoke_browser_claim(uuid) to authenticated;
grant execute on function public.phase4_authorize_browser_claim_handoff(uuid) to authenticated;
grant execute on function public.phase4_bind_browser_claim(text, text) to authenticated;
grant execute on function public.phase4_prepare_browser_attempt(date, text) to authenticated;
grant execute on function public.phase4_start_timed_daily_attempt(date, text) to authenticated;
grant execute on function public.phase4_get_timed_attempt_progress(date, text) to authenticated;
grant execute on function public.phase4_start_timed_question(date, smallint, text, text) to authenticated;
grant execute on function public.phase4_submit_timed_answer(date, smallint, numeric, text, text) to authenticated;
grant execute on function public.phase4_expire_timed_question(date, smallint, text, text) to authenticated;
grant execute on function public.phase4_submit_timed_daily_result(date, text, text) to authenticated;

update public.gameplay_settings
set timed_gameplay_enabled = true, updated_at = clock_timestamp()
where singleton;

commit;
