# Mega update — 2026-12-13

Kompletny update stylistyczny (design system v2) i funkcjonalny incommon.
Szczegóły wizualne: `docs/design-system.md`.

## Co dodano

### Design
- Nowa paleta: ciepły papier + atrament + głęboka zieleń `#175E4C`
  (ciemny motyw: `#121613` + `#7FC8A9`), policzone kontrasty WCAG AA.
- Serif display (systemowy, bez pobierania fontów) w nagłówkach, wordmarku
  i composerze; mniejsze radiusy; płaskie powierzchnie.
- Awatary z deterministycznym kolorem z hasha nazwy (6 tokenów).
- Shell: nawigacja z ikonami (Home, Search, Notifications, Bookmarks, Profile),
  badge nieprzeczytanych powiadomień (polling 60 s), prawy rail z trending
  hashtagami i sugestiami ludzi z prawdziwego API, mobilny dolny pasek 5 pozycji.
- Przebudowane: feed, post-card, composer, profil, search, strona posta,
  settings, landing (sekcja „Zakładki, powiadomienia i hashtagi”),
  auth shell na tokenach (usunięte hardcoded `#14273e` / `#91B5FF`,
  panel używa zagnieżdżonego motywu `.dark`).

### Funkcje (pełny stack)
- **Zakładki (bookmarks):** model `Bookmark`, `post.toggleBookmark`,
  filtr `bookmarkedOnly`, trasa `/bookmarks`, zakładka na własnym profilu.
- **Powiadomienia:** model `Notification` (LIKE / REPLY / FOLLOW / MENTION),
  router `notification` (list z kursorem, unreadCount, markRead, markAllRead),
  trasa `/notifications`. Tworzone przy lajku (nie przy unlike i nie do siebie),
  odpowiedzi, follow i wzmiance `@username` (bez duplikatów; autor wątku
  dostaje REPLY zamiast MENTION).
- **Edycja i przypinanie postów:** `Post.editedAt`, `Post.pinnedAt`,
  `post.update`, `post.togglePin` (jeden przypięty post na profil,
  tylko top-level), edycja inline, znaczniki Edited / Pinned,
  przypięty post nad zakładkami profilu.
- **Hashtagi i wzmianki:** wspólne parsery w `packages/api/src/lib/text.ts`
  i `apps/web/src/lib/post-text.ts` (testy jednostkowe w web),
  `post.trendingHashtags` (ostatnie 7 dni, top 8), filtr `hashtag` w `post.list`,
  rich text w postach i bio: URL, `#tag` → search, `@user` →
  `/users/by-username/$username` (nowa trasa, profil po username).
- **Feed:** sort Latest / Top, infinite scroll + przycisk Load more,
  przycisk Refresh, filtry `likedById`, `repliesByAuthorId`, `pinnedOnly`.
- **Profil:** zakładki Posts / Replies / Likes / Bookmarks (własny),
  listy followers/following (`user.followers`, `user.following`,
  paginacja offsetowa), sugestie ludzi (`user.suggestions`).
- **Search:** parametr `?q=` (linkowalny), obsługa `#hashtag` i `@username`,
  ostatnie wyszukiwania w `localStorage`, przycisk Follow przy ludziach,
  trending hashtagi na pustym stanie.
- **Composer:** autosave szkicu w `localStorage` (osobny dla posta
  i odpowiedzi), pierścień licznika znaków, czyszczenie szkicu po publikacji.
- **PostCard:** bookmark, kopiuj link, edycja inline, przypinanie,
  optymistyczny like/bookmark z cofnięciem przy błędzie.
- **Skróty klawiaturowe:** `n`, `/`, `?` (dialog pomocy), `Esc`;
  nieaktywne podczas pisania w polach.
- **Settings → Appearance:** gęstość feedu comfortable/compact
  (`localStorage`, `data-density` na `<html>`).

## Baza danych — jak zastosować

Zmiany schematu: `packages/db/prisma/schema/schema.prisma`
(`Bookmark`, `Notification`, enum `NotificationType`, `Post.editedAt`,
`Post.pinnedAt`) i relacje w `auth.prisma`.
Ręczna migracja SQL:
`packages/db/prisma/migrations/20261213120000_mega_update/migration.sql`.

Na środowisku z dostępem do bazy, jedno z dwojga:

```bash
pnpm run db:generate   # wygeneruj klienta Prismy po zmianie schematu
pnpm --filter @blabber/db db:migrate:deploy   # zastosuj migrację
# albo w dev:
pnpm run db:push
```

Migracja jest addytywna (nowe tabele/kolumny, nic nie usuwa), więc stare
dane zostają. **Decyzja Błażeja:** kiedy zastosować ją na produkcji —
bez niej nowe endpointy (bookmarks, notifications, pin/edit) zwrócą błędy,
a feed będzie działał tylko, jeśli kolumny `editedAt`/`pinnedAt` istnieją
w bazie (serializacja ich używa), więc migracja jest wymagana przed deployem
tego kodu.

## Decyzje produktowe podjęte samodzielnie

- Akcent: głęboka zieleń zamiast dotychczasowego błękitu — „wspólny grunt”,
  odróżnia incommon od generycznych niebieskich mikroblogów.
- Wzmianka linkuje do prawdziwego profilu po username (nowa trasa),
  nie do wyszukiwarki.
- Jeden przypięty post na profil; przypięcie kolejnego zdejmuje poprzedni.
- Edycja posta nie wysyła powiadomień o nowych wzmiankach (tylko publikacja).
- Filtr hashtagów używa `contains "#tag"` (Prisma/Postgres `ILIKE`),
  więc `#krak` znajdzie też `#krakow`. Dokładne dopasowanie tokenu wymagałoby
  osobnej tabeli hashtagów — odłożone świadomie.
- Sort Top + paginacja kursorem po `id` może przy remisach lajków
  pokazać post dwa razy albo go pominąć; przy skali MVP akceptowalne.
- Gęstość feedu i szkice są lokalne (localStorage), nie synchronizowane
  między urządzeniami.

## Weryfikacja (środowisko lokalne, 2026-12-13)

- `apps/web` vitest: wszystkie testy przechodzą (liczby w raporcie końcowym),
  w tym naprawiony baseline fail (podwójny link brandu w shellu —
  desktopowy link ma teraz osobną etykietę aria).
- `apps/web` vite build: OK (ostrzeżenie o dużym chunku entry, istniejące wcześniej).
- Typecheck: `packages/ui` OK; `apps/web`, `packages/api`, `packages/db`
  zatrzymują się wyłącznie na brakującym wygenerowanym kliencie Prismy
  (`../prisma/generated/client`) — `prisma generate` w tym środowisku pada
  na pobieraniu silnika (ECONNRESET), tak jak przy instalacji zależności.
- NIE zweryfikowano: działania na żywej bazie Postgres (brak bazy i klienta
  Prismy), migracji SQL na prawdziwej bazie, renderu w przeglądarce
  (zrzuty, zoom 200%, klawiatura end-to-end). Testy jsdom pokrywają trasy
  i komponenty, ale nie zastępują kontroli wizualnej.
