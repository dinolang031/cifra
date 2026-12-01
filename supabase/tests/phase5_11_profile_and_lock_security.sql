-- Copy this complete script into the cifra-test Supabase SQL Editor only.
-- Do not run against production. The five Auth users, profiles, claims, attempts,
-- results, and temporary trigger change are all contained in this transaction.
-- Today's published challenge is inspected but never created or modified.
begin;

create temporary table phase5_11_test_users (
  owner_user uuid not null,
  browser_user uuid not null,
  conflict_user uuid not null,
  intruder_user uuid not null,
  registered_user uuid not null
) on commit drop;

insert into pg_temp.phase5_11_test_users
select gen_random_uuid(), gen_random_uuid(), gen_random_uuid(),
       gen_random_uuid(), gen_random_uuid();

insert into auth.users (
  instance_id,
  id,
  aud,
  role,
  email,
  encrypted_password,
  email_confirmed_at,
  raw_app_meta_data,
  raw_user_meta_data,
  created_at,
  updated_at,
  is_anonymous
)
select
  '00000000-0000-0000-0000-000000000000'::uuid,
  fixtures.user_id,
  'authenticated',
  'authenticated',
  case
    when fixtures.is_anonymous then null
    else 'cifra-phase5-11-' || replace(fixtures.user_id::text, '-', '') || '@example.invalid'
  end,
  '',
  case when fixtures.is_anonymous then null else clock_timestamp() end,
  jsonb_build_object(
    'provider', fixtures.provider,
    'providers', jsonb_build_array(fixtures.provider)
  ),
  jsonb_build_object(
    'username', fixtures.username,
    'display_name', fixtures.display_name
  ),
  clock_timestamp(),
  clock_timestamp(),
  fixtures.is_anonymous
from pg_temp.phase5_11_test_users as test_users
cross join lateral (
  values
    (
      test_users.owner_user,
      false,
      'LegacyOwner_' || upper(left(replace(test_users.owner_user::text, '-', ''), 12)),
      'Owner registration display ' || upper(left(replace(test_users.owner_user::text, '-', ''), 12)),
      'email'
    ),
    (
      test_users.browser_user,
      true,
      'BrowserAnon_' || upper(left(replace(test_users.browser_user::text, '-', ''), 12)),
      'Anonymous browser display',
      'anonymous'
    ),
    (
      test_users.conflict_user,
      false,
      'Dino_' || upper(left(replace(test_users.conflict_user::text, '-', ''), 12)),
      'Independent conflict display ' || upper(left(replace(test_users.conflict_user::text, '-', ''), 12)),
      'email'
    ),
    (
      test_users.intruder_user,
      false,
      'Intruder_' || upper(left(replace(test_users.intruder_user::text, '-', ''), 12)),
      'Intruder display ' || upper(left(replace(test_users.intruder_user::text, '-', ''), 12)),
      'email'
    ),
    (
      test_users.registered_user,
      false,
      'CasePreserved511_' || upper(left(replace(test_users.registered_user::text, '-', ''), 12)),
      'Separate Registration Display ' || upper(left(replace(test_users.registered_user::text, '-', ''), 12)),
      'email'
    )
) as fixtures(user_id, is_anonymous, username, display_name, provider);

-- This simulates a legacy row after migration, not migration data preservation.
-- The migration has already run, so temporarily bypass only its username trigger
-- to seed a disposable Phase 2-valid legacy value. Re-enable it immediately.
alter table public.profiles disable trigger phase5_validate_profile_username;
update public.profiles as profiles
set username = 'Legacy Name 511 ' || upper(left(replace(test_users.owner_user::text, '-', ''), 12))
from pg_temp.phase5_11_test_users as test_users
where profiles.id = test_users.owner_user;
alter table public.profiles enable trigger phase5_validate_profile_username;

do $test$
declare
  v_users record;
  v_today date := (clock_timestamp() at time zone 'Europe/Zagreb')::date;
  v_challenge_id uuid;
  v_challenge_is_demo boolean;
  v_claim_payload jsonb;
  v_claim_id uuid;
  v_claim_token text;
  v_handoff_token text;
  v_attempt_token text;
  v_attempt_id uuid;
  v_actual_price numeric;
  v_question record;
  v_result record;
  v_duplicate_result record;
  v_lock_status text;
  v_suffix text;
  v_conflict_username text;
  v_case_only_username text;
  v_registered_username text;
  v_registered_display_name text;
  v_legacy_username text;
  v_message text;
  v_constraint text;
  v_signature text;
  v_expired_payload jsonb;
  v_rotated_payload jsonb;
  v_token_revoked_payload jsonb;
  v_claim_revoked_payload jsonb;
  v_position integer;
  v_timeout_now timestamptz;
  v_question_count integer;
  v_invalid_question_count integer;
  v_rows_updated integer;
  v_duplicate_rejected boolean := false;
begin
  select * into v_users
  from pg_temp.phase5_11_test_users;

  select count(distinct generated.user_id)::integer into v_question_count
  from unnest(array[
    v_users.owner_user,
    v_users.browser_user,
    v_users.conflict_user,
    v_users.intruder_user,
    v_users.registered_user
  ]) as generated(user_id);
  if v_question_count <> 5
    or not exists (
      select 1 from auth.users
      where id = v_users.owner_user and not is_anonymous
    )
    or not exists (
      select 1 from auth.users
      where id = v_users.browser_user and is_anonymous
    )
    or not exists (
      select 1 from auth.users
      where id = v_users.conflict_user and not is_anonymous
    )
    or not exists (
      select 1 from auth.users
      where id = v_users.intruder_user and not is_anonymous
    )
    or not exists (
      select 1 from auth.users
      where id = v_users.registered_user and not is_anonymous
    ) then
    raise exception 'Disposable Auth fixtures were not created as five distinct users';
  end if;
  raise notice 'PASS: five disposable Auth users and trigger-created test profiles';

  if exists (
    select generated.user_id
    from unnest(array[
      v_users.owner_user,
      v_users.browser_user,
      v_users.conflict_user,
      v_users.intruder_user,
      v_users.registered_user
    ]) as generated(user_id)
    left join public.profiles as profiles on profiles.id = generated.user_id
    left join public.user_statistics as statistics on statistics.user_id = generated.user_id
    where profiles.id is null
      or statistics.user_id is null
      or profiles.username like '%@%'
  ) then
    raise exception 'A disposable profile or statistics row is missing, or an email was exposed as a username';
  end if;

  if exists (
    select 1 from public.challenge_attempts
    where user_id in (
      v_users.owner_user, v_users.browser_user, v_users.conflict_user,
      v_users.intruder_user, v_users.registered_user
    )
  ) or exists (
    select 1 from public.game_results
    where user_id in (
      v_users.owner_user, v_users.browser_user, v_users.conflict_user,
      v_users.intruder_user, v_users.registered_user
    )
  ) then
    raise exception 'Generated test users unexpectedly have existing gameplay data';
  end if;

  v_suffix := upper(left(replace(v_users.registered_user::text, '-', ''), 12));
  v_registered_username := 'CasePreserved511_' || v_suffix;
  v_registered_display_name := 'Separate Registration Display ' || v_suffix;
  v_conflict_username := 'Dino_' ||
    upper(left(replace(v_users.conflict_user::text, '-', ''), 12));
  v_case_only_username := 'dINO_' ||
    upper(left(replace(v_users.conflict_user::text, '-', ''), 12));
  v_legacy_username := 'Legacy Name 511 ' ||
    upper(left(replace(v_users.owner_user::text, '-', ''), 12));

  if not exists (
    select 1
    from auth.users as users
    join public.profiles as profiles on profiles.id = users.id
    where users.id = v_users.registered_user
      and users.raw_user_meta_data ->> 'username' = v_registered_username
      and users.raw_user_meta_data ->> 'display_name' = v_registered_display_name
      and profiles.username = v_registered_username
      and profiles.display_name = v_registered_display_name
  ) or not exists (
    select 1
    from auth.users as users
    join public.profiles as profiles on profiles.id = users.id
    where users.id = v_users.conflict_user
      and users.raw_user_meta_data ->> 'username' = v_conflict_username
      and profiles.username = v_conflict_username
      and profiles.display_name =
        'Independent conflict display ' ||
        upper(left(replace(v_users.conflict_user::text, '-', ''), 12))
  ) then
    raise exception 'Registration did not preserve mixed-case usernames and independent display names';
  end if;

  if not exists (
    select 1
    from public.profiles as profiles
    where profiles.id = v_users.owner_user
      and profiles.username = v_legacy_username
      and profiles.display_name =
        'Owner registration display ' ||
        upper(left(replace(v_users.owner_user::text, '-', ''), 12))
  ) then
    raise exception 'Could not seed the isolated legacy-username compatibility fixture';
  end if;
  if not exists (
    select 1 from pg_catalog.pg_trigger as triggers
    where triggers.tgrelid = 'public.profiles'::regclass
      and triggers.tgname = 'phase5_validate_profile_username'
      and not triggers.tgisinternal
      and triggers.tgenabled = 'O'
  ) then
    raise exception 'Phase 5.11 username trigger was not restored after legacy fixture setup';
  end if;

  update public.profiles
  set username = username
  where id = v_users.owner_user;
  update public.profiles
  set display_name = 'Independent legacy display updated ' ||
    upper(left(replace(v_users.owner_user::text, '-', ''), 12))
  where id = v_users.owner_user;
  if not exists (
    select 1 from public.profiles
    where id = v_users.owner_user
      and username = v_legacy_username
      and display_name =
        'Independent legacy display updated ' ||
        upper(left(replace(v_users.owner_user::text, '-', ''), 12))
  ) then
    raise exception 'Legacy username did not remain unchanged during post-migration profile updates';
  end if;
  raise notice 'PASS: registration capitalization and independent display names; post-migration legacy compatibility only (not migration data preservation)';

  update public.profiles
  set username = v_case_only_username
  where id = v_users.conflict_user;
  if not exists (
    select 1 from public.profiles
    where id = v_users.conflict_user
      and username = v_case_only_username
      and display_name =
        'Independent conflict display ' ||
        upper(left(replace(v_users.conflict_user::text, '-', ''), 12))
  ) then
    raise exception 'Case-only username update or independent display_name preservation failed';
  end if;

  begin
    update public.profiles
    set username = lower(v_case_only_username)
    where id = v_users.intruder_user;
    raise exception 'test_expected_case_insensitive_unique_violation';
  exception
    when unique_violation then
      get stacked diagnostics v_constraint = constraint_name;
      if v_constraint <> 'profiles_username_case_insensitive_uidx' then
        raise;
      end if;
      v_duplicate_rejected := true;
  end;
  if not v_duplicate_rejected
    or (select username from public.profiles where id = v_users.intruder_user)
      = lower(v_case_only_username) then
    raise exception 'Case-insensitive username conflict was not rejected by the expected index';
  end if;
  raise notice 'PASS: same-account case-only username update and cross-account case-insensitive conflict';

  select challenges.id, challenges.is_demo
  into v_challenge_id, v_challenge_is_demo
  from public.daily_challenges as challenges
  where challenges.challenge_date = v_today
    and challenges.published;
  if v_challenge_id is null then
    raise exception 'Today''s challenge must already be published; this script will not create or publish one';
  end if;
  if not exists (
    select 1 from public.gameplay_settings
    where singleton and timed_gameplay_enabled
  ) then
    raise exception 'Timed gameplay must already be enabled for today''s challenge';
  end if;

  select
    count(*)::integer,
    count(*) filter (
      where assignments.actual_price_snapshot <= 0
        or assignments.currency_snapshot <> 'EUR'
        or assignments.is_demo_snapshot is distinct from v_challenge_is_demo
        or assignments.question_text_snapshot is null
        or assignments.item_name_snapshot is null
        or assignments.category_snapshot is null
        or assignments.unit_snapshot is null
        or assignments.location_snapshot is null
    )::integer
  into v_question_count, v_invalid_question_count
  from public.challenge_questions as assignments
  where assignments.challenge_id = v_challenge_id
    and assignments.position between 1 and 5;
  if v_question_count <> 5 or v_invalid_question_count <> 0 then
    raise exception 'Today''s published challenge must have five complete, valid price snapshots';
  end if;

  if not v_challenge_is_demo and exists (
    select 1
    from public.challenge_questions as assignments
    left join public.question_verification_policy as policy
      on policy.category = assignments.category_snapshot
    where assignments.challenge_id = v_challenge_id
      and (
        assignments.verification_status_snapshot <> 'verified'
        or assignments.price_type_snapshot = 'illustrative'
        or nullif(btrim(assignments.source_name_snapshot), '') is null
        or (
          assignments.source_url_snapshot is not null
          and assignments.source_url_snapshot !~ '^https?://[^[:space:]]+$'
        )
        or (
          assignments.verification_date_snapshot is not null
          and (
            policy.max_age_days is null
            or assignments.verification_date_snapshot > v_today
            or assignments.verification_date_snapshot < v_today - policy.max_age_days
          )
        )
      )
  ) then
    raise exception 'Today''s verified challenge snapshots violate source or freshness policy';
  end if;
  raise notice 'PASS: existing published Europe/Zagreb challenge is suitable; no challenge rows were changed';

  foreach v_signature in array array[
    'public.phase4_create_browser_claim()',
    'public.phase4_rotate_browser_claim(uuid,text,boolean)',
    'public.phase4_revoke_browser_claim(uuid)',
    'public.phase4_authorize_browser_claim_handoff(uuid)',
    'public.phase4_bind_browser_claim(text,text)',
    'public.phase4_prepare_browser_attempt(date,text)',
    'public.phase4_start_timed_daily_attempt(date,text)',
    'public.phase4_start_timed_question(date,smallint,text,text)',
    'public.phase4_submit_timed_answer(date,smallint,numeric,text,text)',
    'public.phase4_expire_timed_question(date,smallint,text,text)',
    'public.phase4_submit_timed_daily_result(date,text,text)',
    'public.phase5_get_storefront_lock_state(date,text)'
  ] loop
    if to_regprocedure(v_signature) is null then
      raise exception 'Missing required RPC signature: %', v_signature;
    end if;
    if has_function_privilege('anon', v_signature, 'EXECUTE') then
      raise exception 'Anonymous execution is unexpectedly granted: %', v_signature;
    end if;
    if not has_function_privilege('authenticated', v_signature, 'EXECUTE') then
      raise exception 'Authenticated execution is missing: %', v_signature;
    end if;
  end loop;
  if to_regprocedure('public.phase4_browser_claim_id(text)') is null
    or has_function_privilege(
      'authenticated', 'public.phase4_browser_claim_id(text)', 'EXECUTE'
    ) then
    raise exception 'Phase 4 internal claim validator is missing or directly executable';
  end if;
  raise notice 'PASS: Phase 4 and Phase 5 RPC signatures and execution grants';

  perform set_config('request.jwt.claim.role', 'authenticated', true);
  perform set_config('request.jwt.claim.sub', v_users.owner_user::text, true);

  select public.phase4_create_browser_claim() into v_claim_payload;
  v_claim_id := (v_claim_payload ->> 'claim_id')::uuid;
  v_claim_token := v_claim_payload ->> 'token';
  if v_claim_id is null or v_claim_token is null
    or v_claim_token !~ '^[0-9a-f]{64}$' then
    raise exception 'Phase 4 did not create a correctly shaped browser claim token';
  end if;

  begin
    perform public.phase5_get_storefront_lock_state(v_today, 'not-a-token');
    raise exception 'test_expected_malformed_token_rejection';
  exception
    when others then
      get stacked diagnostics v_message = message_text;
      if v_message = 'test_expected_malformed_token_rejection' then raise; end if;
      if v_message <> 'valid_browser_claim_required' then raise; end if;
  end;

  select started.attempt_token into v_attempt_token
  from public.phase4_start_timed_daily_attempt(v_today, v_claim_token) as started;
  select attempts.id into v_attempt_id
  from public.challenge_attempts as attempts
  where attempts.user_id = v_users.owner_user
    and attempts.challenge_id = v_challenge_id;
  if v_attempt_token is null or v_attempt_id is null then
    raise exception 'Phase 4 did not create an attempt for the valid browser claim';
  end if;

  perform set_config('request.jwt.claim.sub', v_users.intruder_user::text, true);
  begin
    perform public.phase5_get_storefront_lock_state(v_today, v_claim_token);
    raise exception 'test_expected_unbound_claim_rejection';
  exception
    when others then
      get stacked diagnostics v_message = message_text;
      if v_message = 'test_expected_unbound_claim_rejection' then raise; end if;
      if v_message <> 'browser_claim_expired_revoked_or_unbound' then raise; end if;
  end;
  begin
    perform public.phase4_revoke_browser_claim(v_claim_id);
    raise exception 'test_expected_unauthorized_claim_revocation';
  exception
    when others then
      get stacked diagnostics v_message = message_text;
      if v_message = 'test_expected_unauthorized_claim_revocation' then raise; end if;
      if v_message <> 'browser_claim_not_bound_to_user' then raise; end if;
  end;
  if exists (
    select 1 from public.browser_claims
    where id = v_claim_id and revoked_at is not null
  ) then
    raise exception 'Unbound user revoked another user''s browser claim';
  end if;

  perform set_config('request.jwt.claim.sub', v_users.owner_user::text, true);
  begin
    perform public.phase5_get_storefront_lock_state(v_today - 1, v_claim_token);
    raise exception 'test_expected_historical_date_rejection';
  exception
    when others then
      get stacked diagnostics v_message = message_text;
      if v_message = 'test_expected_historical_date_rejection' then raise; end if;
      if v_message <> 'challenge_date_must_be_today_in_europe_zagreb' then raise; end if;
  end;

  select public.phase4_authorize_browser_claim_handoff(v_claim_id)
  into v_handoff_token;
  perform set_config('request.jwt.claim.sub', v_users.browser_user::text, true);
  perform public.phase4_bind_browser_claim(v_claim_token, v_handoff_token);
  begin
    perform public.phase4_prepare_browser_attempt(v_today, v_claim_token);
    raise exception 'test_expected_existing_permanent_attempt_lock';
  exception
    when others then
      get stacked diagnostics v_message = message_text;
      if v_message = 'test_expected_existing_permanent_attempt_lock' then raise; end if;
      if v_message <> 'daily_attempt_owned_by_another_account' then raise; end if;
  end;
  select lock_state.lock_status into v_lock_status
  from public.phase5_get_storefront_lock_state(v_today, v_claim_token) as lock_state;
  if v_lock_status is distinct from 'unfinished_other' then
    raise exception 'Valid bound browser claim did not return unfinished_other';
  end if;
  perform set_config('request.jwt.claim.sub', v_users.owner_user::text, true);
  select lock_state.lock_status into v_lock_status
  from public.phase5_get_storefront_lock_state(v_today, v_claim_token) as lock_state;
  if v_lock_status is not null then
    raise exception 'The account that owns its reservation should not receive an other-account lock';
  end if;
  raise notice 'PASS: valid, unbound, and historical browser-claim lock checks; unfinished reservation remains restricted';

  select assignments.actual_price_snapshot into v_actual_price
  from public.challenge_questions as assignments
  where assignments.challenge_id = v_challenge_id
    and assignments.position = 1;
  perform public.phase4_submit_timed_answer(
    v_today, 1::smallint, v_actual_price, v_attempt_token, v_claim_token
  );
  for v_position in 2..5 loop
    select * into v_question
    from public.phase4_start_timed_question(
      v_today, v_position::smallint, v_attempt_token, v_claim_token
    );
    v_timeout_now := clock_timestamp();
    update public.challenge_attempt_questions as timed_questions
    set started_at = v_timeout_now - interval '20 seconds',
        deadline_at = v_timeout_now
    where timed_questions.attempt_id = v_attempt_id
      and timed_questions.question_position = v_position;
    select * into v_question
    from public.phase4_expire_timed_question(
      v_today, v_position::smallint, v_attempt_token, v_claim_token
    );
    if v_question.outcome is distinct from 'timed_out'
      or v_question.question_score is distinct from 0 then
      raise exception 'Phase 4 timeout lifecycle changed while testing lock metadata';
    end if;
  end loop;

  select * into v_result
  from public.phase4_submit_timed_daily_result(v_today, v_attempt_token, v_claim_token);
  if v_result.result_id is null
    or v_result.total_score <> 1000
    or v_result.exact_guesses <> 1
    or v_result.duplicate then
    raise exception 'Phase 4 did not finalize the expected answer-plus-timeouts result';
  end if;

  perform set_config('request.jwt.claim.sub', v_users.browser_user::text, true);
  select lock_state.lock_status into v_lock_status
  from public.phase5_get_storefront_lock_state(v_today, v_claim_token) as lock_state;
  if v_lock_status is distinct from 'completed_other' then
    raise exception 'Server-confirmed result did not return completed_other';
  end if;

  perform set_config('request.jwt.claim.sub', v_users.owner_user::text, true);
  select lock_state.lock_status into v_lock_status
  from public.phase5_get_storefront_lock_state(v_today, v_claim_token) as lock_state;
  if v_lock_status is not null then
    raise exception 'The account that owns its completed reservation should receive NULL';
  end if;

  select * into v_duplicate_result
  from public.phase4_submit_timed_daily_result(v_today, v_attempt_token, v_claim_token);
  if not v_duplicate_result.duplicate
    or v_duplicate_result.result_id is distinct from v_result.result_id then
    raise exception 'Phase 4 duplicate finalization was not idempotent';
  end if;

  begin
    perform public.phase4_start_timed_daily_attempt(v_today, v_claim_token);
    raise exception 'test_expected_phase4_replay_rejection';
  exception
    when others then
      get stacked diagnostics v_message = message_text;
      if v_message = 'test_expected_phase4_replay_rejection' then raise; end if;
      if v_message <> 'challenge_attempt_already_submitted' then raise; end if;
  end;
  raise notice 'PASS: Phase 4 timeouts, other-account and owner completed lock states, idempotent finalization, and replay prevention';

  select public.phase4_create_browser_claim() into v_expired_payload;
  update public.browser_claim_tokens
  set created_at = clock_timestamp() - interval '31 days',
      expires_at = clock_timestamp() - interval '1 minute'
  where token_hash = encode(
    extensions.digest(v_expired_payload ->> 'token', 'sha256'),
    'hex'
  )
    and revoked_at is null;
  get diagnostics v_rows_updated = row_count;
  if v_rows_updated <> 1 then
    raise exception 'Could not expire exactly one generated browser-claim token';
  end if;
  begin
    perform public.phase5_get_storefront_lock_state(
      v_today, v_expired_payload ->> 'token'
    );
    raise exception 'test_expected_expired_token_rejection';
  exception
    when others then
      get stacked diagnostics v_message = message_text;
      if v_message = 'test_expected_expired_token_rejection' then raise; end if;
      if v_message <> 'browser_claim_expired_revoked_or_unbound' then raise; end if;
  end;
  select public.phase4_rotate_browser_claim(
    (v_expired_payload ->> 'claim_id')::uuid,
    v_expired_payload ->> 'token',
    false
  ) into v_rotated_payload;
  if v_rotated_payload ->> 'token' is null
    or v_rotated_payload ->> 'token' = v_expired_payload ->> 'token' then
    raise exception 'Expired browser claim was not rotated to a new token';
  end if;
  begin
    perform public.phase5_get_storefront_lock_state(
      v_today, v_expired_payload ->> 'token'
    );
    raise exception 'test_expected_rotated_token_rejection';
  exception
    when others then
      get stacked diagnostics v_message = message_text;
      if v_message = 'test_expected_rotated_token_rejection' then raise; end if;
      if v_message <> 'browser_claim_expired_revoked_or_unbound' then raise; end if;
  end;
  begin
    perform public.phase4_rotate_browser_claim(
      (v_expired_payload ->> 'claim_id')::uuid,
      v_expired_payload ->> 'token',
      true
    );
    raise exception 'test_expected_stale_credential_rejection';
  exception
    when others then
      get stacked diagnostics v_message = message_text;
      if v_message = 'test_expected_stale_credential_rejection' then raise; end if;
      if v_message <> 'browser_claim_credential_stale' then raise; end if;
  end;
  select lock_state.lock_status into v_lock_status
  from public.phase5_get_storefront_lock_state(
    v_today, v_rotated_payload ->> 'token'
  ) as lock_state;
  if v_lock_status is distinct from 'unknown_other' then
    raise exception 'Valid rotated token did not pass claim validation';
  end if;

  select public.phase4_create_browser_claim() into v_token_revoked_payload;
  update public.browser_claim_tokens
  set revoked_at = clock_timestamp()
  where token_hash = encode(
    extensions.digest(v_token_revoked_payload ->> 'token', 'sha256'),
    'hex'
  )
    and revoked_at is null;
  get diagnostics v_rows_updated = row_count;
  if v_rows_updated <> 1 then
    raise exception 'Could not revoke exactly one generated browser-claim token';
  end if;
  begin
    perform public.phase5_get_storefront_lock_state(
      v_today, v_token_revoked_payload ->> 'token'
    );
    raise exception 'test_expected_revoked_token_rejection';
  exception
    when others then
      get stacked diagnostics v_message = message_text;
      if v_message = 'test_expected_revoked_token_rejection' then raise; end if;
      if v_message <> 'browser_claim_expired_revoked_or_unbound' then raise; end if;
  end;

  select public.phase4_create_browser_claim() into v_claim_revoked_payload;
  perform public.phase4_revoke_browser_claim(
    (v_claim_revoked_payload ->> 'claim_id')::uuid
  );
  begin
    perform public.phase5_get_storefront_lock_state(
      v_today, v_claim_revoked_payload ->> 'token'
    );
    raise exception 'test_expected_revoked_claim_rejection';
  exception
    when others then
      get stacked diagnostics v_message = message_text;
      if v_message = 'test_expected_revoked_claim_rejection' then raise; end if;
      if v_message <> 'browser_claim_expired_revoked_or_unbound' then raise; end if;
  end;
  raise notice 'PASS: token expiry, token rotation, stale-token rejection, token revocation, and claim revocation';

  if (clock_timestamp() at time zone 'Europe/Zagreb')::date is distinct from v_today then
    raise exception 'Europe/Zagreb date changed during regression; rerun against the new current-day challenge';
  end if;
  raise notice 'PASS: all regression groups completed; the final ROLLBACK removes all generated users and test data';
end;
$test$;

rollback;
