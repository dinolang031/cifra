begin;

alter table public.game_results
  alter column completed_at set default clock_timestamp();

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
  v_result record;
  v_completed_at timestamptz;
  v_updated_rows integer;
begin
  v_attempt_id := public.phase4_assert_browser_attempt(p_challenge_date, p_claim_token);
  select * into v_result
  from public.submit_timed_daily_result(p_challenge_date, p_attempt_token);
  if not found then
    raise exception 'timed_result_finalization_returned_no_result';
  end if;

  if not v_result.duplicate then
    v_completed_at := clock_timestamp();
    update public.game_results as results
    set completed_at = v_completed_at
    where results.id = v_result.result_id
      and results.user_id = auth.uid()
      and exists (
        select 1
        from public.challenge_attempts as attempts
        where attempts.id = v_attempt_id
          and attempts.user_id = results.user_id
          and attempts.challenge_id = results.challenge_id
      );
    get diagnostics v_updated_rows = row_count;
    if v_updated_rows <> 1 then
      raise exception 'timed_result_completion_timestamp_update_failed';
    end if;
  end if;

  perform public.phase4_record_browser_reveal(
    p_challenge_date, p_claim_token, v_attempt_id
  );
  return query select
    v_result.result_id,
    v_result.total_score,
    v_result.question_scores,
    v_result.guesses,
    v_result.exact_guesses,
    v_result.average_error_percent,
    v_result.current_streak,
    v_result.best_streak,
    v_result.duplicate;
end;
$$;

commit;
