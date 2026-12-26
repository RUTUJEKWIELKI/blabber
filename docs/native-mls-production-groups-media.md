# Native MLS private groups and encrypted attachments

This stage extends the ordinary production DM lifecycle to separately gated private group and attachment capabilities. It does not introduce another cryptographic protocol or server. The maintained native MLS browser SDK isolates group traffic keys; a browser's enrolled identity and independently verified contact pins may be reused.

## Security and product boundaries

- Existing ordinary-DM standing permission covers text; optional file permission is separately revocable. It is not permission for group enrollment or file delivery. Group enrollment requires affirmative permission for the exact current accepted roster; file delivery requires explicit account-level file permission. Never infer either from membership, an existing DM opt-in, or an administrator's action.
- The canonical production origin, live session, signed device binding, current participant ACL, current roster and all leaf confirmations remain necessary. No locally cached UI state or group identifier is authority to send.
- Only accepted ordinary private human groups are eligible. Public channels, bots, Spaces, linked projects and calls are not part of this capability. Two to four distinct human owners and at most eight verified device leaves are the current V3 bounds.
- Group setup uses a fresh, explicitly verified MLS generation. No server-provided identity is automatically trusted. Once cut over, an ordinary plaintext composer cannot be reopened by a client failure, member change, withdrawal or operator STOP. A member change requires a newly verified roster/generation before further encrypted delivery. New members do not receive prior encryption secrets; removed members cannot access newly authorized deliveries. Previously received plaintext or downloaded copies cannot be recalled.
- A file has an independent random file key and integrity digest in the authenticated encrypted MLS application payload; the server receives only opaque ciphertext and limited routing/size metadata. Hosted delivery uses a bounded private PostgreSQL ciphertext store, not a public object-store endpoint. Existing V3 media uses the maintained file-WASM codec, not a new browser crypto protocol. A reservation or successful upload is not publication. Binding to the signed application append is atomic.
- Download authorization is rechecked before and after private storage I/O. No public/presigned storage URLs, original name/MIME, server-side thumbnails or plaintext fallback. The receiver verifies integrity and explicitly downloads; untrusted file types are not executed inline. Withdrawing file permission pauses new file delivery and access; it does not erase already attached ciphertext, and a renewed permission may restore access when the same generation remains valid. Retiring a generation deletes its active ciphertext slots, not backup snapshots or previously downloaded copies. Expired incomplete uploads are inaccessible and are reclaimed by bounded opportunistic cleanup on later authorized reservation traffic.
- V3 currently bounds attachments to 3 MiB, generations to 512 total envelopes and the room to eight lifetime generations. Historical attachments may be retired upon generation change and are not recovered through the text archive. Do not market this bounded capability as unlimited or as a full cryptographic audit.

## Operator configuration

These are independent extensions of the ordinary canonical production audience.
Do not set them on localhost, preview, a self-hosted instance, the retired single-room cohort,
or an apex/provider alias. Missing flags default to off; use the literal `true` to opt in.

| Feature | Runtime server flag | Browser build flag |
| --- | --- | --- |
| Ordinary private groups | `E2EE_NATIVE_MLS_PRODUCTION_GROUP_PILOT` | `VITE_E2EE_NATIVE_MLS_PRODUCTION_GROUP_PILOT` |
| Private attachment delivery | `E2EE_NATIVE_MLS_PRODUCTION_MEDIA_PILOT` | `VITE_E2EE_NATIVE_MLS_PRODUCTION_MEDIA_PILOT` |

Both require the already configured ordinary production DM flags and the exact
`https://www.incommon.rocks` origin. Keep local `MEDIA_PILOT`, `GROUP_MEDIA_PILOT`,
`REQUIRED_PILOT`, `EXISTING_POLICY_PILOT` and `V3_CAPACITY_16_PILOT` off.
Apply reviewed migrations **before** enabling runtime and browser capabilities; a
`VITE_` flag requires a new build. Keep the private group admission STOP independent
from route mounting: pause **new** admissions without removing delivery from an
already converted, unchanged roster. A flag change cannot reopen plaintext writes.
The file service uses bounded PostgreSQL storage and does not require a new bucket
or cloud secret. Never put storage credentials or private keys in browser variables.
The isolated secure document remains `/secure-messages`: do not broaden its CSP,
allow a cached service-worker response, or import its codecs into the ordinary shell.

## Release checklist

Before enabling either operator capability, confirm that its separate canonical hosted route and browser build gates reject all wrong origins and old/local/preview flags. Apply only the exact reviewed additive migrations and confirm they preserve current accounts, consent and ordinary history. The new operator group gate starts OFF and never creates participant consent. Verify fresh real browser and PostgreSQL fixtures for private groups, member removal and re-enrollment, offline delivery, media ciphertext upload/receive and tamper denial. For media, verify the production database ciphertext adapter, its aggregate and per-owner/room quotas, its retirement cleanup, and the absence of a public blob route. The existing optional local S3 fixture remains development-only and is not provider-policy proof. No new bucket, secret, or cron is required. Verify expiration cleanup survives intermittent serverless execution. Keep Vercel deployment protections unchanged.

After release, confirm the exact commit and canonical production aliases, monitor aggregate errors, and distinguish evidence of opaque envelope delivery from confirmation that authorized recipients actually decrypted it. No historical plaintext message can be retroactively made end-to-end encrypted.
