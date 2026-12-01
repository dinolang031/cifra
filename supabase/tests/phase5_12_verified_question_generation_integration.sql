-- Rollback-only integration test for actual Phase 5.12 challenge generation.
-- Run only in cifra-test after Phase 5.12 is applied. This creates a
-- transaction-scoped copy of the deployed function body with only its daily
-- date supplied by a test setting, so today's published challenge is untouched.
-- If this script errors before ROLLBACK, issue ROLLBACK in SQL Editor.
begin;

create temporary table phase5_12_auth_users_before on commit drop as
  select users.id, users.is_anonymous, users.created_at, users.updated_at
  from auth.users as users;

create temporary table phase5_12_profiles_before on commit drop as
  select profiles.*
  from public.profiles as profiles;

create temporary table phase5_12_statistics_before on commit drop as
  select statistics.*
  from public.user_statistics as statistics;

create temporary table phase5_12_questions_before on commit drop as
  select questions.*
  from public.questions as questions;

create temporary table phase5_12_policies_before on commit drop as
  select policy.*
  from public.question_verification_policy as policy;

create temporary table phase5_12_settings_before on commit drop as
  select settings.*
  from public.gameplay_settings as settings;

create temporary table phase5_12_challenges_before on commit drop as
  select challenges.*
  from public.daily_challenges as challenges;

create temporary table phase5_12_assignments_before on commit drop as
  select assignments.*
  from public.challenge_questions as assignments;

create temporary table phase5_12_results_before on commit drop as
  select results.*
  from public.game_results as results;

do $test$
declare
  v_actual_today date := (clock_timestamp() at time zone 'Europe/Zagreb')::date;
  v_generation_date date;
  v_shortage_date date;
  v_reference_date date := (clock_timestamp() at time zone 'Europe/Zagreb')::date;
  v_original_source_mode text;
  v_fixture_prefix text := 'phase5_12_' || replace(gen_random_uuid()::text, '-', '');
  v_category_prefix text := 'Phase 5.12 ' || replace(gen_random_uuid()::text, '-', '');
  v_cat_both_missing text;
  v_cat_missing_url text;
  v_cat_missing_date text;
  v_cat_valid_metadata text;
  v_cat_both_missing_second text;
  v_cat_malformed_url text;
  v_cat_expired_date text;
  v_cat_future_date text;
  v_cat_missing_policy text;
  v_id_both_missing text;
  v_id_missing_url text;
  v_id_missing_date text;
  v_id_valid_metadata text;
  v_id_both_missing_second text;
  v_id_malformed_url text;
  v_id_expired_date text;
  v_id_future_date text;
  v_id_missing_policy text;
  v_id_demo text;
  v_id_inactive text;
  v_id_unverified text;
  v_id_illustrative text;
  v_function_definition text;
  v_test_function_definition text;
  v_generated_challenge_id uuid;
  v_generated_date date;
  v_generated_questions text[];
  v_generated_is_demo boolean;
  v_message text;
begin
  if to_regprocedure('public.get_today_challenge()') is null then
    raise exception 'Missing Phase 4/5.12 public.get_today_challenge()';
  end if;
  if to_regprocedure('public.phase5_12_test_get_today_challenge()') is not null then
    raise exception 'Test helper function already exists; stop and inspect before continuing';
  end if;

  select settings.question_source_mode
  into v_original_source_mode
  from public.gameplay_settings as settings
  where settings.singleton
  for update;
  if v_original_source_mode is null then
    raise exception 'gameplay_settings singleton is missing';
  end if;

  v_generation_date := v_actual_today + 365;
  while exists (
    select 1
    from public.daily_challenges as challenges
    where challenges.challenge_date = v_generation_date
  ) loop
    v_generation_date := v_generation_date + 1;
  end loop;
  v_shortage_date := v_generation_date + 1;
  while exists (
    select 1
    from public.daily_challenges as challenges
    where challenges.challenge_date = v_shortage_date
  ) loop
    v_shortage_date := v_shortage_date + 1;
  end loop;

  v_cat_both_missing := v_category_prefix || ' both metadata missing';
  v_cat_missing_url := v_category_prefix || ' missing URL';
  v_cat_missing_date := v_category_prefix || ' missing date';
  v_cat_valid_metadata := v_category_prefix || ' valid metadata';
  v_cat_both_missing_second := v_category_prefix || ' second missing metadata';
  v_cat_malformed_url := v_category_prefix || ' malformed URL';
  v_cat_expired_date := v_category_prefix || ' expired date';
  v_cat_future_date := v_category_prefix || ' future date';
  v_cat_missing_policy := v_category_prefix || ' dated without policy';

  v_id_both_missing := v_fixture_prefix || '_both_missing';
  v_id_missing_url := v_fixture_prefix || '_missing_url';
  v_id_missing_date := v_fixture_prefix || '_missing_date';
  v_id_valid_metadata := v_fixture_prefix || '_valid_metadata';
  v_id_both_missing_second := v_fixture_prefix || '_both_missing_second';
  v_id_malformed_url := v_fixture_prefix || '_malformed_url';
  v_id_expired_date := v_fixture_prefix || '_expired_date';
  v_id_future_date := v_fixture_prefix || '_future_date';
  v_id_missing_policy := v_fixture_prefix || '_dated_no_policy';
  v_id_demo := v_fixture_prefix || '_demo';
  v_id_inactive := v_fixture_prefix || '_inactive';
  v_id_unverified := v_fixture_prefix || '_unverified';
  v_id_illustrative := v_fixture_prefix || '_illustrative';

  if exists (
    select 1
    from public.questions as questions
    where left(questions.id, length(v_fixture_prefix)) = v_fixture_prefix
  ) then
    raise exception 'Generated fixture ID prefix unexpectedly already exists';
  end if;

  -- Temporarily use verified mode; restore the original value before ROLLBACK.
  update public.gameplay_settings as settings
  set question_source_mode = 'verified'
  where settings.singleton;

  insert into public.question_verification_policy (category, max_age_days)
  values
    (v_cat_missing_url, 5000),
    (v_cat_valid_metadata, 5000),
    (v_cat_malformed_url, 5000),
    (v_cat_expired_date, 5000),
    (v_cat_future_date, 5000);

  insert into public.questions (
    id, question, item_name, category, actual_price, currency, unit, location,
    source_name, source_url, verification_date, verification_status, is_demo,
    price_type, active
  ) values
    (v_id_both_missing, 'Disposable Phase 5.12 test question', 'Test item 1',
      v_cat_both_missing, 1.01, 'EUR', 'item', 'test fixture',
      'Owner-verified test fixture', null, null, 'verified', false, 'regular', true),
    (v_id_missing_url, 'Disposable Phase 5.12 test question', 'Test item 2',
      v_cat_missing_url, 2.02, 'EUR', 'item', 'test fixture',
      'Owner-verified test fixture', null, v_reference_date, 'verified', false, 'regular', true),
    (v_id_missing_date, 'Disposable Phase 5.12 test question', 'Test item 3',
      v_cat_missing_date, 3.03, 'EUR', 'item', 'test fixture',
      'Owner-verified test fixture', 'https://example.test/phase5-12-fixture', null,
      'verified', false, 'regular', true),
    (v_id_valid_metadata, 'Disposable Phase 5.12 test question', 'Test item 4',
      v_cat_valid_metadata, 4.04, 'EUR', 'item', 'test fixture',
      'Owner-verified test fixture', 'https://example.test/phase5-12-fixture', v_reference_date,
      'verified', false, 'regular', true),
    (v_id_both_missing_second, 'Disposable Phase 5.12 test question', 'Test item 5',
      v_cat_both_missing_second, 5.05, 'EUR', 'item', 'test fixture',
      'Owner-verified test fixture', null, null, 'verified', false, 'regular', true),
    (v_id_malformed_url, 'Disposable Phase 5.12 test question', 'Test item 6',
      v_cat_malformed_url, 6.06, 'EUR', 'item', 'test fixture',
      'Owner-verified test fixture', 'https://', v_reference_date,
      'verified', false, 'regular', true),
    (v_id_expired_date, 'Disposable Phase 5.12 test question', 'Test item 7',
      v_cat_expired_date, 7.07, 'EUR', 'item', 'test fixture',
      'Owner-verified test fixture', null, v_generation_date - 5001,
      'verified', false, 'regular', true),
    (v_id_future_date, 'Disposable Phase 5.12 test question', 'Test item 8',
      v_cat_future_date, 8.08, 'EUR', 'item', 'test fixture',
      'Owner-verified test fixture', null, v_generation_date + 1,
      'verified', false, 'regular', true),
    (v_id_missing_policy, 'Disposable Phase 5.12 test question', 'Test item 9',
      v_cat_missing_policy, 9.09, 'EUR', 'item', 'test fixture',
      'Owner-verified test fixture', null, v_generation_date,
      'verified', false, 'regular', true),
    (v_id_demo, 'Disposable Phase 5.12 test question', 'Test item 10',
      v_category_prefix || ' demo', 10.10, 'EUR', 'item', 'test fixture',
      'Owner-verified test fixture', null, null, 'verified', true, 'regular', true),
    (v_id_inactive, 'Disposable Phase 5.12 test question', 'Test item 11',
      v_category_prefix || ' inactive', 11.11, 'EUR', 'item', 'test fixture',
      'Owner-verified test fixture', null, null, 'verified', false, 'regular', false),
    (v_id_unverified, 'Disposable Phase 5.12 test question', 'Test item 12',
      v_category_prefix || ' unverified', 12.12, 'EUR', 'item', 'test fixture',
      'Owner-verified test fixture', null, null, 'unverified', false, 'regular', true),
    (v_id_illustrative, 'Disposable Phase 5.12 test question', 'Test item 13',
      v_category_prefix || ' illustrative', 13.13, 'EUR', 'item', 'test fixture',
      'Owner-verified test fixture', null, null, 'verified', false, 'illustrative', true);

  v_function_definition := pg_get_functiondef(
    to_regprocedure('public.get_today_challenge()')
  );
  v_test_function_definition := replace(
    v_function_definition,
    'CREATE OR REPLACE FUNCTION public.get_today_challenge()',
    'CREATE FUNCTION public.phase5_12_test_get_today_challenge()'
  );
  if v_test_function_definition = v_function_definition then
    raise exception 'Could not derive the transaction-scoped selector test function';
  end if;
  v_function_definition := v_test_function_definition;
  v_test_function_definition := replace(
    v_function_definition,
    'v_today date := (clock_timestamp() at time zone ''Europe/Zagreb'')::date;',
    'v_today date := current_setting(''cifra.phase5_12_test_date'')::date;'
  );
  if v_test_function_definition = v_function_definition then
    raise exception 'Could not parameterize the test function date';
  end if;
  v_function_definition := v_test_function_definition;
  v_test_function_definition := replace(
    v_function_definition,
    'where questions.active',
    'where questions.active
        and questions.id = any(string_to_array(current_setting(''cifra.phase5_12_fixture_ids''), '',''))'
  );
  if v_test_function_definition = v_function_definition then
    raise exception 'Could not isolate the test function candidate pool';
  end if;
  execute v_test_function_definition;
  execute 'revoke all on function public.phase5_12_test_get_today_challenge() from public, anon, authenticated';

  perform set_config('request.jwt.claim.role', 'authenticated', true);
  perform set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000001', true);
  perform set_config('cifra.phase5_12_test_date', v_generation_date::text, true);
  perform set_config(
    'cifra.phase5_12_fixture_ids',
    array_to_string(array[
      v_id_both_missing, v_id_missing_url, v_id_missing_date, v_id_valid_metadata,
      v_id_both_missing_second, v_id_malformed_url, v_id_expired_date, v_id_future_date,
      v_id_missing_policy, v_id_demo, v_id_inactive, v_id_unverified, v_id_illustrative
    ], ','),
    true
  );

  select challenge.challenge_id, challenge.challenge_date,
    challenge.question_ids, challenge.is_demo
  into v_generated_challenge_id, v_generated_date,
    v_generated_questions, v_generated_is_demo
  from public.phase5_12_test_get_today_challenge() as challenge;

  if v_generated_challenge_id is null
    or v_generated_date is distinct from v_generation_date
    or v_generated_is_demo is distinct from false
    or cardinality(v_generated_questions) <> 5
    or not (v_generated_questions @> array[
      v_id_both_missing, v_id_missing_url, v_id_missing_date,
      v_id_valid_metadata, v_id_both_missing_second
    ])
    or not (array[
      v_id_both_missing, v_id_missing_url, v_id_missing_date,
      v_id_valid_metadata, v_id_both_missing_second
    ] @> v_generated_questions) then
    raise exception 'Actual selector generation did not publish exactly the five intended metadata fixtures';
  end if;
  if not exists (
    select 1
    from public.daily_challenges as challenges
    where challenges.id = v_generated_challenge_id
      and challenges.challenge_date = v_generation_date
      and challenges.published
      and not challenges.is_demo
  ) then
    raise exception 'Actual selector did not publish the verified-mode test challenge';
  end if;

  if not exists (
    select 1 from public.challenge_questions as assignments
    where assignments.challenge_id = v_generated_challenge_id
      and assignments.question_id = v_id_both_missing
      and assignments.source_url_snapshot is null
      and assignments.verification_date_snapshot is null
  ) or not exists (
    select 1 from public.challenge_questions as assignments
    where assignments.challenge_id = v_generated_challenge_id
      and assignments.question_id = v_id_missing_url
      and assignments.source_url_snapshot is null
      and assignments.verification_date_snapshot = v_reference_date
  ) or not exists (
    select 1 from public.challenge_questions as assignments
    where assignments.challenge_id = v_generated_challenge_id
      and assignments.question_id = v_id_missing_date
      and assignments.source_url_snapshot = 'https://example.test/phase5-12-fixture'
      and assignments.verification_date_snapshot is null
  ) or not exists (
    select 1 from public.challenge_questions as assignments
    where assignments.challenge_id = v_generated_challenge_id
      and assignments.question_id = v_id_valid_metadata
      and assignments.source_url_snapshot = 'https://example.test/phase5-12-fixture'
      and assignments.verification_date_snapshot = v_reference_date
  ) then
    raise exception 'Generated question snapshots did not preserve the source metadata values exactly';
  end if;
  if exists (
    select 1
    from public.challenge_questions as assignments
    where assignments.challenge_id = v_generated_challenge_id
      and assignments.question_id in (
        v_id_malformed_url, v_id_expired_date, v_id_future_date, v_id_missing_policy,
        v_id_demo, v_id_inactive, v_id_unverified, v_id_illustrative
      )
  ) then
    raise exception 'The generated challenge included an ineligible fixture';
  end if;
  raise notice 'PASS: actual Phase 5.12 selector generated and published five disposable questions, including NULL URL/date combinations';
  raise notice 'PASS: generated snapshots preserve NULLs exactly and exclude malformed, stale, future, no-policy, demo, inactive, unverified and illustrative fixtures';

  perform set_config(
    'cifra.phase5_12_fixture_ids',
    array_to_string(array[
      v_id_both_missing, v_id_missing_date, v_id_both_missing_second
    ], ','),
    true
  );
  perform set_config('cifra.phase5_12_test_date', v_shortage_date::text, true);
  begin
    perform 1 from public.phase5_12_test_get_today_challenge();
    raise exception 'test_expected_insufficient_questions_rejection';
  exception
    when others then
      get stacked diagnostics v_message = message_text;
      if v_message = 'test_expected_insufficient_questions_rejection' then
        raise;
      end if;
      if v_message <> 'verified_questions_unavailable' then
        raise;
      end if;
  end;
  if exists (
    select 1 from public.daily_challenges as challenges
    where challenges.challenge_date = v_shortage_date
  ) then
    raise exception 'Failed generation left a partial challenge behind';
  end if;
  raise notice 'PASS: actual selector rejects an insufficient eligible pool and leaves no partial challenge';

  -- Restore the captured configuration before checking pre-existing state.
  update public.gameplay_settings as settings
  set question_source_mode = v_original_source_mode
  where settings.singleton;

  if exists (
    select * from pg_temp.phase5_12_auth_users_before
    except
    select users.id, users.is_anonymous, users.created_at, users.updated_at
    from auth.users as users
  ) or exists (
    select users.id, users.is_anonymous, users.created_at, users.updated_at
    from auth.users as users
    except
    select * from pg_temp.phase5_12_auth_users_before
  ) or exists (
    select * from pg_temp.phase5_12_profiles_before
    except
    select profiles.* from public.profiles as profiles
  ) or exists (
    select profiles.* from public.profiles as profiles
    except
    select * from pg_temp.phase5_12_profiles_before
  ) or exists (
    select * from pg_temp.phase5_12_statistics_before
    except
    select statistics.* from public.user_statistics as statistics
  ) or exists (
    select statistics.* from public.user_statistics as statistics
    except
    select * from pg_temp.phase5_12_statistics_before
  ) then
    raise exception 'Generation changed existing accounts, profiles or statistics';
  end if;

  if exists (
    select * from pg_temp.phase5_12_questions_before
    except
    select questions.*
    from public.questions as questions
    where questions.id in (select before_rows.id from pg_temp.phase5_12_questions_before as before_rows)
  ) or exists (
    select questions.*
    from public.questions as questions
    where questions.id in (select before_rows.id from pg_temp.phase5_12_questions_before as before_rows)
    except
    select * from pg_temp.phase5_12_questions_before
  ) or exists (
    select * from pg_temp.phase5_12_policies_before
    except
    select policy.*
    from public.question_verification_policy as policy
    where policy.category in (
      select before_rows.category from pg_temp.phase5_12_policies_before as before_rows
    )
  ) or exists (
    select policy.*
    from public.question_verification_policy as policy
    where policy.category in (
      select before_rows.category from pg_temp.phase5_12_policies_before as before_rows
    )
    except
    select * from pg_temp.phase5_12_policies_before
  ) then
    raise exception 'Generation changed existing questions or verification policies';
  end if;

  if exists (
    select * from pg_temp.phase5_12_settings_before
    except
    select settings.* from public.gameplay_settings as settings
  ) or exists (
    select settings.* from public.gameplay_settings as settings
    except
    select * from pg_temp.phase5_12_settings_before
  ) or exists (
    select * from pg_temp.phase5_12_challenges_before
    except
    select challenges.*
    from public.daily_challenges as challenges
    where challenges.id in (
      select before_rows.id from pg_temp.phase5_12_challenges_before as before_rows
    )
  ) or exists (
    select challenges.*
    from public.daily_challenges as challenges
    where challenges.id in (
      select before_rows.id from pg_temp.phase5_12_challenges_before as before_rows
    )
    except
    select * from pg_temp.phase5_12_challenges_before
  ) or exists (
    select * from pg_temp.phase5_12_assignments_before
    except
    select assignments.*
    from public.challenge_questions as assignments
    where assignments.challenge_id in (
      select before_rows.challenge_id
      from pg_temp.phase5_12_assignments_before as before_rows
    )
  ) or exists (
    select assignments.*
    from public.challenge_questions as assignments
    where assignments.challenge_id in (
      select before_rows.challenge_id
      from pg_temp.phase5_12_assignments_before as before_rows
    )
    except
    select * from pg_temp.phase5_12_assignments_before
  ) or exists (
    select * from pg_temp.phase5_12_results_before
    except
    select results.* from public.game_results as results
  ) or exists (
    select results.* from public.game_results as results
    except
    select * from pg_temp.phase5_12_results_before
  ) then
    raise exception 'Generation changed existing settings, challenges, assignments or results';
  end if;
  raise notice 'PASS: existing accounts, profiles, statistics, questions, policies, settings, challenges and results are unchanged';
end;
$test$;

drop function public.phase5_12_test_get_today_challenge();
rollback;
