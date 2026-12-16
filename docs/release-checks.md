# Release checks and recovery rehearsal

Run only with isolated, disposable data. These are instructions, not a deployment approval or a claim that a real backup has been restored.

## Browser release gate

The **P0 release smoke (Chromium)** matrix leg is independent of the full browser suite. It runs one worker without retries, with a 90-second test limit and a five-minute suite budget. A missing journey, skip, unexpected failure, expected failure or retry fails the gate. Keep the full browser matrix as a separate regression signal.

| Required tags | Test and observable outcome |
| --- | --- |
| signup, publish | `auth-post.spec.ts`: register through the form, leave onboarding, publish and find the persisted card on the author's profile. |
| audience | `post-audience.spec.ts`: an owner reloads the direct link to an Only me post. A second signed-in account must receive NOT_FOUND, with no post text in the API batch or page. |
| recovery | `scenario-g-account-security.spec.ts` G1: deliver reset mail to Mailpit, follow the test API link, reset the password, reject the old password and accept the new one. |
| upload | `upload-offline.spec.ts`: upload via presigned PUT, publish, load the same image on the profile and check its alt text and decoded width. |
| report | `report.spec.ts`: a second account reports the post through its actions menu and receives the success confirmation. This does not exercise admin adjudication. |
| reconnect, block | `chat-two-accounts.spec.ts`: exchange DMs, receive one missed message after reconnect without reloading, block the sender with the thread open, require a server-side FORBIDDEN result and verify the denied message is absent after reloading the recipient's history. |

To reproduce locally, use the test-only environment and startup steps in [CI](../.github/workflows/ci.yml). Keep the database, mail sink, Redis, object storage and API isolated. Build the client with the local API URL below; setting it only after building cannot change the bundle. Run the server with its local test database transport, mail worker enabled, SMTP pointed at Mailpit, open test registration and a disposable S3-compatible bucket allowing browser PUT and read access only to its public uploads prefix. Never expose the private prefix.

```bash
pnpm exec playwright install chromium
P0_RELEASE_SMOKE=true E2E_BASE_URL=http://localhost:3001 \
  VITE_SERVER_URL=http://localhost:3000 BETTER_AUTH_URL=http://localhost:3000 \
  MAILPIT_URL=http://127.0.0.1:8025 \
  pnpm exec playwright test --config e2e/playwright.config.ts --project=chromium
```

The variables above must be loopback HTTP origins with no credentials. Keep auth links, cookies, tokens, traces and raw service logs out of tickets and artifacts. If this gate fails, isolate the single scenario using the normal [RC1 configuration](rc1-e2e.md) without `P0_RELEASE_SMOKE`, then rerun the complete gate. Do not treat a partial rerun as release evidence.

## PostgreSQL restoration and rollback

The **Migrations from empty database** job deploys all migrations twice, verifies Prisma status and streams [the drill](../scripts/ci-restore-drill.sh) into the same disposable Postgres service container. It clones the idle migrated baseline, adds an author, post and private audience to the clone, and streams a custom-format dump into a second empty database. It compares applied migration names and checksums, rejects unfinished migrations, checks all three records, changes visibility inside a transaction, rolls it back and verifies the private audience survived. The baseline stays untouched. The service is discarded after the job; reuse of drill database names fails rather than overwriting them.

The separate public-access SQL integration runs against the original migrated test database, not the restored canary. Neither test proves that an old binary can read a new schema. A transaction rollback is not a reverse migration or a production recovery rehearsal.

## Everyday usability checks

Use two synthetic accounts and a fresh browser profile. Capture the build SHA, OS, browser and network conditions. Test only against a local or approved staging deployment; apply no real-user notifications or device subscriptions.

| Environment | Observe before release |
| --- | --- |
| Narrow and wide viewport, keyboard only | Change settings tabs without losing the profile draft. Open and copy filtered search, reopen it, and verify focus, filter labels, dates, and results. Check that the fixed navigation does not clip the focused control. |
| Physical Android Chrome and iOS Safari, with the on-screen keyboard | In the DM composer, type a draft, close the keyboard, return to the same conversation, and verify the draft and send action remain reachable. Switch to another test account on the same browser and verify the previous draft is not shown. |
| Slow or interrupted connection | Disconnect with an unsent DM, edit it and reconnect. Verify only the intended draft is submitted, and that a transient failure does not clear a newer draft. Read a grouped notification, reconnect in a second tab and check the same read state and unread badge. |
| NVDA with Firefox and VoiceOver with Safari | Navigate search controls and result summaries, Account tab controls, notification group actions, and the message composer. Each actionable element must have an unambiguous name. A live update must not steal focus or announce an entire list. |
| Staging with real Web Push and a test browser subscription | Verify permission-denied and allowed states, then deliver one eligible event and open its deep link. Narrow visibility or block before a second delivery; verify no private body, author identity, or inaccessible link is disclosed by the second payload. Do not infer this from mocked SSE or a service-worker unit test. |

Automated Chromium viewport tests and synthetic tRPC transport tests complement these checks, but they do not prove physical keyboard behavior, assistive-technology output, or provider delivery.

## Human release decision

1. Record the candidate SHA, previous compatible build, migration ledger and release owner. Require both browser legs and database checks. Review every externally gated scenario (invite/admin, LiveKit, push, real mail provider or S3 policy) relevant to the release. A missing environment is not a pass.
2. Before a live change, arrange an authorized staging rehearsal on an isolated backup with outbound mail, push, jobs and webhooks disabled. Record the backup timestamp, recovery point, elapsed restore time and integrity checks. Validate authenticated and anonymous visibility, blocked DMs, uploaded media and recovery with synthetic accounts. Record provider checks separately.
3. Stop rollout for a permission leak, migration drift, failed restore or critical journey failure. Restrict affected surfaces and pause writers and workers where needed. Restore the previous binary only after checking schema and permission compatibility. Never roll back to a build known to disclose restricted content.
4. For an incompatible migration, prefer a reviewed forward repair. If recovery is required, restore to a separate database, validate ledger, counts, audience bindings and private content, reconcile post-backup writes and obtain explicit approval before switching traffic. Keep the previous database isolated for recovery; do not overwrite it or mark failed migrations resolved without investigation.
5. Recheck the critical journeys and access controls before resuming workers and traffic. Record time to recovery, any data loss and the decision owner. A successful CI run alone is not staging or production sign-off.
