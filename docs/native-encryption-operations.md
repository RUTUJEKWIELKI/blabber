# Private encryption: production operations and recovery

The production requirement is a **sending policy**, not a blanket claim that every conversation or historical message is encrypted. New messages in supported ordinary private conversations between people are fenced until participants complete the supported setup, consent and verification. Public channels, bot inboxes, Space/project conversations and calls are excluded. Existing plaintext history cannot become retroactively end-to-end encrypted. Do not infer successful decryption from server state.

## Automatic resilience

- A hosted realtime stream leases at most four minutes, including the session lookup, leaving margin before the 300-second function deadline. Reconnects perform a fresh session lookup. A failed or slow lookup returns 503 with `Retry-After`, never a cached or unauthenticated identity. Both aliases share a bound on unresolved authentication reads; a timed-out request retains its slot until the driver actually settles.
- Secure admission's bounded retries are limited to read-only checks, with explicit account/conversation ownership and cancellation. A stale result cannot authorize a different account, and a denied response is not converted into consent. Enrollment, key operations and sends are not blindly repeated.
- If a browser tab holds an IndexedDB upgrade open, the abandoned request closes its late connection instead of keeping the database locked. The user can retry after closing the conflicting tab. Neither this recovery nor the connectivity UI removes the key vault, journal or pending messages.
- Offline/slow/interrupted checks receive a contextual warning and a safe read-only reconciliation when connectivity returns. A hung manual device setup cannot start a second mutation or auto-navigate based on a late response. Recovery remains explicit when a commitment might have succeeded or key/device trust is ambiguous.

## Admin monitoring

The existing two-factor protected **Admin → Monitoring** view exposes a read-only private-encryption diagnostic. Its route-mount receipts are taken after server route registration (not from client flags), and its policy/capacity counts use a single aggregate query. The diagnostic has a deadline and coalesces outstanding reads while the database driver settles; it never includes user IDs, message/ciphertext, key material, filenames, or trace payloads. Missing tables, invalid counts and failed reads mean *unavailable*, not healthy. A ready route, policy, account consent or ciphertext is not evidence that a recipient can decrypt.

| Warning | Operator response |
| --- | --- |
| Required DM/group route or admission missing | Review the verified deployment origin and transport configuration. Do not turn off protections, fabricate consent or reopen plaintext writes. A deliberate enrollment stop must be distinguished from unexpected configuration. |
| Setup expired | Participants must explicitly restart the supported setup and renew verification as requested. Never delete or auto-replace keys. |
| Private group above four members | The currently deployed ordinary-private-group limit is four. Do not silently downgrade or remove participants on someone else's behalf. |
| Current generation at 480+ events | Plan capacity before the 512-event bound. This includes non-application protocol events; it is not a count of messages decrypted. |
| Final generation exhausted or expired | Report the hard capacity boundary to the affected participants without resetting or reopening their conversation. The current supported protocol has eight generations. |
| Consent without an active registered device | The participant can complete device setup; this count is not evidence of malicious activity or key loss. |

An awaiting-conversion count is normal during onboarding. A policy correction requires an explicit operator decision; this panel has no write or force-convert button. For actual private-message exchange verification, participants must independently confirm that the recipient can decrypt after reconnect or refresh. Do not ask for recovery keys or message plaintext in issue reports.

## Release validation

Use synthetic consenting accounts in an isolated database and browser. Exercise a stale tab, blocked IndexedDB upgrade, late response, owner change, offline/online transition, permanent admission refusal, and server-side expiry. Verify no consent/send replay, downgrade or key-store destruction. Test actual hosting health and error logs after rollout; distinguish connectivity from encryption guarantees. Existing cryptographic protocol and storage limits are unchanged by these recovery systems.
