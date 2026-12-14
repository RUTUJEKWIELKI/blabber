# incommon Beta RC1 — raport

Baza: `b752e33` + CI `6667809`. Środowisko wykonawcze: brak Dockera,
Postgresa, Redisa, MinIO i żywych przeglądarek; silnik Prismy niedostępny.
Dlatego **nic nie ma statusu ✅** — ✅ wymaga dowodu end-to-end, którego tu
nie da się wykonać. GitHub Actions nadal zablokowane billingiem konta
(przebieg #1 nie wystartował); RC1 usuwa zależność weryfikacji od CI przez
lokalną ścieżkę `pnpm verify:all`.

## Statusy per obszar

| Obszar | Status | Dowód / ograniczenie |
|---|---|---|
| Lokalna weryfikacja (`setup:local`, `dev:full`, `verify:all`, `test:integration/e2e/load/accessibility`, `beta:check`, `doctor`, `healthcheck`) | 🟡 | Skrypty Node cross-platform; `beta:check` tutaj: PASS=11 FAIL=0 SKIP=12; `verify:all` raportuje SKIP z powodami zamiast fałszywego sukcesu. Pełne przejście wymaga Dockera |
| `docker-compose.test.yml` (Postgres, Redis-auth, Silo/MinIO, Mailpit, LiveKit, coturn, profile app/e2e) | 🟡 | YAML zwalidowany, piny i healthchecki; boot niezweryfikowany |
| Zaproszenia atomowe + rezerwacje + wygasanie | 🟡 | Claim warunkowy przed kontem, TTL 15 min, test wyścigu o ostatnie miejsce; migracja `20261217010000_rc1_backend` niezastosowana |
| Rate limity Redis + fallback | 🟡 | Lua INCR/PEXPIRE, timeout 250 ms, breaker; żywy Redis niezweryfikowany |
| Kolejka e-maili i ponawianie powiadomień | 🟡 | Job `email`/push retry z backoffem; żywy SMTP/push niezweryfikowane |
| S3 doctor / prywatne załączniki | 🟡 | HeadBucket, presign, wykrywanie publicznego `private/`; polityka bucketa po stronie operatora |
| Awarie usług, circuit breaker, degradacja | 🟡 | Timeouty i breakery Redis/SMTP/S3/LiveKit/GIF/tłumaczeń; testy helperów |
| Scheduler lease, brak podwójnego wykonania, graceful shutdown, DB 503 | 🟡 | Atomowy claim + heartbeat + fencing, test dwóch instancji na atrapie |
| Seed demo (50 userów, 500 postów, 1020 interakcji) | 🟡 | Dry-run i guardy przetestowane; insert i logowanie kont demo wymagają bazy po `db:generate` |
| Scenariusze E2E A–H + audyt wizualny Playwright | 🟡 | 204 testy, `tsc` e2e 0 błędów, `--list` OK; **żaden scenariusz nie wykonany** |
| Audyt wizualny statyczny (5 rozdzielczości, motywy, języki) | 🟠 | 34 pliki poprawek CSS/kontrastu; wymaga żywego renderu (lista w `docs/rc1-visual-audit.md`) |
| Wdrożenie jednym poleceniem (compose production, Caddy HTTPS, setup/deploy/rollback/backup/restore/doctor .sh/.ps1) | 🟡 | `bash -n` OK, YAML OK; deploy na VPS niezweryfikowany |
| Monitoring admina (usługi, metryki API, SSE, kolejki, błędy, migracje, env bez sekretów) | 🟡 | Rzeczywiste sondy i metryki per instancja; żywe usługi niezweryfikowane |
| `docs/START-HERE.md` (PL, nie-admin) | 🟡 | Kompletna instrukcja; do przejścia przez właściciela na Windows/VPS |
| Migracje (16 katalogów, w tym nowa RC1) | 🟡 | Audyt statyczny: 0 brakujących tabel/kolumn/indeksów/FK; od pustej bazy niezweryfikowane |
| Lighthouse | 🔴 | **Niezmierzony** — brak przeglądarki; `pnpm lighthouse` przygotowany |
| Backup i przywracanie | 🟡 | Skrypty rozszerzone o tryb docker, pusty backup = błąd; restore niezweryfikowany |
| E2EE | 🔴 | Osobny projekt, tylko `docs/e2ee-plan.md`; bez deklaracji |

## Rzeczywiste wyniki testów (to środowisko, 2026-12-14)

- Vitest web: **164/164** (19 plików).
- Testy API node:test: **190/190** (było 167; +13 RC1 backend, +10 monitoring).
- `vite build` web: OK (ostrzeżenie o chunku >500 kB, istniejące).
- `node scripts/check-i18n.mjs`: clean (zero hardcoded, +115 kluczy
  `monitoring.*` × 6 języków).
- `node scripts/audit-migrations.mjs`: brak braków.
- E2E: `tsc --noEmit -p e2e/tsconfig.json` 0 błędów;
  `playwright test --list`: 204 testy / 12 plików. Wykonanych: **0**.
- `beta:check`: PASS=11 FAIL=0 SKIP=12 (SKIP = Docker/kryteria ludzkie).
- Seed: dry-run OK (50/500/1020), guardy odmowy przetestowane.
- Typecheck całości: pada na brakującym wygenerowanym kliencie Prismy
  (stan środowiska); nowe pliki bez błędów typów wg pakietów.

## Dokładne komendy do wykonania w środowisku z Dockerem

```bash
pnpm setup:local
docker compose -f docker-compose.test.yml up -d
pnpm run db:generate
pnpm verify:all
SEED_DEMO=true pnpm seed:demo
pnpm test:e2e
pnpm test:load
pnpm test:accessibility
pnpm lighthouse
pnpm beta:check
```

Szczegóły: `docs/START-HERE.md`, `docs/rc1-verify.md`, `docs/rc1-e2e.md`.

## Ograniczenia i ryzyka RC1

- Akceptacja odwołania moderacyjnego nie przywraca posta automatycznie
  (osobny Unhide) — zachowanie produktu do decyzji.
- Metryki API i licznik SSE per instancja, w pamięci.
- Stare załączniki czatu pod `uploads/` wymagają polityki/migracji obiektów.
- Payload e-maila z linkiem resetu leży w tabeli `job` do dostarczenia,
  potem czyszczony.
- Piny obrazów (Mailpit, Caddy, Playwright) do potwierdzenia przy
  pierwszym pullu; healthchecki usług niezweryfikowane bootem.
- Lokalny Postgres z compose wymaga `@prisma/adapter-pg` do seeda
  (instrukcja w `docs/rc1-seed-monitoring.md`).

## Ocena gotowości

**RC1 kodowo kompletne, niegotowe do zaproszenia testerów** do czasu:
zielonego `verify:all` z Dockerem, migracji od pustej bazy, wykonanych
scenariuszy E2E A–H, przetestowanego backup+restore i HTTPS na stagingu.
Kryteria: `docs/beta-readiness.md`, sprawdzane przez `pnpm beta:check`.
