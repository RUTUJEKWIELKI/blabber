# START HERE — incommon od zera

Instrukcja dla osoby, która nie jest administratorem. Idź po kolei.
Każda komenda jest do skopiowania. Tam, gdzie coś może pójść źle, jest
napisane, co sprawdzić.

> **Bezpieczeństwo w jednym zdaniu:** wartości z plików `.env.example`
> są publiczne i deweloperskie — na serwerze dostępnym z internetu
> **nigdy** ich nie zostawiaj; skrypt `env-check` odmówi deployu z nimi,
> ale to Ty odpowiadasz za sekrety.

## 0. Co to jest i z czego się składa

incommon to mikroblog z czatem, rozmowami i pokojami na żywo. Składa się z:

| Element | Do czego | Lokalnie | Produkcja |
|---|---|---|---|
| web | strona w przeglądarce | http://localhost:3001 | https://app.twojadomena.pl |
| server (API) | logika, auth, czat | http://localhost:3000 | https://api.twojadomena.pl |
| Postgres | baza danych | Docker :5432 | kontener, bez portu publicznego |
| Redis | realtime, stan pokoi | Docker :6379 | kontener |
| MinIO/Silo | zdjęcia i pliki (S3) | Docker :9000 | https://files.twojadomena.pl |
| LiveKit | rozmowy grupowe, live | Docker :7880 | wss://live.twojadomena.pl |
| coturn (TURN) | rozmowy 1:1 za NAT-em | Docker :3478 | turn.twojadomena.pl |
| Mailpit | skrzynka testowa | tylko testy :58025 | — (prawdziwe SMTP) |
| Caddy | HTTPS (certyfikaty) | — | porty 80/443 |

Bez Redisa/MinIO/LiveKita aplikacja działa w ograniczonym zakresie
(funkcje zgłoszą „not configured"). Bez Postgresa nie działa wcale.

## 1. Lokalnie na swoim komputerze (Linux/macOS)

Wymagania: Node 22 lub 24 LTS, pnpm 12, Docker, git.

```bash
git clone <adres-repo> incommon
cd incommon
corepack enable && corepack prepare pnpm@12.26.0 --activate   # jeśli brak pnpm
pnpm install
pnpm setup:local        # kontrole + utworzy .env z przykładu (nie nadpisze istniejącego)
pnpm dev:full           # Docker infra + migracje + web i server
```

Otwórz http://localhost:3001 i zarejestruj konto.

`pnpm dev:full` robi po kolei: `docker compose up -d` (Postgres, Redis,
MinIO, LiveKit, coturn), czeka na bazę, generuje klienta Prismy, stosuje
migracje (`prisma migrate deploy`) i startuje `pnpm dev`. Ctrl+C kończy
aplikację; infra zostaje — zatrzymasz ją przez `docker compose down`
(dane zostają w wolumenach; `down -v` kasuje dane lokalne!).

Bez Dockera: ustaw w `.env` `DATABASE_URL` na istniejącą bazę Postgres
i uruchom `pnpm dev:full` — wystartuje sama aplikacja z ostrzeżeniem,
a zdjęcia/rozmowy będą niedostępne, dopóki nie postawisz MinIO/LiveKita.

### Pierwszy admin lokalnie

W `.env` ustaw `ADMIN_EMAILS=twoj@email.pl`, zrestartuj serwer
(Ctrl+C i `pnpm dev:full`), zarejestruj/zaloguj konto tym adresem.
Rola admina przyznaje się automatycznie przy logowaniu; panel admina
pojawi się w aplikacji.

## 2. Windows

1. Zainstaluj: Node LTS (nodejs.org), Git for Windows, Docker Desktop
   (z backendem WSL2). Uruchom Docker Desktop i poczekaj, aż będzie
   „running".
2. PowerShell w folderze repo:

```powershell
Set-ExecutionPolicy -Scope Process Bypass   # tylko na tę sesję, jeśli skrypty są blokowane
corepack enable
corepack prepare pnpm@12.26.0 --activate
pnpm install
.\scripts\setup.ps1        # kontrole + .env
pnpm dev:full
```

Skrypty Node (`setup:local`, `dev:full`, `verify:all`, …) działają tak
samo na Windowsie. Skrypty `.sh` (deploy/backup) są na serwer Linux —
na Windowsie używaj ich przez WSL2 albo Git Bash, jeśli musisz.

Częste problemy na Windowsie: Docker Desktop wyłączony (komunikat
o daemonie), port 5432 zajęty przez lokalnego Postgresa (zmień
`POSTGRES_PORT` w `.env` i port w `DATABASE_URL`), antywirus blokujący
node_modules (wyklucz folder repo).

## 3. Baza danych i migracje

- Migracje to pliki w `packages/db/prisma/migrations/` — **nie edytuj**
  zastosowanych migracji.
- Zastosowanie na działającej bazie: `pnpm dev:full` robi to samo;
  ręcznie:

```bash
pnpm db:generate                                   # klient Prismy (pobiera silnik z sieci)
pnpm --filter @blabber/db exec prisma migrate deploy
pnpm --filter @blabber/db exec prisma migrate status
```

- `pnpm db:push` tylko do eksperymentów lokalnych — omija migracje,
  nie używaj na bazie, na której Ci zależy.
- Podgląd danych: `pnpm db:studio`.
- Weryfikacja migracji od pustej bazy (wymaga Dockera):
  `pnpm verify:all` (środowisko testowe) albo `./scripts/verify-migrations.sh`.

## 4. Poczta: Mailpit lokalnie, SMTP na produkcji

Bez poczty aplikacja działa, ale maile weryfikacji/resetu hasła
i zaproszeń bety **nie wychodzą** (linki lądują w logach serwera/panelu).

Lokalnie/testowo Mailpit zbiera maile w przeglądarce:

```bash
docker compose -f docker-compose.test.yml up -d mailpit
# UI: http://localhost:58025   SMTP z hosta: localhost:51025
```

W `.env` ustaw `SMTP_HOST=localhost`, `SMTP_PORT=51025`,
`SMTP_FROM=incommon <no-reply@localhost>`, zrestartuj serwer
i wyślij np. reset hasła — mail pojawi się w Mailpit.

Na produkcji potrzebujesz prawdziwego dostawcy SMTP (np. skrzynka
u rejestratora domeny albo usługa transakcyjna). Ustaw `SMTP_HOST`,
`SMTP_PORT` (587), `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM` z adresem
w Twojej domenie i skonfiguruj u rejestratora rekordy SPF/DKIM/DMARC
dla tej domeny — bez nich maile trafią do spamu. Po ustawieniu wyślij
testowy reset hasła na własny adres i sprawdź skrzynkę (i spam).

## 5. Zdjęcia i pliki (S3 / MinIO)

Lokalnie MinIO z compose działa od razu: bucket `assets` tworzy
`minio-init`, konsola: http://localhost:9001 (dane z `.env`,
`MINIO_ROOT_USER`/`MINIO_ROOT_PASSWORD`). Upload zdjęcia w poście
powinien działać bez dodatkowej konfiguracji.

Na produkcji pliki serwuje domena `files.twojadomena.pl` przez Caddy.
Kluczowe zmienne (`.env.production`): `S3_ENDPOINT=https://files...`,
`S3_PUBLIC_URL=https://files.../assets`, `AWS_ACCESS_KEY_ID`,
`AWS_SECRET_ACCESS_KEY`. Endpoint musi być publiczny, bo przeglądarka
wysyła plik bezpośrednio do S3 podpisanym linkiem (presigned PUT) —
wewnętrzny adres `http://minio:9000` zepsuje podpisy. Publicznie
czytelny jest tylko prefiks `uploads/*`; reszta bucketa jest prywatna.

Możesz też użyć zewnętrznego S3 (Cloudflare R2, AWS, Supabase):
ustaw endpoint/region/klucze dostawcy i CORS bucketa na origin
aplikacji (`CORS_ORIGIN`, metody GET/PUT/HEAD). Szczegóły: docs/uploads.md.

## 6. Domena i HTTPS

Potrzebujesz domeny i serwera (VPS) z publicznym IP. U rejestratora
dodaj rekordy A (i AAAA, jeśli masz IPv6) wskazujące na serwer:

```
app.twojadomena.pl    -> IP serwera
api.twojadomena.pl    -> IP serwera
live.twojadomena.pl   -> IP serwera
files.twojadomena.pl  -> IP serwera
turn.twojadomena.pl   -> IP serwera
```

Certyfikaty HTTPS załatwia Caddy automatycznie (Let's Encrypt) —
nie musisz nic kupować ani odnawiać ręcznie. Warunki: DNS już wskazuje
na serwer i porty 80/443 są otwarte. Pierwsze pobranie certyfikatu
trwa zwykle kilkanaście sekund po starcie.

## 7. Wideo: LiveKit i TURN

Rozmowy grupowe i pokoje na żywo idą przez LiveKit (SFU), rozmowy 1:1
przez WebRTC z relayem coturn. Media **nie przechodzą** przez serwer
aplikacji ani Caddy — przeglądarka łączy się po UDP bezpośrednio.

Na firewallu serwera otwórz:

```
80/tcp, 443/tcp+udp        Caddy (HTTPS)
3478/udp+tcp               coturn (TURN)
5349/tcp                   coturn TURNS (wymaga certyfikatów, opcjonalnie)
7881/tcp                   LiveKit RTC/TCP (fallback)
50000-50100/udp            LiveKit media
49152-49252/udp            coturn relay
```

W `.env.production`: `LIVEKIT_URL=wss://live.twojadomena.pl`,
`TURN_URLS=turn:turn.twojadomena.pl:3478?transport=udp,...`,
`TURN_REALM=turn.twojadomena.pl`, `TURN_EXTERNAL_IP=<publiczne IP>`.
Bez poprawnego `TURN_EXTERNAL_IP` i otwartych UDP rozmowy zadziałają
tylko w tej samej sieci — to najczęstsza przyczyna „u mnie działa,
u testera nie". Testuj zawsze z dwóch różnych sieci (np. telefon na
danych mobilnych + komputer).

## 8. Deploy na VPS krok po kroku

Wymagania: VPS z Linuxem (np. Ubuntu/Debian), Docker Engine + plugin
compose v2, Node 22/24 (do skryptów), git, domena z sekcji 6.
Minimum na betę: 2 vCPU / 4 GB RAM / 40 GB dysku (build obrazów jest
ciężki; przy 2 GB RAM dodaj swap).

```bash
# na serwerze
git clone <adres-repo> incommon && cd incommon
./scripts/setup.sh                 # utworzy .env.production i apps/*/.env
nano .env.production               # domeny, sekrety, ADMIN_EMAILS, SMTP, TURN_EXTERNAL_IP
./scripts/setup.sh --sync-env      # skopiuj uzupełnione env do apps/*/.env
node scripts/env-check.mjs --production
./scripts/deploy.sh                # backup, build, migracje, start, healthcheck
```

Sekrety generuj tak (każdy inny): `openssl rand -base64 32`.
`env-check` odmówi, jeśli zostawisz placeholdery, dev hasła albo
localhost w adresach publicznych — popraw to, co wypisze.

Po deployu sprawdź:

```bash
./scripts/healthcheck.sh http://127.0.0.1:3000
./scripts/doctor.sh --production
docker compose -f docker-compose.production.yml --env-file .env.production ps
```

Otwórz https://app.twojadomena.pl, zarejestruj konto z adresu
`ADMIN_EMAILS`, sprawdź panel admina. Jeśli strona nie działa:
`docker compose ... logs --tail=100 server web caddy`.

## 9. Aktualizacje

```bash
cd incommon
git pull
./scripts/deploy.sh        # backup przed migracjami robi sam
```

Deploy buduje nowe obrazy, stosuje migracje i restartuje usługi.
Krótka przerwa w działaniu jest normalna. Jeśli coś padnie, deploy
wypisze logi i podpowiedź rollbacku:

```bash
./scripts/rollback.sh <poprzedni-commit-lub-tag>
```

Rollback cofa kod; baza zostaje (migracje są addytywne). Restore bazy
z backupu to ostateczność: `./scripts/rollback.sh <ref> --db-dump=backups/...`
— tracisz dane zapisane po backupie.

## 10. Backup i restore

Backup bazy (produkcja, baza bez portu na hoście — tryb docker):

```bash
BACKUP_MODE=docker ENV_FILE=.env.production ./scripts/backup.sh
# -> backups/incommon-<data>.dump + .sha256, retencja 14 dni
```

Codziennie o 03:17 (cron: `crontab -e`):

```cron
17 3 * * * cd /srv/incommon && BACKUP_MODE=docker ENV_FILE=.env.production ./scripts/backup.sh >> backups/backup.log 2>&1
```

Zasady: kopie trzymaj **poza serwerem** (inny host/chmura), szyfrowane —
dump zawiera wszystkie dane użytkowników. Pliki ze zdjęciami (MinIO)
backupuj osobno (np. `mcli mirror`), bo dump bazy ma tylko ich adresy.

Test restore (rób co miesiąc, na bazie testowej — nigdy od razu na produkcji):

```bash
docker compose -f docker-compose.test.yml up -d postgres
DATABASE_URL=postgresql://blabber_test:blabber-test-password@localhost:55432/blabber_test \
  ./scripts/restore.sh backups/incommon-<data>.dump
```

Restore produkcyjny: zatrzymaj aplikację, przywróć, zastosuj migracje,
uruchom, sprawdź `/health`. Skrypt pyta o wpisanie `RESTORE` —
to celowe, bo nadpisuje dane.

## 11. Zapraszanie testerów (zamknięta beta)

1. W `.env.production` ustaw `BETA_INVITE_ONLY=true` i zrób deploy
   (migracja `beta_launch` musi być zastosowana — deploy robi to sam).
2. Panel admina → Beta: twórz kody zaproszeń (limit użyć, ważność)
   albo zapraszaj z listy oczekujących. Link: `/register?invite=BETA-XXXXX-XXXXX`.
3. Bez SMTP kod przekazujesz ręcznie; z SMTP zaproszenie z listy
   oczekujących wychodzi mailem.
4. Feedback testerów ląduje w panelu admina → Beta. Ustal, kto i jak
   często go przegląda.
5. Przed zaproszeniami spoza znajomych: opublikuj politykę prywatności
   i regulamin oraz powiedz testerom wprost, że DM **nie mają jeszcze
   E2EE** (serwer widzi treść wiadomości).
6. Kryteria gotowości: `pnpm beta:check` + docs/beta-readiness.md.

Demo/dane przykładowe (tylko lokalnie/testowo, nigdy na produkcji
z prawdziwymi użytkownikami): `pnpm seed:demo`.

## 12. Weryfikacja i testy

```bash
pnpm verify:all           # i18n, migracje, typecheck, unit, build; z Dockerem też integracja+e2e
pnpm test:integration     # żywe usługi (testowe albo dev); bez usług: SKIP z instrukcją
pnpm test:e2e             # Playwright; wymaga działającego web
pnpm test:accessibility   # kontrole statyczne + Playwright/axe, jeśli dostępne
pnpm test:load            # lekki load test /health (tylko localhost bez --allow-remote)
pnpm beta:check           # checklista kryteriów bety PASS/FAIL/SKIP
pnpm doctor               # diagnostyka narzędzi/env/usług (bez sekretów)
```

**SKIP znaczy „nie wykonano"**, nie „zaliczone". Czytaj podsumowanie,
nie sam kod wyjścia. Środowisko testowe od zera:

```bash
docker compose -f docker-compose.test.yml --profile app up -d --build
E2E_BASE_URL=http://localhost:3301 pnpm test:e2e
docker compose -f docker-compose.test.yml down -v   # sprzątanie z danymi testowymi
```

## 13. Problemy — szybka diagnostyka

Zacznij od `pnpm doctor` (lokalnie) albo `./scripts/doctor.sh --production`
(serwer) i logów: `docker compose logs --tail=100 <usługa>`.

| Objaw | Prawdopodobna przyczyna | Co zrobić |
|---|---|---|
| `dev:full`: Docker niedostępny | Docker Desktop/usługa wyłączona | Uruchom Dockera; `docker info` ma odpowiadać |
| Port zajęty (5432/3000/3001) | Inna usługa na porcie | Zmień port w `.env` (i w `DATABASE_URL`) albo zatrzymaj tamtą usługę |
| Migracje padają | Zły `DATABASE_URL`, baza nie wstała | `docker compose ps`, logi postgres; sprawdź hasło/port |
| `db:generate` pada | Brak sieci do pobrania silnika Prismy | Ponów z siecią; typecheck bez klienta Prismy jest SKIP, nie PASS |
| Strona działa, logowanie nie | `BETTER_AUTH_URL`/`CORS_ORIGIN` nie zgadzają się z adresami | Muszą być dokładnie publicznymi originami https; po zmianie restart/deploy |
| Zdjęcia się nie wysyłają | S3 endpoint wewnętrzny, CORS, klucze | `S3_ENDPOINT` publiczny (files.*); sprawdź logi minio i konsolę przeglądarki |
| Maile nie dochodzą | Brak SMTP albo spam (SPF/DKIM) | Lokalnie Mailpit; produkcja: SMTP + rekordy DNS, sprawdź spam |
| Rozmowy działają tylko w LAN | UDP zamknięte, brak `TURN_EXTERNAL_IP` | Otwórz zakresy UDP, ustaw publiczne IP, test z innej sieci |
| Caddy nie ma certyfikatu | DNS nie wskazuje na serwer, port 80 zamknięty | Sprawdź rekordy A i firewall; logi caddy |
| `/health` degraded | Któraś usługa `error` | JSON pokazuje którą; logi tej usługi |
| `SCHEMA_MISMATCH` / brak tabel twoFactor, passkey | Migracje niezastosowane albo `auth:generate` nadpisał schemat | `git checkout -- packages/db/prisma/schema/auth.prisma`, potem `pnpm db:generate` i `pnpm --filter @blabber/db exec prisma migrate deploy`. NIE kopiuj wygenerowanego schematu auth na `auth.prisma` |
| Beta: rejestracja odrzucona | `BETA_INVITE_ONLY=true` bez kodu | To zamierzone — wygeneruj kod w panelu Beta |

## 14. Ostrzeżenia bezpieczeństwa (przeczytaj)

- **Sekrety tylko w `.env.production`** (chmod 600), poza repo,
  z kopią w menedżerze haseł. Nigdy nie wklejaj ich na czat/issues.
- Dev hasła z `.env.example` są publiczne. `env-check` je odrzuca,
  ale nie zastępuje myślenia: po deployu sprawdź `pnpm beta:check`.
- Porty Postgres/Redis/konsoli MinIO nie są wystawione publicznie
  w compose produkcyjnym — nie dokładaj ich „na chwilę" bez firewalla.
  Konsola MinIO: tunel SSH `ssh -L 9001:127.0.0.1:9001 serwer`.
- Backup bez przetestowanego restore to nie backup. Testuj co miesiąc.
- Aktualizuj system i obrazy (`*_IMAGE` w env) świadomie, po backupie;
  nie używaj tagów `latest`.
- DM nie mają E2EE. Nie obiecuj testerom szyfrowania, którego nie ma.
- Konto admina chroń mocnym hasłem; `ADMIN_EMAILS` to bootstrap —
  po utworzeniu adminów rozważ usunięcie adresów z env.

Więcej: docs/production.md (architektura), docs/deployment.md
(backup/rollback), docs/beta-readiness.md (kryteria), docs/rc1-verify.md
(co zweryfikowano w RC1, a co wymaga żywego Dockera).
