# Etap 4 — funkcje unikalne

Daily Question, Common Ground 2.0, Common Projects, Time Capsule,
Quiet Mode i Ask Me. Backend: `packages/api/src/routers/unique.ts`
(procedury `unique.*`), czysta logika w `packages/api/src/lib/unique.ts`
(testy `unique.test.ts`), modele w
`packages/db/prisma/schema/unique.prisma`, migracja
`20261215040000_unique` (**niezastosowana** na żywej bazie — przed
deployem `db:generate` + migracja/`db:push`, jak pozostałe etapy).
UI: trasy `/daily`, `/projects`, `/time-capsule`, `/ask`, rozbudowa
`/common-ground`, sekcja ustawień w `settings-sections.tsx`
(DiscoverySection), komponenty w `apps/web/src/components/unique/`.

Konwencje jak etap1/admin: enumy jako TEXT walidowane zodem, id do
modeli z innych plików schematu (`User`, `DailyQuestion`,
`Conversation`) jako plain TEXT bez FK, bo ten etap nie edytuje
`auth.prisma`/`schema.prisma`/`admin.prisma`.

## 1. Daily Question (`/daily`)

- Pytanie dnia pochodzi z modelu `DailyQuestion` (admin.prisma,
  `scheduledFor` = UTC północ, `isActive`) — ten sam kontrakt co
  `admin.dailyQuestionToday`. Brak pytania na dziś = pusty stan
  z propozycją, bez atrapy/fallbacku.
- `unique.dailyToday` (pytanie + odpowiedzi + moja), `dailyAnswer`
  (upsert, 1 odpowiedź/osobę, edycja tylko w dniu pytania),
  `dailyDeleteAnswer`, `dailyArchive`, `dailyArchiveQuestion`
  (przyszłe pytania odrzucane).
- Odpowiedzi filtrują mute/block przez `viewerExclusions`.
- `unique.dailySimilar`: podobni po wspólnych słowach — tokenizacja
  z normalizacją polskich znaków, stopwordy PL/EN, scoring
  Jaccard+overlap (`answerSimilarity`, testy). Wymaga własnej
  odpowiedzi.
- Propozycje: `proposeQuestion` (limit 3/dobę), `myProposals`,
  moderacja `moderateProposals`/`reviewProposal` tylko staff
  (`lib/admin` `effectiveRole`+`isStaff`, więc moderatorzy też).
  Zatwierdzenie tworzy `DailyQuestion` na wskazany dzień albo
  najbliższy wolny od jutra; kolizja dnia = błąd. Autor dostaje
  powiadomienie `proposal_reviewed`. UI moderacji w `/daily` pokazuje
  się tylko staffowi (bramka `admin.me.isStaff`).

## 2. Common Ground 2.0 (`/common-ground`)

- Katalog: bazowe 24 slugi (`lib/extras`) + 24 rozszerzone
  (`EXTRA_INTEREST_SLUGS`, etykiety `interest.*` ×6). Rozszerzone
  lądują w tabeli bocznej `UserInterestExt`, bo
  `extras.setInterests` podmienia cały `UserInterest` z katalogu
  bazowego i kasowałby rozszerzone wybory. `unique.setMyInterests2`
  rozdziela zapisy; stary picker w ustawieniach nadal działa na
  katalogu bazowym i nie rusza rozszerzonych (usuwa tylko slugi
  bazowe… uwaga: `extras.setInterests` robi `deleteMany` po całym
  użytkowniku — w `UserInterest` są wyłącznie slugi bazowe, więc
  rozszerzone i własne przeżywają).
- Własne zainteresowania: `CustomInterest` (owner + label +
  znormalizowany slug; `Interest` nie ma `isCustom/owner`, a schematu
  nie edytujemy). Ten sam slug u dwóch osób = dopasowanie. Limit 8.
- `unique.commonGround2`: dopasowania z wyjaśnieniami (wspólne slugi,
  wspólne własne, score 0–100) i propozycjami rozpoczęcia rozmowy —
  serwer zwraca klucze `unique.starter1..4` + slug/label, klient
  tłumaczy z nazwą zainteresowania (deterministyczny wybór).
- Widoczność (`UserUniquePrefs`): `hideFromMatches` wyklucza
  z dopasowań; `interestsVisibility`: `everyone` / `followers`
  (dopasowanie tylko dla osób, które już obserwują daną osobę) /
  `nobody` (brak dopasowań). Ustawienia w settings + notka na
  `/common-ground`, gdy ukryty.
- Wspólne cele: `CommonGoal` + `CommonGoalMember` — tworzenie
  (opcjonalne zainteresowanie i data docelowa), lista, dołączanie,
  opuszczanie, usuwanie przez twórcę; powiadomienie `goal_joined`.

## 3. Common Projects (`/projects`, szczegóły `?project=<id>`)

- Modele `Project/ProjectMember/ProjectApplication/ProjectTask/
  ProjectUpdate/ProjectFile`. Role owner/admin/member; zarządzanie
  (ustawienia, zgłoszenia) owner+admin, zmiana ról i usuwanie
  projektu tylko owner.
- Lista publiczna z wyszukiwaniem po tytule/opisie i filtrem
  umiejętności (umiejętności jako `String[]`, normalizacja w lib),
  filtry „szukające współtwórców" i „moje".
- Zgłoszenia: `applyToProject` (tylko publiczne + lookingFor,
  block-check wobec ownera; ponowne zgłoszenie po odrzuceniu resetuje
  wiersz), `reviewApplication` — akceptacja dodaje członka i dopisuje
  do czatu projektu, powiadomienia `project_application/accepted`.
- Tablica zadań todo/doing/done z przypisaniem do członka
  (walidacja członkostwa), przenoszeniem między kolumnami,
  usuwaniem przez twórcę zadania lub managera.
- Czat projektu: `ensureProjectChat` tworzy grupową `Conversation`
  ze wszystkimi członkami (albo synchronizuje uczestników istniejącej)
  i zwraca id; UI linkuje do `/messages/$conversationId`. Usunięcie
  członka oznacza go `removed` w czacie.
- Pliki: linki + obrazki przez presign `purpose: "post"`.
- Aktualizacje postępów: członkowie publikują; publiczne aktualizacje
  publicznego projektu widzą też nie-członkowie. Tablica/czat/pliki
  tylko dla członków (API nie zwraca ich nie-członkom).

## 4. Time Capsule (`/time-capsule`)

- `TimeCapsule` + `CapsuleRecipient`. Treść, zdjęcia (presign
  `post`, maks. 10) i nagranie audio (MediaRecorder → presign
  `chat`, bo tylko ten purpose ma allowlistę audio). Odbiorcy:
  wyszukiwarka osób i/lub „do mnie"; block-check; `opensAt` musi być
  w przyszłości (maks. ~50 lat).
- **Przed otwarciem treść nie wychodzi z API dla nikogo** (autor też):
  jedyny kształt odpowiedzi to `capsuleDTO` z `lib/unique`, który
  zeruje `body/mediaUrls/audioUrl` do `opensAt`, a po otwarciu
  pokazuje treść tylko autorowi i odbiorcom. Pokryte testami.
- Otwieranie: worker Etapu 1 nie ma typu joba kapsuły (jego switch
  odrzuca nieznane typy, a pliki workera nie należą do tego etapu),
  więc działa **lazy open**: pierwszy odczyt po `opensAt` atomowo
  stempluje `openedAt` (`updateMany` z warunkiem `openedAt: null`)
  i wysyła powiadomienia `capsule_opened` autorowi i odbiorcom.
  Konsekwencja: powiadomienie pojawia się przy pierwszym odczycie
  listy/szczegółów po terminie, nie dokładnie o `opensAt`.
- Zdjęcia/audio to publiczne URL-e S3 (jak posty) — zapieczętowanie
  jest na poziomie API, nie szyfrowania; kto zna URL, otworzy plik.
  Prawdziwe zapieczętowanie wymagałoby prywatnych załączników
  (MessageMeta z Etapu 1) albo szyfrowania po stronie klienta.

## 5. Quiet Mode (ustawienia → Discovery)

- Preferencje w `UserUniquePrefs` + lustro w localStorage
  (`components/unique/quiet.ts`), żeby post-card/post-feed/home/
  explore reagowały bez zapytania. Sekcja ustawień zapisuje obie
  kopie; harmonogram i limit liczone lokalnie (czas lokalny
  użytkownika).
- Składowe (każda osobno przełączalna): ukryte liczniki
  polubień/odpowiedzi/repostów/cytatów/wyświetleń w `post-card`;
  brak rekomendacji/trendów (home wymusza zakładkę „obserwowani"
  i chowa sortowanie, explore chowa Discover/trendy/ludzi i wymusza
  „najnowsze"); chronologiczny feed wymuszony w `post-feed`;
  brak infinite scroll (sentinel wyłączony, zostaje przycisk
  „load more"); harmonogram godzin (okno może przechodzić przez
  północ); dzienny limit — licznik minut widocznej karty
  w localStorage (montowany w `post-feed`, więc liczy czas głównie
  na powierzchniach z feedem) + komunikat po przekroczeniu, bez
  blokady.
- Aktywacja: ręczny przełącznik **albo** harmonogram (sam harmonogram
  włącza tryb w oknie godzin).

## 6. Ask Me (`/ask` + sekcja na profilu)

- `AskQuestion`: pytania do użytkowników, opcjonalnie anonimowe.
  `askerId` zawsze zapisany (moderacja, limity, block-check), ale
  DTO dla odbiorcy ukrywa anonimowego pytającego; staff widzi go
  przez `unique.askModeration`/`moderateAsk` (hide/restore/delete).
- Kontrola kto pyta (`UserUniquePrefs.askWho`): everyone / following
  (pytający obserwuje odbiorcę) / friends (wzajemne) / nobody +
  osobny przełącznik anonimowości. Logika `canAsk` w lib, testy.
- Zabezpieczenia: block w obie strony, limity 5/h, 20/dobę,
  3/dobę do tej samej osoby, brak pytań do siebie.
- Moderacja przed publikacją: pytanie ląduje jako `pending`
  w skrzynce odbiorcy; publikuje się dopiero z odpowiedzią
  (`answerAsk`). Odbiorca może odrzucić albo ukryć opublikowane
  (`hideAsk`). Publiczne odpowiedzi na profilu przez
  `AskProfileSection` wstawioną w `profile-header` (formularz pytania
  na cudzym profilu, link do skrzynki na własnym).

## Powiadomienia

Zdarzenia Etapu 4 mają własną tabelę `UniqueNotification`
(kind + payload JSON), bo enum `NotificationType` w `schema.prisma`
nie ma dla nich wartości, a plik należy do innego etapu. Rodzaje:
`capsule_opened`, `ask_received`, `ask_answered`,
`proposal_reviewed`, `project_application`, `project_accepted`,
`goal_joined`. UI: pasek `UniqueNotifications` na trasach Etapu 4
z linkami i oznaczaniem jako przeczytane. Nie pojawiają się na
głównej liście powiadomień — do scalenia, gdy enum dostanie nowe
wartości.

## i18n

Klucze `unique.*`, `title.daily/projects/timeCapsule/ask` i
`interest.*` dla rozszerzonego katalogu: 267 kluczy × 6 języków
(pl/en/de/es/fr/uk), wstawione skryptem z kontrolą duplikatów.
`scripts/check-i18n.mjs` czysty dla plików tego etapu (patrz raport).

## Ograniczenia / do weryfikacji na żywej bazie

- Migracja `20261215040000_unique` niezastosowana; `db:generate`
  wymagane, zanim klient Prismy pozna modele (router używa
  `ctx.db as any`, jak inne etapy).
- Lazy open kapsuł zamiast joba workera (wyżej); media kapsuł to
  publiczne URL-e.
- Licznik dziennego limitu Quiet Mode liczy minuty głównie przy
  zamontowanym `post-feed`.
- Stary `InterestPicker` w ustawieniach pokazuje tylko katalog
  bazowy; pełny katalog 2.0 jest na `/common-ground`.
- Nie zweryfikowano na żywej bazie/przeglądarce: przepływów
  z prawdziwym S3 (presign zdjęć/audio), MediaRecordera, czatu
  projektu end-to-end ani moderacji na koncie staff.
