# incommon.js

Typed Node.js 22+ client for incommon. ES modules, no runtime dependencies.
Three clients, one per credential kind:

- **`IncommonClient`** — Bot API v1 with a posts token (`ibot_…`):
  `me()`, `listPosts()`, `publishPost(content)`, plus OAuth helpers
  (`createOAuthRequest`, `exchangeOAuthCode`).
- **`IncommonBotInboxClient`** — bot DM inbox with a direct token
  (`ibdm_…`): `listThreads()`, `readThread(threadId)`,
  `sendMessage(threadId, content)`.
- **`IncommonSessionClient`** — the full user API with a session cookie:
  every tRPC procedure (447 at this revision, generated manifest in
  `src/procedures.ts`), email sign-up/sign-in/sign-out, presigned
  uploads, abandoned-upload cleanup, and the realtime SSE stream.

```js
import { IncommonClient } from "incommon.js";

const client = new IncommonClient({
  origin: process.env.INCOMMON_ORIGIN,
  token: process.env.INCOMMON_TOKEN,
});
const { owner } = await client.me();
const posts = await client.listPosts();
console.log(owner.username ?? owner.id, posts.length);
```

Session client example — acts as the signed-in user, so keep the cookie
server-side exactly like a token:

```js
import { IncommonSessionClient } from "incommon.js";

const client = new IncommonSessionClient({ origin: process.env.INCOMMON_ORIGIN });
await client.signIn(process.env.INCOMMON_EMAIL, process.env.INCOMMON_PASSWORD);

// Every procedure, grouped by router namespace:
const me = await client.myUsername();
const profile = await client.api.user.profile({ username: me.username });
await client.api.post.create({ content: "Hello from incommon.js" });

// Uploads: presign + PUT, then attach the publicUrl — or clean up.
// The presigned uploadUrl is validated before the PUT (https required,
// http only on loopback); pass storageHosts: ["files.example.com"] in
// the client options to also pin uploads to your storage host.
const { key, publicUrl } = await client.uploadMedia({
  purpose: "story", contentType: "image/png", body: pngBytes,
});
await client.deleteUpload(key); // abandoned draft; referenced objects are kept

// Realtime events (SSE), until the signal aborts:
for await (const event of client.events()) console.log(event.type);
```

Errors are `IncommonError` with a stable `code` (including
`username_required`, `username_taken`, `username_reserved`), HTTP
`status`, `retryAfterSeconds`, and for tRPC calls the `procedure`,
`trpcCode` and `serverMessage`. No client retries writes automatically.

Procedure coverage is generated from the API inventory and guarded by a
completeness test: after adding a tRPC procedure, run
`npm run generate:procedures` (in the monorepo) so the manifest and the
`client.api` proxy pick it up.

Use a read-only token for the bot example. Obtain it under
**Settings → Account → Bot API**. Keep credentials and PKCE state on
your server and out of logs.

This checkout is a source preview. Run `npm pack` from this package
directory after installing the monorepo dependencies, then install the
generated tarball in a separate project. See the
[SDK guide](../../apps/fumadocs/content/docs/sdk.mdx) and
[OAuth app guide](../../apps/fumadocs/content/docs/bot-oauth.mdx).
