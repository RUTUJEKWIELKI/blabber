# Audyt migracji vs schemat Prisma (Beta 1, 2026-12-16)

Statyczny audyt, bez żywej bazy: `node scripts/audit-migrations.mjs`
(parsuje `packages/db/prisma/schema/*.prisma` i wszystkie
`packages/db/prisma/migrations/*/migration.sql` w kolejności, porównuje
tabele, kolumny skalarne, indeksy `@@index`/`@@unique`/`@unique` i klucze
obce zadeklarowanych relacji). Kod wyjścia 1, gdy czegoś brakuje — nadaje
się do CI.

## Wynik

- Modele w schemacie: **118**, migracje: **15**, tabele tworzone przez
  migracje: **118**.
- Brakujące kolumny: **brak**. Brakujące indeksy: **brak**. Brakujące FK
  zadeklarowanych relacji: **brak**. Tabele z migracji nieznane
  schematowi: **brak**.

## Główne znalezisko: brak baseline (naprawione)

Początkowy schemat szablonowy — `user`, `session`, `account`,
`verification`, `post`, `like`, `follow` — nie był tworzony przez żadną
migrację; wszystkie późniejsze tylko go `ALTER`owały. Skutek:
`prisma migrate deploy` na pustej bazie padał na pierwszej migracji
(`mega_update` robi `ALTER TABLE "post"`), więc świeży deploy i CI
z pustą bazą były niemożliwe.

Dodano `20261213000000_baseline_initial` odtwarzającą ten punkt startu
(dokładnie kolumny sprzed `mega_update`; kolumny dodawane później celowo
nieobecne). Całość jest `IF NOT EXISTS`/strzeżona, więc na istniejącej
bazie jest no-opem. Istniejące wdrożenia mogą zamiast tego oznaczyć ją
jako zastosowaną:

```sh
prisma migrate resolve --applied 20261213000000_baseline_initial
```

## Migracje

| Migracja | Nowe tabele | Kolumny | Indeksy | FK |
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

## Uwagi i ryzyka

- **Luźne id bez FK**: część tabel etapów 1–8 trzyma `userId`/`postId`
  bez relacji w schemacie (świadomie, dla elastyczności). Audyt sprawdza
  tylko zadeklarowane relacje; integralność luźnych id pilnuje kod
  aplikacji i czyszczenia w workerze. Beta 1 dodała brakujące FK dla
  `post_moderation.postId` i `report_review.reportId` (wraz z usunięciem
  ewentualnych sierot przed założeniem constraintów — jedyny DML
  w historii migracji).
- **`ALTER TYPE ... ADD VALUE`** (`sixty_seven`): dozwolone w transakcji
  od PostgreSQL 12, o ile nowa wartość nie jest używana w tej samej
  transakcji — tutaj nie jest. Compose/CI używają Postgresa 16.
- **`CREATE EXTENSION pg_trgm`** (`perf_indexes`): wymaga uprawnień
  superusera/`CREATEDB`-równoważnych na niektórych hostingach
  zarządzanych; na obrazie `postgres:16.9` działa.
- **Typy/defaulty kolumn** audyt porównuje tylko po nazwach, nie po
  typach SQL — rozjazd typu (np. `TEXT` vs `VARCHAR`) nie zostałby
  wykryty. Pełna weryfikacja wymaga żywej bazy:
  `scripts/verify-migrations.sh` (compose) albo job `migrations` w CI
  (`prisma migrate deploy` od pustej bazy + `migrate status`).
- Kolejność katalogów jest leksykograficzna i zgodna z chronologią;
  baseline ma najwcześniejszy timestamp, więc na pustej bazie wykonuje
  się pierwsza.
