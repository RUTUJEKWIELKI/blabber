# incommon.js

Typed Node.js 22+ client for incommon Bot API v1. ES modules, no runtime dependencies.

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

Use a read-only token for the example. Obtain it under **Settings → Account → Bot API**.
The SDK also exports `createOAuthRequest` and `exchangeOAuthCode` for installations
with OAuth apps enabled. Keep credentials and PKCE state on your server and out of logs.
The SDK does not have access to DMs or SSE, and cannot use browser session cookies.

The SDK does not retry writes. If a publish times out, check the timeline before retrying.

This checkout is a source preview. Run `npm pack` from this package directory after
installing the monorepo dependencies, then install the generated tarball in a separate project.
See the [SDK guide](../../apps/fumadocs/content/docs/sdk.mdx) and
[OAuth app guide](../../apps/fumadocs/content/docs/bot-oauth.mdx).
