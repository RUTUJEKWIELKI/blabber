# Invite and share links

Treat invite codes as capabilities. A link preview must never resolve the invite, reveal its code, fetch a remote image supplied by it, or add someone to a conversation. Use generic artwork and copy. Fetch private metadata and complete a join only on the first-party authenticated application, after a deliberate action.

| Surface | Link emitted by the app | Receiving behavior |
| --- | --- | --- |
| Chat group or channel | `/messages?invite=<48 lowercase hex characters>` | Opens a prefilled field; only **Join** redeems the code. Moderators can create or rotate the code, which invalidates the previous one. DMs don't have invite links. |
| Sticker pack | `/messages?stickerPack=<36 lowercase hex characters>` | Authenticated recipients can preview the pack. Only **Install** installs it. This is a share link, not a chat invitation. |
| Staff-issued beta admission email | `/register?invite=BETA-XXXXX-XXXXX` | Opens the registration form with the code prefilled. Admission, availability, and expiration are determined by the server, not by a preview. The admin Copy control shares the bare code. |
| Community invitation, including Aurora | `/register#join=<43 base64url characters>` | The fragment is case sensitive and the client removes it before using the dedicated preview/accept POST endpoints. Never turn it into a query or pass it to an image API. This is distinct from beta admission and does not bypass closed registration. |
| Events, Spaces and public channel listings | Normal app or directory links | A link to a listing is not a bearer invite and must not imply membership or access. |

The Messages inbox also accepts fragment links (`/messages#invite=…` and
`/messages#stickerPack=…`). The legacy query formats remain valid. For a signed-out
visitor on the same origin and browser tab, only an expiring copy of the validated
code is held in session storage. The login URL and identity-provider callback
carry a fixed resume marker, not the code. The marker is consumed when Messages
reopens. No join or install happens automatically. A resumed link expires after
20 minutes; reopen the original invite if it takes longer or if the sign-in flow
opens in a different tab or browser.

## Regression checklist

- Use local generated or explicitly synthetic codes, never a customer's invite.
- Test legacy query and fragment links as a signed-out visitor. Log in and verify
  the browser ends on a clean Messages URL and that nothing is joined before
  pressing **Join**.
- Open a sticker share and verify that preview waits for sign-in and installation
  waits for an explicit click.
- Verify malformed, repeated, and wrong-route parameters do not turn into a
  continuation. Ensure external return destinations are still rejected.
- Verify invite presentation does not look up membership or resolve external
  image links. Revoked or expired invitations must not appear usable based on art.
- Treat beta admission and community acceptance as separate flows. Never copy a
  community fragment into HTTP query strings, telemetry, redirects, or image URLs.
