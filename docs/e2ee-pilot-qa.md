# Secure inbox: two-browser acceptance check

**What this checks:** the real, opt-in `/secure-messages` route for **new two-person text conversations**. A green run is not evidence that regular Messages, groups, media, old messages, backups, native apps, or the public deployment use E2EE.

## Fixture

Use an isolated machine or disposable environment. Do **not** use production domains, databases, emails, homeserver accounts, tokens, browser profiles, or message content. Do not record a Playwright trace, HAR, login payload, SDK debug log, or DevTools export: those can contain passwords, tokens, or decrypted text.

1. Install the repository's pinned dependencies. Start the regular Fastify API on loopback port 3000 with a fresh local PostgreSQL database and all migrations applied. Set the test API's `BETTER_AUTH_URL` and `CORS_ORIGIN` to `http://localhost:3001`. For this **synthetic, no-egress fixture only**, use `HIBP_CHECK_ENABLED=false`, `WORKER_DISABLED=true`, local-only credentials, and no mail/push/payment provider. Create two distinct synthetic Incommon accounts.
2. Follow [the isolated homeserver instructions](e2ee-self-host.md) to start the local gateway and provision two non-admin Matrix accounts. Matrix credentials are distinct from Incommon credentials. Keep the whole fixture on loopback; the packaged gateway admits the exact frontend origin `http://localhost:3001`.
3. Make **two separate production builds**. These variables are compile-time, not runtime switches. From the repository root, in a POSIX shell:

   ```sh
   QA_DIR="$(mktemp -d)"
   export QA_DIR
   (
     cd apps/web
     export VITE_SERVER_URL=http://localhost:3001
     export VITE_E2EE_MATRIX_HOMESERVER=http://127.0.0.1:18008
     VITE_E2EE_EXPERIMENTAL=false pnpm exec vite build --outDir "$QA_DIR/off"
     VITE_E2EE_EXPERIMENTAL=true pnpm exec vite build --outDir "$QA_DIR/on"
   )
   ```

4. Serve each build at the **same origin** in succession. A local static server or reverse proxy must bind only to loopback, serve the SPA entry for document routes, proxy `/api/*`, `/trpc/*` and `/health` to Fastify, preserve cookies and send the actual MIME types, notably `application/wasm`. Apply the document headers from the repository's `vercel.json`. In this loopback fixture replace the secure document's production `connect-src` with `'self' http://127.0.0.1:18008`. Only the secure document should have `script-src 'self' 'wasm-unsafe-eval'`. **Do not** set ordinary JavaScript `'unsafe-eval'` or relax CSP globally. Use full document navigations and no-store during the exercise.
5. Use two independent clean browser profiles, A and B, not two tabs of one profile. Preserve their storage between the offline and reopen steps. Keep service workers disabled for the fixture; an already-controlled page should refuse to start. Sign A and B in to their respective Incommon accounts. Use one narrow phone viewport and one desktop viewport.

## Expected results

| Step | Evidence to require |
| --- | --- |
| Serve the OFF build and open the secure route while signed in. | The route does not offer a Matrix password field. No Matrix login request is made. |
| Switch to ON. Open ordinary `/messages` first. | Regular Messages renders and offers a **separate** secure inbox link. No Matrix login/request on initial load. Its document has no WASM CSP exception. |
| On the secure document only, first test **without** its WASM permission, then restore its specified headers and reload. | Without permission: unavailable before credentials. With permission: dedicated route shows the separate Matrix account form, the exact homeserver and the boundary with regular chat. |
| Sign A and B in to Matrix. A enters B's full Matrix ID and invites them. B selects the invited room and accepts. | Before identity verification, a joined room cannot send text: both the composer and Send are disabled. Wait for both browsers to see membership. If the first verification attempt occurs before sync, retry; never disable a trust check. |
| A starts identity verification. B explicitly accepts the **verification request**, separately from the room invitation. Start comparison and compare the seven emoji in order via an independent channel. Confirm on both sides only if all seven match. | Both profiles show the same sequence, both confirm, and the sender sees a verified room with a usable composer. If automating, scope the second Accept to the verification region, not a stale invitation button. |
| Close B's secure page, **without clearing B's profile**. Send a unique harmless canary string from A. Reopen B's secure page in the same profile, sign back in to Matrix, and select the room. | A submits successfully; B decrypts and displays the same canary after reopening. Do not substitute A's optimistic local echo for the B-side assertion. |
| Check the raw event independently on the disposable homeserver. | On A's successful room send observe the room/event IDs; read that event through the Matrix Client-Server API with a current **fixture-only** member session. Require type `m.room.encrypted`, no `body` in the envelope, and no canary in its serialized JSON. Keep the credential in memory; report only the booleans. |
| Check console and fixture app/service logs. | The synthetic text, password and Matrix access token must not occur in sampled logs. Log absence is not a formal proof about every environment or crash reporter. No real chat data should be present. |

For a repeatable Playwright run, both contexts can live in one Chromium process. Retain the recipient's **context** while closing and reopening its **page**. Block non-loopback origins. Capture test output as pass/fail, never as request bodies or authentication headers. Screenshots should show only synthetic data and no credentials. Stop the test services afterward.

## Evidence and limits

On 2026-12-23 this scenario passed with the pilot changes on base `8d6ee674`: two **production-mode Vite builds**, real Fastify/Better Auth + disposable PostgreSQL, actual Synapse 1.167.1, and independent Chromium contexts at 390px and 1220px. The raw homeserver event was encrypted and did not contain the canary; the closed recipient later reopened and read the text. Ordinary Messages and both disablement cases behaved as above. The integrated run used an isolated native loopback Synapse; the optional Docker/gateway packaging is a separate check. This result is neither a cryptographic audit nor a Firefox/WebKit/real-device test. Subsequent code or visual changes should be rerun before a release.
