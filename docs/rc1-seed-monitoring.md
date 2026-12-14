# RC1 — seed demo i monitoring admina

Dwa narzędzia pod zamkniętą betę: deterministyczny zestaw danych demo
(`scripts/seed-demo.mjs`) i zakładka monitoringu w panelu admina
(`monitoring.*` API + UI). Oba działają na prawdziwych danych; seed jest
wyłącznie lokalny/testowy.

## Seed demo

### Zabezpieczenia

Skrypt odmawia uruchomienia, zanim połączy się z bazą, gdy:

- brakuje `SEED_DEMO=true`,
- `NODE_ENV=production`,
- `DATABASE_URL` zawiera `prod`/`production` (bez wyjątków),
- host w `DATABASE_URL` nie jest lokalny (`localhost`, `127.0.0.1`,
  `::1`, `postgres`, `db`, `host.docker.internal`) i nie ustawiono
  `SEED_ALLOW_REMOTE=true` (np. gałąź dev na Neonie).

### Użycie

```bash
# plan bez bazy (liczby, próbki, werdykt zabezpieczeń)
node scripts/seed-demo.mjs --dry-run

# lokalna baza (np. docker compose): najpierw migracje i klient
pnpm install
pnpm run db:generate
# zastosuj migracje wg docs/deployment.md, potem:
SEED_DEMO=true DATABASE_URL=postgresql://blabber:…@localhost:5432/blabber \
  node scripts/seed-demo.mjs

# usunięcie samych danych demo
SEED_DEMO=true DATABASE_URL=… node scripts/seed-demo.mjs --reset

# inny, ale nadal deterministyczny zestaw
SEED_DEMO=true DATABASE_URL=… node scripts/seed-demo.mjs --seed=42
```

Uwaga o adapterze: wygenerowany klient Prismy jest ładowany z
`packages/db/prisma/generated`. Dla zwykłego lokalnego Postgresa skrypt
używa `@prisma/adapter-pg`, **jeśli jest zainstalowany**; w przeciwnym
razie repozytoryjnego adaptera Neon, który działa tylko z endpointami
Neona. Do seeda na dockerowym Postgresie doinstaluj adapter:
`pnpm --filter @blabber/db add @prisma/adapter-pg` (albo seeduj gałąź
dev Neona z `SEED_ALLOW_REMOTE=true`). Jeśli wygenerowany klient jest
w TypeScript, którego Twój Node nie potrafi wczytać, uruchom seed przez
tsx: `pnpm --filter @blabber/api exec tsx ../../scripts/seed-demo.mjs`.

### Konta demo

| E-mail | Rola | Hasło |
|---|---|---|
| `admin@demo.incommon.local` | admin | `Demo1234!` |
| `moderator@demo.incommon.local` | moderator | `Demo1234!` |
| `user@demo.incommon.local` | user | `Demo1234!` |

Hasło zmienia `SEED_DEMO_PASSWORD`. Hasła są hashowane funkcją
`hashPassword` z `better-auth/crypto` i zapisywane jako konta
`credential` dokładnie tak, jak robi to rejestracja — logowanie działa
od razu. Trzy konta nazwane mają osobne hashe; pozostali użytkownicy
demo dzielą jeden hash tego samego hasła (scrypt jest celowo wolny).
**Nigdy nie seeduj tych kont na instancji dostępnej z internetu.**

### Zawartość (domyślne ziarno)

- 50 użytkowników (PL ~60% / EN ~40%): imiona, bio, miasto, region,
  status, urodziny, część zweryfikowanych i prywatnych;
- 500 postów (380 głównych + 120 odpowiedzi), w tym 20 ankiet
  z głosami, cytaty, piny, hashtagi;
- 1020 interakcji: 400 lajków, 250 follow, 100 repostów,
  150 zakładek, 120 odpowiedzi; ~520 powiadomień z nich wyprowadzonych;
- 25 konwersacji (15 DM, 6 grup, 4 kanały), ~525 wiadomości,
  150 reakcji, komentarze kanałów; 6 przestrzeni (spaces);
- 40 aktywnych relacji (stories) z wyświetleniami, 15 notatek;
- 12 wydarzeń z RSVP, 8 projektów z członkami, tablicą zadań
  (todo/doing/done), aktualizacjami i zgłoszeniami; 10 tablic/momentów;
- 6 ankiet Common Polls z głosami, 5 celów Common Goals z check-inami;
- zainteresowania Common Ground (katalog bazowy + rozszerzony,
  ~395 przypisań), pytanie dnia na dziś + 6 kolejnych z odpowiedziami,
  ogłoszenie powitalne, odznaka „Demo Tester”, 3 zaplanowane Live Rooms;
- wiersze operacyjne pod monitoring: 19 jobów (done/failed/pending
  z `dedupeKey` `demo:…`; pending zaplanowane za 30 dni, worker ich
  nie podejmie) i 15 wpisów ErrorLog z prefiksem `[demo] `.

Generowanie jest deterministyczne (mulberry32, bez fakera): to samo
ziarno i ten sam czas dają identyczny plan, a identyfikatory wierszy
są stałe (`demo-user-001`, `demo-post-0001`, …).

### Idempotentność i czyszczenie

Znacznikiem danych demo są adresy `@demo.incommon.local`. Zwykłe
uruchomienie najpierw usuwa poprzedni zestaw demo (tabele boczne bez
FK do `User` jawnie, resztę kaskadą z usunięcia użytkowników, plus
wiersze-znaczniki jobów i błędów), potem wstawia świeży. `--reset`
tylko usuwa. Katalog zainteresowań (`Interest`) i odznaka
`demo-tester` zostają — są współdzielone i nieszkodliwe. Tabele,
których migracji jeszcze nie zastosowano, są przy czyszczeniu
pomijane z raportem; przy wstawianiu brak tabeli przerywa seed
(najpierw migracje, potem seed; ponowne uruchomienie po migracjach
posprząta częściowe dane).

Nie seedowane: przyjaźnie, naklejki, załączniki plików, sesje,
passkeys, 2FA, zgłoszenia moderacyjne, kapsuły czasu, Ask Me.

## Monitoring admina

Zakładka **Monitoring** w `/admin` (widoczna tylko z uprawnieniem
`system.view`, czyli dla adminów; API egzekwuje to samo). Jedno
zapytanie `monitoring.overview`, odświeżanie ręczne lub co 30 s.
Każda sekcja degraduje się niezależnie — martwy Redis nie blankuje
całej strony. Odpowiedź nigdy nie zawiera wartości env, hostname'ów
ani sekretów.

| Sekcja | Źródło |
|---|---|
| Usługi | DB `SELECT 1`, Redis PING (socket, AUTH z URL), S3 `HeadBucket`, SMTP: kompletność konfiguracji + próba TCP, LiveKit: kompletność + GET korzenia HTTP. Statusy `ok` / `degraded` / `not-configured` + latencja |
| Czasy API | rejestr w pamięci (okno 500 ostatnich żądań tej instancji): liczba, błędy, odsetek błędów, średnia, p50/p95/p99, top procedury. Zasilany middleware tRPC w `packages/api/src/index.ts`; resetuje się przy restarcie i nie sumuje replik |
| Realtime | aktywne połączenia SSE z rejestru busa (`subscriberCount()`, ta instancja) + aktywne sesje/użytkownicy z bazy |
| Magazyn | referencje mediów w bazie (posty/wiadomości/relacje/awatary/bannery) + listing bucketa S3 ograniczony do 5000 obiektów (flaga przycięcia) |
| Kolejka zadań | liczniki wg statusu, najstarsze zaległe, następne zaplanowane, 10 ostatnich nieudanych z błędem; akcje **Ponów** (jeden) i **Ponów wszystkie nieudane** (limit 100) — resetują status na `pending`, próby na 0, zapisują audit log |
| Błędy | ErrorLog: 24 h / 7 dni, wg źródła, najczęstsze komunikaty, najnowsze (komunikaty przycinane do 200 znaków) |
| Migracje | odczyt `_prisma_migrations`: zastosowane/niedokończone/wycofane, ostatnia zastosowana, lista |
| Kopie zapasowe | listing katalogu `BACKUP_DIR` (pliki `*.dump`: rozmiar, data). Bez env — komunikat, nie zgadywanie |
| Wdrożenia | plik `DEPLOY_HISTORY_FILE` w formacie JSON lines: `{"at":"…","version":"…","commit":"…","by":"…"}` na linię; błędne linie pomijane |
| Integracje | OAuth Google/GitHub/Apple, Web Push, GIF, tłumaczenie, TURN — kompletność konfiguracji |
| Diagnostyka konfiguracji | dla ~40 zmiennych env tylko „ustawiona / nieustawiona”, nigdy wartość |
| Wersja | `APP_VERSION` (fallback `0.2.0`), commit z `GIT_COMMIT`/`COMMIT_SHA`, Node, uptime, `NODE_ENV` |

Nowe env (opcjonalne): `BACKUP_DIR`, `DEPLOY_HISTORY_FILE`,
`GIT_COMMIT` (albo `COMMIT_SHA`). Bez migracji i nowych tabel.

Ograniczenia, wprost:

- metryki API i licznik SSE są per instancja i w pamięci — przy wielu
  replikach każda pokazuje swoje dane;
- sonda SMTP dowodzi tylko, że port odpowiada (bez EHLO i logowania);
  sonda LiveKit sprawdza korzeń HTTP, nie media;
- historia wdrożeń istnieje tylko, jeśli proces wdrożeniowy dopisuje
  linie do `DEPLOY_HISTORY_FILE`;
- listing S3 jest przycięty do 5000 obiektów.

## Weryfikacja wykonana przy wdrożeniu

- `node --check scripts/seed-demo.mjs`, `--dry-run` (liczby powyżej),
  odmowy zabezpieczeń: brak `SEED_DEMO`, `NODE_ENV=production`, URL
  z `prod`, zdalny host bez flagi — wszystkie exit 2 przed połączeniem;
- determinizm planu (to samo ziarno = identyczny JSON), unikalność
  e-maili/username/id;
- testy helperów monitoringu (`packages/api/src/lib/monitoring.test.ts`),
  import routera z procedurami `monitoring.*`;
- `scripts/check-i18n.mjs` clean, klucze `monitoring.*` × 6 słowników;
- vitest web i testy API (liczby w raporcie z zadania).

Nie zweryfikowano na żywej bazie (brak wygenerowanego klienta Prismy
i Postgresa w środowisku wykonawczym): faktyczny insert seeda,
logowanie kontem demo i sondy przeciw żywym usługom wymagają
uruchomienia u Błażeja po `db:generate` i migracjach.
