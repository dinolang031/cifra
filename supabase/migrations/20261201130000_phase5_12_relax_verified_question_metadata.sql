-- CIFRA Phase 5.12: allow owner-verified questions without optional source metadata.
-- CREATE OR REPLACE preserves the existing function owner and execution grants.
begin;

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
            and questions.actual_price > 0
            and questions.currency = 'EUR'
            and nullif(btrim(questions.source_name), '') is not null
            and (questions.source_url is null
              or questions.source_url ~ '^https?://[^[:space:]]+$')
            and (
              questions.verification_date is null
              or (
                questions.verification_date <= v_today
                and policy.max_age_days is not null
                and questions.verification_date >= v_today - policy.max_age_days
              )
            ))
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
    left join public.question_verification_policy as policy
      on policy.category = assignments.category_snapshot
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
          and assignments.price_type_snapshot <> 'illustrative'
          and nullif(btrim(assignments.source_name_snapshot), '') is not null
          and (assignments.source_url_snapshot is null
            or assignments.source_url_snapshot ~ '^https?://[^[:space:]]+$')
          and (
            assignments.verification_date_snapshot is null
            or (
              assignments.verification_date_snapshot <= v_today
              and policy.max_age_days is not null
              and assignments.verification_date_snapshot >= v_today - policy.max_age_days
            )
          ))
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

commit;
