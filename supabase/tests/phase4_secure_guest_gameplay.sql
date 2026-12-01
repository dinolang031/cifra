-- Run only against cifra-test after both Phase 4 migrations are applied and
-- today's challenge has been prepared. Replace the IDs with two disposable
-- anonymous users and four permanent Auth users. They must have no historical
-- results or non-empty statistics and no attempt for the current Zagreb date.
-- The transaction rolls back all browser claims and gameplay changes.
begin;

create temporary table phase4_test_users (
  anonymous_user uuid not null,
  permanent_user uuid not null,
  all_timeout_user uuid not null,
  result_transfer_user uuid not null,
  conflict_user uuid not null,
  propagation_user uuid not null
) on commit drop;

insert into pg_temp.phase4_test_users (
  anonymous_user, permanent_user, all_timeout_user, result_transfer_user,
  conflict_user, propagation_user
)
values (
  '00000000-0000-4000-8000-000000000001',
  '00000000-0000-4000-8000-000000000002',
  '00000000-0000-4000-8000-000000000003',
  '00000000-0000-4000-8000-000000000004',
  '00000000-0000-4000-8000-000000000005',
  '00000000-0000-4000-8000-000000000006'
);

do $test$
declare
  v_users record;
  v_today date := (clock_timestamp() at time zone 'Europe/Zagreb')::date;
  v_challenge_id uuid;
  v_claim_token text;
  v_handoff_token text;
  v_claim_payload jsonb;
  v_claim_id uuid;
  v_rotated_claim jsonb;
  v_old_claim_token text;
  v_timeout_claim_token text;
  v_timeout_attempt_token text;
  v_timeout_claim_id uuid;
  v_timeout_attempt_id uuid;
  v_propagation_claim_token text;
  v_propagation_attempt_token text;
  v_propagation_attempt_id uuid;
  v_propagation_result_id uuid;
  v_propagation_deadline timestamptz;
  v_conflict_claim_token text;
  v_conflict_attempt_token text;
  v_conflict_claim_id uuid;
  v_conflict_attempt_id uuid;
  v_conflict_result_id uuid;
  v_conflict_deadline timestamptz;
  v_conflict_completed_at timestamptz;
  v_timeout_first_reveal_at timestamptz;
  v_completion_started_at timestamptz;
  v_completion_finished_at timestamptz;
  v_completed_at timestamptz;
  v_duplicate_completed_at timestamptz;
  v_attempt_token text;
  v_attempt_id uuid;
  v_deadline_before timestamptz;
  v_deadline_after timestamptz;
  v_question_count integer;
  v_actual_price numeric;
  v_result_id uuid;
  v_preserved_result_id uuid;
  v_preserved_score integer;
  v_preserved_completed_at timestamptz;
  v_preserved_eligibility boolean;
  v_preserved_disqualification boolean;
  v_result record;
  v_question record;
  v_position integer;
  v_is_demo boolean;
  v_message text;
  v_signature text;
begin
  select test_users.anonymous_user, test_users.permanent_user, test_users.all_timeout_user,
    test_users.result_transfer_user, test_users.conflict_user, test_users.propagation_user
  into v_users
  from pg_temp.phase4_test_users as test_users;

  select count(distinct identities.user_id)::integer into v_question_count
  from unnest(array[
    v_users.anonymous_user, v_users.permanent_user, v_users.all_timeout_user,
    v_users.result_transfer_user, v_users.conflict_user, v_users.propagation_user
  ]) as identities(user_id);
  if v_question_count <> 6
    or not exists (select 1 from auth.users as users where users.id = v_users.anonymous_user and users.is_anonymous)
    or not exists (select 1 from auth.users as users where users.id = v_users.all_timeout_user and users.is_anonymous)
    or not exists (select 1 from auth.users as users where users.id = v_users.permanent_user and not users.is_anonymous)
    or not exists (select 1 from auth.users as users where users.id = v_users.result_transfer_user and not users.is_anonymous)
    or not exists (select 1 from auth.users as users where users.id = v_users.conflict_user and not users.is_anonymous)
    or not exists (select 1 from auth.users as users where users.id = v_users.propagation_user and not users.is_anonymous) then
    raise exception 'Replace placeholders with six distinct disposable anonymous and permanent Auth users';
  end if;
  if exists (
    select 1 from public.challenge_attempts as attempts
    where attempts.user_id in (
      v_users.anonymous_user, v_users.permanent_user, v_users.all_timeout_user,
      v_users.result_transfer_user, v_users.conflict_user, v_users.propagation_user
    )
      and attempts.challenge_date = v_today
  ) or exists (
    select 1 from public.game_results as results
    where results.user_id in (
      v_users.anonymous_user, v_users.permanent_user, v_users.all_timeout_user,
      v_users.result_transfer_user, v_users.conflict_user, v_users.propagation_user
    )
  ) then
    raise exception 'Choose users with no historical results and no attempt today';
  end if;
  if exists (
    select 1 from public.user_statistics as statistics
    where statistics.user_id in (
      v_users.anonymous_user, v_users.permanent_user, v_users.all_timeout_user,
      v_users.result_transfer_user, v_users.conflict_user, v_users.propagation_user
    )
      and (
        statistics.current_streak <> 0
        or statistics.best_streak <> 0
        or statistics.last_completed_date is not null
        or statistics.total_games <> 0
        or statistics.total_points <> 0
        or statistics.best_score <> 0
        or statistics.exact_guesses <> 0
      )
  ) then
    raise exception 'Choose disposable users without historical results or non-empty statistics';
  end if;

  foreach v_signature in array array[
    'public.phase4_create_browser_claim()',
    'public.phase4_rotate_browser_claim(uuid,text,boolean)',
    'public.phase4_revoke_browser_claim(uuid)',
    'public.phase4_authorize_browser_claim_handoff(uuid)',
    'public.phase4_bind_browser_claim(text,text)',
    'public.phase4_prepare_browser_attempt(date,text)',
    'public.phase4_start_timed_daily_attempt(date,text)',
    'public.phase4_get_timed_attempt_progress(date,text)',
    'public.phase4_start_timed_question(date,smallint,text,text)',
    'public.phase4_submit_timed_answer(date,smallint,numeric,text,text)',
    'public.phase4_expire_timed_question(date,smallint,text,text)',
    'public.phase4_submit_timed_daily_result(date,text,text)'
  ] loop
    if to_regprocedure(v_signature) is null then raise exception 'Missing Phase 4 RPC: %', v_signature; end if;
    if has_function_privilege('anon', v_signature, 'EXECUTE') then
      raise exception 'Anonymous execution is unexpectedly granted: %', v_signature;
    end if;
    if not has_function_privilege('authenticated', v_signature, 'EXECUTE') then
      raise exception 'Authenticated execution is missing: %', v_signature;
    end if;
  end loop;

  foreach v_signature in array array[
    'public.get_today_challenge()',
    'public.start_daily_attempt(date)',
    'public.get_daily_attempt_progress(date)',
    'public.submit_daily_answer(date,smallint,numeric,text)',
    'public.submit_daily_result(date,numeric[],text)',
    'public.get_timed_attempt_progress(date)',
    'public.start_timed_daily_attempt(date)',
    'public.start_timed_question(date,smallint,text)',
    'public.submit_timed_answer(date,smallint,numeric,text)',
    'public.expire_timed_question(date,smallint,text)',
    'public.submit_timed_daily_result(date,text)',
    'public._get_timed_question_state(uuid,smallint,boolean)'
  ] loop
    if to_regprocedure(v_signature) is null then raise exception 'Missing protected function: %', v_signature; end if;
    if has_function_privilege('authenticated', v_signature, 'EXECUTE')
      or has_function_privilege('anon', v_signature, 'EXECUTE') then
      raise exception 'Legacy/internal execution is unexpectedly granted: %', v_signature;
    end if;
  end loop;

  if has_table_privilege('authenticated', 'public.questions', 'SELECT')
    or has_table_privilege('authenticated', 'public.challenge_questions', 'SELECT')
    or has_table_privilege('authenticated', 'public.challenge_attempt_questions', 'SELECT')
    or has_table_privilege('authenticated', 'public.daily_browser_attempts', 'SELECT') then
    raise exception 'Authenticated clients can directly read protected gameplay data';
  end if;

  select challenges.id, challenges.is_demo into v_challenge_id, v_is_demo
  from public.daily_challenges as challenges
  where challenges.challenge_date = v_today and challenges.published;
  if v_challenge_id is null then
    raise exception 'Prepare a published challenge first; dated verified questions require category freshness policies';
  end if;
  select count(*) into v_question_count
  from public.challenge_questions as assignments
  where assignments.challenge_id = v_challenge_id
    and assignments.position between 1 and 5;
  if v_question_count <> 5 then raise exception 'Today''s challenge must contain five snapshots'; end if;
  if not v_is_demo and exists (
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
    raise exception 'Published verified snapshots violate source or freshness policy';
  end if;

  perform set_config('request.jwt.claim.role', 'authenticated', true);
  perform set_config('request.jwt.claim.sub', v_users.anonymous_user::text, true);
  select public.phase4_create_browser_claim() into v_claim_payload;
  v_claim_token := v_claim_payload->>'token';
  v_claim_id := (v_claim_payload->>'claim_id')::uuid;
  begin
    perform public.phase4_bind_browser_claim(repeat('0', 64), null);
    raise exception 'test_expected_invalid_claim_rejection';
  exception
    when others then
      get stacked diagnostics v_message = message_text;
      if v_message = 'test_expected_invalid_claim_rejection' then raise; end if;
      if v_message <> 'browser_claim_invalid' then raise; end if;
  end;
  v_old_claim_token := v_claim_token;
  update public.browser_claim_tokens as tokens
  set created_at = clock_timestamp() - interval '31 days',
      expires_at = clock_timestamp() - interval '1 minute'
  where tokens.claim_id = v_claim_id
    and tokens.token_hash = encode(extensions.digest(v_old_claim_token, 'sha256'), 'hex')
    and tokens.revoked_at is null;
  begin
    perform public.phase4_get_timed_attempt_progress(v_today, v_old_claim_token);
    raise exception 'test_expected_expired_claim';
  exception
    when others then
      get stacked diagnostics v_message = message_text;
      if v_message = 'test_expected_expired_claim' then raise; end if;
      if v_message <> 'browser_claim_expired_revoked_or_unbound' then raise; end if;
  end;
  select public.phase4_rotate_browser_claim(v_claim_id, v_old_claim_token, false)
  into v_rotated_claim;
  v_claim_token := v_rotated_claim->>'token';
  if v_claim_token is null or v_claim_token = v_old_claim_token then
    raise exception 'Expired browser claim was not rotated';
  end if;
  begin
    perform public.phase4_get_timed_attempt_progress(v_today, v_old_claim_token);
    raise exception 'test_expected_revoked_claim_rejection';
  exception
    when others then
      get stacked diagnostics v_message = message_text;
      if v_message = 'test_expected_revoked_claim_rejection' then raise; end if;
      if v_message <> 'browser_claim_expired_revoked_or_unbound' then raise; end if;
  end;
  begin
    perform public.phase4_rotate_browser_claim(v_claim_id, v_old_claim_token, true);
    raise exception 'test_expected_revoked_credential_rotation_rejection';
  exception
    when others then
      get stacked diagnostics v_message = message_text;
      if v_message = 'test_expected_revoked_credential_rotation_rejection' then raise; end if;
      if v_message <> 'browser_claim_credential_stale' then raise; end if;
  end;

  perform set_config('request.jwt.claim.sub', v_users.permanent_user::text, true);
  begin
    perform public.phase4_bind_browser_claim(v_claim_token, null);
    raise exception 'test_expected_unauthorized_claim_binding';
  exception
    when others then
      get stacked diagnostics v_message = message_text;
      if v_message = 'test_expected_unauthorized_claim_binding' then raise; end if;
      if v_message <> 'browser_claim_binding_requires_authorized_handoff' then raise; end if;
  end;
  begin
    perform public.phase4_bind_browser_claim(v_claim_token, repeat('0', 64));
    raise exception 'test_expected_invalid_handoff_rejection';
  exception
    when others then
      get stacked diagnostics v_message = message_text;
      if v_message = 'test_expected_invalid_handoff_rejection' then raise; end if;
      if v_message <> 'browser_claim_handoff_invalid_or_expired' then raise; end if;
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
    select 1 from public.browser_claims as claims
    where claims.id = v_claim_id and claims.revoked_at is not null
  ) then
    raise exception 'Unauthorized user revoked another identity browser claim';
  end if;
  perform set_config('request.jwt.claim.sub', v_users.anonymous_user::text, true);

  select started.attempt_token
  into v_attempt_token
  from public.phase4_start_timed_daily_attempt(v_today, v_claim_token) as started;
  select attempts.id, timed_questions.deadline_at
  into v_attempt_id, v_deadline_before
  from public.challenge_attempts as attempts
  join public.challenge_attempt_questions as timed_questions
    on timed_questions.attempt_id = attempts.id
    and timed_questions.question_position = 1
  where attempts.user_id = v_users.anonymous_user
    and attempts.challenge_date = v_today;
  if v_attempt_token is null or v_attempt_id is null then
    raise exception 'Guest attempt was not created';
  end if;
  begin
    perform public.phase4_start_timed_question(v_today, 2::smallint, v_attempt_token, v_claim_token);
    raise exception 'test_expected_sequential_question_rejection';
  exception
    when others then
      get stacked diagnostics v_message = message_text;
      if v_message = 'test_expected_sequential_question_rejection' then raise; end if;
      if v_message <> 'previous_timed_question_must_be_resolved' then raise; end if;
  end;
  select count(*), max(progress.actual_price)
  into v_question_count, v_actual_price
  from public.phase4_get_timed_attempt_progress(v_today, v_claim_token) as progress;
  if v_question_count <> 1 or v_actual_price is not null then
    raise exception 'Initial progress exposed future questions or the active answer price';
  end if;

  select public.phase4_authorize_browser_claim_handoff(v_claim_id) into v_handoff_token;
  perform set_config('request.jwt.claim.sub', v_users.permanent_user::text, true);
  perform public.phase4_bind_browser_claim(v_claim_token, v_handoff_token);
  if public.phase4_prepare_browser_attempt(v_today, v_claim_token) is distinct from true then
    raise exception 'Guest attempt was not prepared for account transfer';
  end if;
  if public.phase4_prepare_browser_attempt(v_today, v_claim_token) is distinct from true then
    raise exception 'Repeated attempt transfer was not idempotent';
  end if;

  if not exists (
    select 1 from public.challenge_attempts as attempts
    where attempts.id = v_attempt_id
      and attempts.user_id = v_users.permanent_user
      and attempts.leaderboard_eligible = false
  ) then
    raise exception 'Guest attempt transfer lost its owner or became leaderboard eligible';
  end if;
  select timed_questions.deadline_at into v_deadline_after
  from public.challenge_attempt_questions as timed_questions
  where timed_questions.attempt_id = v_attempt_id
    and timed_questions.question_position = 1;
  if v_deadline_before is distinct from v_deadline_after then
    raise exception 'Account transfer reset the active question deadline';
  end if;
  select count(*) into v_question_count
  from public.phase4_get_timed_attempt_progress(v_today, v_claim_token);
  if v_question_count <> 1 then raise exception 'Transferred progress was not recoverable'; end if;

  select assignments.actual_price_snapshot into v_actual_price
  from public.challenge_questions as assignments
  where assignments.challenge_id = v_challenge_id
    and assignments.position = 1;
  perform public.phase4_submit_timed_answer(
    v_today, 1::smallint, v_actual_price, v_attempt_token, v_claim_token
  );
  if not exists (
    select 1 from public.daily_browser_attempts as browser_attempts
    where browser_attempts.challenge_id = v_challenge_id
      and browser_attempts.claim_id = v_claim_id
      and browser_attempts.first_reveal_at is not null
  ) then
    raise exception 'First revealed answer was not preserved in the claim mapping';
  end if;
  for v_position in 2..5 loop
    select * into v_question
    from public.phase4_start_timed_question(
      v_today, v_position::smallint, v_attempt_token, v_claim_token
    );
    with adjusted_time as (select clock_timestamp() as now)
    update public.challenge_attempt_questions as timed_questions
    set started_at = adjusted_time.now - interval '21 seconds',
        deadline_at = adjusted_time.now - interval '1 second'
    from adjusted_time
    where timed_questions.attempt_id = v_attempt_id
      and timed_questions.question_position = v_position;
    select * into v_question
    from public.phase4_expire_timed_question(
      v_today, v_position::smallint, v_attempt_token, v_claim_token
    );
    if v_question.outcome <> 'timed_out' or v_question.question_score <> 0 then
      raise exception 'Timeout did not resolve with zero points';
    end if;
  end loop;
  v_completion_started_at := clock_timestamp();
  select * into v_result
  from public.phase4_submit_timed_daily_result(v_today, v_attempt_token, v_claim_token);
  v_completion_finished_at := clock_timestamp();
  if v_result.total_score <> 1000 or v_result.exact_guesses <> 1 or v_result.duplicate then
    raise exception 'Mixed answer and timeout result is invalid';
  end if;
  select results.completed_at into v_completed_at
  from public.game_results as results
  where results.id = v_result.result_id;
  if v_completed_at is null
    or v_completed_at < v_completion_started_at
    or v_completed_at > v_completion_finished_at then
    raise exception 'New result completion timestamp is outside the finalization window';
  end if;
  select * into v_result
  from public.phase4_submit_timed_daily_result(v_today, v_attempt_token, v_claim_token);
  if not v_result.duplicate then raise exception 'Duplicate finalization was not idempotent'; end if;
  select results.completed_at into v_duplicate_completed_at
  from public.game_results as results
  where results.id = v_result.result_id;
  if v_duplicate_completed_at is distinct from v_completed_at then
    raise exception 'Duplicate finalization changed completed_at';
  end if;
  if not exists (
    select 1 from public.user_statistics as statistics
    where statistics.user_id = v_users.permanent_user
      and statistics.total_games = 1
      and statistics.total_points = 1000
      and statistics.exact_guesses = 1
  ) then
    raise exception 'Statistics were duplicated or inconsistent after finalization';
  end if;
  begin
    perform public.phase4_start_timed_daily_attempt(v_today, v_claim_token);
    raise exception 'test_expected_second_attempt_rejection';
  exception
    when others then
      get stacked diagnostics v_message = message_text;
      if v_message = 'test_expected_second_attempt_rejection' then raise; end if;
      if v_message <> 'challenge_attempt_already_submitted' then raise; end if;
  end;

  begin
    update public.challenge_attempts as attempts
    set leaderboard_eligible = true
    where attempts.id = v_attempt_id;
    raise exception 'test_expected_eligibility_immutability';
  exception
    when others then
      get stacked diagnostics v_message = message_text;
      if v_message = 'test_expected_eligibility_immutability' then raise; end if;
      if v_message <> 'attempt_leaderboard_eligibility_is_immutable' then raise; end if;
  end;
  begin
    update public.game_results as results
    set leaderboard_eligible = true
    where results.user_id = v_users.permanent_user
      and results.challenge_id = v_challenge_id;
    raise exception 'test_expected_result_eligibility_immutability';
  exception
    when others then
      get stacked diagnostics v_message = message_text;
      if v_message = 'test_expected_result_eligibility_immutability' then raise; end if;
      if v_message <> 'result_leaderboard_eligibility_is_immutable' then raise; end if;
  end;

  perform set_config('request.jwt.claim.sub', v_users.anonymous_user::text, true);
  begin
    perform public.phase4_prepare_browser_attempt(v_today, v_claim_token);
    raise exception 'test_expected_cross_identity_conflict';
  exception
    when others then
      get stacked diagnostics v_message = message_text;
      if v_message = 'test_expected_cross_identity_conflict' then raise; end if;
      if v_message <> 'daily_attempt_owned_by_another_account' then raise; end if;
  end;

  perform set_config('request.jwt.claim.sub', v_users.conflict_user::text, true);
  select public.phase4_create_browser_claim() into v_claim_payload;
  v_conflict_claim_token := v_claim_payload->>'token';
  v_conflict_claim_id := (v_claim_payload->>'claim_id')::uuid;
  select started.attempt_token
  into v_conflict_attempt_token
  from public.phase4_start_timed_daily_attempt(v_today, v_conflict_claim_token) as started;
  select attempts.id
  into v_conflict_attempt_id
  from public.challenge_attempts as attempts
  where attempts.user_id = v_users.conflict_user
    and attempts.challenge_date = v_today;

  perform set_config('request.jwt.claim.sub', v_users.propagation_user::text, true);
  select public.phase4_create_browser_claim() into v_claim_payload;
  v_propagation_claim_token := v_claim_payload->>'token';
  select started.attempt_token
  into v_propagation_attempt_token
  from public.phase4_start_timed_daily_attempt(v_today, v_propagation_claim_token) as started;
  select attempts.id, timed_questions.deadline_at
  into v_propagation_attempt_id, v_propagation_deadline
  from public.challenge_attempts as attempts
  join public.challenge_attempt_questions as timed_questions
    on timed_questions.attempt_id = attempts.id
    and timed_questions.question_position = 1
  where attempts.user_id = v_users.propagation_user
    and attempts.challenge_date = v_today;
  if v_propagation_attempt_token is null or v_propagation_attempt_id is null then
    raise exception 'Unfinished destination attempt for disqualification propagation was not created';
  end if;

  perform set_config('request.jwt.claim.sub', v_users.all_timeout_user::text, true);
  select public.phase4_create_browser_claim() into v_claim_payload;
  v_timeout_claim_token := v_claim_payload->>'token';
  v_timeout_claim_id := (v_claim_payload->>'claim_id')::uuid;
  select started.attempt_token
  into v_timeout_attempt_token
  from public.phase4_start_timed_daily_attempt(v_today, v_timeout_claim_token) as started;
  select attempts.id
  into v_timeout_attempt_id
  from public.challenge_attempts as attempts
  where attempts.user_id = v_users.all_timeout_user
    and attempts.challenge_date = v_today;
  for v_position in 1..5 loop
    if v_position > 1 then
      perform public.phase4_start_timed_question(
        v_today, v_position::smallint, v_timeout_attempt_token, v_timeout_claim_token
      );
    end if;
    with adjusted_time as (select clock_timestamp() as now)
    update public.challenge_attempt_questions as timed_questions
    set started_at = adjusted_time.now - interval '21 seconds',
        deadline_at = adjusted_time.now - interval '1 second'
    from adjusted_time
    where timed_questions.attempt_id = v_timeout_attempt_id
      and timed_questions.question_position = v_position;
    perform public.phase4_expire_timed_question(
      v_today, v_position::smallint, v_timeout_attempt_token, v_timeout_claim_token
    );
  end loop;
  select browser_attempts.first_reveal_at into v_timeout_first_reveal_at
  from public.daily_browser_attempts as browser_attempts
  where browser_attempts.claim_id = v_timeout_claim_id
    and browser_attempts.challenge_id = v_challenge_id;
  if v_timeout_first_reveal_at is null then
    raise exception 'All-timeout answer reveal timestamp was not recorded';
  end if;
  v_completion_started_at := clock_timestamp();
  select * into v_result
  from public.phase4_submit_timed_daily_result(
    v_today, v_timeout_attempt_token, v_timeout_claim_token
  );
  v_completion_finished_at := clock_timestamp();
  if v_result.total_score <> 0 or v_result.exact_guesses <> 0
    or v_result.average_error_percent is not null then
    raise exception 'All-timeout result should score zero with no answer-error average';
  end if;
  select results.completed_at into v_completed_at
  from public.game_results as results
  where results.id = v_result.result_id;
  if v_completed_at is null
    or v_completed_at < v_completion_started_at
    or v_completed_at > v_completion_finished_at then
    raise exception 'All-timeout completion timestamp is outside the finalization window';
  end if;
  select * into v_result
  from public.phase4_submit_timed_daily_result(
    v_today, v_timeout_attempt_token, v_timeout_claim_token
  );
  if not v_result.duplicate then raise exception 'All-timeout duplicate finalization was not idempotent'; end if;
  select results.completed_at into v_duplicate_completed_at
  from public.game_results as results
  where results.id = v_result.result_id;
  if v_duplicate_completed_at is distinct from v_completed_at then
    raise exception 'All-timeout duplicate finalization changed completed_at';
  end if;
  select results.id into v_result_id
  from public.game_results as results
  where results.user_id = v_users.all_timeout_user
    and results.challenge_id = v_challenge_id;
  if v_result_id is null then raise exception 'All-timeout result was not saved'; end if;

  perform set_config('request.jwt.claim.sub', v_users.conflict_user::text, true);
  for v_position in 1..5 loop
    if v_position > 1 then
      perform public.phase4_start_timed_question(
        v_today, v_position::smallint, v_conflict_attempt_token, v_conflict_claim_token
      );
    end if;
    with adjusted_time as (select clock_timestamp() as now)
    update public.challenge_attempt_questions as timed_questions
    set started_at = adjusted_time.now - interval '21 seconds',
        deadline_at = adjusted_time.now - interval '1 second'
    from adjusted_time
    where timed_questions.attempt_id = v_conflict_attempt_id
      and timed_questions.question_position = v_position;
    perform public.phase4_expire_timed_question(
      v_today, v_position::smallint, v_conflict_attempt_token, v_conflict_claim_token
    );
  end loop;
  select * into v_result
  from public.phase4_submit_timed_daily_result(
    v_today, v_conflict_attempt_token, v_conflict_claim_token
  );
  select results.id, results.completed_at
  into v_conflict_result_id, v_conflict_completed_at
  from public.game_results as results
  where results.user_id = v_users.conflict_user
    and results.challenge_id = v_challenge_id;
  if v_conflict_result_id is null
    or v_conflict_completed_at is null
    or v_conflict_completed_at < v_timeout_first_reveal_at then
    raise exception 'Destination result for the post-reveal conflict was not saved';
  end if;
  select timed_questions.deadline_at
  into v_conflict_deadline
  from public.challenge_attempt_questions as timed_questions
  where timed_questions.attempt_id = v_conflict_attempt_id
    and timed_questions.question_position = 1;

  perform set_config('request.jwt.claim.sub', v_users.all_timeout_user::text, true);
  select public.phase4_authorize_browser_claim_handoff(v_timeout_claim_id)
  into v_handoff_token;
  perform set_config('request.jwt.claim.sub', v_users.result_transfer_user::text, true);
  perform public.phase4_bind_browser_claim(v_timeout_claim_token, v_handoff_token);
  if public.phase4_prepare_browser_attempt(v_today, v_timeout_claim_token) is distinct from true then
    raise exception 'Completed guest result was not transferred';
  end if;
  if public.phase4_prepare_browser_attempt(v_today, v_timeout_claim_token) is distinct from true then
    raise exception 'Repeated completed-result transfer was not idempotent';
  end if;
  if not exists (
    select 1 from public.game_results as results
    where results.id = v_result_id
      and results.user_id = v_users.result_transfer_user
      and results.total_score = 0
      and results.leaderboard_eligible = false
  ) then
    raise exception 'Completed guest result transfer changed or lost its result';
  end if;
  if not exists (
    select 1 from public.user_statistics as statistics
    where statistics.user_id = v_users.result_transfer_user
      and statistics.total_games = 1
      and statistics.total_points = 0
  ) then
    raise exception 'Statistics were not recomputed after result transfer';
  end if;

  select public.phase4_authorize_browser_claim_handoff(v_timeout_claim_id)
  into v_handoff_token;
  perform set_config('request.jwt.claim.sub', v_users.conflict_user::text, true);
  perform public.phase4_bind_browser_claim(v_timeout_claim_token, v_handoff_token);
  if public.phase4_prepare_browser_attempt(v_today, v_timeout_claim_token) is distinct from true then
    raise exception 'Existing destination attempt conflict was not handled';
  end if;
  if not exists (
    select 1 from public.challenge_attempts as attempts
    where attempts.id = v_conflict_attempt_id
      and attempts.user_id = v_users.conflict_user
      and attempts.competitive_disqualified
  ) then
    raise exception 'Previously revealed answers did not disqualify the destination attempt';
  end if;
  if not exists (
    select 1 from public.game_results as results
    where results.id = v_conflict_result_id
      and results.user_id = v_users.conflict_user
      and results.competitive_disqualified
      and results.completed_at = v_conflict_completed_at
  ) then
    raise exception 'Previously revealed answers did not disqualify the post-reveal destination result';
  end if;
  begin
    update public.challenge_attempts as attempts
    set competitive_disqualified = false
    where attempts.id = v_conflict_attempt_id;
    raise exception 'test_expected_disqualification_immutability';
  exception
    when others then
      get stacked diagnostics v_message = message_text;
      if v_message = 'test_expected_disqualification_immutability' then raise; end if;
      if v_message <> 'attempt_competitive_disqualification_is_immutable' then raise; end if;
  end;
  begin
    update public.game_results as results
    set competitive_disqualified = false
    where results.id = v_conflict_result_id;
    raise exception 'test_expected_result_disqualification_immutability';
  exception
    when others then
      get stacked diagnostics v_message = message_text;
      if v_message = 'test_expected_result_disqualification_immutability' then raise; end if;
      if v_message <> 'result_competitive_disqualification_is_immutable' then raise; end if;
  end;
  select timed_questions.deadline_at into v_deadline_after
  from public.challenge_attempt_questions as timed_questions
  where timed_questions.attempt_id = v_conflict_attempt_id
    and timed_questions.question_position = 1;
  if v_deadline_after is distinct from v_conflict_deadline then
    raise exception 'Conflict handling changed the destination deadline';
  end if;

  select public.phase4_authorize_browser_claim_handoff(v_timeout_claim_id)
  into v_handoff_token;
  perform set_config('request.jwt.claim.sub', v_users.propagation_user::text, true);
  perform public.phase4_bind_browser_claim(v_timeout_claim_token, v_handoff_token);
  if public.phase4_prepare_browser_attempt(v_today, v_timeout_claim_token) is distinct from true then
    raise exception 'Unfinished destination attempt conflict was not handled';
  end if;
  if not exists (
    select 1 from public.challenge_attempts as attempts
    where attempts.id = v_propagation_attempt_id
      and attempts.user_id = v_users.propagation_user
      and attempts.submitted_at is null
      and attempts.competitive_disqualified
  ) then
    raise exception 'Previously revealed answers did not disqualify the unfinished destination attempt';
  end if;
  select timed_questions.deadline_at into v_deadline_after
  from public.challenge_attempt_questions as timed_questions
  where timed_questions.attempt_id = v_propagation_attempt_id
    and timed_questions.question_position = 1;
  if v_deadline_after is distinct from v_propagation_deadline then
    raise exception 'Disqualification changed the unfinished destination deadline';
  end if;
  for v_position in 1..5 loop
    if v_position > 1 then
      perform public.phase4_start_timed_question(
        v_today, v_position::smallint, v_propagation_attempt_token, v_timeout_claim_token
      );
    end if;
    with adjusted_time as (select clock_timestamp() as now)
    update public.challenge_attempt_questions as timed_questions
    set started_at = adjusted_time.now - interval '21 seconds',
        deadline_at = adjusted_time.now - interval '1 second'
    from adjusted_time
    where timed_questions.attempt_id = v_propagation_attempt_id
      and timed_questions.question_position = v_position;
    perform public.phase4_expire_timed_question(
      v_today, v_position::smallint, v_propagation_attempt_token, v_timeout_claim_token
    );
  end loop;
  select * into v_result
  from public.phase4_submit_timed_daily_result(
    v_today, v_propagation_attempt_token, v_timeout_claim_token
  );
  if v_result.duplicate or v_result.total_score <> 0 then
    raise exception 'Disqualified unfinished attempt did not finalize as a new all-timeout result';
  end if;
  select results.id into v_propagation_result_id
  from public.game_results as results
  where results.user_id = v_users.propagation_user
    and results.challenge_id = v_challenge_id;
  if not exists (
    select 1 from public.game_results as results
    where results.id = v_propagation_result_id
      and results.leaderboard_eligible
      and results.competitive_disqualified
  ) then
    raise exception 'Disqualified unfinished attempt did not propagate to its new result';
  end if;

  select public.phase4_authorize_browser_claim_handoff(v_timeout_claim_id)
  into v_handoff_token;
  perform set_config('request.jwt.claim.sub', v_users.permanent_user::text, true);
  perform public.phase4_bind_browser_claim(v_timeout_claim_token, v_handoff_token);
  select results.id, results.total_score, results.completed_at,
    results.leaderboard_eligible, results.competitive_disqualified
  into v_preserved_result_id, v_preserved_score, v_preserved_completed_at,
    v_preserved_eligibility, v_preserved_disqualification
  from public.game_results as results
  where results.user_id = v_users.permanent_user
    and results.challenge_id = v_challenge_id;
  if v_preserved_result_id is null then raise exception 'Destination result is missing'; end if;
  if v_preserved_completed_at is null
    or v_preserved_completed_at >= v_timeout_first_reveal_at
    or v_preserved_disqualification then
    raise exception 'Pre-reveal destination result has an invalid timestamp or competitive status';
  end if;
  if public.phase4_prepare_browser_attempt(v_today, v_timeout_claim_token) is distinct from true then
    raise exception 'Existing destination result conflict was not handled';
  end if;
  if not exists (
    select 1 from public.game_results as results
    where results.id = v_preserved_result_id
      and results.user_id = v_users.permanent_user
      and results.total_score = v_preserved_score
      and results.completed_at = v_preserved_completed_at
      and results.leaderboard_eligible = v_preserved_eligibility
      and results.competitive_disqualified = v_preserved_disqualification
  ) then
    raise exception 'Existing destination result was overwritten';
  end if;

  perform public.phase4_revoke_browser_claim(v_timeout_claim_id);
  begin
    perform public.phase4_get_timed_attempt_progress(v_today, v_timeout_claim_token);
    raise exception 'test_expected_revoked_claim_rejection';
  exception
    when others then
      get stacked diagnostics v_message = message_text;
      if v_message = 'test_expected_revoked_claim_rejection' then raise; end if;
      if v_message <> 'browser_claim_expired_revoked_or_unbound' then raise; end if;
  end;

  raise notice 'PASS: Phase 4 credential, timing, transfer, timestamp, disqualification, finalization, statistics, and timeout checks';
end;
$test$;

rollback;
