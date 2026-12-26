# Ordinary private DM: production-compatible E2EE lifecycle candidate

**Status:** candidate only. Production starts with admission disabled. The prior
single-room text pilot, preview, required-birth, existing-thread freeze, wide
roster, Matrix, group media and history archive are independent and remain off.
Do not infer a production rollout from migration or merge status.

## Participant experience

1. An authenticated user sees the text-only pilot in an eligible ordinary private
   two-person DM or account settings. Account opt-in and per-conversation consent
   are separate, explicit, step-up authenticated actions. If the eligibility
   check denies access, the pilot entry stays visible with a generic explanation
   and a retry action; the exact privacy setting or ineligible participant is
   never exposed. No consent is inserted
   from the control plane on behalf of another account.
2. Both participants must independently opt in; the server checks the current
   session, two active owners and existing DM access policy. A ready admission
   status is not encryption. Existing ordinary messages remain server-readable,
   and no messages are silently moved or rewritten.
3. Secure setup opens a fresh canonical secure document on the exact production
   origin. On that browser only, the user explicitly chooses to retire the
   ordinary root service worker; this prevents ordinary offline/push/PWA worker
   behavior in that browser. Untouched browsers keep ordinary service-worker
   functionality. The production DM worker variant no longer claims existing
   clients; protected output chunks and WASM are never cached, and requests
   from recognized secure documents or unknown subresource clients are
   network-only. A new document must be uncontrolled, not previously
   intercepted, and have a durable opt-out; stale pre-upgrade tabs may cause
   preparation to fail and should be closed. An untrusted controlling worker is
   never accepted based on URL/script identity.
4. Both endpoints independently verify fingerprints, selected devices and
   signed native V3 MLS readiness. A separate unanimous closure approval,
   checked at the database and relay, permanently closes ordinary sending.
   Only then does the canonical encrypted thread send MLS ciphertext. The old
   ordinary archive is labeled as not end-to-end encrypted. No fallback sends
   plaintext after closure.

## Asynchronous setup and delivery

The new ordinary-DM mode advertises `asyncSetupAvailable`. A new deliberate
signed generation request includes `asyncSetup: "async-v1"`. Old in-flight
generations are not silently extended. The optional marker is verified against
the coordinator's signed request and durable generation ledger on each client.
The scope remains two actual consenting owners with one or two independently
verified devices per owner, subject to all live membership and privacy checks.

Participants may prepare separate devices from Account settings before the
other person opts in and exchange public device fingerprints through a separate
trusted channel at different times. Never treat a server directory value or a
copied fingerprint alone as proof. Both devices independently pin compared keys
and sign consent. A recipient can deposit a one-use signed KeyPackage when its
own consent has been verified, before the coordinator separately approves; the
coordinator cannot claim, commit, or give access before all signed approvals.
The new setup generation is bounded to seven days; a published package has a
server acceptance deadline of up to 24 hours within that generation and its
actual library lifetime (48 hours). The publishing device signs the absolute
deadline in the admission request; the relay verifies it at publication and
stores the bounded deadline without extending it on retry. Older generations
keep the original short bounds.

Once users have provided the required active-device signatures, foreground
polling may finish the exact cryptographic setup steps (package publication,
claim/commit, Welcome processing and confirmation). It never creates a new
consent or closes ordinary sending, and never retries an ambiguous outbox.
Final closure remains explicit per selected device. A fresh step-up and an
explicit signed `approvalWindow: "24h"` permit up to 24 hours instead of five
minutes, capped at its live session expiry; all retained proofs, active
memberships, privacy settings and live consent are revalidated at closure.
Account/room withdrawal and STOP continue to prevent new closure.

After closure, send requires only the sender's live authorized device, not a
currently connected recipient. The server persists opaque sequenced envelopes;
the approved recipient can reopen the same device and fetch/decrypt missed
messages in order. A recipient with no enrolled device cannot yet receive an
E2EE message. This design does not introduce plaintext fallback, extend an
expired package by replay, create a durable backup, or remove relay limits.

The pilot is **text-only private two-person DMs**, not every chat. No native
groups, files, bot messages, linked Spaces/Projects, channels, audio/video, or
portable encrypted history archive are enabled by this rollout. Browser-local
history is bounded; loss of a device or durable local storage may lose history.
The current relay permits up to 511 application messages per generation, at
most eight generations per room and eight DM rooms per owner. The generation
limit can be reached sooner through restarts; after exhausting it, sending
stops while the irreversible plaintext fence remains closed. This is not a
sustainable general-availability history lifecycle.
When a participant permanently leaves or the pair changes, the narrowed room
retires; its server-side native history cannot be recovered via a new pairing.
Do not use the pilot as the only copy of important information.

## Operational controls

The additive migration introduces one default-STOP enrollment policy, empty
account consent and empty per-room consent tables. It does not import historical
data or infer approval. The previous #86 one-room cohort remains independent.

Enablement has two stages: deploy compatible readers and write fences with
enrollment STOP, then enable **new** voluntary enrollment only after the release
checks below. A STOP update leaves converted rooms on their existing native
transport, subject to current ACL; it never reopens ordinary sending. Do not
remove the compatible reader code or disable its serving configuration while a
converted conversation exists. Old builds remain unable to write plaintext
after the physical fence. Account withdrawal stops further enrollment and invalidates pending per-room
approvals, without downgrading an already converted DM. Re-approving the
account does not resurrect those stale room approvals. Pending room withdrawal is irreversible for
that pilot room.

Production flags are the separate DM lifecycle audience
`E2EE_NATIVE_MLS_PRODUCTION_DM_PILOT` and
`VITE_E2EE_NATIVE_MLS_PRODUCTION_DM_PILOT`. The existing device/DM/restart/V3
group prerequisites and exact canonical HTTPS origin remain necessary. Media,
history, global required birth, global existing freeze, wide16, Matrix, preview
and the legacy singleton production pilot are mutually excluded. Use exact
production environment scoping; never inherit production credentials into a
draft Preview deployment. Do not change platform protection to work around an
unverified hosted result.

## Release evidence required

- Migration rehearsal from an exact existing ledger in isolated PostgreSQL,
  consent/STOP and immutable fence contention tests, regular chat regression,
  real authenticated relay tests with synthetic accounts and no external data.
- Real maintained MLS browser test from ordinary DM through signed device
  verification, cutover, bidirectional ciphertext, reload, STOP, old-client
  failure and revocation. Record device and membership limits.
- On the actual hosted canonical origin, validate browser admission, raw Host
  and Origin routing, Better Auth/Redis, CSP/WASM, old worker retirement, a
  nonparticipating browser retaining its PWA, and two independent consenting
  accounts exchanging ciphertext. The hosted check must never collect content,
  key material or credentials. Verify no ordinary downgrade and that STOP
  preserves encrypted access; do not broaden enrollment based on a local
  simulation or a health check alone.
- Review actual cryptographic/dependency provenance and browser security.
  Verify recovery limitations, finite relay history/generation quotas, and
  participant withdrawal before expanding beyond a controlled pilot.

The global E2EE policies remain disabled until a separately reviewed migration
and compatibility release for all supported content types. Deleting legacy
history is neither required to enable encryption nor proof of E2EE.
