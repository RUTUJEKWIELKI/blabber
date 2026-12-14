# Panel admina (/admin) — Etap 6

Panel moderacji i administracji na prawdziwych danych z bazy. Zero atrap:
każdy licznik, lista i akcja idzie przez tRPC (`admin.*`) do Postgresa.

## Bootstrap pierwszego admina

1. Zastosuj migrację `20261215030000_admin` (`db:generate` + `migrate deploy`
   albo `db:push`). Bez niej panel zwraca błędy, ale reszta aplikacji działa
   (zawieszenia i konserwacja fail-open, patrz niżej).
2. Ustaw w env serwera `ADMIN_EMAILS` — listę e-maili rozdzieloną przecinkami,
   np. `ADMIN_EMAILS=wlasciciel@example.com,drugi@example.com`.
   Użytkownik z takim e-mailem jest traktowany jako **admin** w helperze
   `effectiveRole` (`packages/api/src/lib/admin.ts`) **bez zapisu do bazy** —
   usunięcie e-maila z env odbiera uprawnienia. To jest ścieżka bootstrapu.
3. Zaloguj się tym kontem i wejdź na `/admin`. Stamtąd możesz nadać rolę
   `admin`/`moderator` innym kontom (kolumna `User.role`); po nadaniu roli
   w bazie wpis w `ADMIN_EMAILS` można usunąć.

## Role i uprawnienia

`User.role`: `user | moderator | admin` (TEXT, walidacja zod w API).
Mapa uprawnień: `ROLE_PERMISSIONS` w `packages/api/src/lib/admin.ts`,
egzekwowana w każdej procedurze przez `requirePermission`.

- **moderator**: pulpit, lista/szczegóły użytkowników, ostrzeżenia,
  zawieszenia, moderacja postów i społeczności, kolejka zgłoszeń,
  odwołania, lista błędów.
- **admin**: wszystko, dodatkowo zmiana ról, weryfikacja kont, odznaki,
  ogłoszenia, pytania dnia, flagi, tryb konserwacji, dziennik audytu,
  stan usług.
- **user**: brak dostępu do panelu; może złożyć odwołanie
  (`admin.createAppeal`, maks. 3 otwarte) i zobaczyć własne odwołania.

Zabezpieczenia: nie można zawiesić/ostrzec/zmienić roli samemu sobie;
moderator nie ruszy konta admina. Każda mutacja zapisuje `AdminAuditLog`
(aktor, akcja, cel, szczegóły JSON).

## Funkcje

- **Pulpit**: liczniki (użytkownicy, posty, wiadomości, otwarte zgłoszenia
  i odwołania, rozmowy, aktywne relacje, nadchodzące wydarzenia, zawieszeni),
  DAU/WAU/MAU z aktywności (posty + wiadomości + sesje), wykresy SVG nowych
  użytkowników/postów z 14 dni, retencja kohortowa tygodniowa (8 kohort,
  aktywność = post/wiadomość/sesja w danym tygodniu), magazyn mediów
  (obiekty z bazy + listowanie bucketa S3, jeśli skonfigurowany, cap 5000
  obiektów), stan usług (ping DB, Redis skonfigurowany?, kolejka zadań jeśli
  tabela istnieje, wersja aplikacji `APP_VERSION` lub `0.2.0`, Node, uptime).
- **Użytkownicy**: wyszukiwarka, filtr roli i zawieszonych, szczegóły
  (ostrzeżenia, odznaki, ostatnie posty, zgłoszenia na posty), zmiana roli,
  zawieszenie z powodem i liczbą dni, odwieszenie, ostrzeżenie, weryfikacja
  konta (`User.verified`, niezależna od `emailVerified`).
- **Zawieszenie egzekwowane** w `protectedProcedure`
  (`packages/api/src/index.ts`): jeden cache'owany lookup na użytkownika
  (TTL 30 s, per instancja). Zawieszony dostaje `FORBIDDEN` na wszystkim
  poza `admin.me`, `admin.createAppeal`, `admin.myAppeals` — może więc
  zobaczyć powód i złożyć odwołanie na `/admin`.
- **Posty**: lista/wyszukiwarka, filtr zgłaszanych, usuwanie, ukrywanie
  (`PostModeration`).
- **Społeczności**: grupy, kanały i spaces z licznikami, usuwanie.
- **Zgłoszenia**: kolejka z `Report` + status z `ReportReview`
  (brak wiersza = otwarte). Decyzja dismiss/uphold z opcjonalną akcją:
  usuń/ukryj post, ostrzeż/zawieś autora.
- **Odwołania**: `Appeal`; przyjęcie odwołania od zawieszenia domyślnie
  zdejmuje zawieszenie.
- **Odznaki**: `Badge`/`UserBadge` CRUD + przyznawanie/odbieranie po ID
  użytkownika; `admin.userBadges` to publiczny odczyt pod profil.
- **Ogłoszenia**: `Announcement` CRUD z oknem czasowym i poziomem
  (info/warning/critical); aktywne pokazuje `AnnouncementBanner` w `__root`
  (endpoint `admin.listActiveAnnouncements` jest publiczny, treść jest
  publiczna z definicji; zamknięcie banera działa per sesja przeglądarki).
- **Pytania dnia**: `DailyQuestion` CRUD z harmonogramem dat (dzień UTC,
  jedna data = jedno pytanie). `admin.dailyQuestionToday` to kontrakt dla
  powierzchni odpowiadania z kolejnego etapu.
- **Flagi**: `FeatureFlag` CRUD, helper `getFlag(db, key)` z cache 10 s
  (`packages/api/src/lib/admin.ts`).
- **Tryb konserwacji**: flaga `maintenance` (+ opcjonalny komunikat).
  Middleware `apps/server/src/maintenance.ts` zwraca 503 poza `/health`,
  `/api/auth/*` i namespace'ami panelu admina w tRPC (`admin.*` oraz
  `monitoring.*` — zakładka monitoringu; bez tego `monitoring.overview`
  zwracał 503 przez cały tryb konserwacji, mimo że reszta panelu
  działała; autoryzacja `system.view` nadal obowiązuje per procedura).
  Auth zostaje otwarty celowo:
  inaczej admin z wygasłą sesją nie mógłby się zalogować, żeby konserwację
  wyłączyć. Cache flagi 10 s per instancja.
- **Błędy**: `ErrorLog` zasilany z tRPC `onError` (tylko błędy serwera)
  i Fastify `setErrorHandler` (5xx, kształt odpowiedzi zachowany).
  Lista z filtrem źródła, stack po rozwinięciu, czyszczenie starszych niż
  30 dni.
- **Audyt**: lista `AdminAuditLog` z filtrem po akcji.

## Model danych

`packages/db/prisma/schema/admin.prisma` + migracja
`20261215030000_admin` (additive: kolumny `role`, `verified`,
`suspendedUntil`, `suspensionReason` na `user` i 11 nowych tabel).
`Report` i `Post` żyją w `schema.prisma` innego etapu, więc status
zgłoszenia i ukrycie posta trzymają tabele boczne `ReportReview` /
`PostModeration` kluczowane ID celu (bez FK do tych tabel).

## Ograniczenia (uczciwie)

- 🟡 **Ukryte posty są filtrowane wszędzie (Beta 1).** `PostModeration`
  ma relację FK do posta, a helper `post-visibility` dokłada
  `moderation: { is: null }` (i `deletedAt: null` dla soft-delete) do
  feedów, wyszukiwarki, profili, RSS/JSON, embedów/share/OG i extras.
  Ukryty post jest niewidoczny także dla autora; panel admina widzi go
  z oznaczeniem (filtry `hiddenOnly`/`trashedOnly` w liście postów).
- 🟠 **Migracja niezastosowana na żadnej bazie** i klient Prismy
  niezregenerowany w tym środowisku (jak wcześniejsze etapy). Router używa
  rzutowań `any` na `ctx.db`, więc typy nie zależą od generacji; przed
  deployem: `db:generate` + migracja.
- Fail-open przed migracją: lookup zawieszenia i flaga konserwacji przy
  błędzie DB przepuszczają ruch (inaczej brak kolumny/tabeli położyłby API).
  Po migracji egzekwowanie jest twarde, z opóźnieniem cache do 30 s
  (zawieszenie) i 10 s (konserwacja) per instancja; akcje z tego samego
  procesu unieważniają cache od razu.
- DAU/WAU/MAU i retencja liczą aktywność z postów/wiadomości/sesji
  pobranych do pamięci (okna 30/56 dni). Przy dużej skali trzeba to
  przenieść na agregaty SQL.
- Kolejka zgłoszeń pobiera maks. 500 najnowszych zgłoszeń i filtruje
  status w pamięci; licznik otwartych na pulpicie skanuje ID zgłoszeń.
- Rozmiar bucketa S3: listowanie do 5000 obiektów; przy błędzie panel
  pokazuje „nieznany”, nie zero.
- Kolejka zadań: panel wykrywa tabelę `job`/`jobQueue`/`backgroundJob`
  defensywnie (try/catch); Etap 1 dodał model `Job` ze statusem, więc
  sonda pokazuje łączną liczbę i rozbicie po statusie.
- Baner ogłoszeń jest w `__root`; shell (Etap 7) może go przenieść/
  przestylować. Linku do `/admin` nie ma w nawigacji shella — wejście
  przez URL.
- Weryfikacja konta (`verified`) i odznaki nie są jeszcze renderowane
  na profilach/postach — dane i API są gotowe, powierzchnia UI to
  kolejny etap.

## Testy

- `packages/api/src/lib/admin.test.ts` (node:test, 16 testów): uprawnienia,
  `ADMIN_EMAILS`, zawieszenia, DAU/WAU/MAU, retencja, flagi/cache,
  routing konserwacji, fail-open.
  Uruchomienie: `cd packages/api && ../../apps/server/node_modules/.bin/tsx --test src/lib/admin.test.ts`
- Guardy routera i egzekwowanie zawieszenia zweryfikowano ręcznie na
  atrapowej bazie przez `appRouter.createCaller` (user odrzucony, admin
  z env przyjęty, zawieszony zablokowany poza odwołaniem).
