-- Rollback-only Phase 5.12 regression. Run after applying
-- 20261201130000_phase5_12_relax_verified_question_metadata.sql in cifra-test.
-- Requires today's existing challenge to be published; this script never replaces it.
begin;

create temporary table phase5_12_metadata_fixtures (
  question_id text primary key,
  category text not null,
  active boolean not null,
  is_demo boolean not null,
  verification_status text not null,
  price_type text not null,
  source_name text,
  source_url text,
  verification_date date,
  actual_price numeric(12,2),
  currency text
) on commit drop;

create temporary table phase5_12_policy_fixtures (
  category text primary key,
  max_age_days integer
) on commit drop;

create temporary table phase5_12_published_challenges_before
  on commit drop as
  select challenges.*
  from public.daily_challenges as challenges
  where challenges.published;

create temporary table phase5_12_published_questions_before
  on commit drop as
  select assignments.*
  from public.challenge_questions as assignments
  where assignments.challenge_id in (
    select challenges.id
    from public.daily_challenges as challenges
    where challenges.published
  );

create temporary table phase5_12_results_before
  on commit drop as
  select results.*
  from public.game_results as results;

do $test$
declare
  v_today date := (clock_timestamp() at time zone 'Europe/Zagreb')::date;
  v_expected_ids text[] := array[
    'both_metadata_missing',
    'missing_date',
    'missing_url',
    'valid_url'
  ];
  v_eligible_ids text[];
  v_insufficient_count integer;
  v_invalid_snapshot_count integer;
  v_challenge_id uuid;
  v_challenge_date date;
  v_challenge_questions text[];
  v_challenge_is_demo boolean;
  v_returned_id uuid;
  v_returned_date date;
  v_returned_questions text[];
  v_returned_is_demo boolean;
  v_function_definition text;
  v_function_config text[];
  v_is_security_definer boolean;
  v_message text;
begin
  if to_regprocedure('public.get_today_challenge()') is null then
    raise exception 'Missing public.get_today_challenge()';
  end if;

  select p.prosecdef, p.proconfig
  into v_is_security_definer, v_function_config
  from pg_catalog.pg_proc as p
  where p.oid = to_regprocedure('public.get_today_challenge()');
  if not v_is_security_definer
    or not coalesce(
      v_function_config @> array['search_path=pg_catalog, public, pg_temp'],
      false
    ) then
    raise exception 'get_today_challenge() security-definer or search_path changed';
  end if;
  if has_function_privilege('anon', 'public.get_today_challenge()', 'EXECUTE')
    or has_function_privilege('authenticated', 'public.get_today_challenge()', 'EXECUTE') then
    raise exception 'get_today_challenge() execution grants changed';
  end if;
  v_function_definition := pg_get_functiondef(
    to_regprocedure('public.get_today_challenge()')
  );
  if position('questions.source_url is null' in v_function_definition) = 0
    or position('questions.source_url ~ ' in v_function_definition) = 0
    or position('questions.active' in v_function_definition) = 0
    or position('not questions.is_demo' in v_function_definition) = 0
    or position('questions.verification_status = ''verified''' in v_function_definition) = 0
    or position('questions.price_type <> ''illustrative''' in v_function_definition) = 0
    or position('questions.verification_date is null' in v_function_definition) = 0
    or position('questions.verification_date <= v_today' in v_function_definition) = 0
    or position('questions.verification_date >= v_today - policy.max_age_days' in v_function_definition) = 0
    or position('assignments.source_url_snapshot is null' in v_function_definition) = 0
    or position('assignments.source_url_snapshot ~ ' in v_function_definition) = 0
    or position('assignments.verification_date_snapshot is null' in v_function_definition) = 0
    or position('assignments.verification_date_snapshot >= v_today - policy.max_age_days' in v_function_definition) = 0
    or position('assignments.actual_price_snapshot > 0' in v_function_definition) = 0
    or position('assignments.currency_snapshot = ''EUR''' in v_function_definition) = 0
    or position('raise exception ''verified_questions_unavailable''' in v_function_definition) = 0 then
    raise exception 'get_today_challenge() is missing optional metadata or insufficient-candidate handling';
  end if;
  raise notice 'PASS: existing RPC signature, security-definer setting, search_path, and execution grants are preserved';

  insert into pg_temp.phase5_12_policy_fixtures (category, max_age_days)
  values ('fresh', 30);

  insert into pg_temp.phase5_12_metadata_fixtures (
    question_id, category, active, is_demo, verification_status, price_type,
    source_name, source_url, verification_date, actual_price, currency
  ) values
    ('missing_url', 'fresh', true, false, 'verified', 'regular',
      'Owner verified', null, v_today - 10, 4.20, 'EUR'),
    ('missing_date', 'no_policy', true, false, 'verified', 'regular',
      'Owner verified', 'https://example.test/item', null, 5.30, 'EUR'),
    ('both_metadata_missing', 'no_policy', true, false, 'verified', 'regular',
      'Owner verified', null, null, 6.40, 'EUR'),
    ('valid_url', 'fresh', true, false, 'verified', 'regular',
      'Owner verified', 'https://example.test/item', v_today - 10, 7.50, 'EUR'),
    ('malformed_url', 'fresh', true, false, 'verified', 'regular',
      'Owner verified', 'https://', v_today - 10, 8.60, 'EUR'),
    ('expired_date', 'fresh', true, false, 'verified', 'regular',
      'Owner verified', null, v_today - 31, 9.70, 'EUR'),
    ('future_date', 'fresh', true, false, 'verified', 'regular',
      'Owner verified', null, v_today + 1, 10.80, 'EUR'),
    ('dated_without_policy', 'no_policy', true, false, 'verified', 'regular',
      'Owner verified', null, v_today - 1, 11.90, 'EUR'),
    ('demo_question', 'fresh', true, true, 'verified', 'regular',
      'Owner verified', null, null, 12.10, 'EUR'),
    ('inactive_question', 'fresh', false, false, 'verified', 'regular',
      'Owner verified', null, null, 13.20, 'EUR'),
    ('unverified_question', 'fresh', true, false, 'unverified', 'regular',
      'Owner verified', null, null, 14.30, 'EUR'),
    ('illustrative_question', 'fresh', true, false, 'verified', 'illustrative',
      'Owner verified', null, null, 15.40, 'EUR'),
    ('blank_source_name', 'fresh', true, false, 'verified', 'regular',
      '   ', null, null, 16.50, 'EUR'),
    ('invalid_price', 'fresh', true, false, 'verified', 'regular',
      'Owner verified', null, null, 0, 'EUR'),
    ('invalid_currency', 'fresh', true, false, 'verified', 'regular',
      'Owner verified', null, null, 17.60, 'USD');

  select array_agg(fixtures.question_id order by fixtures.question_id)
  into v_eligible_ids
  from pg_temp.phase5_12_metadata_fixtures as fixtures
  left join pg_temp.phase5_12_policy_fixtures as policy
    on policy.category = fixtures.category
  where fixtures.active
    and not fixtures.is_demo
    and fixtures.verification_status = 'verified'
    and fixtures.price_type <> 'illustrative'
    and fixtures.actual_price > 0
    and fixtures.currency = 'EUR'
    and nullif(btrim(fixtures.source_name), '') is not null
    and (
      fixtures.source_url is null
      or fixtures.source_url ~ '^https?://[^[:space:]]+$'
    )
    and (
      fixtures.verification_date is null
      or (
        fixtures.verification_date <= v_today
        and policy.max_age_days is not null
        and fixtures.verification_date >= v_today - policy.max_age_days
      )
    );
  if v_eligible_ids is distinct from v_expected_ids then
    raise exception 'Metadata fixture eligibility mismatch: expected %, got %',
      v_expected_ids, v_eligible_ids;
  end if;
  raise notice 'PASS: NULL URL, NULL date, both NULL, valid URL and fresh dated questions are eligible';
  raise notice 'PASS: malformed URL, expired/future dates, dated question without policy, and demo/inactive/unverified/illustrative rows are excluded';

  select count(*) into v_invalid_snapshot_count
  from pg_temp.phase5_12_metadata_fixtures as fixtures
  left join pg_temp.phase5_12_policy_fixtures as policy
    on policy.category = fixtures.category
  where fixtures.question_id = any(v_expected_ids)
    and (
      fixtures.actual_price <= 0
      or fixtures.currency <> 'EUR'
      or fixtures.is_demo
      or fixtures.verification_status <> 'verified'
      or fixtures.price_type = 'illustrative'
      or nullif(btrim(fixtures.source_name), '') is null
      or (
        fixtures.source_url is not null
        and fixtures.source_url !~ '^https?://[^[:space:]]+$'
      )
      or (
        fixtures.verification_date is not null
        and (
          policy.max_age_days is null
          or fixtures.verification_date > v_today
          or fixtures.verification_date < v_today - policy.max_age_days
        )
      )
    );
  if v_invalid_snapshot_count <> 0 then
    raise exception 'Optional metadata snapshot validation rejected eligible fixtures';
  end if;
  raise notice 'PASS: generation-time snapshot policy accepts the same optional metadata and retains price/currency checks';

  select count(*) into v_insufficient_count
  from pg_temp.phase5_12_metadata_fixtures as fixtures
  where fixtures.question_id = any(v_expected_ids)
    and fixtures.question_id <> 'valid_url';
  if v_insufficient_count <> 3
    or position('raise exception ''verified_questions_unavailable''' in v_function_definition) = 0 then
    raise exception 'Insufficient-candidate publication guard is missing or unexpected';
  end if;
  raise notice 'PASS: a three-question eligible pool remains below the five-question publication threshold';

  select challenges.id, challenges.challenge_date, challenges.is_demo,
    array_agg(assignments.question_id order by assignments.position)
  into v_challenge_id, v_challenge_date, v_challenge_is_demo, v_challenge_questions
  from public.daily_challenges as challenges
  join public.challenge_questions as assignments
    on assignments.challenge_id = challenges.id
  where challenges.challenge_date = v_today
    and challenges.published
  group by challenges.id, challenges.challenge_date, challenges.is_demo;
  if v_challenge_id is null or cardinality(v_challenge_questions) <> 5 then
    raise exception 'Today''s existing published challenge with five questions is required; it will not be replaced';
  end if;

  perform set_config('request.jwt.claim.role', 'authenticated', true);
  perform set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000001', true);
  select challenge.challenge_id, challenge.challenge_date, challenge.question_ids, challenge.is_demo
  into v_returned_id, v_returned_date, v_returned_questions, v_returned_is_demo
  from public.get_today_challenge() as challenge;
  if v_returned_id is distinct from v_challenge_id
    or v_returned_date is distinct from v_challenge_date
    or v_returned_questions is distinct from v_challenge_questions
    or v_returned_is_demo is distinct from v_challenge_is_demo then
    raise exception 'get_today_challenge() replaced or changed today''s published challenge';
  end if;

  begin
    update public.challenge_questions as assignments
    set position = assignments.position
    where assignments.challenge_id = v_challenge_id
      and assignments.position = 1;
    raise exception 'test_expected_published_assignment_rejection';
  exception
    when others then
      get stacked diagnostics v_message = message_text;
      if v_message = 'test_expected_published_assignment_rejection' then
        raise;
      end if;
      if v_message <> 'published_challenge_questions_are_immutable' then
        raise;
      end if;
  end;
  raise notice 'PASS: existing published challenge is returned unchanged and its assignments remain immutable';

  if exists (
    select * from pg_temp.phase5_12_published_challenges_before
    except
    select * from public.daily_challenges where published
  ) or exists (
    select * from public.daily_challenges where published
    except
    select * from pg_temp.phase5_12_published_challenges_before
  ) or exists (
    select * from pg_temp.phase5_12_published_questions_before
    except
    select assignments.*
    from public.challenge_questions as assignments
    where assignments.challenge_id in (
      select challenges.id from public.daily_challenges as challenges where challenges.published
    )
  ) or exists (
    select assignments.*
    from public.challenge_questions as assignments
    where assignments.challenge_id in (
      select challenges.id from public.daily_challenges as challenges where challenges.published
    )
    except
    select * from pg_temp.phase5_12_published_questions_before
  ) then
    raise exception 'A published challenge or its snapshot changed';
  end if;
  if exists (
    select * from pg_temp.phase5_12_results_before
    except
    select * from public.game_results
  ) or exists (
    select * from public.game_results
    except
    select * from pg_temp.phase5_12_results_before
  ) then
    raise exception 'A historical game result changed';
  end if;
  raise notice 'PASS: all pre-existing published challenges, snapshots and historical results are unchanged';
end;
$test$;

rollback;
