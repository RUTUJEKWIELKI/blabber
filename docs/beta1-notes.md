# Beta 1+2 — notatki wdrożeniowe (2026-12-16)

Zakres: zaległości etapów 1–8 w obszarze auth/postów/workera/admina/
infrastruktury + GitHub Actions. Nic z tego nie było testowane na żywej
bazie/HTTPS/Dockerze w środowisku autora (brak Dockera, silnik Prismy
nie pobiera się — ECONNRESET); dowody to testy jednostkowe z atrapami,
build i audyty statyczne. Statusy w `docs/IMPLEMENTATION_STATUS.md`.

## Passkeys 🔵

- `@better-auth/passkey@1.7.30` w `packages/auth` (plugin) i `apps/web`
  (klient). UI: ustawienia → dodaj/usuń passkey, przycisk logowania
  passkey na `/login` (ukryty, gdy przeglądarka/kontekst nie wspiera).
- RP ID domyślnie = hostname z `BETTER_AUTH_URL`, nazwa `incommon`
  (`PASSKEY_RP_NAME`), originy = origin API + origin `CORS_ORIGIN`.
  Gdy web jest na innej domenie niż API (np. `example.com` vs
  `api.example.com`), ustaw `PASSKEY_RP_ID=example.com` — RP ID musi być
  sufiksem originu strony logowania.
- **Wymaga HTTPS** (albo `localhost`). Bez HTTPS ceremonii nie da się
  zweryfikować — stąd 🔵, nie ✅.
- Tabela `passkey` w migracji `20261216100000_beta1_passkeys_soft_delete`.
- Przy okazji naprawiono brakujące pluginy klienckie `twoFactorClient()`
  i `multiSessionClient()` w `auth-client.ts` (akcje 2FA/sesji w
  ustawieniach nie miały odpowiedników po stronie klienta).

## Widoczność postów: admin-hidden + soft-delete

Jeden helper `packages/api/src/lib/post-visibility.ts`:
`VISIBLE_POST_WHERE = { deletedAt: null, moderation: { is: null } }`.
`PostModeration` i `ReportReview` dostały prawdziwe relacje FK
(CASCADE; migracja usuwa ewentualne sieroty przed założeniem FK), więc
filtrowanie dzieje się w SQL, nie przez listy id.

Zastosowane wszędzie: feedy (home/following/trending/explore), profil,
wyszukiwanie i autocomplete, odpowiedzi/cytaty (cytowany ukryty post =
`null`), liczniki postów i odpowiedzi, powiadomienia (post = `null`),
RSS/JSON Feed/sitemap, share/OG/oEmbed/embed, extras (dyskusje, boardy,
kolekcje, Wrapped, statystyki autora), planowane publikacje. Ukryty/
skasowany post jest niewidoczny także dla autora; wyjątki: panel admina
i kosz autora. Eksport własnych danych zawiera takie posty z polem
`deletedAt` (prawo do danych), statystyki i feedy nie.

Soft-delete: `post.deletedAt`, usuwanie = przeniesienie do kosza
(ustawienia → Kosz: przywróć / usuń na zawsze), trwałe usunięcie po
30 dniach przez scheduler workera (`trash-purge`, co godzinę; media
idą do S3 GC). Uwaga: purge rodzica kasuje też odpowiedzi (FK cascade),
jak dawne twarde usuwanie. Istniejący undo-toast w karcie posta działa
bez zmian.

## Scheduler: kapsuły i odliczanie Stories

- Time Capsule: worker otwiera kapsuły po `opensAt` (tick co 15 s +
  job `capsule-open` planowany przy tworzeniu), powiadomienie
  `capsule_opened` + realtime + push. Lazy-open przy odczycie zostaje
  jako siatka bezpieczeństwa; wspólny atomowy claim zapobiega dubletom.
- Stories countdown: subskrypcje „remind” dostają powiadomienie
  `story_countdown_ended` + realtime + push po `endsAt`
  (`story_interaction.notifiedAt` jako claim; zniknięty element jest
  oznaczany po cichu).

## S3 GC

`countObjectReferences` sprawdza 20 źródeł referencji przed usunięciem
obiektu: załączniki czatu, naklejki, media wiadomości, posty
(image/link/treść; posty w koszu celowo trzymają referencje do purge),
awatar/banner, stories i wyróżnione, boardy, rozmowy i tapety, eventy,
projekty, kapsuły oraz skany JSON (galerie, featured media, elementy
stories, linki profilu) partiami. Błąd sprawdzenia źródła = obiekt
zostaje. Tylko klucze `uploads/`. `S3_GC_DRY_RUN=true` = tryb log-only
(„would delete”). Wygasłe stories też zgłaszają media do GC.

## Admin: optymalizacje zapytań

- `openReports` liczone w SQL po relacji `review` (koniec pobierania
  wszystkich id), lista zgłoszeń z paginacją w SQL (koniec cichego
  limitu 500), lista postów bez ładowania całej `post_moderation`
  (relacja + filtry `hiddenOnly`/`trashedOnly`), aktywność 56 dni
  pobierana raz (30 dni wyliczane w pamięci), statystyki storage jedną
  agregacją użytkownika. Dashboard pokazuje też liczby ukrytych i
  postów w koszu.

## Docker: piny, Redis requirepass, silo zamiast MinIO

- Wszystkie obrazy przypięte do dokładnych wersji (nadpisywalne przez
  `*_IMAGE`): `postgres:16.9`, `redis:7.4.5`, `coturn/coturn:4.19.2-r0`,
  `livekit/livekit-server:v1.13.11`,
  `pgsty/silo:RELEASE.2026-11-12T00-00-00Z`.
- **MinIO community zniknęło z Docker Huba we wrześniu 2026** (obrazy
  `minio/minio` i `minio/mc` usunięte, repo zarchiwizowane) — pinowanie
  starych tagów nie zadziała. Silo to utrzymywany fork: ten sam S3 API,
  zmienne `MINIO_*`, format danych i klient `mcli`. Usługa nadal nazywa
  się `minio`, więc `S3_ENDPOINT` i reszta konfiguracji bez zmian.
- Redis zawsze z `--requirepass $REDIS_PASSWORD` (domyślne hasło dev;
  to samo hasło trafia do `REDIS_URL` serwera i konfiguracji LiveKit).

## Migracje

- Nowa migracja baseline `20261213000000_baseline_initial` — bez niej
  `migrate deploy` na pustej bazie padał (tabele początkowe nie były
  tworzone przez żadną migrację). Szczegóły: `docs/migrations-audit.md`.
- `scripts/audit-migrations.mjs` — statyczny audyt schemat vs migracje
  (118/118 tabel, brak brakujących kolumn/indeksów/FK), w CI.
- `scripts/verify-migrations.sh` poprawiony: właściwy użytkownik
  (`blabber`), jednorazowa baza `*_verify`, `migrate deploy` zamiast
  destrukcyjnego resetu, guard nazwy bazy, timeout z kodem błędu.
- Do zastosowania na żywej bazie: baseline (no-op albo
  `migrate resolve --applied`) + `20261216100000_beta1_passkeys_soft_delete`
  oraz wcześniejsze niezastosowane migracje etapów/bety.

## CI (.github/workflows/ci.yml)

Joby: `static` (typecheck turbo, audyt i18n, audyt migracji), `unit`
(vitest web z coverage jako artefakt + testy API `node:test`),
`build`, `migrations` (services Postgres+Redis, `migrate deploy` od
pustej bazy), `e2e` (Postgres service + Redis requirepass i Silo przez
`docker run`, migracje, build, serwer+preview, Playwright
chromium/firefox/webkit/mobile, artefakty przy błędzie). Cache pnpm
i przeglądarek Playwright, concurrency cancel-in-progress, timeouty
per job, wyłącznie testowe sekrety w env. Nowe skrypty: root
`test:web`/`test:api`/`test:e2e`/`audit:migrations`, `@blabber/api`
`test`. `@playwright/test` jest teraz devDependency roota,
`@vitest/coverage-v8` devDependency weba, `tsx` devDependency api.

CI nie było uruchomione na GitHubie w tym środowisku — pierwszy przebieg
zweryfikuje m.in. pobranie silnika Prismy, obrazy silo/redis i scenariusze
e2e na żywym stacku.
