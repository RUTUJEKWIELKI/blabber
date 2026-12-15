# Migration audit vs the Prisma schema (Beta 1, 2026-12-16)

A static audit, without a live database: `node scripts/audit-migrations.mjs`
(parses `packages/db/prisma/schema/*.prisma` and all
`packages/db/prisma/migrations/*/migration.sql` in order, compares tables,
scalar columns, `@@index`/`@@unique`/`@unique` indexes, and foreign keys of
declared relations). Exit code 1 when something is missing — suitable for
CI.

## Result

- Models in the schema: **118**, migrations: **15**, tables created by
  migrations: **118**.
- Missing columns: **none**. Missing indexes: **none**. Missing FKs of
  declared relations: **none**. Tables from migrations unknown to the
  schema: **none**.

## Main finding: missing baseline (fixed)

The initial template schema — `user`, `session`, `account`, `verification`,
`post`, `like`, `follow` — was not created by any migration; all later ones
only `ALTER`ed it. Consequence: `prisma migrate deploy` on an empty
database failed on the first migration (`mega_update` runs
`ALTER TABLE "post"`), so a fresh deploy and CI with an empty database were
impossible.

Added `20261213000000_baseline_initial`, recreating that starting point
(exactly the columns from before `mega_update`; columns added later
deliberately absent). The whole thing is `IF NOT EXISTS`/guarded, so on an
existing database it is a no-op. Existing deployments can instead mark it as
applied:

```sh
prisma migrate resolve --applied 20261213000000_baseline_initial
```

## Migrations

| Migration | New tables | Columns | Indexes | FK |
|---|---|---|---|---|
| `20261213000000_baseline_initial` | `user`, `session`, `account`, `verification`, `post`, `like`, `follow` | 0 | 11 | 8 |
| `20261213120000_mega_update` | `bookmark`, `notification` | 2 | 6 | 5 |
| `20261214010000_sixty_seven` | `bookmark_collection`, `repost`, `poll_option`, `poll_vote`, `post_edit_history`, `hidden_post`, `muted_user`, `blocked_user`, `report`, `follow_request`, `followed_hashtag` | 20 | 10 | 21 |
| `20261214160000_banner_url` | — | 1 | 0 | 0 |
| `20261214210000_chat` | `space`, `conversation`, `conversation_participant`, `message`, `message_reaction`, `favorite_message`, `call_log`, `call_signal`, `live_room`, `live_room_participant`, `live_room_message`, `story`, `story_view`, `note`, `event`, `event_rsvp`, `interest`, `user_interest`, `custom_feed`, `board`, `board_item`, `post_collaborator` | 8 | 38 | 38 |
| `20261215010000_etap1` | `message_meta`, `job`, `channel_comment`, `sticker_pack`, `sticker`, `sticker_pack_install`, `push_subscription`, `participant_sync` | 0 | 17 | 1 |
| `20261215020000_live` | `live_session`, `live_session_participant`, `live_device_preference` | 0 | 7 | 1 |
| `20261215030000_admin` | `admin_audit_log`, `user_warning`, `appeal`, `badge`, `user_badge`, `announcement`, `daily_question`, `feature_flag`, `error_log`, `report_review`, `post_moderation` | 4 | 15 | 5 |
| `20261215040000_unique` | `daily_answer`, `daily_question_proposal`, `user_unique_prefs`, `user_interest_ext`, `custom_interest`, `common_goal`, `common_goal_member`, `project`, `project_member`, `project_application`, `project_task`, `project_update`, `project_file`, `time_capsule`, `capsule_recipient`, `ask_question`, `unique_notification` | 0 | 31 | 7 |
| `20261215050000_social` | `friendship`, `friend_list`, `friend_list_member`, `social_prefs`, `post_meta_social`, `story_meta`, `story_highlight`, `story_interaction`, `profile_meta`, `guestbook_entry` | 0 | 16 | 1 |
| `20261215060000_account` | `two_factor`, `account_state`, `account_deletion`, `login_event` | 1 | 6 | 0 |
| `20261216040000_perf_indexes` | — | 0 | 12 | 0 |
| `20261216050000_beta_daily` | `notification_pref`, `notification_snooze`, `thread_mute`, `notification_digest`, `search_history`, `saved_search`, `search_alert`, `media_pref`, `user_personalization`, `goal_checkin`, `common_poll`, `common_poll_option`, `common_poll_vote`, `map_opt_in`, `journal_entry`, `challenge`, `challenge_participant` | 0 | 21 | 4 |
| `20261216070000_beta_launch` | `beta_invite`, `beta_invite_redemption`, `beta_waitlist`, `feedback`, `beta_tour_state` | 0 | 8 | 1 |
| `20261216100000_beta1_passkeys_soft_delete` | `passkey` | 2 | 4 | 3 |

## Notes and risks

- **Loose ids without FKs**: some tables from stages 1–8 hold
  `userId`/`postId` without a relation in the schema (deliberately, for
  flexibility). The audit checks only declared relations; the integrity of
  loose ids is guarded by application code and worker cleanups. Beta 1
  added the missing FKs for `post_moderation.postId` and
  `report_review.reportId` (along with deleting any orphans before adding
  the constraints — the only DML in the migration history).
- **`ALTER TYPE ... ADD VALUE`** (`sixty_seven`): allowed in a transaction
  since PostgreSQL 12, as long as the new value is not used in the same
  transaction — here it is not. Compose/CI use Postgres 16.
- **`CREATE EXTENSION pg_trgm`** (`perf_indexes`): requires
  superuser/`CREATEDB`-equivalent permissions on some managed hostings; on
  the `postgres:16.9` image it works.
- **Column types/defaults**: the audit compares only by name, not by SQL
  type — a type divergence (e.g. `TEXT` vs `VARCHAR`) would not be
  detected. Full verification requires a live database:
  `scripts/verify-migrations.sh` (compose) or the `migrations` job in CI
  (`prisma migrate deploy` from an empty database + `migrate status`).
- Directory order is lexicographic and matches the chronology; the baseline
  has the earliest timestamp, so on an empty database it runs first.
