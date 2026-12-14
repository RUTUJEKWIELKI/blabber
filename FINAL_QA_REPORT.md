# Raport końcowy QA — stabilizacja incommon (2026-12-14)

Zakres: naprawy ustaleń audytu A08–A29 (A01–A07 i A13 naprawione wcześniej),
design system oraz nowe defekty C01–C15 znalezione w trakcie stabilizacji.
Baza: master `7720889`, lokalnie HEAD `dec23ca`; 107 zmienionych plików
w working tree, **bez commita i bez pusha**.

Zasada raportu: fakty oddzielone od ocen; nic nie jest oznaczone jako
zweryfikowane w przeglądarce, bo żywego renderu zalogowanej aplikacji
w środowisku implementacji nie było. Statusy: PARTIALLY VERIFIED /
UNIT VERIFIED (testy jednostkowe/integracyjne logiki + build), nigdy
„browser verified”.

## Werdykt w skrócie

- Wszystkie ustalenia audytu A01–A29 mają implementację naprawy; A08–A29
  i C01–C15 z tej stabilizacji są PARTIALLY VERIFIED / UNIT VERIFIED.
- Testy końcowe: web vitest **388/388** (39 plików, baseline 336),
  API **236/236** (baseline 221), vite build OK, check-i18n clean.
- E2E **niewykonane** (204 testy / 12 plików wg listy Playwrighta) —
  powody i komendy uruchomienia poniżej.
- Gotowość: beta warunkowa (po weryfikacji na żywo u właściciela),
  publiczne wydanie — nie. Szczegóły i warunki w sekcji „Gotowość”.
- E2EE nadal brak (tylko plan `docs/e2ee-plan.md`); produktu nie wolno
  opisywać jako E2EE.

## 28 punktów przeglądu (skrót rzeczowy)

1. **Przejścia między stronami (A08)** — skeleton po 120 ms zamiast starej
   treści przy nowym URL; tytuł strony aktualizowany natychmiast; koniec
   pełnoekranowego „checking session”.
2. **Architektura informacji (A09)** — Explore grupuje sekcje w Społeczność /
   Tworzenie / Na co dzień z opisami i jednym punktem wejścia; menu More
   w shellu nadal płaskie (ograniczenie).
3. **Listy najpierw (A10)** — Bookmarks, Events, Spaces, Boards, Feeds,
   Projects, Time Capsule i Notifications pokazują treść przed formularzem;
   tworzenie jako disclosure.
4. **Picker zamiast ID (A11)** — dodawanie do kolekcji (i Boards) przez picker
   postów; ręczny Post ID zniknął z UI.
5. **Ustawienia (A12)** — zakładka w URL (`?section=`), sticky subnawigacja,
   panele pozostają zamontowane (brak utraty stanu przy przełączaniu).
6. **Composer (A14)** — auto-wysokość, licznik znaków x/limit, etykiety ikon,
   Options zamykane Escape z powrotem fokusu.
7. **Fullscreen composera (A15)** — kolumna treści 720 px i wyraźny przycisk X.
8. **Menu posta (A16)** — akcje pogrupowane, separatory, obsługa kolizji
   z krawędziami (flip/shift).
9. **Prawy rail (A17)** — prawdziwy input wyszukiwania z sugestiami, jeden
   próg trendów ≥2, rail ukryty w widokach zadaniowych (Messages, Settings).
10. **Wiadomości (A18)** — szerszy master–detail, akcje w menu „…” dostępne
    z klawiatury/dotyku, zwijane filtry.
11. **Mini-chat i Feedback (A19)** — akcje miniokna na hover/focus; Feedback
    odsuwa się, nie nachodzi na miniokno.
12. **Explore (A20)** — posty najpierw, puste sekcje ukryte, koniec duplikacji
    trending na szerokich ekranach (xl).
13. **Search (A21)** — jeden system zakładek, koniec „Search 2.0”, offset
    `scroll-mt` pod sticky nagłówkiem.
14. **Notifications (A22)** — lista najpierw, ustawienia po liście, jeden
    pusty stan.
15. **Feed (A23)** — views min. 1, liczniki compact, karta cytatu, komunikat
    końca feedu, podpowiedź dla pustego Following, optimistic update
    z rollbackiem, guard szybkich klików.
16. **Paleta poleceń (A24)** — pełny indeks 26 sekcji + Stories + Groups,
    deduplikacja, grupowanie, pusty stan.
17. **Skróty klawiaturowe (A25)** — jeden rejestr; `g+m` tylko Messages,
    Media `g+i`; guard dla inputów i IME; walidacja konfliktów.
18. **Mikrocopy i i18n (A26)** — koniec jargonu „2.0/3.0/server mail”
    w 6 językach, utility formatowania, macierz pluralizacji, granice czasu
    względnego, nazwy urządzeń zamiast surowych UA/IP.
19. **Dostępność (A27)** — halo fokusu, kontrast disabled, reduced motion,
    czas posta jako link, etykiety Journal. Bez testu czytnika ekranu i zoomu.
20. **Studio (A28)** — wykres ma osie, zakres i pusty stan zamiast pustej
    siatki bez kontekstu.
21. **Drobiazgi wizualne i prywatność (A29)** — „Show on map” opt-in
    (domyślnie off), puste karty ukryte, jeden komponent avatara, kanoniczny
    hex.
22. **Wcześniejsze fazy (A01–A07, A13)** — prywatność profilu, wątek
    wiadomości, search, szkice, prefill profilu, komunikaty, nawigacja
    i ustawienia naprawione wcześniej; regresje pokryte zestawami końcowymi
    388/236.
23. **Design system** — tokeny (statusy, elevated, text-muted, border-strong,
    scrim), kontrast text-secondary `#5F6B7A` ≥ 4.87:1, skale typografii/
    spacing/promieni/ikon/ruchu/breakpointów, nowe prymitywy Select/Switch/
    Radio/Badge/Avatar/Tabs/Alert/IconButton (nieadoptowane przez strony),
    unifikacja istniejących, `docs/design-system.md` przepisany.
24. **Responsywność globalna** — `overflow-x: clip`, `dvh`, safe-area, input
    16 px na mobile. Wdrożone w kodzie, **niezweryfikowane na viewportach**
    ani urządzeniach.
25. **Prywatność backendu (C01–C03)** — koniec wycieku zaplanowanych postów
    przez powiadomienia (powiadomienia przy publikacji, idempotentne), bramka
    na listach followers/following konta prywatnego, `newSince` nie liczy
    prywatnych autorów.
26. **Niezawodność backendu (C04–C11)** — idempotentne toggle'e zamiast 500
    z P2002/P2025, transakcje (edycja/pin/block/follow-accept), niemaskowane
    błędy `createCollection`, deduper `viewCount` przy pollingu, poprawny
    `nextCursor`, stabilna paginacja z tiebreakami, strefa czasowa
    `authorStats`, prawdziwe `likers.isFollowing` i `safety.state`.
27. **Klient i realtime (C12–C15)** — brak retry 4xx w React Query, lokalizowane
    toasty zamiast surowych angielskich, poprawny porządek
    `reconcileMessages`, auth handler bez przestarzałych `content-length`/`host`,
    SSE zamykane po ostatnim listenerze (grace 5 s). Polling 5 s nadal działa
    mimo SSE.
28. **Weryfikacja i jej granice** — web 388/388, API 236/236, build OK,
    i18n clean; E2E, żywy render, viewporty, Firefox/WebKit, Lighthouse i CI
    niezweryfikowane (blokery środowiska i billingu). Bundle urósł o 39 797 B
    (JS gzip +9 697 B) — delta zawiera wszystkie zmiany UI.

## Tabela master A01–A29

Priorytety i lokalizacje wg `AUDIT.md`. „Test evidence” = dowód z testów
końcowych tej stabilizacji; żadna pozycja nie była weryfikowana żywym
renderem w przeglądarce.

| ID | Priority | Location | Problem | Root cause | Fix | Test evidence | Status |
|---|---|---|---|---|---|---|---|
| A01 | P0 | /profile (View as) | Podgląd pokazywał e-mail mimo „Only me”, Edit i prywatne zakładki | Preview był lokalnym stanem; strona renderowała owner DTO; profileMeta zwracał ukryty guestbook/token, followers bez bramki visibility | Serwerowy previewAsOther (downgrade-only), applyProfilePrivacy jako bramka API, preview bez owner controls, skeleton bez flasha | API user-profile-privacy + account; regresja w API 236/236 | PARTIALLY VERIFIED |
| A02 | P1 | /messages/[id] | Wątek nie otwierał się, panel na „Select a conversation” | messages.tsx był layoutem trasy wątku bez `<Outlet/>` | Rename na messages.index.tsx, dwupanelowy desktop, błąd+retry, skeleton, szkice per rozmowa | messages-routing na prawdziwym drzewie tras; regresja w web 388/388 | PARTIALLY VERIFIED |
| A03 | P1 | /search | „No posts found” dla frazy obecnej w feedzie i hashtagu | Tylko content contains: brak diakrytyków, autor/link nieprzeszukiwane, #tag łapał prefiksy, brak filtrów visibility i debounce | lib/search.ts: folding PL, tokeny AND, frazy, #tag cały, from:@user, autor+link+alt, filtry prywatności w DB, debounce | search.test.ts 9 + search-query 6; regresja 388/236 | PARTIALLY VERIFIED |
| A04 | P1 | /drafts | Duplikaty szkiców, timestamp ISO jako treść, fałszywe daty | Tekst i timestamp pod osobnymi kluczami; listowanie skanowało prefiks; autosave przy montowaniu bumpował updatedAt | Jeden rekord JSON per konto+kontekst, upsert po stabilnym kluczu, brak pustych szkiców, legacy adoptowane bez kasowania | drafts.test.ts 10; regresja web 388/388 | PARTIALLY VERIFIED |
| A05 | P1 | /settings | Username puste, placeholdery udawały wartości | defaultValues z sesji bez odświeżania; puste pola dodatkowe sesji | Źródło prawdy trpc.user.profile, prefill raz i nigdy na dirty, blokada do załadowania, walidacja aria, Cancel | profile-form.test.ts; regresja web 388/388 | PARTIALLY VERIFIED |
| A06 | P1 | /live | Komunikat z nazwami zmiennych środowiskowych | Tekst słownikowy zawierał nazwy env i ścieżkę operatorską; formularze bez konfiguracji | Lokalizowany stan niedostępności z retry i przejściem do wiadomości; diagnostyka tylko serwer/admin | check-i18n clean, build OK | PARTIALLY VERIFIED |
| A07 | P1 | nawigacja globalna | Aktywna pozycja błędna na 7 trasach, brak na /personalize | Każda trasa ręcznie przekazywała activePage, wiele błędnie | Centralne lib/navigation.ts, aktywność z pathname, aria-current, More rozszerzone, mobile More sheet | navigation.test.ts (wszystkie trasy); regresja web 388/388 | PARTIALLY VERIFIED |
| A08 | P2 | globalnie, /live | Stara treść przy nowym URL, pełnoekranowe „Checking your session” | Brak sygnału postępu przejścia; ekran sesji niezależnie od stanu | Skeleton przejść po 120 ms, tytuł natychmiast, koniec pełnoekranowego checking session | web vitest 388/388, build OK | PARTIALLY VERIFIED / UNIT VERIFIED |
| A09 | P2 | architektura informacji | Dziesiątki sekcji, duplikaty wejść, funkcje nieodnajdywalne | Brak grupowania i opisów; wiele punktów wejścia do tego samego | Explore: grupy Społeczność/Tworzenie/Na co dzień z opisami, jeden punkt wejścia; More w shellu nadal płaskie (ograniczenie) | web vitest 388/388, check-i18n clean | PARTIALLY VERIFIED / UNIT VERIFIED |
| A10 | P2 | Bookmarks, Events, Spaces, Boards, Feeds, Projects, Time Capsule, Notifications | Formularz tworzenia przed listą treści | Szablon strony zaczynał od formularza | Lista najpierw, tworzenie jako disclosure | web vitest 388/388 | PARTIALLY VERIFIED / UNIT VERIFIED |
| A11 | P2 | /bookmarks, Boards | Dodawanie do kolekcji wymagało ręcznego Post ID | Brak pickera; UI wystawiał wewnętrzny identyfikator | Picker postów zamiast Post ID (też Boards) | web vitest 388/388 | PARTIALLY VERIFIED / UNIT VERIFIED |
| A12 | P2 | /settings | Jedna gigantyczna strona, sticky zasłaniał treść | Brak zakładek w URL i offsetu sticky | Zakładka `?section=`, sticky subnawigacja, panele zamontowane | web vitest 388/388 | PARTIALLY VERIFIED / UNIT VERIFIED |
| A13 | P2 | /settings, personalizacja | Sprzeczne stany przełączników, motywu i akcentu | Defaulty przed wczytaniem, supresja personalizacji blokowała zapisane wartości, mirrory bez zakresu konta | Brak toggle'ów przed wczytaniem, disabled zależnych, rollback, nota supresji, timer auto-theme, jeden tor akcentu, syncAccountScope | quiet/preferences/passkey-state; regresja web 388/388 | PARTIALLY VERIFIED |
| A14 | P2 | composer | Pusta powierzchnia, ikony bez etykiet, brak licznika, Escape nie zamykał Options | Brak auto-wysokości, etykiet i obsługi Escape/fokusu | Auto-wysokość, licznik x/limit, etykiety, Options Escape + powrót fokusu | web vitest 388/388 | PARTIALLY VERIFIED / UNIT VERIFIED |
| A15 | P2 | composer fullscreen | Tekst przyklejony do góry, brak max-width i wyraźnego X | Brak kolumny treści w fullscreen | Kolumna 720 px + X | web vitest 388/388 | PARTIALLY VERIFIED / UNIT VERIFIED |
| A16 | P2 | menu posta „…” | Pozycje nachodziły na composer/post, brak grupowania | Brak obsługi kolizji i grupowania akcji | Grupowanie, separatory, kolizje flip/shift | web vitest 388/388 | PARTIALLY VERIFIED / UNIT VERIFIED |
| A17 | P2 | prawy rail | Search udawał input, niespójny Trending, rail w widokach zadaniowych | Element niebędący inputem; różne progi trendów; brak ukrywania railu | Prawdziwy search input z sugestiami, wspólny próg trendów ≥2, rail ukryty w messages/settings | web vitest 388/388, API 236/236 | PARTIALLY VERIFIED / UNIT VERIFIED |
| A18 | P2 | /messages | Brak master–detail, akcje tylko hover, filtry dominowały | Układ i akcje projektowane pod mysz | Master–detail szerszy, akcje w menu „…”, filtry zwijane | web vitest 388/388 | PARTIALLY VERIFIED / UNIT VERIFIED |
| A19 | P2 | miniokno czatu | Akcje zawsze widoczne, Feedback nachodził na miniokno | Brak koordynacji elementów pływających | Akcje hover/focus, Feedback odsuwa się od miniokna | web vitest 388/388 | PARTIALLY VERIFIED / UNIT VERIFIED |
| A20 | P2 | /explore | Puste sekcje, duplikacja Trending, kafelki bez priorytetu | Sekcje renderowane niezależnie od danych; trending w dwóch miejscach | Posty najpierw, puste sekcje ukryte, koniec duplikacji trending xl | web vitest 388/388 | PARTIALLY VERIFIED / UNIT VERIFIED |
| A21 | P2 | /search | Dwa systemy zakładek, „Search 2.0”, nagłówek pod sticky | Równoległe implementacje zakładek; brak scroll-mt | Jeden system zakładek, koniec Search 2.0, scroll-mt | web vitest 388/388, check-i18n clean | PARTIALLY VERIFIED / UNIT VERIFIED |
| A22 | P2 | /notifications | Ustawienia przed listą, dwa komunikaty pustki | Kolejność sekcji odwrotna do zadania użytkownika | Lista najpierw (też A10), jeden pusty stan | web vitest 388/388 | PARTIALLY VERIFIED / UNIT VERIFIED |
| A23 | P3 | feed | Views 0 przy polubionym, cytat bez karty, brak końca feedu, Following = For you | Licznik bez minimum, brak stanów końca/pustki, optimistic bez rollbacku | Views min. 1, liczniki compact, karta cytatu, koniec feedu, Following hint, optimistic rollback, guard szybkich klików | web vitest 388/388, API 236/236 | PARTIALLY VERIFIED / UNIT VERIFIED |
| A24 | P3 | paleta Ctrl+K | Duplikaty Actions, ucięta lista, brak Stories/Groups | Niepełny, niededuplikowany indeks poleceń | Pełny indeks 26 sekcji + Stories + Groups, deduplikacja, grupowanie, pusty stan | web vitest 388/388 | PARTIALLY VERIFIED / UNIT VERIFIED |
| A25 | P3 | skróty | g+m = Messages i Media jednocześnie | Przypisania rozproszone, bez walidacji konfliktów i guardów | Rejestr skrótów, g+m tylko Messages, Media g+i, guard input/IME, walidacja konfliktów | web vitest 388/388 | PARTIALLY VERIFIED / UNIT VERIFIED |
| A26 | P3 | mikrocopy/i18n | „Search 2.0”, „server mail”, surowe UA/IP, błędy formatowania | Jargon wersji w słownikach, brak utility formatowania i pluralizacji, surowe dane techniczne w UI | Koniec jargonu 2.0/3.0/server mail w 6 językach, utility formatowania, macierz pluralizacji, granice czasu względnego, nazwy urządzeń zamiast UA/IP | check-i18n clean, web vitest 388/388 | PARTIALLY VERIFIED / UNIT VERIFIED |
| A27 | P3 | dostępność | Słaby fokus, zagnieżdżone linki, złe etykiety, jasne disabled | Brak tokenów fokusu/disabled i reguł ruchu | Focus halo, kontrast disabled, reduced motion, link czasu posta, etykiety Journal | web vitest 388/388; bez czytnika ekranu/zoomu | PARTIALLY VERIFIED / UNIT VERIFIED |
| A28 | P3 | /studio | Pusty wykres bez osi i kontekstu zakresu | Wykres bez osi/zakresu/pustego stanu | Osie, zakres, empty state | web vitest 388/388 | PARTIALLY VERIFIED / UNIT VERIFIED |
| A29 | P3 | profil, personalizacja | Białe paski, niespójny avatar, hex mieszany, „Show on map” domyślnie on | Brak jednego komponentu avatara i tokenów; opt-out zamiast opt-in | Show on map opt-in off, puste karty ukryte, jeden awatar, hex kanoniczny | web vitest 388/388 | PARTIALLY VERIFIED / UNIT VERIFIED |

## Tabela master C01–C15 (nowe defekty znalezione w stabilizacji)

Priorytety C nadane w tej stabilizacji (C01/C02 = P1 ze względu na
prywatność; pozostałe P2/P3 wg wpływu). Statusy jak wyżej: bez weryfikacji
w przeglądarce; defekty backendowe pokryte testami API.

| ID | Priority | Location | Problem | Root cause | Fix | Test evidence | Status |
|---|---|---|---|---|---|---|---|
| C01 | P1 | powiadomienia / zaplanowane posty | Zaplanowany post wyciekał przez powiadomienia przed publikacją | Powiadomienia wysyłane przy utworzeniu, nie przy publikacji | Powiadomienia przy publikacji, idempotentne | API 236/236 | PARTIALLY VERIFIED / UNIT VERIFIED |
| C02 | P1 | followers/following konta prywatnego | Listy obserwujących konta prywatnego czytelne dla obcych | Brak bramki prywatności na listach | Bramka visibility na followers/following | API 236/236 | PARTIALLY VERIFIED / UNIT VERIFIED |
| C03 | P2 | newSince | Licznik nowych treści liczył prywatnych autorów | Brak filtra prywatności w agregacji | Filtr prywatnych autorów w newSince | API 236/236 | PARTIALLY VERIFIED / UNIT VERIFIED |
| C04 | P2 | toggle'e (like/follow itp.) | Race kończył się 500 (P2002/P2025) | Operacje nieidempotentne przy równoległych żądaniach | Toggle'e idempotentne | API 236/236 | PARTIALLY VERIFIED / UNIT VERIFIED |
| C05 | P2 | edycja posta, pin, block, follow-accept | Częściowe zapisy przy błędach w połowie operacji | Brak transakcji wokół operacji wieloetapowych | Transakcje: edycja/pin/block/follow-accept | API 236/236 | PARTIALLY VERIFIED / UNIT VERIFIED |
| C06 | P3 | createCollection | Błędy maskowane jako sukces/niejasny wynik | Łapanie i ukrywanie błędów tworzenia kolekcji | Błędy propagowane do klienta | API 236/236 | PARTIALLY VERIFIED / UNIT VERIFIED |
| C07 | P2 | viewCount kanału | Licznik rósł przy pollingu co 5 s bez nowych odsłon | Każde pobranie liczone jako odsłona | Deduper odsłon z TTL | API 236/236 | PARTIALLY VERIFIED / UNIT VERIFIED |
| C08 | P2 | feed / paginacja | nextCursor null przy pustej przefiltrowanej stronie ucinał feed | Kursor liczony po filtrowaniu strony | Poprawny nextCursor mimo pustej przefiltrowanej strony | API 236/236 | PARTIALLY VERIFIED / UNIT VERIFIED |
| C09 | P2 | paginacja: czat, likers, followers, editHistory, odpowiedzi | Niestabilna kolejność stron (duplikaty/pominięcia) | Sortowanie bez tiebreakera przy równych kluczach | Tiebreaki we wszystkich listach; odpowiedzi cap 500 | API 236/236 | PARTIALLY VERIFIED / UNIT VERIFIED |
| C10 | P3 | authorStats | Statystyki autora liczone w złej strefie czasowej | Agregacja bez strefy użytkownika | Poprawna strefa czasowa w authorStats | API 236/236 | PARTIALLY VERIFIED / UNIT VERIFIED |
| C11 | P3 | likers, safety | likers.isFollowing i safety.state zawsze false | Wartości hardcoded false zamiast stanu rzeczywistego | Prawdziwy stan isFollowing i safety.state | API 236/236 | PARTIALLY VERIFIED / UNIT VERIFIED |
| C12 | P2 | klient / React Query, toasty | Retry błędów 4xx; surowe angielskie toasty | Domyślny retry niezależnie od statusu; komunikaty serwera wprost do UI | Brak retry na 4xx; toasty lokalizowane | web vitest 388/388, check-i18n clean | PARTIALLY VERIFIED / UNIT VERIFIED |
| C13 | P2 | reconcileMessages | Zła kolejność wiadomości po reconciliacji | Sortowanie/łączenie bez stabilnego porządku | Poprawny porządek w reconcileMessages | web vitest 388/388 | PARTIALLY VERIFIED / UNIT VERIFIED |
| C14 | P2 | auth handler | Przestarzałe content-length/host psuły żądania auth | Nagłówki przekazywane bez odświeżenia po modyfikacji | Auth handler bez stale content-length/host | API 236/236 | PARTIALLY VERIFIED / UNIT VERIFIED |
| C15 | P2 | SSE / EventSource | Połączenie nigdy nie zamykane po ostatnim listenerze | Brak zamykania EventSource w koordynatorze | Grace close 5 s po ostatnim listenerze (integracja koordynatora) | web vitest 388/388 | PARTIALLY VERIFIED / UNIT VERIFIED |

## Design system (poza tabelami A/C)

- Tokeny: statusów, elevated, text-muted, border-strong, scrim; kontrast
  text-secondary `#5F6B7A` ≥ 4.87:1.
- Skale: typografii, spacing, promieni, ikon, ruchu, breakpointów.
- Nowe prymitywy: Select, Switch, Radio, Badge, Avatar, Tabs, Alert,
  IconButton — **jeszcze nieadoptowane przez strony**; adopcja to osobny krok
  po weryfikacji na żywo.
- Unifikacja istniejących komponentów; responsywność globalna:
  `overflow-x: clip`, `dvh`, safe-area, input 16 px na mobile.
- `docs/design-system.md` przepisany.
- Bundle: baseline dist 4 080 872 B / 122 assety / JS gzip 957 614 B →
  po stabilizacji 4 120 669 B / 124 assety / JS gzip 967 311 B
  (delta +39 797 B; JS gzip +9 697 B; zawiera wszystkie zmiany UI).

## Oceny (1–10, bez zawyżania)

Oceny opierają się na kodzie i testach, nie na żywym renderze; dlatego
żadna nie przekracza 7, a responsywności i wersji mobilnej celowo nie
oceniono liczbowo.

| Obszar | Ocena | Uzasadnienie w skrócie |
|---|---|---|
| Wygląd | 7/10 | Tokeny, skale i unifikacja wdrożone; prymitywy nieadoptowane, brak porównania renderu z referencją |
| UX | 6/10 | Listy najpierw, picker, ustawienia w URL, paleta i skróty naprawione; More nadal płaskie, brak testu na żywo |
| Niezawodność | 6/10 | C01–C15 zamknięte testami; polling mimo SSE, brak E2E i CI |
| Spójność kodu | 6/10 | Rejestry (nawigacja, skróty), utility formatowania; martwy sinceId, zbędne zależności servera |
| Responsywność | niezweryfikowana | Reguły globalne wdrożone, żaden viewport nieprzetestowany |
| Wersja mobilna | niezweryfikowana | Input 16 px i safe-area w kodzie; brak testu urządzenia/viewportu |
| Dostępność | 5/10 | Fokus, kontrast, reduced motion, etykiety; brak czytnika ekranu, zoomu 200% i audytu WCAG na żywo |
| Wydajność | 5/10 | Bundle +39 797 B; Lighthouse/Web Vitals niezmierzone; polling 5 s mimo SSE |
| Lokalizacja | 7/10 | 6 języków, check-i18n clean, pluralizacja i formatowanie; daty search tylko w wynikach dodatkowych |
| Stabilność | 6/10 | 388/388 + 236/236, build OK; brak E2E, CI i weryfikacji migracji na żywej bazie |
| Gotowość beta | 5/10 | Warunkowa — patrz niżej |
| Gotowość publiczna | 4/10 | Nie — patrz niżej |

## Gotowość

### Beta — warunkowa (5/10)

Beta dla ograniczonej grupy testerów dopiero po spełnieniu warunków:

1. Commit/push pakietu stabilizacji za zgodą właściciela i pull bez błędów
   startu (świeże uruchomienie wg instrukcji, bez serii blokerów).
2. Ręczna checklista klików u właściciela (niżej) zaliczona w zalogowanej
   sesji, w tym share na pierwszym/ostatnim poście, dark, fullscreen,
   **bold**, ||spoiler|| oraz ścieżki A01–A29 i C01–C15.
3. E2E uruchomione na środowisku z Dockerem (komendy niżej) i przechodzące.
4. CI GitHub Actions odblokowane (billing) i zielone.
5. Upload S3 przetestowany na prawdziwym buckecie (env + CORS,
   `docs/uploads.md`) albo funkcja wyłączona dla testerów.
6. Komunikat do testerów bez deklaracji E2EE.

### Publiczne wydanie — nie (4/10)

Poza warunkami beta brakuje co najmniej: pełnej weryfikacji
(`verify:all` z Dockerem), backup+restore przetestowanego w praktyce,
stagingu HTTPS, pomiaru Lighthouse, testów viewportów/przeglądarek
(Firefox/WebKit), adopcji prymitywów design systemu albo świadomej decyzji
o ich odroczeniu oraz decyzji o E2EE (osobny projekt bezpieczeństwa;
bez niego nie wolno deklarować szyfrowania end-to-end).

## Otwarte / ograniczenia

- Polling co 5 s nadal działa mimo SSE (usunąć po weryfikacji SSE na żywo).
- Zbędne zależności servera `@hono/trpc-server` i `zod` (usunięcie wymaga
  pnpm i lockfile'a).
- Autocomplete na ograniczonym oknie kandydatów 300/500.
- `enqueueJob`: dedupe po `done`/`failed` jest no-opem.
- Martwy parametr `sinceId`.
- Osierocone rekordy plain-id — propozycja joba raportującego.
- Nowe prymitywy design systemu nieadoptowane przez strony.
- Menu More w shellu płaskie (A09 częściowo).
- Search: daty tylko w wynikach dodatkowych.
- Trending: próg ≥2 (przy małej aktywności sekcja może być pusta).
- Brak żywego renderu, testów viewportów i przeglądarek.
- CI zablokowane billingiem konta.
- Brak E2EE; funkcje zależne od env (m.in. S3) niezweryfikowane na żywo.

## Polecenia weryfikacji

Testy i build (z katalogu repo):

```bash
pnpm test:web        # web vitest — oczekiwane 388/388 (39 plików)
pnpm test:api        # API — oczekiwane 236/236
pnpm --filter web build   # vite build — oczekiwane OK
node scripts/check-i18n.mjs   # oczekiwane: clean
```

E2E (niewykonane w tej stabilizacji; wymaga Dockera i przeglądarek):

```bash
pnpm exec playwright install chromium firefox webkit
docker compose -f docker-compose.test.yml --profile app up -d --build
E2E_BASE_URL=http://localhost:3301 pnpm test:e2e
```

Stan E2E w tej stabilizacji: `playwright --list` pokazuje 204 testy
w 12 plikach; wrapper kończy się exit 2 (`localhost:3001` ECONNREFUSED);
zainstalowany chromium headless shell 1255, wymagany 1259; brak
firefox/webkit; brak Dockera/Postgresa/Redisa; baza użytkownika celowo
nieużyta.

Po commicie/pushu (za zgodą właściciela): pull, restart aplikacji
i checklista klików poniżej w zalogowanej sesji.

### Checklista klików u właściciela (po pullu + restarcie)

- [ ] Start aplikacji bez błędów; logowanie działa; brak pełnoekranowego
      „checking session” przy przejściach; skeleton i tytuł od razu (A08).
- [ ] Share na pierwszym i ostatnim poście feedu — popover nieprzycięty,
      w dark i light; **bold** i ||spoiler|| renderują się poprawnie.
- [ ] Explore: grupy Społeczność/Tworzenie/Na co dzień, posty najpierw,
      brak pustych sekcji i duplikatu trending (A09, A20).
- [ ] Bookmarks/Events/Spaces/Boards/Feeds/Projects/Time Capsule/
      Notifications: lista najpierw, tworzenie w disclosure (A10, A22).
- [ ] Dodawanie do kolekcji i Boards przez picker, bez Post ID (A11).
- [ ] Settings: `?section=` w URL, odświeżenie zachowuje zakładkę, sticky
      nie zasłania treści (A12); przełączniki zgodne ze stanem (A13).
- [ ] Composer: auto-wysokość, licznik x/limit, etykiety, Escape zamyka
      Options; fullscreen 720 px z X (A14, A15).
- [ ] Menu posta „…”: grupy, separatory, nie wychodzi poza ekran (A16).
- [ ] Prawy rail: prawdziwy search z sugestiami; brak railu w Messages
      i Settings (A17).
- [ ] Messages: master–detail, akcje w „…”, zwijane filtry; mini-chat
      i Feedback bez kolizji (A18, A19).
- [ ] Search: jeden system zakładek, brak „Search 2.0”, wyniki dla frazy
      z diakrytykami i #tagu (A03, A21).
- [ ] Feed: views ≥1, karta cytatu, koniec feedu, pusty Following
      z podpowiedzią, szybkie kliki bez podwójnych akcji (A23).
- [ ] Ctrl+K: 26 sekcji + Stories + Groups, bez duplikatów; skróty `g+m`
      (Messages) i `g+i` (Media), brak reakcji podczas pisania (A24, A25).
- [ ] Brak jargonu „2.0/3.0/server mail” i surowych UA/IP; daty i liczby
      w języku UI (A26); fokus widoczny przy nawigacji Tab (A27).
- [ ] Studio: wykres z osiami/zakresem albo pusty stan (A28);
      „Show on map” domyślnie off (A29).
- [ ] Profil: View as bez e-maila i akcji właściciela (A01); szkice bez
      duplikatów (A04); formularz profilu wstępnie wypełniony (A05).
- [ ] Zaplanowany post: brak powiadomień przed publikacją (C01); konto
      prywatne: listy followers/following niedostępne dla obcych (C02).
- [ ] Dark/light, fullscreen wątku i grupy, story viewer — ścieżki
      niezweryfikowane w audycie i stabilizacji.
