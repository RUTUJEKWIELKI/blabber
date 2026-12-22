# Social layer (Stage 3)

Publication depends on the social tables. Verify migration
`20261215050000_social` before deployment. Missing metadata is never
evidence of a public audience. Do not bulk-mark unclassified posts public.

**Rollout order:** upgrade all API replicas before serving the new composer.
Older APIs ignore the new `meta` field. Older composers must refresh before
creating another top-level post: the API rejects writes that defer audience
selection until after publication. Do not roll back to an old API while new
composers are active.

## Scope

### 1. Friends (`/friends`, `social.*`)
- `Friendship`: one row per pair (canonical id ordering),
  `pending|accepted`, `requestedById`, close-friend flags **per side**
  (`closeByA/closeByB`), `since` = the moment of acceptance. A reciprocal
  invitation accepts. Independent of follow; a block rules out an invitation.
- `FriendList`/`FriendListMember`: the owner's private lists (max 20),
  members only from among accepted friends; removing a friend
  also removes them from the lists.
- Anniversaries: `since` + years and days until the anniversary in the UI (list and a section
  of upcoming ones ≤30 days).
- Birthdays: recipient opt-in (`SocialPrefs.birthdayReminders`, off by
  default) + only friends with `showBirthday=true` (owner opt-in);
  upcoming 30 days.
- Shared memories: posts by both sides older than 7 days with a photo or
  an `@username` mention of the other side, filtered by visibility.
- Post visibility: `PostMetaSocial.visibility`
  (`public|friends|closeFriends|list|onlyMe`) + `friendsListId`.
  Enforced in `post.list`, `post.byId`, `post.topWeek` via
  `lib/social.ts: filterPostsByVisibility`. Missing metadata does not grant
  access to other viewers. Filtering after `take` can shorten a feed page.

### 2. Stories 2.0
- `StoryMeta`: audience `everyone|closeFriends|custom` (+ a list of ids),
  `highlightId`, `archived`, co-authors JSON (`invited|accepted|declined`),
  elements JSON, `mediaType`. A legacy story without meta = everyone.
- Canvas editor (`components/social/story-editor.tsx`): backgrounds from a palette of
  solid colors (no gradients), photo/video, text and emoji stickers
  with % positions, freehand drawing (% points + a palette color),
  poll/quiz/question/countdown as elements, audience selection
  (custom = friend checkboxes), co-author invitations.
- Video: the `purpose=story` presign now accepts `video/mp4|webm`
  (`lib/s3.ts: ALLOWED_STORY_TYPES`); the story size limit is unchanged
  (8 MiB — longer video requires raising the cap and an s3 test).
- Interactions (`StoryInteraction`, unique per user/element/kind):
  poll votes with % results, a quiz with the correct answer, an answer to a
  question, a countdown reminder. The author sees the answers and the list of
  viewers (`storyViewers` + `storyInteractions`).
- Reactions and text replies go through DM: it creates/finds a 1:1
  conversation and sends a message in the chat DB (blocks and the request for private
  accounts as in `chat.createDm`).
- Highlights (`StoryHighlight`) on the profile — they also work after the story
  expires; a private archive (archived + expired, restore only
  before expiry); audience control after publishing
  (`setStoryAudience`).
- The stories bar uses `social.listStories2` (following + friends +
  co-authored). Both current and legacy story feeds, view receipts and
  interactions enforce the audience and the account boundary on the server.
  A private author requires an approved follow even for an invitation or
  custom audience; accepting a co-author invitation never overrides a block.
  Muting hides a story from discovery, not from an otherwise allowed direct
  view. Explicitly archived stories leave other viewers' highlights; ordinary
  expiration does not remove a highlight. Non-owners see a stored cover only
  when it belongs to a story they can still view in that highlight. Only
  poll/quiz choices have public response counts; free-text answers are private.

### 3. Profiles 3.0
- `ProfileMeta`: layout `classic|compact|gallery`, aboutMe, favoriteMusic,
  featuredMedia (JSON of URLs), colorTheme (solid), pronouns,
  interestsSection, guestbookEnabled, domain + token + verifiedAt.
- Guestbook (`GuestbookEntry`): posting (limit 3/h per profile,
  blocks respected), owner moderation hide/show/delete;
  hidden entries are visible only to the owner.
- Badges: `Badge`/`UserBadge` from Stage 6 displayed on the profile
  (no tables = no badges).
- Domain verification proves control of an exact hostname, not identity,
  endorsement, safety or account status. It is separate from the website
  link, admin badges and feed ranking. Publish `incommon-verify=<token>` as
  a DNS TXT value at the host or `_incommon-verify.<host>`. Alternatively,
  place the supplied meta tag in the HTML head of the HTTPS home page.
  The verifier checks resolved addresses, connects to a vetted address
  using the original hostname for TLS, follows no redirects and accepts
  HTML pages no larger than 256 KiB. DNS is preferred for redirecting hosts.
- A successful **Check now** grants a 30-day display window. Recheck
  manually before expiry; reads never contact external hosts. A definite
  miss clears the proof. A temporary failure is not a renewal; the
  previous evidence retains its original expiry. Changing the domain or
  unlinking it invalidates its old proof. The public profile displays the
  last successful check and expiry, not a blue account check mark.
- Profile QR from `lib/qr.ts` (Stage 1), an "as another person" preview
  (hides owner controls and hidden guestbook entries).
- Settings: a Profile 3.0 block inside the profile section
  (`Profile3Settings` in `settings-sections.tsx`) + domain verification
  and birthday reminders.

### 4. Publishing editor
- For top-level posts, send `meta.visibility` with `post.create`, including
  explicit `public`. Articles and threads accept `visibility` at the top level.
  The audience and content are written atomically, including all thread parts.
  The composer clears its draft only after success. Reply clients use
  `meta: { visibility: "inherit" }`; the stored reply policy is intersected with
  the current parent audience on reads.
- The composer does not fetch link previews from unsent text. Post audiences
  do not restrict access to already-public media URLs.
- Threads: the composer splits long text into parts of ≤280 (paragraph/
  sentence/word boundaries), a series of top-level posts with `threadId/threadPosition/
  threadTotal` (replies to replies are forbidden in the model, so a
  thread is a series, not a reply chain). Max 20 parts.
- Articles: markdown-lite (headings, **bold**, *italic*, `code`, code
  blocks, lists, quotes, http/https links only), HTML escaping in
  `lib/social.ts: renderMarkdownLite` (tests), web rendering as React nodes
  without `dangerouslySetInnerHTML`. Title, reading time, collapsing.
- Galleries: multiple images (max 8) in `PostMetaSocial.gallery`; the first
  is also `Post.imageUrl`.
- Spoilers and content warnings: a click-through gate in post-card.
- Draft autosave: the existing localStorage saves on every change;
  a save timestamp was added in the composer.
- Preview: article (markdown), thread (parts), post.
- Reply/quote control: `replyPolicy`
  (`everyone|following|friends|nobody`), `quotePolicy`
  (`everyone|nobody`), closing the discussion — enforced in `post.create`
  via `checkPostPolicy` after checking current read access.
- Pinning the best reply (`bestReplyId`), sorted to the top
  in `post.byId`, a badge on the card.
- Edit version diff: `social.editHistoryDiff` (LCS word diff) +
  a dialog in post-card next to the history. Both history views are
  author-only: previous versions have no audience snapshot.
- Post translation: LibreTranslate via the `LIBRETRANSLATE_URL` env
  (+ optionally `LIBRETRANSLATE_API_KEY`). Without the env the button is hidden
  (`translationStatus.configured=false`); the original is always available
  via a toggle.

## Files

- Backend: `packages/api/src/routers/social.ts`,
  `packages/api/src/lib/social.ts` (+ `social.test.ts`),
  an entry in `routers/index.ts`, minimal edits to `routers/post.ts`
  (visibility/policies/best reply) and `lib/s3.ts` (story video).
- Database: `packages/db/prisma/schema/social.prisma`,
  migration `20261215050000_social`. Ids pointing to User/Post/Story are
  plain TEXT without FKs (the admin.prisma convention) — orphaned side rows
  are harmless, because reads join through the live target row.
- Web: `routes/_auth/friends.tsx`, `components/social/*`
  (friend-button, profile3, story-editor, story-elements, markdown,
  edit-diff, types), edits to `components/extras/stories-bar.tsx`,
  `profile-header.tsx`, `post-composer.tsx`, `post-card.tsx`,
  a block in `settings-sections.tsx`.
- i18n: `social.*` keys × 6 languages (221 keys, no duplicates),
  the `scripts/check-i18n.mjs` audit is clean.

## Limitations / deliberate cuts

- Visibility is enforced in `post.list/byId/topWeek` and the social
  endpoints. The feed from `routers/extras.ts` (custom feeds, discover, local,
  boards) **does not filter** visibility — that file is outside this stage's scope;
  a friends-only post can surface there. To be closed with a separate extras
  edit (use `filterPostsByVisibility` in `postPage`).
- Embeds/share (`/s/posts/:id`, oEmbed) do not know about visibility — as above.
- A thread is a series of top-level posts (the model forbids nested replies);
  in the feed the parts show separately with a position marker.
- Countdown: the reminder is saved as an interaction, with no notification
  sent at the time (no scheduler in this stage).
- Story video limit 8 MiB (the story purpose cap).
- Articles/threads have no scheduling or polls (post mode only).
- Drafts are still local (localStorage), with no server sync.
- `prisma validate` is unavailable locally (the Prisma engine does not download);
  the schema follows the admin/stage1 conventions, the migration was written by hand.
- No live database, S3 bucket, DNS, or browser rendering was verified.
