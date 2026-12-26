# Jona Ferreira — direct to fan

React + TypeScript + Vite, one shared native audio engine, typed local content, and a Supabase Edge Function backend for Phase 1 fan capture and commerce.

The artist site is live at [jonaferreira.com](https://jonaferreira.com). Sprint 2G brings all 13 catalog releases into the shared WAV download flow. Standalone tips remain disabled. Local launch/evidence reports under `docs/` are intentionally ignored by Git and may be absent from a fresh clone; the production reproduction notes below are tracked.

```sh
nvm install
nvm use
npm ci
cp .env.example .env.local
npm run dev
```

Use the Node version in `.nvmrc`; system Node 22.9 does not support the installed test dependency chain. Frontend env values are public. Server keys belong only in Supabase function secrets.

```sh
npm run typecheck
npm run lint
npm run build
npm test
npm run test:db
# Deno 2.9.6:
npm run test:edge
npx playwright install chromium
npm run test:e2e
npm run test:payments
```

- [Architecture](docs/architecture/PHASE_1_ARCHITECTURE.md)
- [Developer/content/operator guide](docs/PHASE_1_DEVELOPER_GUIDE.md)
- [Fan walkthrough](docs/PHASE_1_FAN_WALKTHROUGH.md)
- [Implementation report and acceptance status](docs/PHASE_1_IMPLEMENTATION_REPORT.md)
- [Provider validation checklist](docs/qa/PROVIDER_ACCEPTANCE.md)
- [Security/privacy and retention](docs/qa/SECURITY_AND_PRIVACY.md)
- [Controlled payment testing](#payment-environment-isolation)
- [Email safety fixes and controlled-test approval](docs/integrations/EMAIL_SAFETY_HANDOFF.md)
- [Media, source masters and locale maintenance](docs/development/MEDIA_AND_LOCALE.md)

The private bucket contains the free reward and Acción paid pack. All public paid catalog items remain coming soon; the local operator runner deliberately enables only controlled sandbox testing. Do not sell public preview art as an exclusive. Camera/portrait masters stay in ignored `source-media/`; optimized runtime media is tracked. Private reward/paid files are absent from `public/`.

Use the supported Node runtime in `.nvmrc`. `test:db` needs working PostgreSQL binaries for its isolated concurrency suite; set `PHASE1_POSTGRES_BIN=/path/to/postgresql-17/bin` if the default installation is broken. Tests use local/mock boundaries and do not authorize new provider payments or email.

## Payment environment isolation

| Surface | Required pairing | Evidence before use |
| --- | --- | --- |
| Local and CI mocks | Loopback Vite and loopback Supabase on port 54321. No live credentials, advertising or sends | Payment Playwright mocks and network-disabled Edge tests |
| Operator sandbox | Dedicated local database, private fixture and pinned test merchant. Local Stripe listener only | Confirm no destination points to production in Stripe sandbox Workbench. Verify listener and application use the same sandbox |
| Vercel Preview | No payment API, including status, downloads and recovery, even when frontend flags are true | Verify a preview cannot POST to production and that the Edge handler denies its Origin |
| Production | Canonical site, VITE_VERCEL_ENV=production, expected Supabase URL, project-bound DENO_DEPLOYMENT_ID, live merchant and matching Stripe key | Verify platform-supplied metadata, exact PUBLIC_SITE_URL origin with no trailing slash, ALLOWED_ORIGINS, restricted key account and webhook pairing with gates closed. Never set a synthetic deployment ID |

The public target list is in supabase/shared/payment-targets.json. Merchant identifiers are pinned server-side. Browser checks and Origin limit accidental routing. They are not credentials. Keep live keys exclusively in production. See [Supabase runtime variables](https://supabase.com/docs/guides/functions/secrets), [Stripe key separation](https://docs.stripe.com/keys) and [signed webhook delivery](https://docs.stripe.com/webhooks).

A completed purchase remains accessible without new-sale flags or a working Stripe API key. The issuing project, mode, merchant, signing key and matching Session must remain in scope. Null-provenance sandbox rows remain intact for manual reconciliation. Do not promote them to live purchases, rewrite history or automatically replay events. For a reported legacy purchase, verify ownership and compare the original Session, merchant, mode and ledger before authorizing any remediation.

After approval, set the ignored local VITE_SUPABASE_URL and publishable key to the disposable stack. Use only local server credentials and fresh ACCESS_TOKEN_SECRET, RATE_LIMIT_SALT and PRIVATE_FILE_PATHS. Pair STRIPE_SECRET_KEY with the sandbox and STRIPE_WEBHOOK_SECRET with the local listener forwarding to `http://127.0.0.1:54324/functions/v1/stripe-webhook`. This supersedes earlier hosted webhook instructions. The operator runner (`npm run dev:payments`) refuses hosted projects and CI before contacting Stripe. Keep its one-hour operator link private. Do not deploy the adapter.

### Increment 1 release gates

- Automated locally with mocked provider responses: reject wrong mode, merchant, project, deployment or browser origin, unbound attempts, mismatched Session, forged signature and wrong-mode webhook. Verify idempotent retry, gated resume, recovery query constraints, refund lookup and private signing after closure. SQL regressions use disposable databases.
- Before any provider test, accept this increment and provision a disposable local Supabase stack from the reviewed migrations with fresh local signing, rate-limit and database credentials. Keep this configuration separate from ordinary development. Use only an approved private fixture and disposable identity. No hosted sandbox project is currently allowlisted.
- Manually verify the real PostgREST relationship and filters against matching, wrong-mode, refunded and unbound purchases. Check only the intended fan receives eligible links, and no test purchase enters live Studio totals or ad destinations. Do not invoke production workers.
- Before any public activation, independently clear merchant verification, payout destination, support inbox, policies, tax markets, rights, approved pricing and assets. Require separate authorization for deployment, sends, live canary, refund and public admission. No controlled live admission exists in this increment.
- On mismatch keep both server and frontend gates closed. Preserve webhook and recovery readers, signing keys, jobs and ledger. Reconcile outstanding Sessions and late refunds with Stripe. Roll back only to a reviewed compatible revision after approval. Never point production at the sandbox.

### Music discovery and checkout · Sprint 2F

Swipe or drag the artwork horizontally to select a release. Vertical gestures scroll the page. The side covers, arrows and title strip select without changing playback. The center cover opens the same route as the release link, including its existing consent-aware page view.

On both purchase surfaces a valid submission reserves a tab before requesting Checkout. The tab loses its opener before navigation. Only a validated Stripe Checkout URL replaces the loading page. If the tab is unavailable, the fallback link reuses the same session. The artist tab never certifies payment. Confirmation and cancellation stay on the existing return routes. The server records `checkout_started` by event ID. Opening the tab and following the fallback must not create extra events.

Run `npm test -- ReleaseSupport analytics.test AudioProvider` and `npm run test:e2e -- tests/music-discovery.spec.ts`. The default local demo below simulates payment in place. For browser handoff checks, intercept both the checkout API and Stripe destination in an isolated local commerce-checkout run with dummy loopback settings. Check opener isolation, retry identity, playback and blocked-tab recovery without real payments.

### Release commerce review

Run `npm run dev` and open the printed localhost URL at `/#music` or any `/music/<slug>` page. Local simulations mirror the approved release list. 12 Uvas uses the same support dialog on the carousel and its release page as the other twelve songs. No keys or backend needed. Select an amount and enter a dummy address to simulate processing and success. Restart with `npm run dev -- --mode commerce-canceled` (or `commerce-failed`, `commerce-expired`) for other outcomes. Only local development on localhost or 127.0.0.1 renders these demos. The email stays in the browser. No Checkout, delivery, download or recovery request occurs.

For a new release, add its stable ID, title and campaign to `releaseTitles` and `releaseCampaigns` in `supabase/shared/catalog.json`. Reference that title in the normal release entry in `src/data/content.ts` with matching ID, credits, artwork and links. Both views use the shared `music-<releaseId>` identity. Never reuse IDs. The shared defaults in `supabase/shared/release-commerce.ts` use USD ($5 default, $1/$5/$10 presets, custom from $1 up to Stripe’s amount precision). Fixture flags certify neither rights nor file readiness.

New releases start closed. Obtain commercial download rights and price approval, verify the private audio against the release and configure its canonical mapping below. Never use a public preview. Only after verification, record rights, audio readiness and sale approval for that ID in `liveApprovals`. Obtain explicit production authorization before enabling sales. Preserve existing approved sales and leave standalone tips disabled.

Normal development never calls Stripe for these offers. Only after separate sandbox approval, use an isolated migrated local Supabase with the pinned test merchant, signed webhook forwarding and matching localhost:5173 origin. Set local COMMERCE_ENABLED and VITE_COMMERCE_ENABLED true, leave support, email, Meta and the Acción proxy off, and run `npm run dev -- --mode commerce-checkout`. In the private `vault-private` bucket, map each approved item in `PRIVATE_FILE_PATHS` to `music/<itemId>.mp3` (nonempty `audio/mpeg`) by default. For a reviewed lossless master, pin the exact WAV byte count by release ID in `wavMasterBytes` and map only `music/<itemId>.wav` (`audio/wav`). Verify the source and stored file checksums before admission. Keep the format and file binding after closing sales so existing purchases remain redeemable. Never switch formats on a sold item. Unapproved releases are rejected in live mode even if commerce is enabled.

For a music sandbox run, use the following isolated settings. Keep secrets in a private process environment, never in Vite, Git or the PR.

- Use a new local Supabase project with the reviewed migrations, a private `vault-private` bucket and one verified synthetic MP3 per item. Set `SUPABASE_URL` and `VITE_SUPABASE_URL` to `http://127.0.0.1:54321`. Use its local `SB_SECRET_KEY` on the server and its public anon or publishable key for `VITE_SUPABASE_PUBLISHABLE_KEY`. Generate fresh `ACCESS_TOKEN_SECRET` and `RATE_LIMIT_SALT`.
- Serve the music endpoints at that API origin under `/functions/v1`. Use the same `PUBLIC_SITE_URL` and `ALLOWED_ORIGINS` as the browser. HTTP localhost:5173 supports payment testing. For email links use **https://localhost:5173** with a trusted local certificate. The email policy requires HTTPS. The Acción operator adapter on 54324 is a different flow.
- Set `STRIPE_PAYMENT_MODE=test`, pin `STRIPE_ACCOUNT_ID` to the test merchant in `payments.ts`, and verify the test key's account before use. Check sandbox destinations, then use the same test key for `stripe listen --events checkout.session.completed,checkout.session.async_payment_succeeded,checkout.session.async_payment_failed,checkout.session.expired,charge.refunded --forward-to http://127.0.0.1:54321/functions/v1/stripe-webhook`. Supply that listener's signing secret as `STRIPE_WEBHOOK_SECRET`.
- Leave Pixel, Meta, schedulers, marketing and outbound email off. For local confirmation and recovery checks, restrict the existing messaging sender to a local capture sink with no external network access, synthetic recipients and individual test job IDs. A capture verifies link handling only. External inbox acceptance requires an approved recipient and a separately isolated sender. Close local admission and stop the listener after testing.

The existing fulfillment RPC copies the item into purchases.vault_item_slug. The paid or partially refunded music purchase itself grants that song, independently of Vault unlocks. If storage fails, restore the verified file and mapping at the same key, then recheck status or request access by email. Never charge again to repair delivery. Verify actual inbox delivery separately from local link capture.

## Music catalog media and signup

The catalog in `src/data/content.ts` maps each release to its own preview. The player loads that file after the listener presses play. The six excerpts below were cut from local artist-supplied media, using entries after the opening and short fades. FFmpeg encoded them as stereo AAC-LC at 44.1 kHz in fast-start `.m4a` containers. Gain trims leave headroom after encoding.

| Release   | Source under `source-media/` | Excerpt         | Duration |   Bytes | Decode / true peak |
| --------- | ---------------------------- | --------------- | -------: | ------: | ------------------ |
| Shorty    | `shortyyy master 103.wav`    | 0:42.88–1:12.88 | 30.000 s | 863,440 | Pass / −1.3 dBTP   |
| Lalo      | `lalo-master-4.mp3`          | 0:27.97–0:57.97 | 30.000 s | 872,107 | Pass / −1.7 dBTP   |
| Sunday    | `sunday-master-clipped.wav`  | 0:11.07–0:41.07 | 30.000 s | 864,796 | Pass / −1.2 dBTP   |
| Fria      | `fria master 8.wav`          | 0:24.43–0:54.43 | 30.000 s | 867,041 | Pass / −1.3 dBTP   |
| Me Avisas | `Me Avisas Master.wav`       | 0:20.46–0:50.46 | 30.000 s | 892,006 | Pass / −0.5 dBTP   |
| 12 Uvas   | `12 uvas master.wav`         | 0:29.99–0:59.99 | 30.000 s | 868,836 | Pass / −2.2 dBTP   |

The supplied Fria WAV runs 2:24.38. Apple Music lists the distributed track at 2:30.02. The preview uses the supplied WAV. Playwright covers playback and release mapping for all six files in the shared player.

Sunday has no verified Amazon Music destination. The old Fria and Me Avisas Amazon listings do not resolve to a playable release in the tested storefronts. Their other platform links remain available.

The bilingual `/privacy` route describes the current flows and provides contact through the artist’s public Instagram account and the reply address in site emails. The owner should confirm that these channels are monitored for access, correction and deletion requests. The policy describes why records are retained. A formal retention schedule and a dedicated public privacy inbox require owner input before they can be documented.

The shared “Únete a la cultura” form requests the wallpaper and keeps marketing opt-in optional. `capture-fan` binds that choice to the request and records pending permission under consent copy version `2026-10-23`. The separate inbox confirmation grants permission. A future checkbox-free form would need a dedicated subscription action and server validation that records the new disclosure version and affirmative action on that request. Reward-only capture would continue to work independently.

## Weekly fan conversion scorecard

Use a complete Monday-to-Monday UTC week for each source. Compare the same date range, site origin and population week over week. No hosted historical counts were collected for this change.

| Metric | Source and counting rule | History |
| --- | --- | --- |
| Unique website visitors | Use an existing all-site unique visitor report if available. Meta `PageView` measures opted-in browser activity. Only use a unique count where the provider exposes one for the same period and origin. | Meta already received eligible activity when configured. All-site unique coverage was not established. |
| Preview starts and streaming interest | Meta `MusicPreviewStarted` after playback begins, once per playback until it ends or changes track. First-party `streaming_click` records outbound service clicks. | Meta receives no `DSPClick`. |
| Signup visibility and intent | Meta `FanSignupViewed` at 50% form intersection and `FanSignupStarted` on the first email edit or checkbox change. Each counts once per mounted form with measurement consent. | Begins with the frontend release. |
| Reward requests and marketing intent | [Read-only Supabase scorecard](supabase/ops/fan_conversion_scorecard.sql). Count accepted `stay_close` capture requests once per request ID, with separate opt-in, wallpaper-only and unknown-intent counts. The scorecard also counts distinct wallpaper-only requesters. A fan can make both kinds of request in a week. Meta `Lead` is the existing capture campaign event and also covers support capture. | Supabase history exists where the evidence was retained. |
| Confirmed marketing fans and withdrawals | The same scorecard counts each verified fan’s first marketing grant and counts server-recorded revocation transitions separately. Repeat grants after a revocation do not count as new fans. | Supabase consent history already exists. |
| Wallpaper access | In Supabase Logs Explorer, select the same date range and count gateway `GET` responses with status 200 or 206 for the exact signed-object path of the configured `lead-magnet` in `vault-private`. Select only the count. | Limited to retained gateway logs. Historical coverage was not verified. [Supabase storage request fields](https://supabase.com/docs/guides/storage/serving/bandwidth) |

Calculate **new confirmed marketing fans per unique website visitor** only when the period has a verified all-site unique visitor denominator. It is a period rate, so a grant may follow a prior week’s visit. Without that denominator, report the two aggregate sources separately. For signup conversion, use the provider’s unique Lead and visitor counts only if they cover the same opted-in population and the Lead report can isolate website signup. Use form starts per view to spot friction. Wallpaper GETs can include repeats, ranges or automated fetches, so use access volume as an activation signal and leave the per-request fulfillment rate unavailable.

The weekly scorecard groups by first touch. For conversion by originating capture, use [Studio subscriber acquisition](#subscriber-acquisition-and-meta-rollout). Use Pixel placement and release for onsite activity and the Studio landing page report for first-party engagement. The `analytics-event` endpoint stores first-party landing page events in Supabase. The existing capture and commerce conversion outbox retains its consent and event-ID contract.

### Email audiences and retention

Supabase remains authoritative for verified marketing consent. The current Resend adapter sends individual requested emails through the existing idempotent outbox. Phase 1 needs no audience sync. For a later approved pilot, use an isolated Segment for verified fans with current permission and check both Supabase and Resend for revocation, unsubscribe and suppression before writing membership. Resend Contacts are global by email. Contact updates can change the global unsubscribe flag and contact properties, and Topics hold separate subscription preferences. Segment membership has separate add/remove operations. Preserve global and topic opt-outs and remove membership on revocation. Avoid deletion/recreation as a sync mechanism. Resend documents skip and upsert behavior for CSV imports, but its single-contact create reference does not specify what duplicate writes preserve. Read existing state first and verify duplicate/conflict behavior with approved disposable contacts before relying on it. A sending-scoped key only authorizes email sends. [Contacts](https://resend.com/docs/api-reference/contacts/create-contact) · [Update Contact](https://resend.com/docs/api-reference/contacts/update-contact) · [Segments and global contacts](https://resend.com/features/audiences) · [Topics](https://resend.com/blog/unsubscribe-topics) · [Suppressions](https://resend.com/changelog/suppression-list-support) · [API key permissions](https://resend.com/changelog/new-api-key-permissions) · [Import conflict behavior](https://resend.com/changelog/csv-contacts-import)

The first future marketing email can be a short bilingual “Welcome to La Cultura” from Jona, linking to Shorty and the catalog with a visible unsubscribe action. Review content, reconcile provider opt-outs, confirm the mailing address, and obtain separate approval before scheduling or sending. [Resend Broadcasts](https://resend.com/features/broadcasts) · [Resend mailing requirements](https://resend.com/legal/acceptable-use)

## Artist Studio

Open `/studio` with the isolated environment's `VITE_STUDIO_SUPABASE_URL` and `VITE_STUDIO_SUPABASE_PUBLISHABLE_KEY`. Studio loads in a separate chunk and uses its own browser session. Provision the owner in Supabase Auth, confirm the account email, and set `ARTIST_STUDIO_OWNER_ID` to that Auth user’s UUID on the Edge runtime. Set `ARTIST_STUDIO_ORIGINS` to the exact allowed localhost or protected preview origin. Enable TOTP enrollment and verification in the isolated Auth settings. The owner signs in with a password and enrolls or verifies an authenticator in Studio. Keep the privileged Supabase key on the Edge runtime.

Apply the reviewed migrations and deploy only `artist-studio` to the isolated project. Every request revalidates the user, owner UUID and `aal2` before reading. The report and directory RPCs are service-role only. The [SQL Editor report](supabase/ops/fan_acquisition_report.sql) uses the same reporting function after the migration.

For permanent owner setup, use the Supabase Auth Admin `generateLink` invite flow with public and anonymous signup closed. The operator hands the single-use hash to the verified owner through a private channel in `/studio#owner_invite=<hash>`. Studio clears the fragment, verifies the link and owner, and requires TOTP before the owner chooses a password. For a forgotten password, use the same process with a `recovery` link and `#owner_recovery=<hash>`. For a lost authenticator, an authorized operator must first verify the owner independently, close Studio access during recovery, revoke sessions and remove the specific lost factor. Reopen access only after the owner enrolls a new authenticator and passes the production login check.

For an empty disposable database, run [the synthetic seed](supabase/tests/artist_studio_seed.sql) in the same `psql` session as `SET app.artist_studio_synthetic = 'on'`. Use `VITE_STUDIO_SYNTHETIC_DATA=true` to label the preview. Keep the local or preview Support, Vault, requested email, marketing, and test-send settings off, and omit Stripe, Resend and Meta credentials. Keep production as a separately reviewed activation.

## Release landing pages and Meta Pixel

Use `https://jonaferreira.com/music/cafe` as the Café destination. The legacy `/cafe` path redirects to the homepage. For a tagged Instagram placement, use `https://jonaferreira.com/music/cafe?utm_source=instagram&utm_medium=paid_social&utm_campaign=cafe_release&utm_content=vertical_video_01`. Keep tags to short campaign labels and keep contact details and credentials out of campaign URLs. Studio’s campaign URL helper accepts source, medium, campaign and content. Landing page attribution also accepts `utm_term` and `utm_id` on entry.

### First-party reporting and rollout

- Apply the reviewed `20261211211158_landing_page_analytics.sql` migration and deploy `analytics-event` and `artist-studio` from the same revision after owner approval. Production public ingestion and Studio read from the same Supabase project. Use local mocks for browser ingestion review and a disposable project for data-backed Studio review. Keep production Studio credentials and production ingestion origins out of protected previews.
- In `/studio/landing-pages`, check that the release directory loads and that approved tagged test activity appears under Café. Date presets include today and use Eastern calendar days. The report counts recorded views, preview actions and outbound platform clicks. The session click rate is the share of measured release sessions with at least one click among sessions with a recorded view in the period. The overall denominator measures release/session pairs. A visitor who opens two releases can contribute one session to each release. The distribution of streaming clicks describes outbound intent. Reports cover opted-in traffic and count unattributed traffic as direct/unknown. Existing fan signup attribution continues through its separate workflow.
- Include landing page events in the monthly data-retention review. Delete rows older than 180 days with `delete from public.landing_page_events where artist_id = 'jona-ferreira' and created_at < now() - interval '180 days';` after normal approval. The report covers at most 90 selected days. This change adds no purge job.
- If rollout fails, restore the prior frontend and both prior Edge Function bundles. Keep the additive analytics table and its records while diagnosing the problem. Protected preview, CI and the Vercel deployment gate follow the [GitHub-to-Vercel workflow](#github-to-vercel-workflow).

### Pixel and Intellijend acceptance

1. In Vercel’s Production environment, verify `VITE_META_PIXEL_ID` contains `377343805203301` before the approved build. Keep Development and Preview free of live advertising traffic. The browser adapter limits live dispatch to the canonical production origin.
2. In Meta Business settings, confirm that the campaign’s ad account can use **Jona Music Pixel**. Verify the domain if Meta or Intellijend requires it for your setup. In [Meta Events Manager](https://business.facebook.com/events_manager2), confirm that automatic event setup and automatic advanced matching are disabled for this integration.
3. Use blocked or mocked Meta requests in local review and in protected previews. After an approved production release, open Events Manager **Test Events** in a fresh browser and confirm Network shows no Meta scripts or hits before opt-in or after rejection. Accept campaign measurement and check a single `PageView` and `ViewContent` for Café. Start the preview once if you need to verify `MusicPreviewStarted`. Withdraw consent and verify later activity sends nothing. Keep live checks to one controlled visit and avoid clicking your own live ads. Any consented first-party test visit can appear in Studio. Use a clearly labeled campaign such as `qa_cafe` if you need to check attribution on production.
4. Before launch, ask Intellijend support: “For a campaign using an external landing page with our existing Meta Pixel, which exact event name, case and event type must the page emit when a listener clicks a streaming service? Does the ad set optimize for a standard event, custom event or a named custom conversion, and what rule or ID must that conversion use? Does it optimize for every DSP or only the selected destination? Which ad account and pixel assignment, domain settings and campaign options are required? Does the external URL support dynamic Meta campaign and creative parameters, and what syntax and placement do you support?”
5. Once that contract is confirmed, verify the matching browser event with the same pixel and create a custom conversion only if required. Paste the canonical Café URL into Intellijend’s external landing page field, choose **Jona Music Pixel**, and confirm the optimization event in the ad set matches the verified signal. Check that Studio receives tagged first-party activity before you launch the campaign manually. The current implementation records outbound clicks in Supabase and waits for the confirmed contract before sending them to Meta.

## Accepted release and production configuration

- First Git-based production release: Vercel project `d2fan-stage-a`, deployment `dpl_H3J7UBFonMMjRnJvtTi546SLeewo` at commit `a045c370036d259af4c5d9351af81cd97046c7d4`. The existing project is connected to `dev-ign/d2fan`, with `main` as the production branch. Automatic production domain assignment is enabled and gated by the required GitHub `verify` check. Previous accepted deployment `dpl_Dsvm8adoEZeAsZs3iVfCnoDU4sLc` is retained as the first-release D2C rollback target.
- Frontend reproduction uses the locked dependencies, supported Node runtime, and externally supplied `VITE_SUPABASE_URL` and public `VITE_SUPABASE_PUBLISHABLE_KEY`; `VITE_COMMERCE_ENABLED=false`. Preserve the accepted optional pixel setting. Never place a privileged key in `VITE_*`. The accepted build manifest remains in private release evidence; compare rebuilt files rather than inferring equivalence from a commit name.
- Supabase project `ylpioamwlgunckivzwof` has five migrations through `20261116232720_scoped_email_job_dispatch`. That migration is already applied; do not rerun it. Operational pre-hardening/drain files are historical, separately gated test/recovery inputs, not pending migrations.
- Hosted `PUBLIC_SITE_URL=https://jonaferreira.com`. `ALLOWED_ORIGINS` retains `http://localhost:5173`, `http://127.0.0.1:4173`, `https://d2fan-stage-2fvle4rhj-jonas-projects-ba33a3c2.vercel.app`, `https://jonaferreira.com` and `https://www.jonaferreira.com`. Configure these server-side; the SPA uses its own origin.
- Hosted `EMAIL_DELIVERY_ENABLED=true` is limited to fresh fan-requested reward/confirmation jobs. `EMAIL_MARKETING_ENABLED=false`, `EMAIL_TEST_SEND_ENABLED=false`, and `COMMERCE_ENABLED` is absent/false. Local example/send switches stay false. A scheduler credential authenticates the internal capture handoff; it does not authorize a scheduler or batch dispatch. Preserve sender/signing/storage credentials outside Git. Marketing requires a legitimate business postal address and separate activation approval.
- `vercel.json` contains the SPA rewrite only. External project routing owns `^/cafe/?$ → /`, HTTP 307 with `Cache-Control: no-store` (route `cafe-homepage-20261118`). Apex serves D2C; www redirects HTTP 308 to apex. Keep that rule outside the source rewrite and retain the `all_except_custom_domains` protection policy. Independent Vercel URLs stay protected.
- Café rollback target is `jfmusic` deployment `dpl_CPSTbY35tp2Nw9P3Yipmxzt5Pasn`. Before any public mail, pause delivery, restore the reviewed backend origin values, clear www's redirect before moving it back to Café, then move apex back with its former www 308 and disable only the new `/cafe` rule. After public mail, keep D2C serving already-issued root-fragment links; a full Café return requires a separately approved link-continuity solution. Never roll back fan/consent/audit data.

Supabase deploys versioned dependency closures rather than one shared source checkout. The accepted configuration revisions are capture v27, consent v24, worker v24 and checkout v22. The worker's entry/messaging/email-store modules and checkout's commerce denial entry match the reconciled source. Capture and consent retain older copies of unrelated exports in their bundles; the repository preserves the union of the accepted capture/consent logic and existing stronger test-mode/payment/status guards. Complete shared-module byte parity is not asserted. The worker handshake's `sending:false` describes that read-only request, not the live delivery switch. Preserve frozen accepted release payloads and review the exact affected closure before any future deployment.

## GitHub-to-Vercel workflow

Vercel builds this existing project natively from Git: `npm ci`, `npm run build`, output `dist`, Node 26.x. There is no separate Actions deployment pipeline. The existing **Phase 1 quality / verify** job continues to run on pushes and pull requests. The production-only Vercel Deployment Check **GitHub Actions quality** imports the exact commit's GitHub `verify` result and blocks production domain assignment until it passes (30-minute timeout). A failed or missing check must not be bypassed with Force Promote. [Vercel Deployment Checks](https://vercel.com/docs/deployment-checks) enforce this gate; a green GitHub run alone is not the release policy.

First Git release completed on 2026-11-18 (2026-11-19 UTC): automatic assignment was enabled before one fresh production build of the reviewed merge SHA. Existing staged builds were not manually promoted. Vercel automatically created native run `ckr_74386619-15ff-4516-881d-4032a2fc851a` for required check `chk_6c703a3b-8fc2-4e25-809a-508832660771`; it imported GitHub `verify` run `135261520838` and concluded **succeeded** at 02:01:43 UTC. Production aliases were assigned to `dpl_H3J7UBFonMMjRnJvtTi546SLeewo` at 02:02:53 UTC, after native success. The earlier manually attached run `ckr_c07be1ea-7e04-493d-8b70-f358836e5b5f` on staged candidate `dpl_6Ug2rYtS9u7NBx2N3tmTfuWttXtD` is historical evidence, not the successful release check. No check result was supplied, bypassed or overridden.

The required configuration order is Git linkage, automatic production assignment, required Deployment Checks, then a production deployment. The original candidate was built with assignment disabled; attaching a run after its build had finished did not exercise the normal native lifecycle. The fresh build resolved that lifecycle issue without an application change, new commit, additional pipeline, credential or plan upgrade. The successful release path and check-before-alias timestamps were observed; a failing/missing-check experiment was not performed. Future denial behavior relies on Vercel's supported Deployment Checks contract and the unchanged required check.

1. Create a feature branch, make the scoped change, and run relevant local checks.
2. Push the branch and open a pull request. Vercel creates a protected preview, and GitHub runs the existing quality workflow.
3. Review the preview and require the quality job to pass before merging. GitHub branch protection/rulesets are not configured; PR review, required `verify` and accidental direct-push protection are recommended separately. The Vercel production gate remains configured even for direct main pushes.
4. Merge the approved change into `main`. Vercel builds with the production environment, imports that exact commit's required GitHub `verify` result and holds production aliases until it succeeds. **Auto-assign Custom Production Domains is enabled.**
5. Verify apex, www, `/cafe`, music routes/assets, languages and commerce-off behavior after the automatic release. Confirm the native check outcome and eligible prior D2C rollback target. Never Force Promote or interpret a missing/queued native run as successful. Routine approved main merges use the activated frontend workflow; backend/provider changes still need separate authorization.
6. If release verification fails, roll back to the prior eligible D2C deployment. `vercel rollback` disables automatic domain assignment, which must be deliberately restored before subsequent automatic releases. Preserve issued fan links and the separate Café rollback limitation above.

Vercel Production and Preview contain only the accepted browser-visible `VITE_SUPABASE_URL`, public publishable key, optional pixel setting and `VITE_COMMERCE_ENABLED=false`. No service-role, email-provider, Stripe, signing or scheduler credential belongs in Vercel's frontend build. Public configuration equality supports artifact comparison; it does not authorize preview fan-data writes. Preview origins are deliberately absent from Supabase's production allowlist, so review signup/consent/reward UI with existing mocked tests and read-only screens. Do not submit live fan forms, send test mail or add preview origins to production as part of UI review.

Git releases deploy the frontend only. Supabase migrations/functions, email or marketing activation, commerce, schedulers, DNS and project routing still require their own explicit authorization. The production `/cafe` rule, canonical domains and `all_except_custom_domains` protection are external project settings and must remain intact.

## Subscriber acquisition and Meta rollout

### Reading the funnel

- **Landing pages** shows two populations. Optional anonymous engagement uses session entry tags and a random session ID. Signup uses the existing bounded 30-day campaign context described in the privacy policy. No session-to-contact join is made. Tracking choices and email permission remain independent.
- First touch stays available for the weekly scorecard. A new tagged visit replaces the last touch. Untagged navigation to another release keeps the tagged landing and updates the associated release. Direct visits can retain an unexpired previous campaign. Without usable labels the report shows direct/unknown or untagged. All six UTM fields survive validation. Term stays in the capture context and traffic breakdown. Campaign names and ad IDs are self-reported labels. Only known release slugs and matching catalog IDs survive server validation.
- **Subscriber acquisition** uses accepted request IDs by Eastern capture date, including today. Each distinct explicit opt-in while unsubscribed or unconfirmed is eligible, including a new request for another link. Replays of the same request are idempotent. A requested reward alone or an already subscribed fan adds no eligible opt-in. Existing explicit re-confirmation requests can still receive a link without revealing subscriber state to the submitter.
- Each signed confirmation is valid for 48 hours from its request. The request that actually changes consent to granted gets credit using its own last touch, even on another device. Pending counts still-valid requests awaiting a grant. Expired or withdrawn opt-ins remain in the denominator. Confirmation rate is grant transitions divided by eligible requests from the same cohort. It can mature for 48 hours. No eligible requests means no rate. First-ever grants alone count as new. Resubscriptions contribute to confirmations. Withdrawal reduces the current subscriber total on Overview and preserves historical acquisition.
- Outcomes begin at migration. Older captures remain unattributed in the all-release count and are excluded from tracked outcomes. The report caps detail at 100 groups and includes every group in totals. Content Studio counts new subscribers from La Cultura requests matching the saved placement tag, campaign, source, organic medium, landing path and creation window. Links are shareable and cannot prove who saw a post.

### Checkout context retention before commerce activation

Sprint 2 must cover checkout context cleanup before enabling commerce. Advertising withdrawal clears the associated checkout context today. Otherwise, keep it only while a payment can still settle or an eligible Meta job needs it. A terminal InitiateCheckout alone is insufficient. Delayed Stripe success can still create Purchase and VaultUnlock jobs.

Clear only `checkout_attempts.meta_context` once payment and fulfillment are final and every associated Meta job is sent, skipped or permanently failed. Recheck under the checkout lock, including pending retries and expired leases. Reconcile abandoned drafts, expired sessions and failed payments against final provider status and the applicable late notification window before cleanup. Define a bounded review deadline for unresolved attempts before launch. Never purge on local expiry alone. This review adds no cleanup process or schedule.

### Approval gates and rollout

No schedule is installed by migration. Repeat the following in an isolated environment before an approved production rollout. Keep secrets and contact data out of tickets, request logs and screenshots.

1. Record the current app and Edge revisions and verify backups, migration history through `20261211211158`, existing grants and queue counts by kind/status. Require a clean linked dry run showing only `20261218234003_independent_meta_claims` then `20261218234232_subscriber_acquisition`. After migration approval apply in that order. Verify RLS remains enabled, only service callers can execute reporting, measured capture, claim and eligibility RPCs through the Data API, and old outcomes remain null. Keep the owner and AAL2 checks on Studio.
2. After Edge approval deploy `scheduled-meta`, `scheduled-messaging` and `capture-fan` from the reviewed commit. Leave the new worker inaccessible until its dedicated bearer is configured. A POST with a wrong bearer must fail without claiming. The existing Studio and consent handlers already pass the RPC result and request ID through. The production frontend follows the normal reviewed PR and required checks. Never enable an email batch schedule. Existing signup dispatch targets one fresh job by ID.
3. With explicit send approval, verify Resend domain and reply routing, `EMAIL_PROVIDER_API_KEY`, `EMAIL_FROM_ADDRESS`, `SUPPORT_EMAIL`, `PUBLIC_SITE_URL`, signing secret, private reward objects and email scheduler credential. Only requested transactional delivery needs `EMAIL_DELIVERY_ENABLED=true`. Keep marketing and test-send switches off. Use one approved disposable inbox and fresh requests. Check the EN/ES reward-only path, both download sizes, no grant and no confirmation prompt. Then request updates with a distinct approved capture. Compare provider acceptance with inbox receipt. Confirm on another device, try the same link again, then unsubscribe. Verify no second grant, no marketing delivery, no restoration by replay, and unchanged unrelated jobs. Failed or ambiguous sends need review. Never drain the queue to test recovery.
4. Use a clean browser with an approved existing release, for example `/music/cafe?utm_source=instagram&utm_medium=organic_social&utm_campaign=qa_cafe&utm_content=story_01`. Test desktop Chrome, iPhone Safari, Android Chrome and Instagram/TikTok browsers. Check URL cleanup, language, audio start/retry/end, streaming navigation, forms and footer controls. With landing consent verify a single view per navigation, start only after play, completion only on ended and one click per action. In Studio compare Landing pages → Café at the same date range, Overview current permission and the saved Content placement if testing its exact link. Never seed production campaigns.
5. Before enabling Meta verify privacy disclosures cover server measurement with hashed normalized email. Match the production Pixel ID above to server `META_PIXEL_ID`, check `META_API_VERSION`, `META_CAPI_ACCESS_TOKEN` and use an independent high-entropy `META_SCHEDULER_SECRET` in Edge secrets. Leave Preview without live advertising. In Events Manager select Jona Music Pixel → Test Events and use its current server test code in `META_TEST_EVENT_CODE` only for an approved isolated test window. Check for unrelated pending or processing Meta jobs first. Stop if any job is outside approval. This endpoint claims a batch.
6. Verify rejection, acceptance, returning preference, slow SDK and withdrawal. Check browser PageView/ViewContent and one approved Lead. After a minute, with dispatch approval, POST an empty JSON object to `/functions/v1/scheduled-meta` using the private bearer. Check the matching server Lead with identical `capture:<request UUID>`, original action time and a single deduplicated conversion. No second Lead on confirmation. Test withdrawal before dispatch separately. Check Diagnostics and match quality. HTTP success and a receipt do not establish deduplication or ad credit. Clear the test code and recheck the queue before approving routine activation.

### Independent schedule and rollback

After separate scheduler approval, use [Supabase Cron, pg_net and Vault](https://supabase.com/docs/guides/functions/schedule-functions). In the dashboard enable the required extensions, create Vault entries `meta_project_url` (trusted project HTTPS origin without trailing slash) and `meta_scheduler_secret` (the dedicated Edge bearer). Restrict Vault and network queue access to trusted operators. Verify no existing scheduler targets this worker. Run once in SQL Editor only after approval.

```sql
select cron.schedule('d2fan-meta', '*/5 * * * *', $job$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name='meta_project_url')
      || '/functions/v1/scheduled-meta',
    headers := jsonb_build_object('Content-Type','application/json','Authorization',
      'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name='meta_scheduler_secret')),
    body := '{}'::jsonb,
    timeout_milliseconds := 115000
  );
$job$);
```

Start at five minutes for low volume. Expect 288 calls/day, one claim per idle tick and up to ten jobs per call. Jobs wait at least one minute for cancellation. Row locks, two-minute leases and attempt checks fence retries. Dispatch requires over 15 seconds remaining for a 10-second network timeout. Expired leases cannot finalize results. Six attempts maximum with exponential delay. If the oldest eligible job repeatedly waits more than one interval, review failures and request approval to shorten the interval to two minutes. Check Cron history, HTTP result codes, oldest pending age, failed jobs and expired leases separately. A sent row means Meta acknowledged receipt. Network ambiguity can result in another attempt with the same ID. Browser cancellation needs its scoped token and a working connection. It cannot recall in-flight or accepted events.

To stop, run `select cron.unschedule('d2fan-meta');`, remove the dedicated worker bearer after approval and verify no new claims. Allow in-flight work to settle. Restore the last verified frontend and affected Edge bundles if necessary. Keep the additive columns, indexes, jobs, consent and audit history. If SQL needs rollback, use a reviewed forward migration restoring prior RPC bodies from the atomic consent, email safety, landing analytics and Studio content migrations. Disable dependent callers first. Dropping the outcome column would lose evidence. Never reset jobs, resend history or change commerce gates during rollback.

### Performance follow-up

The Sprint 1 local production build reported 502.42 kB minified (169.98 kB gzip) for the public entry chunk, above Vite’s 500 kB warning threshold. Compare equivalent production builds and measure mobile loading before prioritizing code splitting. Keep Studio lazy-loaded.
