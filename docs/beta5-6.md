# Beta 5+6 — codzienne życie + funkcje wspólne (2026-12-16)

Zakres: Notification Center 2.0, Search 2.0, Media Center, personalizacja
oraz Common Goals / Polls / Map / Journal / Challenges / Rewind.
Bez commitów w ramach tego etapu (integracja po stronie orkiestratora).

## Modele i migracja

- Schemat: `packages/db/prisma/schema/beta5.prisma` (17 modeli, konwencje
  jak `unique.prisma`: enumy stringowe walidowane zodem, id z innych
  plików jako plain TEXT, relacje tylko wewnątrz pliku).
- Migracja addytywna: `20261216050000_beta_daily` — **niezastosowana na
  żadnej bazie**. Przed deployem: `db:generate` + migracja/`db:push`.
  Część odczytów ma `.catch(() => [])`, więc brak migracji degraduje
  panele Beta 5+6 zamiast wywracać istniejące strony; zapisy wymagają
  tabel.

Modele: `NotificationPref`, `NotificationSnooze`, `ThreadMute`,
`NotificationDigest`, `SearchHistory`, `SavedSearch`, `SearchAlert`,
`MediaPref`, `UserPersonalization`, `GoalCheckin`, `CommonPoll` +
`CommonPollOption` + `CommonPollVote`, `MapOptIn`, `JournalEntry`,
`Challenge` + `ChallengeParticipant`.

## API (`packages/api/src/routers/beta5.ts`, router `beta5`)

- Powiadomienia: `notifCenter` (grupy typ+dzień, odłożone, wyciszone
  wątki, historia przeczytanych, preferencje, cisza nocna wg minuty
  lokalnej klienta, ostatni digest, alerty wyszukiwania),
  `notifSavePrefs`, `notifSnooze`/`notifUnsnooze`, `notifMuteThread`,
  `notifQuickReply` (tworzy odpowiedź + powiadomienie REPLY, oznacza
  źródłowe jako przeczytane), `notifDigestRead`.
- Wyszukiwanie: `searchAll` (osoby, posty, społeczności=Space,
  kanały publiczne, wydarzenia, media, hashtagi, podpowiedzi,
  did-you-mean levenshtein, filtry dat i media-only; wykluczenia
  mute/block/hidden/muted-words i prywatnych kont jak w feedzie),
  `searchRecord`/`searchHistoryList`/`searchHistoryClear` (historia
  serwerowa, cap 50), `savedSearchList/Create/Update/Delete`,
  `searchAlertsRead`.
- Media: `mediaPrefs`/`mediaSavePrefs`, `mediaLibrary` (scope
  mine/all, z galerią z `PostMetaSocial`), `mediaReorderGallery`
  (tylko autor, tylko permutacja obecnych URL-i, aktualizuje
  `gallery` i `imageUrl`).
- Personalizacja: `personalization` (odczyt = eksport),
  `personalizationSave` (zapis = import; walidacja kolorów #rrggbb,
  modułów, strony domyślnej, skrótów).
- Common: `goalsWithProgress`/`goalCheckins`/`goalCheckinAdd`
  (na istniejącym `CommonGoal` z Etapu 4), `pollsList`/`pollCreate`/
  `pollVote`/`pollDelete` (single/multi/ranked-Borda, anonimowe nigdy
  nie wystawiają głosujących), `mapMe`/`mapSave`/`mapRegions`/
  `mapPeople` (tylko region, opt-in, bez współrzędnych),
  `journalList` (mine/shared/public + miesiąc)/`journalSave`/
  `journalDelete`/`journalExport`, `challengesList`/`challengeCreate`/
  `challengeJoin`/`challengeCheckin`/`challengeDelete`,
  `rewind` (miesiąc lub rok; posty, aktywne dni, hashtagi, posty wg
  miesiąca, najbardziej lubiany, likes/follows/bookmarks/reposts,
  wpisy dziennika, wyzwania).

Helpery czyste + runnerzy jobów: `packages/api/src/lib/beta5.ts`
(testy `beta5.test.ts`, 13).

## Joby

Nowe typy w kolejce `Job`: `weekly-digest`, `search-alerts`
(`lib/jobs.ts`, handlery w `lib/worker.ts`, enqueue co godzinę z
dedupe w `workerTick`).

- `weekly-digest`: dla użytkowników z włączonym podsumowaniem, w ich
  `digestDay` (dzień UTC), podsumowanie ostatnich 7 dni do
  `NotificationDigest` (unique user+periodStart, idempotentne).
- `search-alerts`: dla zapisanych wyszukiwań z alertem liczy nowe posty
  od `lastAlertAt`, pisze `SearchAlert` i przesuwa watermark.

Ograniczenie: dzień/godzina digestu i cisza nocna — cisza liczona z
minuty lokalnej klienta; digest wg dnia UTC (bez strefy użytkownika w
bazie).

## UI (Design v3, i18n `beta5.*` ×6, 185 kluczy)

- `/notifications`: panel `components/beta5/notification-center.tsx`
  nad klasyczną listą (grupy, zakładki odłożone/wyciszone/historia,
  szybkie odpowiedzi z presetami, snooze 1h/8h/1d, mute wątku,
  formularz ciszy nocnej/digestu/presetów, banery digestu i alertów).
- `/search`: panel `components/beta5/search2.tsx` pod klasycznymi
  wynikami (historia serwerowa, zapisane + alerty, zakładki kategorii,
  filtry dat/media, did-you-mean, podpowiedzi, podświetlanie `<mark>`).
- `/media`: `components/beta5/media-center.tsx` — biblioteka zdjęć z
  postów, lightbox (zoom przyciskami i dwuklikiem, strzałki, Esc),
  odtwarzacz wideo z URL (prędkość, PiP, napisy WebVTT z URL,
  autoplay/data-saver z preferencji), edytor canvas (obrót, kadrowanie
  center-crop 1:1/16:9/4:5, jasność/kontrast/nasycenie/grayscale/
  sepia, pobranie PNG), kolejność zdjęć własnej galerii.
- `/personalize`: `components/beta5/personalize.tsx` — własny motyw
  (akcent/tło/radius jako zmienne CSS), auto-motyw wg godzin
  (next-themes), moduły menu Więcej (widoczność + kolejność), domyślna
  strona (przekierowanie raz na sesję z `/home`), skróty `g+klawisz`,
  eksport/import JSON. Shell stosuje personalizację globalnie
  (`social-app-shell.tsx`: zapytanie `beta5.personalization`,
  `applyPersonalization`, porządkowanie menu Więcej, skróty własne).
- `/common?tab=goals|polls|map|journal|challenges|rewind`:
  `components/beta5/common-social.tsx` (cele z postępem i check-inami
  + istniejące tworzenie/join z Etapu 4, ankiety, mapa regionów jako
  lista z paskami + osoby w regionie, wyzwania) oraz
  `common-journal.tsx` (dziennik z kalendarzem miesięcznym,
  widocznością i udostępnianiem po id, eksportem JSON; Rewind
  miesięczne/roczne).
- Nawigacja: Więcej → Common / Media / Personalize.

Helpery web: `apps/web/src/lib/beta5.ts` (testy `beta5.test.ts`, 10).

## Ograniczenia (wprost)

- Migracja niezastosowana; żywej bazy ani przeglądarki nie
  zweryfikowano (brak Dockera/Postgresa w środowisku).
- Media: posty trzymają zdjęcia (brak pola wideo w `Post`), więc
  odtwarzacz wideo działa na URL podanym przez użytkownika; napisy
  tylko z zewnętrznego pliku WebVTT. Edytor canvas wymaga CORS źródła
  zdjęcia — przy blokadzie pokazuje błąd zamiast atrapy. Kadrowanie
  jest center-crop, bez swobodnego przeciągania.
- Mapa to lista regionów z wizualizacją paskową, nie mapa geograficzna
  (świadomie: tylko region, bez dokładnej lokalizacji).
- Udostępnianie dziennika po id użytkownika (brak wyszukiwarki osób w
  formularzu); widoczność followers/public egzekwowana w API.
- Digest wg dnia UTC; alerty wyszukiwania liczą posty po treści
  (contains), bez operatorów `from:`/`#` w zapisanym zapytaniu.
- Szybka odpowiedź odpowiada w wątku źródłowego posta; presety są
  per użytkownik, nie per rozmowa.
- Personalizacja: własny motyw nadpisuje zmienne `--primary`,
  `--background`, `--radius` na `<html>`; ukryte moduły dotyczą menu
  Więcej (główna nawigacja bez zmian), domyślna strona działa raz na
  sesję przeglądarki.
