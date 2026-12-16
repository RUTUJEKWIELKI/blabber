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

## Share links (Open Graph + Twitter Card)

| URL | What it shows |
| --- | --- |
| `GET /s/posts/:id` | Post card: `og:type=article`, content as the description, author, date, OG image, oEmbed link. A human is redirected to `/posts/:id` in the app. |
| `GET /s/users/:username` | Profile card: `og:type=profile`, bio as the description, avatar or OG image. Redirect to the profile in the app. |
| `GET /s/` (also `/s`, `/s/home`) | Home page card. |

These are the links (`/s/...`, on the server origin) to paste on Discord
and Facebook — not links to the SPA, which requires login and has no meta
for crawlers. A nonexistent post/profile returns 404 with `noindex`.

OG image: if the author has an avatar (a raster at a URL), it is used as
`og:image`. Otherwise the server generates a 1200×630 SVG card:
`/og/posts/:id.svg`, `/og/users/:username.svg`, `/og/default.svg`.
**Limitation:** Facebook handles SVG in `og:image` poorly and may
show the card without an image (title and description work normally). Discord and X
handle it better, but that is not guaranteed either. A raster
PNG would require a graphics dependency or a binary file in the repo —
deliberately deferred; the user's avatar takes precedence when it exists.

## oEmbed

```
GET /oembed?url=<share-url>&format=json[&maxwidth=560]
```

Returns oEmbed 1.0 `type: "rich"` with `provider_name`, `author_name`,
`author_url`, and `html` containing the embed iframe. Only our own
`/s/posts/:id` and `/s/users/:username` paths are accepted (the host can
be the web or server origin). A format other than `json` → 501.
Share pages declare the endpoint via
`<link rel="alternate" type="application/json+oembed">`, so tools
supporting oEmbed discovery (e.g. WordPress) will find it themselves.

## Embed on a site (iframe)

```html
<iframe
  src="https://api.your-domain.com/embed/posts/POST_ID?theme=auto"
  title="Post on incommon"
  width="560" height="240"
  style="border:0;max-width:100%"
  loading="lazy" allowfullscreen></iframe>

<iframe
  src="https://api.your-domain.com/embed/users/USERNAME?theme=dark"
  title="Profile on incommon"
  width="560" height="220"
  style="border:0;max-width:100%"
  loading="lazy" allowfullscreen></iframe>
```

The `theme` parameter: `light`, `dark`, or `auto` (default, follows
`prefers-color-scheme`). The widget is standalone HTML with inline CSS
(design v2), with no JS required to render; it sends the parent a
`postMessage` `{type: "incommon:embed-resize", height}`. Responses
have `Content-Security-Policy: frame-ancestors *`, `Cache-Control: no-store`, and `noindex`.

## Embed via script (auto-resize)

```html
<blockquote class="incommon-embed" data-post-id="POST_ID" data-theme="auto">
  <a href="https://api.your-domain.com/s/posts/POST_ID">Post on incommon</a>
</blockquote>
<script async src="https://api.your-domain.com/embed.js"></script>
```

For a profile: `data-username="USERNAME"` instead of `data-post-id`.
`embed.js` replaces such blockquotes (and elements with
`data-incommon-post` / `data-incommon-user`) with an iframe and adjusts the
height based on `postMessage`, validating the sender's origin.

## Privacy model — important

Posts and profiles in the app are behind login, but the share/embed
surfaces are **public and read-only**, because Discord's crawler and an external
site have no session. Only data already visible to
logged-in users is shared:

- post: content, author (name, @username, avatar), date, like
  and reply counts;
- profile: name, @username, avatar, bio, website, city/country,
  post/follower/following counts.

**Never** exposed: email, date of birth, gender, or phone
number (the queries in `embed.ts` select only public fields).
Consequence: anyone who knows a `/s/posts/:id` link or a username can
see the content without an account. Private accounts (`User.isPrivate`) are
excluded from these surfaces: their posts and profiles return 404, they are not
in the sitemap or feeds, and a quote from a private account is skipped
in the widget. Posts scheduled for the future (`Post.scheduledAt`)
are also hidden until publication.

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
post scheduled for the future is not shown.

## Explore and tags (share)

| URL | What it shows |
| --- | --- |
| `GET /s/explore` | OG card of the Explore page; a human lands on `/explore` in the app. |
| `GET /s/tags/:tag` | OG card of `#tag`; a human lands on `/tags/:tag`. An invalid tag → 404 with `noindex`. |

## Sitemap and robots

- `GET /sitemap.xml` — the web app home page, `/s/explore`,
  public profiles (`/s/users/:username`, without private accounts, limit
  5000), and the latest 500 public top-level posts
  (`/s/posts/:id`) with `lastmod`.
- `GET /robots.txt` — `Allow: /`, `Disallow: /embed/` and `/oembed`
  (widgets and the oEmbed endpoint are not to be indexed), and a
  `Sitemap:` link to the sitemap on the server origin.

## RSS and JSON feeds

| URL | Format |
| --- | --- |
| `GET /rss/users/:username.xml` | RSS 2.0, the user's latest 50 public posts (top level). |
| `GET /rss/tags/:tag.xml` | RSS 2.0, the latest 50 public posts with the exact hashtag `#tag` (not `#taggy`). |
| `GET /feed/users/:username.json` | JSON Feed 1.1, the same posts as the user's RSS. |

The RSS channel has `atom:link rel="self"`, each entry has a `guid` (share link),
`pubDate`, and author; the entry link leads to the post in the app.
A private or nonexistent user → 404. Hashtags are computed
from post content (there is no separate hashtag table).

## Link preview (`/link-preview`)

```
GET /link-preview?url=<https://…>
→ { "url": "<final URL>", "title": …, "description": …, "image": …, "siteName": … }
```

The server fetches the page and returns Open Graph metadata (with Twitter Card /
`<title>` / meta description fallbacks); fields can be `null`.
CORS: only the web app origin (`CORS_ORIGIN`), never `*`.

SSRF protection: only `http`/`https`, a URL with credentials is rejected,
blocked are `localhost`, `*.localhost`, `*.local`, single-label names
(intranet), and private/loopback/link-local/reserved IP literals —
IPv4 (`0/8`, `10/8`, `127/8`, `169.254/16`, `172.16/12`, `192.168/16`,
CGNAT `100.64/10`, multicast/reserved) and IPv6 (`::1`, `::`,
`fc00::/7`, `fe80::/10`, multicast, IPv4-mapped addresses). At most
3 redirects, each revalidated; 4 s timeout; only
`text/html`; the response is read as a stream up to 512 KB. Errors: 400
(disallowed/missing URL), 502 (upstream), 504 (timeout).

**Limitation:** hostnames are not resolved via DNS before
fetching, so a public name pointing to a private address
(DNS rebinding) is not detected — IP literals and local names
are blocked, not DNS results.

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
