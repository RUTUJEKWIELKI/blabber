# Design v3 (Etap 7)

Status: wdrożone w kodzie, **nie commitowane** w ramach tego etapu.
Tożsamość v2 zachowana: ciepły papier, atrament, głęboka zieleń, serif
display, zero gradientów i dekoracyjnych efektów. Personalizacja
(akcent green/clay/ink, gęstość, kontrast, quiet, rozmiar tekstu,
redukcja animacji) działa jak wcześniej — v3 jej nie nadpisuje.

## Tokeny i typografia

`apps/web/src/index.css` dodaje tokeny `--v3-*` (rozmiar tytułu strony
`clamp()`, rytm sekcji, miara tekstu, minimalny cel dotykowy 44px,
grubość/offset focus ringa, czasy i easing mikrointerakcji) oraz klasy
`.v3-title`, `.v3-subtitle`, `.v3-section-title`, `.v3-page`,
`.v3-enter`, `.v3-press`. Kolory nadal pochodzą wyłącznie z tokenów v2
w `packages/ui/src/styles/globals.css`. Nagłówki głównych stron
(home, powiadomienia, wiadomości, profil, 404/błąd, onboarding) używają
`.v3-title`; pozostałe strony mają ten sam rozmiar/rytm z klas
Tailwinda i mogą migrować stopniowo.

Mikrointerakcje animują tylko `transform`/`opacity`, 140–200 ms.
`prefers-reduced-motion` oraz preferencja aplikacji
(`data-reduce-motion`) wyłączają animacje v3 (globalne reguły w
globals.css dodatkowo skracają wszystkie przejścia).

## Dostępność — status 🟠 (bez deklaracji pełnego AA)

Zrobione w kodzie:

- skip link istnieje w shellu i prowadzi do `#main-content`
  (`tabIndex={-1}`, bez pierścienia po skoku);
- globalny fallback `:focus-visible` — 2px ring w kolorze `--ring`
  z offsetem 2px dla elementów bez własnego outline; tryb
  `forced-colors` używa `Highlight`;
- cele dotykowe nawigacji, palety, onboardingu i akcji powiadomień
  mają min. 44px (`min-h-11`);
- paleta komend: combobox/listbox/option, `aria-activedescendant`,
  strzałki/Enter/Esc; onboarding: `progressbar`, `aria-pressed` na
  chipach, `aria-live` kroku; skeletony: jeden `role="status"` z
  zlokalizowaną etykietą; ilustracje empty state są dekoracyjne
  (`aria-hidden`);
- kontrast par tekst/tło v2 jest pokryty testami
  `design-system.test.ts` (≥4.5:1 dla głównych par w light/dark).

Nie zweryfikowano na żywo: pełny audyt WCAG 2.2 AA (czytnik ekranu,
zoom 200/400%, kolejność fokusa w każdej trasie, kontrast wszystkich
stanów hover/disabled, cele dotykowe poza shelliem). Dlatego status
to 🟠, a nie „AA zaliczone”.

## Onboarding `/onboarding`

Cztery pomijalne kroki: zainteresowania Common Ground
(`unique.interestCatalog2`/`myInterests2`/`setMyInterests2`), profil
(nazwa + bio przez `user.updateProfile`), ludzie do obserwowania
(`user.suggestions` + FollowButton), język/motyw/akcent (stosowane od
razu, zapisywane jak w ustawieniach). Postęp zapisuje się w
localStorage (`incommon:onboarding`: status + krok).

Wpięcie: shell przekierowuje na `/onboarding` tylko, gdy API
potwierdzi pustą listę zainteresowań i status jest `pending`
(`shouldRedirectToOnboarding` w `lib/design-v3.ts`). Ukończenie albo
„Pomiń na razie” zapisuje flagę — istniejący użytkownik widzi to co
najwyżej raz, a błąd/nieznany stan API nigdy nie przekierowuje.

## Layout i nawigacja

- Telefon (<md): dolny pasek Home, Explore, **Nowy wpis** (compose),
  Powiadomienia, Wiadomości (badge), Profil; safe-area jak wcześniej.
  Search/Bookmarks/Drafts są w palecie komend i railu md+.
- Tablet (md): rail ikonowy 5rem z marką „i”, etykiety `sr-only`;
  od lg pełne etykiety i wordmark.
- Sekcja **Więcej** (md+, rozsuwana, `aria-expanded`): Live, Daily,
  Projects, Friends, Settings oraz Admin tylko dla staffu
  (`admin.me.isStaff`). Na telefonie te miejsca otwiera paleta komend
  (przycisk lupy w nagłówku).
- Gesty: swipe w lewo/prawo na panelu feedu przełącza zakładki
  For you/Following (nie w trybie quiet bez rekomendacji); swipe
  w dół/prawo na nagłówku mini-czatu zamyka go. Kierunek liczy czysta
  funkcja `swipeDirection` (min. 56px, dominacja osi 1.6×, max 700ms),
  przetestowana jednostkowo.

## Paleta komend (Ctrl/Cmd+K)

Strony, akcje (nowy wpis z fokusem composera, ustawienia) i ludzie z
istniejącego `user.search` (od 2 znaków, cache 30s). Ranking:
prefiks > początek słowa > podciąg > podsekwencja, bez rozróżniania
wielkości liter i diakrytyków (`rankCommands`). Admin tylko dla
staffu. Przycisk w nagłówku shella otwiera ją też dotykiem.

## Hover card, powiadomienia, skeletony, undo, empty states

- `ProfileHoverCard`: opóźnienie 350ms (zamykanie 180ms), dane z
  `user.profile` w cache React Query (stale 60s), Esc/blur zamyka.
  Wpięta w sugestie railu i nazwę autora posta.
- Powiadomienia: przy FOLLOW/FOLLOW_ACCEPTED „Obserwuj wzajemnie”
  (tylko gdy jeszcze nie obserwujesz — stan z `user.profile`) oraz
  akcja wiadomości otwierająca rozmowę (`chat.createDm`) wprost z listy.
- Skeletony: `FeedSkeleton`, `MessagesSkeleton`, `ProfileSkeleton`,
  `PeopleSkeleton` — wpięte w feed, listę rozmów/prośby, ulubione
  wiadomości, powiadomienia, profil użytkownika i sugestie.
- Undo toast (`components/undo-toast.ts`, 8s): ukrywanie posta cofa
  przez `post.unhide`, archiwum rozmowy przez
  `chat.updateMySettings({archived:false})`. Usuwanie posta nie ma
  endpointu restore, więc wywołanie API jest odraczane o okno undo
  (karta znika od razu; nawigacja w trakcie okna zatwierdza usunięcie
  zamiast po cichu zostawiać post).
- Empty states: `EmptyState` z własnymi inline SVG w stylu v2
  (feed/people/bell/messages/compass/leaf, bez assetów zewnętrznych),
  ikona + tekst + akcja; wpięte w feed, powiadomienia, rozmowy,
  ulubione i onboarding.

## i18n

50 nowych kluczy `design.*`/`nav.*` × 6 języków (pl/en/de/es/fr/uk),
dodanych skryptem Pythona. `node scripts/check-i18n.mjs` — czysty.
Zero hardcoded tekstów UI w nowych komponentach.

## Ograniczenia

- Brak audytu na żywo (przeglądarka/czytnik ekranu) — patrz status 🟠.
- Swipe działa na panelu feedu i nagłówku mini-czatu; nie ma gestów
  na kartach postów ani w liście rozmów (ryzyko konfliktu ze scrollem).
- Odroczone usunięcie posta: zamknięcie karty przeglądarki w oknie
  8s przed zatwierdzeniem może zostawić post (brak soft-delete w API).
- Hover card na urządzeniach dotykowych nie występuje — link działa
  jak wcześniej.
- Nagłówki tras poza głównymi listami nie zostały masowo przepisane
  na `.v3-title` (ten sam rytm, migracja stopniowa).
