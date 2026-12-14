# RC1 — weryfikacja: co sprawdzono, a co wymaga żywego środowiska

Stan na 2026-12-14. Środowisko autorskie: **brak Dockera, brak pnpm
w PATH, GitHub Actions zablokowane billingiem**. Wszystko poniżej jest
rozdzielone na wykonane i niewykonane — SKIP to nie zaliczenie.

## Komendy (root package.json)

| Komenda | Implementacja | Uwagi |
|---|---|---|
| `pnpm setup:local [-- --install]` | `scripts/setup-local.mjs` | node/pnpm/docker, `.env` z example bez nadpisywania |
| `pnpm dev:full [-- --no-migrate\|--infra-only]` | `scripts/dev-full.mjs` | compose + migracje + dev; bez Dockera tryb tylko-aplikacja przy `DATABASE_URL` |
| `pnpm verify:all [-- --quick\|--no-docker\|--skip-e2e]` | `scripts/verify-all.mjs` | PASS/FAIL/SKIP; exit 1 tylko od wykonanych FAIL |
| `pnpm test:integration` | `scripts/test-integration.mjs` | HTTP/TCP probe usług; bez usług SKIP+instrukcja, exit 0 |
| `pnpm test:e2e [-- --project=chromium]` | `scripts/test-e2e.mjs` | wrapper Playwright; niedostępny web = exit 2 z instrukcją |
| `pnpm test:load [-- --url= --concurrency= --duration=]` | `scripts/test-load.mjs` | node fetch, p50/p95/p99; nie-localhost wymaga `--allow-remote` |
| `pnpm test:accessibility [-- --url=]` | `scripts/test-accessibility.mjs` | statyczne + Playwright DOM; axe tylko jeśli `@axe-core/playwright` zainstalowane |
| `pnpm beta:check [-- --env= --url=]` | `scripts/beta-check.mjs` | kryteria beta-readiness; ludzkie = SKIP |
| `pnpm seed:demo` | `scripts/seed-demo.mjs` | skrypt innego pakietu RC1, tu tylko wpis |
| `pnpm doctor [-- --production]` | `scripts/doctor.mjs` | diagnostyka bez ujawniania sekretów |
| `pnpm env:check` | `scripts/env-check.mjs --production` | odmawia dev sekretów/placeholderów/localhost |
| `pnpm healthcheck [url]` | `scripts/healthcheck.mjs` | exit 0 tylko przy `/health` status ok |

Skrypty operacyjne: `scripts/setup.sh`, `setup.ps1` (Windows),
`deploy.sh`, `rollback.sh`, `healthcheck.sh`, `doctor.sh`,
`backup.sh`/`restore.sh` (rozszerzone o `BACKUP_MODE=docker` +
`ENV_FILE`, zachowana zgodność wsteczna trybu host/DATABASE_URL).

## Pliki wdrożeniowe

- `docker-compose.test.yml` — projekt `blabber-test`, osobna sieć
  i wolumeny, porty testowe na 127.0.0.1 (Postgres 55432, Redis 56379,
  MinIO 59000/59001, Mailpit 51025/58025, LiveKit 57880, coturn 53478,
  server 3300, web 3301), profile `app` i `e2e` (Playwright
  `mcr.microsoft.com/playwright:v1.66.0-noble` = `@playwright/test` 1.66.0).
- `docker-compose.production.yml` — bez domyślnych sekretów
  (`${VAR:?}`), Postgres/Redis bez portów hosta, server/web/minio-konsola
  tylko 127.0.0.1, LiveKit/coturn UDP publicznie, profil `caddy`
  (automatyczny HTTPS), healthchecki, restart `unless-stopped`,
  rotacja logów, wolumeny nazwane.
- `deploy/caddy/Caddyfile` — app/api/live/files z env, HSTS, SSE bez
  buforowania (`flush_interval -1`), limit ciała na files (16MB).
- `.env.production.example` — wszystkie zmienne, komentarze PL,
  placeholdery `ZMIEN_MNIE` (env-check je odrzuca).
  **Uwaga:** `.gitignore` ma `.env.*`, więc plik wymaga `git add -f`
  albo wyjątku w `.gitignore` — inaczej nie wejdzie do commita.
- `docs/START-HERE.md` — instrukcja PL dla nie-admina.

Obrazy: piny jak w `docker-compose.yml` (postgres 16.9, redis 7.4.5,
pgsty/silo, coturn 4.19.2-r0, livekit v1.13.11). Nowe piny do
potwierdzenia przy pierwszym pullu: `axllent/mailpit:v1.22.3`,
`caddy:2.10.2-alpine`, `mcr.microsoft.com/playwright:v1.66.0-noble`
(nadpisywalne przez `MAILPIT_IMAGE`/`CADDY_IMAGE`/`PLAYWRIGHT_IMAGE`).

## Wyniki uruchomień w środowisku autorskim (2026-12-14)

- `bash -n scripts/*.sh` — OK. `node --check` wszystkich nowych
  `.mjs` — OK. YAML obu compose — parsuje się (python yaml), listy
  usług zgodne z projektem. PowerShell: tylko przegląd statyczny
  (brak `pwsh` w środowisku) — składnia prosta, bez cmdletów spoza
  podstawowych; do potwierdzenia na Windowsie.
- `node scripts/env-check.mjs --production --file=.env.production.example`
  — poprawnie **FAIL** (placeholdery/dev, exit 1): przykład nie przejdzie
  jako produkcja.
- `node scripts/test-integration.mjs` — wszystkie usługi SKIP
  (ECONNREFUSED), instrukcja postawienia środowiska, exit 0.
- `node scripts/beta-check.mjs` — PASS=11 (pliki, migracja beta_launch
  obecna, audyt migracji, skrypty), SKIP=12 (env produkcyjne, Docker,
  kryteria ludzkie), FAIL=0.
- `node scripts/test-accessibility.mjs` — PASS=7, WARN=1 (2×
  div/span onClick bez role/tabIndex — heurystyka), SKIP=1 (dynamiczne:
  web nie działa).
- `node scripts/doctor.mjs` — PASS=2, WARN=9 (brak pnpm/Dockera/.env,
  usługi cisza) — zgodnie ze środowiskiem.
- `node scripts/test-load.mjs` przeciw lokalnemu dummy HTTP:
  4900 żądań/2 s, 0 błędów, p50/p95/p99 raportowane, exit 0.
  Przeciw niedziałającemu serwerowi: exit 2 z instrukcją.
- `node scripts/test-e2e.mjs` bez weba: exit 2, instrukcja środowiska
  testowego (nie ściana timeoutów).
- `setup-local` w kopii tymczasowej: tworzy `.env` z example, drugi
  przebieg go nie nadpisuje; brak pnpm raportowany jako FAIL z instrukcją.
- `verify:all`: patrz sekcja niżej (aktualizowana po przebiegu).

## verify:all — przebieg w tym środowisku

Przebieg 2026-12-14 (brak Dockera, brak pnpm w PATH, brak klienta
Prismy `packages/db/prisma/generated`, równoległa praca innych pakietów
w tym samym drzewie): **PASS=4 FAIL=2 SKIP=6, exit 1**.

- PASS: audyt i18n, audyt migracji statyczny, testy api, build web (vite).
- FAIL: testy web — w pierwszym przebiegu PASS, w drugim 162/164
  (2 porażki: landing/register) w trakcie równoległych zmian innego
  pakietu; do ponownego sprawdzenia po integracji. Build server —
  `UNRESOLVED_IMPORT ../prisma/generated/client` (brak wygenerowanego
  klienta Prismy; bez pnpm nie da się wykonać `db:generate`).
  Po tym przebiegu verify oznaczają build server bez klienta Prismy
  jako SKIP z tym powodem zamiast FAIL.
- SKIP: db:generate i typecheck (brak pnpm), walidacja compose
  testowego, migracje od pustej bazy, integracja, e2e (brak Dockera).

To jest uczciwy stan tego środowiska, nie deklaracja gotowości RC1.
Pełny PASS wymaga maszyny z Dockerem + pnpm (sekcja niżej).

## Wymaga żywego Dockera / maszyny docelowej (NIEWYKONANE)

1. `docker compose -f docker-compose.test.yml up -d` — healthchecki
   usług, w tym `mailpit readyz`, `wget` w LiveKit, `turnutils_stunclient`
   w coturn, `mcli` w silo (jak w docs/production.md — niezweryfikowane bootem).
2. Migracje od pustej bazy testowej + `test:integration` na żywych usługach.
3. Profil `app` testowy: build obrazów (BuildKit secrets `apps/*/.env`),
   e2e z hosta i z profilu `e2e`. Uwaga: bundle web w profilu app ma
   `VITE_SERVER_URL=http://localhost:3300` (przeglądarka hosta); e2e
   w kontenerze Playwrighta potrzebuje buildu z `VITE_SERVER_URL=http://server:3000`.
4. Produkcja: `setup.sh` → env-check → `deploy.sh` na VPS, Caddy
   certyfikaty, migracje jednorazowym kontenerem serwera
   (`prisma migrate deploy` z obrazu), backup/restore w trybie docker,
   rollback.
5. Rozmowy LiveKit/TURN między sieciami, SMTP do prawdziwej skrzynki,
   upload przez `files.*`, passkeys na HTTPS.
6. Tagi obrazów mailpit/caddy/playwright przy pierwszym pullu (wyżej).
7. CI (GitHub Actions) po odblokowaniu billingu — workflow istnieje,
   nie był uruchamiany w RC1.
