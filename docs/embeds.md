# Embeds and sharing (Discord, Facebook, X, websites)

incommon has public share/embed surfaces served by the server
(`apps/server/src/embed.ts`). Thanks to them, a link to a post or profile
pasted on Discord, Facebook, X, Telegram, etc. renders as
a card with content, and a post or profile can be embedded on any site.

In the app: the **Share** button on a post and on a profile opens a dialog
with a card preview, link copying, Facebook / X /
Telegram / WhatsApp / LinkedIn / Email buttons, and embed code (iframe or
script) with a light / dark / auto theme choice. Discord has no share
button — the dialog copies the link and suggests pasting it in a channel; the embed
is then rendered by Discord itself based on the Open Graph meta.

## Invite previews and private groups

Conversation invite links show generic PNG artwork by default. Opening
a card does not redeem its code or expose membership. An active owner
or administrator can opt in to show just the conversation name, photo
and banner in the link preview. This makes those fields public to
anyone who can retrieve the preview, not the conversation itself.
The public PNG places the group's cover and icon first, with the
conversation name below them. The generic invitation caption belongs
to the preview metadata, not on top of a group's artwork. When a group
has no photo or cover, the card uses a neutral illustration instead.

A personalized card references a separate read-only image ID at
`/og/invite-card/<public-id>.png`, not the invitation credential. The
server rechecks the ID and opt-in each time and serves it with
`no-store`. Disable the setting or reset the link to invalidate the
card. External services might keep previously fetched copies despite
those headers; no application can recall a preview already copied.


## Share links (Open Graph + Twitter Card)

| URL | What it shows |
| --- | --- |
| `GET /s/posts/:id` | Post card: `og:type=article`, content as the description, author, date, OG image, oEmbed link. Readers can preview the public post, open it in the app or sign up to join its discussion. |
| `GET /s/profiles/:id`, `GET /s/users/:username` | Public profile card: `og:type=profile`, bio as the description when present, and a first-party PNG. The ID link works without a username; both routes link to the profile in the app. |
| `GET /s/explore`, `GET /s/tags/:tag` | Discovery and hashtag cards use localized first-party PNGs. The images contain interface text or the hashtag, not feed items. |
| `GET /s/` (also `/s`, `/s/home`) | Home page card. |

Use the `/s/…` links for a preview across clients and deployments. On
Vercel, recognised link crawlers also get these previews from app links to
`/posts/:id`, `/profile/:id`, `/users/by-username/:username`,
`/explore` and `/tags/:tag`. The app routes are unchanged for readers. A nonexistent or restricted post/profile returns `404` with
`noindex` to the preview request.

Open Graph and oEmbed thumbnails are first-party 1200×630 PNGs:
`/og/posts/:id.png`, `/og/profiles/:id.png`, and
`/og/users/:username.png`. Explore and tags have their own PNG routes;
`/og/default.png` is the fallback site card.
The image endpoint checks the same live public audience as the HTML preview
and returns `404` if access changes. Post and profile cards are sent with
`Cache-Control: no-store`; third-party services can keep their own copies.
The post, profile, discovery and site cards share the same first-party
ink-and-cyan raster design. A post card displays the author name and handle,
its actual text excerpt, and verified public like, direct reply and repost
counts. A supported first-party avatar or attached image can be included
when its exact public upload key belongs to the author; unavailable, external,
unsupported or oversized images fall back to initials or text. The server
reads only the configured public storage bucket, never the submitted URL,
and decodes bounded, static raster images. Existing Open Graph `.svg` links
redirect to PNG equivalents. A renderer failure serves the bundled site PNG.

Metadata advertises a fixed design revision (`v=3`) in the public PNG
URL, so a client that fetches the new metadata does not reuse the previous
image URL. Canonical share URLs and live visibility checks are unchanged.
Some services cache the whole preview page, not just its image; adding
`?preview=3` to a public share URL (or `&preview=3` if it already has a
query) may prompt a fresh fetch, but Incommon cannot force a third party
to invalidate a card it has already cached.

## oEmbed

```
GET /oembed?url=<share-url>&format=json[&maxwidth=560][&maxheight=1200]
```

Returns oEmbed 1.0 `type: "rich"` with `provider_name`, `author_name`,
`author_url`, and `html` containing the embed iframe, plus a first-party
PNG thumbnail. Only supported post and profile paths are accepted:
`/s/posts/:id` or `/posts/:id`, `/s/profiles/:id` or `/profile/:id`,
and `/s/users/:username` or `/users/by-username/:username`.
Absolute URLs must use the configured HTTP(S) web or server origin;
the branded HTTPS apex/www domains are recognized aliases when configured.
Root-relative paths are also accepted. The service resolves the path
against Incommon's own public records and never fetches the submitted URL.
A format other than `json` returns 501. The returned width and initial
height follow the supplied limits (1–560px wide and 1–1200px high) and
the estimated height of the actual public content.
Share pages declare the endpoint via
`<link rel="alternate" type="application/json+oembed">`, so tools
supporting oEmbed discovery (e.g. WordPress) will find it themselves.

## Embed on a site (iframe)

```html
<iframe
  src="https://api.your-domain.com/embed/posts/POST_ID?theme=auto"
  title="Post on incommon"
  width="560" height="340"
  style="border:0;max-width:100%"
  loading="lazy" allowfullscreen></iframe>

<iframe
  src="https://api.your-domain.com/embed/users/USERNAME?theme=dark"
  title="Profile on incommon"
  width="560" height="320"
  style="border:0;max-width:100%"
  loading="lazy" allowfullscreen></iframe>
```

The `theme` parameter: `light`, `dark`, or `auto` (default, follows
`prefers-color-scheme`). The widget is standalone HTML with inline CSS
(design v2), with no JS required to render. Profile share pages display
a public preview and a link into the app rather than redirecting visitors
automatically. The widget sends the parent only a bounded resize signal,
`{type: "incommon:embed-resize", height}`, without revealing its URL.
Responses use a restrictive content security policy (`frame-ancestors *`
permits embedding, while the inline resize script is hash-authorized),
`Cache-Control: no-store`, and `noindex`.

## Embed via script (auto-resize)

```html
<blockquote class="incommon-embed" data-post-id="POST_ID" data-theme="auto">
  <a href="https://api.your-domain.com/s/posts/POST_ID">Post on incommon</a>
</blockquote>
<script async src="https://api.your-domain.com/embed.js"></script>
```

For a profile: `data-username="USERNAME"` instead of `data-post-id`.
`embed.js` replaces such blockquotes (and elements with
`data-incommon-post` / `data-incommon-user`) with an iframe, starting
at 340px for posts or 320px for profiles, and adjusts its height based on
validated `postMessage` signals from the expected origin and window.

## Privacy model — important

Shares, embeds, Open Graph images, oEmbed, feeds and the sitemap use the same
**signed-out** policy. They do not authenticate a viewer. A block limits
signed-in interactions but cannot revoke anonymous access to a public post.
Use a limited audience or a private profile when needed.

- The post must be top-level, published, not deleted or hidden by moderation,
  and have matching, explicitly public author metadata. Missing or unknown
  visibility, spoilers and content warnings are excluded. Never make legacy
  posts public by inference. Only the first post in a multi-post thread
  can be shown here. Quoted content must pass independently.
- Private, suspended, deactivated and pending-deletion accounts are excluded.
  Website, location and follower counts respect their signed-out settings.
  No email, date of birth, gender or phone number is selected. Post embed
  engagement counts include visible public accounts and eligible direct replies
  only. A count is omitted when it exceeds the verification budget or cannot
  remain current during rendering, rather than inventing a value.
- Reads use a fresh database snapshot. Unavailable entries return 404 or are
  omitted from lists. A failed policy lookup aborts the request. Responses
  carrying account or post data use `Cache-Control: no-store`. Purge old
  CDN entries when releasing this change. The new service worker drops
  older incommon app-shell caches on activation.
- Removing a public post cannot recall a copy already saved by a third-party
  crawler, feed reader or visitor. Uploaded post media uses public object URLs
  independently of the surrounding post. Revoking a post is not object revocation.

RSS, JSON feeds, sitemaps, share cards, oEmbed and widgets require a
`post_meta_social` record matching **both** the post and its author,
with `visibility = public`, no spoiler flag and no content warning.
A quoted post must independently qualify. Unavailable accounts (private,
deactivated, suspended or pending deletion), moderated or trashed posts,
and material rejected by the content policy are omitted. Audience and
account checks do not fall back to publishing content if the database
is unavailable. Responses containing user data use `no-store`; this
cannot remove copies saved previously by external crawlers.

**Upgrade:** existing unmarked posts remain usable in the signed-in app,
but are not exported. Do not guess their intended audience or mass-fill
public metadata. Authors can explicitly select public visibility for
posts they wish to share. Apply all tracked migrations before rollout.
Candidate limits are applied before final screening, so a feed may
return fewer entries than its maximum even with older public posts.

## Production requirements (env)

No new variables. The server uses the existing ones:

- `CORS_ORIGIN` — the public origin of the web app (redirects,
  links in widgets, `provider_url`);
- `BETTER_AUTH_URL` — the public origin of the server (`/s/...`,
  `/embed/...`, `/oembed` links, OG images);
- web: `VITE_SERVER_URL` — the same server origin, from which the share
  links in the dialog are built.

In production all three must be public HTTPS addresses,
otherwise crawlers will not fetch the meta or images.

## Quotes and polls in the widget

The `/embed/posts/:id` widget also shows — read-only, with no way to
vote — the quoted post (author + content, link to the post) and the poll:
options with a bar, percentage, and vote count, the total vote count, and the
end date ("Ends …" / "Poll ended …"). A quote from a private account or a
post awaiting publication (including an overdue one) is not shown.

## Explore and tags (share)

| URL | What it shows |
| --- | --- |
| `GET /s/explore` | OG card of the Explore page; a human lands on `/explore` in the app. |
| `GET /s/tags/:tag` | OG card of `#tag`; a human lands on `/tags/:tag`. An invalid tag → 404 with `noindex`. |

## Sitemap and robots

- `GET /sitemap.xml` — the web app home page, `/s/explore`,
  public profiles (`/s/users/:username`, without private accounts, limit
  5000), and up to 500 recent public top-level posts
  (`/s/posts/:id`) with `lastmod`.
- `GET /robots.txt` — `Allow: /`, `Disallow: /embed/` and `/oembed`
  (widgets and the oEmbed endpoint are not to be indexed), and a
  `Sitemap:` link to the sitemap on the server origin.

## RSS and JSON feeds

| URL | Format |
| --- | --- |
| `GET /rss/users/:username.xml` | RSS 2.0, up to 50 recent public posts (top level). |
| `GET /rss/tags/:tag.xml` | RSS 2.0, up to 50 recent public top-level posts with the exact hashtag `#tag` (not `#taggy`). |
| `GET /feed/users/:username.json` | JSON Feed 1.1, the same posts as the user's RSS. |

The RSS channel has `atom:link rel="self"`, each entry has a `guid` (share link),
`pubDate`, and author; the entry link leads to the post in the app.
A private or nonexistent user → 404. Hashtags are computed
from post content (there is no separate hashtag table).

## Link preview (`/link-preview`)

External previews are disabled. The composer keeps ordinary links in the
post text without sending draft URLs to a preview service. This does not
remove existing cards or affect sharing incommon posts and profiles.

The legacy `GET /link-preview` route ignores its query and returns HTTP
`503` with `{ "error": "link_preview_disabled" }` and `Cache-Control: no-store`.
Clients should skip the card without retrying. Purge any previously cached
preview responses when deploying this change.

There is no runtime switch to enable outbound preview requests. Revisit
this only with an isolated fetcher that enforces a public-only network
boundary on every connection, including redirects.

## Health

```
GET /health
→ { "status": "ok", "version": "0.1.0", "uptime": <seconds>, "db": "ok", "timestamp": "<ISO>" }
```

`db` is checked with a `SELECT 1` query with a 2 s timeout; on a database
error the response is 503 with `status: "degraded"` and `db: "error"`. The endpoint
does not reveal environment variables or secrets. The version is the
`SERVER_VERSION` constant in `apps/server/src/platform.ts` (the server's `package.json`
has no `version` field).
