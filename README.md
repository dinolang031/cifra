# CIFRA

CIFRA is a Croatian daily price-guessing game built with React, TypeScript, Vite and Supabase.

## Development

```bash
npm install
npm run dev
npm run lint
npm test
npm run build
```

The browser app contains no question or correct-price dataset. Guests use Supabase Anonymous Auth and the same Zagreb-dated challenge, timed RPCs, scoring and result storage as registered players. Gameplay requires a connection; local storage is a recovery cache, not an authority for questions, answers, timing or results.

## Supabase setup

1. Copy `.env.example` to `.env.local` and add the browser-safe Project URL and publishable key:

   ```dotenv
   VITE_SUPABASE_URL=https://your-project-ref.supabase.co
   VITE_SUPABASE_PUBLISHABLE_KEY=your-publishable-key
   ```

   Never put a database password, secret API key or `service_role` key in a `VITE_` variable.
2. Enable Anonymous Sign-Ins and Email/Password in Supabase Auth. Configure the Site URL and exact redirect URLs for localhost and deployed origins.
3. Cloudflare Turnstile and additional anonymous-account abuse controls are deferred for the current personal-project scope. This client does not send a CAPTCHA token; do not enable a CAPTCHA-required Supabase Auth policy until the matching client flow exists. Anonymous-account retention remains an operator responsibility; no scheduled cleanup is implemented.
4. On a fresh project, apply migrations in timestamp order: Phase 2, its `20261123131400` RPC hotfix, Phase 1 stability/sequential-result migrations (`20261124100000`, `20261124110000`, `20261124120000`), Phase 3 timed gameplay migrations (`20261125100000`, `20261125110000`), Phase 4 migrations [`20261128100000_phase4_secure_guest_gameplay.sql`](./supabase/migrations/20261128100000_phase4_secure_guest_gameplay.sql) and [`20261128110000_phase4_completion_timestamp_fix.sql`](./supabase/migrations/20261128110000_phase4_completion_timestamp_fix.sql), then Phase 5.11 and Phase 5.12 migrations [`20261201120000_phase5_11_profile_and_storefront_lock.sql`](./supabase/migrations/20261201120000_phase5_11_profile_and_storefront_lock.sql) and [`20261201130000_phase5_12_relax_verified_question_metadata.sql`](./supabase/migrations/20261201130000_phase5_12_relax_verified_question_metadata.sql). For a database that already has Phase 3 but not Phase 4, apply both Phase 4 migrations once, in order, before later migrations. Never modify/re-run an already-applied migration. Migrations are not run by the app or build.

### Phase 4 and Phase 5.12 question source and cutover

Phase 4 replaces the browser bundle's legacy question data with a single server-side daily challenge. The migration defaults `gameplay_settings.question_source_mode` to `demo` for compatibility and creates no category freshness policies. It requires active, unverified demo rows in that mode. For verified mode, questions must be active, non-demo, marked verified, have a nonblank source name, use a supported non-illustrative price type, and have a positive EUR price. Source URLs are optional; any non-NULL URL must be a valid HTTP(S) URL. Verification dates are optional; when present, they must not be in the future, and a positive `max_age_days` policy must exist for that category and the date must be within its freshness window. Undated questions are owner-attested and cannot be freshness-checked. If fewer than five eligible questions exist overall, publication fails with `verified_questions_unavailable`; having fewer than five eligible categories is allowed and remaining slots are filled from other eligible questions. An already-published daily challenge is not replaced when the mode changes; configure verified mode before that date's challenge is first published, or wait for the next daily challenge. A database `verified` flag is metadata, not proof that a price has been independently verified.

The optional URL/date policy takes effect only after the forward-only Phase 5.12 migration is applied; the original Phase 4 selector required both fields. Phase 5.12 replaces only `get_today_challenge()` and does not fabricate metadata, edit questions, reselect an already-published challenge or alter historical results. The new selection policy is used when the next unpublished Europe/Zagreb daily challenge is generated.

The project owner reports that all 220 real question prices have been manually verified; the database count and flags have not been independently queried here. The test project also has 51 reported inactive legacy demos and a manually changed price-type constraint. The Phase 4 migration adds `average` and `advertised-minimum` to the allowed price types. It does not activate, delete or rewrite question rows, nor does it set category freshness periods. The 51 legacy rows should remain archived/inactive while historical `challenge_questions.question_id` references may depend on them.

Schedule the Phase 4 database migration and frontend rollout together at a Europe/Zagreb day boundary. The migration enables timed gameplay and revokes direct execution of legacy and raw timed RPCs; an older frontend will no longer be able to play once the migration commits. A challenge created before the cutover keeps its old snapshots, so avoid a mid-day rollout. The migration does not change completed historical results. New challenge rows snapshot question text, source metadata, verification information, price type and answer price. Legacy nullable snapshots continue to fall back to their referenced question row for historical display.

The forward-only completion timestamp fix uses `clock_timestamp()` as the default for new result rows and captures it explicitly in timed finalization. Historical timestamps and timestamps returned by duplicate finalization requests remain unchanged.

### Guest identity and account transitions

- A persisted anonymous Supabase session gives each guest a server identity. Anonymous users execute the Phase 4 wrappers as the `authenticated` database role; they do not receive direct table access.
- The browser stores a random claim credential (claim ID, bearer token and expiry) in local storage; the database stores only token hashes. Credentials expire after 30 days and rotate within 7 days of expiry. Rotation revokes the old token but keeps the same claim ID and daily reservation. Account changes require a single-use, ten-minute server handoff authorized by the current identity. Credentials can be revoked server-side; logout does not revoke them or clear the daily reservation.
- A recorded reveal timestamp stays with the browser/day reservation even when it is mapped to another account's attempt. If that account has an unfinished attempt, it remains intact and its separate competitive-disqualification flag is set; an already-completed account result is never overwritten. Eligibility remains immutable. Future leaderboard queries must require both `leaderboard_eligible` and `not competitive_disqualified`.
- Clearing site storage, private browsing, a different device, or a separate browser profile can lose or bypass this browser-level link; Anonymous Auth alone cannot prove that two different identities or devices are the same person. A stolen bearer credential or active same-origin script can still replay it until expiry/revocation. This is browser-level friction, not person-level replay prevention.
- Creating an account from a guest session uses Supabase `updateUser` to upgrade the same UID where supported. The existing attempt and active deadline are preserved. Eligibility is fixed when the server creates an attempt, so upgrading after starting remains ineligible for a future leaderboard.
- Logging into an existing account in the same browser transfers an anonymous attempt/result only if that account has no attempt/result for that challenge. An existing account result or attempt is never overwritten; it is selected instead. If a revealed guest price could inform an existing unfinished account attempt, that attempt is preserved but permanently competitively disqualified. A claim held by another permanent account is rejected unless an authorized handoff proves the transition. Signing out does not clear the browser claim.
- Eligibility flags are stored and immutable on attempts/results, but no leaderboard exists yet. The future rule is that only identities already permanent when starting are eligible. Server-side eligibility is not proof against automation or multiple accounts.
- Anonymous accounts persist in Supabase. Configure retention/cleanup deliberately; deleting them can also delete associated progress unless retention is designed to preserve required records.

### Local and manual verification

Run local checks with `npm.cmd run lint`, `npm.cmd test`, `npm.cmd run build`, and `git diff --check`.

### Phase 4 verification status

The project owner reports these `cifra-test` checks passed: all 10 manual browser scenarios; the [`phase4_secure_guest_gameplay.sql`](./supabase/tests/phase4_secure_guest_gameplay.sql) regression; seven database diagnostic checks; and result/statistics and streak consistency checks. The SQL regression uses disposable Auth users and rolls back its writes. These project results are operator-reported, not independently rerun during this source review.

Local validation for this source update: `npm.cmd run lint`, `npm.cmd test` (18/18), `npm.cmd run build`, and `git diff --check`.

**Deferred—not passed:** separate two-session PostgreSQL concurrency testing; Cloudflare Turnstile integration; and advanced anonymous-account abuse prevention. The sequential SQL regression does not prove concurrent behavior. Browser-level claims remain a best-effort same-browser control, not person/device replay prevention. Do not enable CAPTCHA-required Auth until the client sends the provider token.

This source review did not access or modify a Supabase project. No production database changes or deployment were made.

### Hardening rollout for `cifra-test`

1. **Read-only question inventory:** In `cifra-test`, run the query below and review each category's eligible count and overlapping exclusion reasons. Missing URLs and dates are reported but are not blockers. Dated questions without a category policy, future or expired dates, and malformed non-NULL URLs remain ineligible. The query is read-only.

   ```sql
   with question_policy as (
     select questions.*,
       policy.max_age_days,
       challenge_clock.today
     from public.questions as questions
     left join public.question_verification_policy as policy
       on policy.category = questions.category
     cross join (
       select (clock_timestamp() at time zone 'Europe/Zagreb')::date as today
     ) as challenge_clock
   ), classified as (
     select question_policy.*,
       (
         active
         and not is_demo
         and verification_status = 'verified'
         and price_type <> 'illustrative'
         and actual_price > 0
         and currency = 'EUR'
         and nullif(btrim(source_name), '') is not null
         and (
           source_url is null
           or source_url ~ '^https?://[^[:space:]]+$'
         )
         and (
           verification_date is null
           or (
             verification_date <= today
             and max_age_days is not null
             and verification_date >= today - max_age_days
           )
         )
       ) as eligible
     from question_policy
   )
   select
     category,
     count(*) as total_questions,
     count(*) filter (where eligible) as eligible_questions,
     count(*) filter (where not active) as inactive_excluded,
     count(*) filter (where is_demo) as demo_excluded,
     count(*) filter (where verification_status <> 'verified') as not_verified_excluded,
     count(*) filter (where price_type = 'illustrative') as illustrative_excluded,
     count(*) filter (where nullif(btrim(source_name), '') is null) as missing_source_name_excluded,
     count(*) filter (
       where source_url is not null
         and source_url !~ '^https?://[^[:space:]]+$'
     ) as malformed_url_excluded,
     count(*) filter (
       where verification_date is not null
         and max_age_days is null
     ) as dated_without_policy_excluded,
     count(*) filter (
       where verification_date is not null
         and max_age_days is not null
         and verification_date > today
     ) as future_date_excluded,
     count(*) filter (
       where verification_date is not null
         and max_age_days is not null
         and verification_date < today - max_age_days
     ) as expired_date_excluded,
     count(*) filter (where actual_price <= 0) as nonpositive_price_excluded,
     count(*) filter (where currency <> 'EUR') as non_eur_excluded,
     count(*) filter (where source_url is null) as missing_url_allowed,
     count(*) filter (where verification_date is null) as missing_date_allowed
   from classified
   group by category
   order by category;
   ```

   Exclusion-reason counts intentionally overlap: a row may fail multiple eligibility checks. The eligible count applies all checks together.

2. **Auth dashboard:** Enable Anonymous Sign-Ins and Email/Password; confirm Site URL and exact redirect URLs. Keep CAPTCHA disabled until the client submits a Turnstile token. Apply conservative provider-supported rate limits and monitor sign-in failures; an initial operational target is no more than 10 anonymous account creations per IP per hour, then tune against shared-network false positives and real traffic.
3. **Deferred abuse controls:** Cloudflare Turnstile and advanced anonymous-account abuse prevention are not part of this Phase 4 completion. The client does not send a CAPTCHA token; do not require one in Supabase Auth until a matching client flow is implemented and tested. Anonymous-user retention/cleanup remains an operator responsibility.
4. **Migration window:** For `cifra-test`, verify migration history first. Since Phase 4 and Phase 5.11 are already applied, apply only `20261201130000_phase5_12_relax_verified_question_metadata.sql`, once. Do not edit or rerun Phase 2/3/4/5.11 or any already-applied migration. This migration only replaces `get_today_challenge()`; it does not edit questions, published challenges, historical results, grants or frontend gameplay security.
5. **Post-migration read-only checks:** The project owner reports that the database diagnostic checks passed in `cifra-test`. For another environment, verify migration history, mode settings, RPC grants, direct table privileges and legacy/raw RPC revocations independently. Before switching to verified mode, review the diagnostic counts and ensure dated questions have category freshness policies; undated questions remain owner-attested.
6. **SQL regressions:** The project owner reports that `phase4_secure_guest_gameplay.sql` passed in `cifra-test`. After applying Phase 5.12, run [`phase5_12_verified_question_metadata.sql`](./supabase/tests/phase5_12_verified_question_metadata.sql), then [`phase5_12_verified_question_generation_integration.sql`](./supabase/tests/phase5_12_verified_question_generation_integration.sql) in the SQL Editor. The integration script derives a transaction-scoped copy of the deployed selector, changing only its date source to generate on an unused test date; it creates disposable fixtures, verifies NULL metadata snapshots and the insufficient-candidate failure, and ends with `ROLLBACK`. Neither script changes the existing published challenge or commits fixtures. Never run regression scripts against production.
7. **Deferred concurrency testing—not passed:** The sequential regression does not demonstrate concurrent serialization. Additional two-session PostgreSQL testing was deliberately deferred; do not describe concurrency guarantees as empirically verified.
8. **Browser checks:** The project owner reports all 10 manual browser scenarios passed, including refresh/hydration, guest and registered play, account transitions, ownership restrictions, timeout handling and completed results. Browser claims do not guarantee replay prevention across cleared storage, profiles, devices or multiple accounts.
9. **Rollback limits:** A migration failure before commit should roll back transactionally. After commit, do not restore the old frontend or manually delete Phase 4 objects: historical rows, snapshots, claims and grants may already be in use. Prefer a forward corrective migration. Old untimed current-day attempts cannot be retroactively given server deadlines.

Anonymous-account retention should be a separately reviewed policy: retain accounts with historical results unless an approved anonymization design preserves those records. A conservative cleanup candidate is an inactive anonymous account older than 90 days with no result and no active attempt, selected by dry-run report and removed in reviewed batches only. No cleanup job is implemented or should be enabled automatically.

## Deployment

Cloudflare Pages (or another static host): build command `npm run build`, output directory `dist`. Set only `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` for the relevant environment. Do not deploy until the Phase 4 migration, Auth settings, question source configuration and `cifra-test` checks are complete.
