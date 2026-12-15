# E2EE plan (end-to-end encryption)

Status: 🔵 **plan, zero implementation** (2026-12-15, Stage 2).
Today messages, chats, and media are **not** end-to-end encrypted: the
server sees the content (transport is protected by TLS, data in the
database and bucket is readable by the operator). The interface does not
show padlocks or suggest E2EE, and it should stay that way until the
criteria at the end of this document are met.

## Threat model and scope

E2EE is meant to protect content from: the server operator (including
compromise of the database/bucket), passive observation of the
infrastructure, and compelled disclosure of data from the server. It does
**not** protect against: a compromised recipient device or a malicious
client, and it does not hide metadata (who talks to whom, when, message
sizes, group membership) — metadata must be minimized separately and
described honestly.

Target scope, in order:

1. 1:1 DM messages (text + attachments).
2. Group conversations (small chat groups).
3. LiveKit conversation media (audio/video/screen) — a separate mechanism
   (frame encryption), independent of the message protocol.
4. Out of scope at the start: public channels, live rooms, broadcasts,
   posts (content that is public/semi-public by definition), server-side
   content search (with E2EE, local only).

## Protocol choice: Signal Double Ratchet vs MLS

| Criterion | Signal (X3DH + Double Ratchet, sender keys for groups) | MLS (RFC 9420) |
|---|---|---|
| 1:1 DM | A mature standard, forward secrecy + post-compromise security per message | Works, but heavier (a 2-person group) |
| Groups | Sender keys: simpler, weaker guarantees when membership changes, no full PCS for the group | Designed for groups: efficient rekey on join/leave, PCS, scaling to large groups |
| Multi-device | Sessions per device (fan-out), known patterns (Signal/WhatsApp) | Tree leaves per device; natural, but fewer ready-made UX patterns |
| Libraries | `libsignal` (official, Rust + bindings; AGPL license — requires legal analysis for this project), `vodozemac` (Olm/Megolm from Matrix, Apache-2.0) | OpenMLS (Rust, MIT/Apache; WASM), `mls-rs` (AWS, Apache-2.0), TS implementations less mature |
| Browser maturity | libsignal has a WASM/JS build used in production; vodozemac has WASM | OpenMLS via WASM — works, but the web ecosystem is younger, audits narrower |
| Interoperability | None (a de facto protocol, not an RFC) | An IETF standard, future interoperability |

**Working recommendation** (to be confirmed by a prototype and a license
review):

- DM: Double Ratchet via **vodozemac** (Olm), or libsignal if the AGPL
  license is acceptable. The licensing decision is blocking and is made
  before any code.
- Groups: **MLS (OpenMLS via WASM)** right away, instead of sender keys —
  we avoid a group-protocol migration in the future; the cost is a younger
  ecosystem and the need for our own testing.
- A unified alternative: MLS for DM as well (one library, one key model).
  Consider it in the prototype if OpenMLS WASM turns out stable in the
  target browsers; the price is the lack of mature UX patterns for DM
  (e.g. history after adding a device).
- LiveKit media: livekit-client's built-in E2EE (insertable streams /
  frame cryptor) with the room key distributed over the E2EE message
  channel. Note: the SFU still sees metadata and cannot then do
  server-side recording/transcription; browser support (Safari) needs to
  be verified.

## Device key management

- Each device (browser/installation) generates locally: an identity key, a
  signed prekey, and a pool of one-time prekeys (Signal) or key packages
  (MLS). Private keys never leave the device in plaintext form; in the
  browser they are kept in IndexedDB as non-extractable `CryptoKey`s where
  the protocol allows it (WASM libraries may require their own stores —
  assess the XSS risk: E2EE on the web is only as strong as the integrity
  of the delivered JS; consider CSP, SRI, and build signatures).
- The server maintains a **public-key directory** (prekeys/key packages)
  with rotation and pool replenishment; the server can substitute a fake
  key (MITM), so identity verification (below) and/or key transparency is
  needed.
- Losing a device = losing local history, unless the user enables an
  **encrypted backup** (backup key from a password/PIN, Argon2id, the
  server stores only ciphertext). Backup is opt-in and a separate product
  decision, because it changes the threat model.
- Rotation: signed prekey periodically, one-time prekeys single-use, an
  MLS epoch on every group-membership change; device compromise requires
  revoke and rekey of all groups.

## Identity verification

- Safety numbers / a QR code from the identity-key fingerprints of both
  sides (DM) and the device list; the UI shows a "verified" state per
  contact/device and warns on key change (TOFU with an explicit alarm, not
  silent acceptance).
- For MLS groups: verification of member credentials and signaling when a
  new device joins.
- Long-term: a key transparency log (append-only, auditable), so key
  substitution by the server is detectable without manual verification by
  every user.

## Multi-device

- Each device has its own keys and is a separate recipient (fan-out for
  DM, a separate MLS leaf for groups); adding a device requires approval
  from an existing device (QR/code) or recovery from the encrypted backup.
- A new device does not get history from before it joined (DM: no session
  keys; MLS: no earlier epochs) — the UX must say this plainly, and
  history sync between one's own devices (if at all) goes over a separate
  encrypted channel.
- A device list and revoke in account settings; revoke forces a group
  rekey and prekey rotation.

## Data migration and coexistence

- E2EE enabled **per conversation** (new DM conversations by default,
  existing ones with both sides' consent); history from before enabling
  stays on the server in plaintext form and is marked in the UI as
  unencrypted — we do not pretend the migration retroactively protects it.
- After E2EE is enabled, the server stores only ciphertext + routing
  metadata; attachments are encrypted with a random key per file, the key
  in the encrypted message, the blob in the bucket without public read for
  those objects (a separate prefix/policy from `uploads/*`).
- Server-side features that depend on content (search, link previews,
  moderation, push notifications with content) for E2EE conversations work
  only locally or in reduced form (push without content); this must be
  planned before enabling, not after.
- A client without E2EE support (an older version) cannot send a plaintext
  message to an E2EE conversation — a block with a message, zero silent
  fallback to plaintext.

## Rollout stages (proposed)

1. Licensing decision + a library prototype in the browser (DM between two
   browsers, measuring WASM size and time).
2. A key directory on the server + device registration + safety numbers,
   without changing sending (shadow mode).
3. Opt-in DM E2EE for new conversations; attachments; push without content.
4. Multi-device (adding/revoke) + opt-in encrypted backup.
5. MLS groups; LiveKit media E2EE with key distribution over chat.
6. Key transparency; an external audit; only then marketing communication.

## Criteria for declaring "E2EE" in the product

A feature may be called E2EE only when **all** points are met for the
given scope (e.g. DM separately, groups separately):

- [ ] Content and attachments leave the device only as ciphertext; the
      server has no keys and no path to recover them (apart from the
      user's explicit, opt-in backup).
- [ ] No silent fallback to plaintext on errors, old clients, and new
      devices.
- [ ] Identity verification available in the UI, a key change raises an
      alarm.
- [ ] Forward secrecy and post-compromise security in line with the
      protocol (interoperability tests/known library test vectors).
- [ ] Metadata described honestly in the privacy policy and the UI (what
      the server still sees).
- [ ] A security review (internal + an external audit before wide rollout)
      and a key-compromise response plan.
- [ ] User documentation: what E2EE protects, what it does not, what
      happens after losing a device.
