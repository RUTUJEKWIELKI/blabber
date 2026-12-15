# Stage 4 — unique features

Daily Question, Common Ground 2.0, Common Projects, Time Capsule,
Quiet Mode, and Ask Me. Backend: `packages/api/src/routers/unique.ts`
(`unique.*` procedures), pure logic in `packages/api/src/lib/unique.ts`
(`unique.test.ts` tests), models in
`packages/db/prisma/schema/unique.prisma`, migration
`20261215040000_unique` (**not applied** to a live database — before
deploy, `db:generate` + migration/`db:push`, like the other stages).
UI: routes `/daily`, `/projects`, `/time-capsule`, `/ask`, an expansion of
`/common-ground`, a settings section in `settings-sections.tsx`
(DiscoverySection), components in `apps/web/src/components/unique/`.

Conventions as in stage1/admin: enums as TEXT validated with zod, ids to
models from other schema files (`User`, `DailyQuestion`,
`Conversation`) as plain TEXT without FKs, because this stage does not edit
`auth.prisma`/`schema.prisma`/`admin.prisma`.

## 1. Daily Question (`/daily`)

- The question of the day comes from the `DailyQuestion` model (admin.prisma,
  `scheduledFor` = UTC midnight, `isActive`) — the same contract as
  `admin.dailyQuestionToday`. No question for today = an empty state
  with a suggestion, no placeholder/fallback.
- `unique.dailyToday` (question + answers + mine), `dailyAnswer`
  (upsert, 1 answer/person, editing only on the question's day),
  `dailyDeleteAnswer`, `dailyArchive`, `dailyArchiveQuestion`
  (future questions are rejected).
- Answers filter mute/block via `viewerExclusions`.
- `unique.dailySimilar`: similar people by shared words — tokenization
  with Polish diacritic normalization, Polish/English stopwords, Jaccard+overlap
  scoring (`answerSimilarity`, tests). Requires your own
  answer.
- Proposals: `proposeQuestion` (limit 3/day), `myProposals`,
  moderation `moderateProposals`/`reviewProposal` staff only
  (`lib/admin` `effectiveRole`+`isStaff`, so moderators too).
  Approval creates a `DailyQuestion` for the indicated day or
  the nearest free one from tomorrow; a day collision = error. The author gets
  a `proposal_reviewed` notification. The moderation UI in `/daily` shows
  only to staff (the `admin.me.isStaff` gate).

## 2. Common Ground 2.0 (`/common-ground`)

- Catalog: the base 24 slugs (`lib/extras`) + 24 extended ones
  (`EXTRA_INTEREST_SLUGS`, `interest.*` labels × 6). The extended ones
  land in the side table `UserInterestExt`, because
  `extras.setInterests` replaces the whole `UserInterest` from the base
  catalog and would delete extended choices. `unique.setMyInterests2`
  splits the writes; the old picker in settings still works on the
  base catalog and does not touch the extended ones (it removes only base
  slugs… note: `extras.setInterests` does a `deleteMany` across the whole
  user — `UserInterest` holds only base slugs, so
  extended and custom ones survive).
- Custom interests: `CustomInterest` (owner + label +
  normalized slug; `Interest` has no `isCustom/owner`, and we do not edit
  the schema). The same slug for two people = a match. Limit 8.
- `unique.commonGround2`: matches with explanations (shared slugs,
  shared custom ones, score 0–100) and conversation starter suggestions —
  the server returns `unique.starter1..4` keys + slug/label, the client
  translates with the interest name (deterministic choice).
- Visibility (`UserUniquePrefs`): `hideFromMatches` excludes
  from matches; `interestsVisibility`: `everyone` / `followers`
  (a match only for people who already follow that person) /
  `nobody` (no matches). Settings in settings + a note on
  `/common-ground` when hidden.
- Shared goals: `CommonGoal` + `CommonGoalMember` — creating
  (optional interest and target date), listing, joining,
  leaving, deletion by the creator; a `goal_joined` notification.

## 3. Common Projects (`/projects`, details `?project=<id>`)

- Models `Project/ProjectMember/ProjectApplication/ProjectTask/
  ProjectUpdate/ProjectFile`. Roles owner/admin/member; management
  (settings, applications) owner+admin, role changes and project deletion
  owner only.
- A public list with search by title/description and a skill
  filter (skills as `String[]`, normalization in lib),
  "looking for collaborators" and "mine" filters.
- Applications: `applyToProject` (public + lookingFor only,
  block-check against the owner; re-applying after rejection resets
  the row), `reviewApplication` — acceptance adds the member and adds them
  to the project chat, `project_application/accepted` notifications.
- A todo/doing/done task board with assignment to a member
  (membership validation), moving between columns,
  deletion by the task creator or a manager.
- Project chat: `ensureProjectChat` creates a group `Conversation`
  with all members (or syncs the participants of an existing one)
  and returns the id; the UI links to `/messages/$conversationId`. Removing
  a member marks them `removed` in the chat.
- Files: links + images via presign `purpose: "post"`.
- Progress updates: members publish; public updates of a
  public project are also visible to non-members. Board/chat/files
  are members-only (the API does not return them to non-members).

## 4. Time Capsule (`/time-capsule`)

- `TimeCapsule` + `CapsuleRecipient`. Content, photos (presign
  `post`, max 10), and an audio recording (MediaRecorder → presign
  `chat`, because only that purpose has an audio allowlist). Recipients:
  a people search and/or "to me"; block-check; `opensAt` must be
  in the future (max ~50 years).
- **Before opening, the content does not leave the API for anyone** (the author either):
  the only response shape is `capsuleDTO` from `lib/unique`, which
  zeroes `body/mediaUrls/audioUrl` until `opensAt`, and after opening
  shows the content only to the author and recipients. Covered by tests.
- Opening: the Stage 1 worker has no capsule job type (its switch
  rejects unknown types, and the worker files do not belong to this stage),
  so **lazy open** works instead: the first read after `opensAt` atomically
  stamps `openedAt` (`updateMany` with the condition `openedAt: null`)
  and sends `capsule_opened` notifications to the author and recipients.
  Consequence: the notification appears at the first list/details
  read after the deadline, not exactly at `opensAt`.
- Photos/audio are public S3 URLs (like posts) — the sealing
  is at the API level, not encryption; anyone who knows the URL can open the file.
  True sealing would require private attachments
  (MessageMeta from Stage 1) or client-side encryption.

## 5. Quiet Mode (settings → Discovery)

- Preferences in `UserUniquePrefs` + a mirror in localStorage
  (`components/unique/quiet.ts`), so post-card/post-feed/home/
  explore react without a query. The settings section writes both
  copies; the schedule and limit are computed locally (the user's local
  time).
- Components (each separately toggleable): hidden like/reply/repost/quote/view
  counters in `post-card`;
  no recommendations/trends (home forces the "following" tab
  and hides sorting, explore hides Discover/trends/people and forces
  "latest"); a chronological feed forced in `post-feed`;
  no infinite scroll (sentinel disabled, the "load more" button
  remains); an hour schedule (the window can cross
  midnight); a daily limit — a counter of visible-card minutes
  in localStorage (mounted in `post-feed`, so it counts time mainly
  on feed surfaces) + a message after exceeding it, without
  a block.
- Activation: a manual toggle **or** the schedule (the schedule alone
  turns the mode on within the hour window).

## 6. Ask Me (`/ask` + a profile section)

- `AskQuestion`: questions to users, optionally anonymous.
  `askerId` is always stored (moderation, limits, block-check), but
  the DTO for the recipient hides an anonymous asker; staff see them
  via `unique.askModeration`/`moderateAsk` (hide/restore/delete).
- Control over who can ask (`UserUniquePrefs.askWho`): everyone / following
  (the asker follows the recipient) / friends (mutual) / nobody +
  a separate anonymity toggle. The `canAsk` logic is in lib, with tests.
- Safeguards: block in both directions, limits 5/h, 20/day,
  3/day to the same person, no questions to yourself.
- Pre-publication moderation: a question lands as `pending`
  in the recipient's inbox; it is published only with an answer
  (`answerAsk`). The recipient can reject it or hide a published one
  (`hideAsk`). Public answers on the profile via
  `AskProfileSection` inserted into `profile-header` (a question form
  on someone else's profile, a link to the inbox on your own).

## Notifications

Stage 4 events have their own table `UniqueNotification`
(kind + payload JSON), because the `NotificationType` enum in `schema.prisma`
has no values for them, and the file belongs to another stage. Kinds:
`capsule_opened`, `ask_received`, `ask_answered`,
`proposal_reviewed`, `project_application`, `project_accepted`,
`goal_joined`. UI: a `UniqueNotifications` bar on the Stage 4 routes
with links and mark-as-read. They do not appear on the
main notifications list — to be merged when the enum gets new
values.

## i18n

The `unique.*`, `title.daily/projects/timeCapsule/ask`, and
`interest.*` keys for the extended catalog: 267 keys × 6 languages
(pl/en/de/es/fr/uk), inserted by a script with duplicate checking.
`scripts/check-i18n.mjs` is clean for this stage's files (see the report).

## Limitations / to verify on a live database

- Migration `20261215040000_unique` not applied; `db:generate`
  is required before the Prisma client knows the models (the router uses
  `ctx.db as any`, like the other stages).
- Lazy capsule opening instead of a worker job (above); capsule media are
  public URLs.
- The Quiet Mode daily limit counter counts minutes mainly with
  `post-feed` mounted.
- The old `InterestPicker` in settings shows only the base
  catalog; the full 2.0 catalog is on `/common-ground`.
- Not verified on a live database/browser: flows
  with real S3 (photo/audio presign), MediaRecorder, the project chat
  end-to-end, or moderation on a staff account.
