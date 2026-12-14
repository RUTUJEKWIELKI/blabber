# RC1 visual audit — responsywność i kontrast (statyczny)

Audyt statyczny kodu CSS/Tailwind w `apps/web/src/**` (bez żywego renderu),
pod rozdzielczości 360×800, 390×844, 768×1024, 1366×768, 1920×1080,
motyw jasny/ciemny, 6 języków (długie słowa niemieckie), rozmiar tekstu L
(112,5%). Tylko poprawki wizualne/a11y — bez zmian logiki, bez nowych
kluczy i18n, bez ruszania słowników, strony admina, komponentu
admin-monitoring, `e2e/`, `scripts/`, `packages/`.

Legenda: **[statycznie]** = naprawione w kodzie, nie wymaga renderu, żeby
stwierdzić poprawność. **[render]** = naprawione statycznie, ale efekt
wizualny trzeba potwierdzić w przeglądarce (układ, gęstość, animacje).

## Kontrast — tokeny bazowe (packages/ui, tylko odczyt)

Tokeny bazowe przechodzą WCAG AA i **nie wymagały zmian** (identyczność
Design v3 zachowana; `packages/` poza zakresem tego pakietu):

| Para | Jasny | Ciemny |
| --- | --- | --- |
| foreground / background | 14,36:1 | 16,12:1 |
| muted-foreground / background | 5,57:1 | 9,94:1 |
| muted-foreground / card | 6,07:1 | 8,92:1 |
| muted-foreground / muted | 5,10:1 | 7,91:1 |
| primary / background | 6,92:1 | 9,34:1 |
| primary-foreground / primary | 7,66:1 | 8,33:1 |
| destructive / background | 5,94:1 | 7,50:1 |
| input (obramowanie kontrolek) / background | 3,70:1 | 5,82:1 |
| border (hairline) / background | 1,32:1 | 1,76:1 — dekoracyjny, OK |

Słabe pary znalezione **poza** tokenami i naprawione:

- **[statycznie]** Kolor akcentu rozmowy (`--primary` nadpisywany inline
  ciemnym hexem w obu motywach): w ciemnym motywie własna bańka miała
  tekst `primary-foreground` (#0E241D) na clay/ink/plum = 2,34 / 1,03 /
  1,67:1, a nazwa nadawcy `text-primary` na karcie 1,15–2,62:1.
  Naprawa: jasny motyw dostaje biały `--primary-foreground`, ciemny
  jasne warianty tych samych odcieni (`index.css`,
  `[data-conversation-color]`, wszystkie ≥ 8:1 na ciemnej karcie).
  Ochre przyciemniony `#B07D10` → `#8A5F0B` (biały tekst 3,63 → 5,64:1),
  także próbka w ustawieniach czatu.
- **[statycznie]** Tło story „ochre" `#C98A1B` z białym tekstem = 2,94:1
  → `#8A5F0B` (5,64:1).
- **[statycznie]** Przeczytane posty: opacity 0,62 (globals) + utility
  `opacity-70` dawały muted ≈ 3:1 na papierze, a utility w warstwie
  utilities kasowała hover-restore z globals. Teraz 0,92 w `index.css`
  (muted ≥ 4,5:1), hover/focus-within przywraca 1, utility usunięta.
- Meta bańki czatu (opacity-75) sprawdzona: 4,81–7,86:1 — bez zmian.
  Awatary (biały na tokenach): 6,78–7,66:1 — bez zmian.

## Globalne style (`index.css`, `__root.tsx`)

- **[statycznie]** `body { overflow-x: clip; overflow-wrap: break-word }`
  — koniec poziomego scrolla strony od długich złożeń niemieckich;
  `clip` (nie `hidden`) nie tworzy scroll-containera, sticky działa.
- **[statycznie]** `h1–h3 { hyphens: auto }` (lang ustawiony na rootach
  shell/landing/auth); `input/select/textarea { max-width: 100% }`
  (datetime-local ma dużą szerokość intrinsic).
- **[render]** Toasty (sonner): `mobileOffset` nad dolną nawigacją
  mobilną + safe-area, marginesy boczne 1rem. Sonner ma z-index
  999999999 — toasty świadomie nad modalami (feedback akcji).

## Shell / nawigacja

- **[render]** Lewy rail (md+): `h-dvh` + własny scroll — rozwinięte
  „Więcej" (9 pozycji × 44px + brand) nie mieściło się w 1366×768
  i ucinało dół wraz z przyciskiem skrótów.
- **[render]** Prawy rail (xl): sticky kolumna wyższa niż viewport
  768px ucinała sugestie/stopkę bez możliwości doscrollowania —
  `max-h-[calc(100dvh-4rem)] overflow-y-auto`.
- **[statycznie]** Dolna nawigacja mobilna: safe-area także z boków
  (landscape/notch), ciaśniejszy padding poziomy pozycji (`px-1`,
  `min-w-0`) — dłuższe etykiety DE/UK truncują się później;
  aria-label i tak niesie pełną nazwę z badge'em.
- **[statycznie]** Treść: dolny padding `calc(6rem + safe-area)` —
  ostatni element nie chowa się pod nawigacją + home indicatorem.
- **[statycznie]** Dialog skrótów: z-20 → z-50 (był pod mini-czatem
  i przyciskiem feedbacku z-40), `max-h` + scroll wewnętrzny +
  safe-area; opisy zawijają się zamiast ściskać `kbd`.
- **[statycznie]** Trending w prawym railu: skeleton zamiast samego
  tekstu ładowania (istniejący `PeopleSkeleton`).

## Feed / post-card / composer

- **[render]** Post-card: baner „ukryty" i composer cytatu były
  dziećmi flex-row artykułu — renderowały się jako wąska kolumna
  obok treści. Artykuł ma teraz `flex-wrap`, a oba `basis-full`.
- **[statycznie]** Awatar autora `shrink-0`; etykieta „likers" na
  <sm zastąpiona ikoną (aria-label bez zmian) — mniej rzędów akcji
  na 360px.
- **[statycznie]** Composer: `min-w-56` pola content-warning →
  `min-w-[min(14rem,100%)]` (przy rozmiarze tekstu L 14rem = 252px
  przelewało kolumnę); lista podpowiedzi `@/#` ma cap `40dvh` +
  scroll + `truncate` z `title`; podgląd linku: `title` na
  truncowanych polach; pole harmonogramu `text-base` (zoom iOS)
  i zawijalna etykieta; siatka galerii 3 kolumny na telefonie
  (przycisk usuwania 44px nie zasłania miniatury); tytuł artykułu
  w podglądzie `break-words`.
- **[render]** Home: pasek zakładek + 2 selecty + odświeżanie nie
  mieściły się w jednym rzędzie na 360px (DE) — `flex-wrap`,
  selecty `text-base` z `max-w-36`, odświeżanie ikoną na <sm
  (aria-label z istniejącego klucza).
- **[statycznie]** RichText: hashtag/mention `[overflow-wrap:anywhere]`.

## Messages

- **[render]** Composer czatu: 7 przycisków narzędziowych 44px +
  textarea w jednym rzędzie zostawiało textarea ≈ 0px na 360px.
  Teraz textarea pełny rząd na telefonie, narzędzia + wyślij pod
  spodem; od `sm` układ bez zmian. Dolny padding composera
  uwzględnia safe-area (fullscreen/mini-chat).
- **[render]** Nagłówek wątku: 6 przycisków ikonowych ściskało
  nazwę rozmowy do ~30px — `flex-wrap` + `min-w-28` nazwy
  (przyciski schodzą do drugiego rzędu zamiast ucinać nazwę),
  `title` na nazwie.
- **[statycznie]** Cele dotykowe 32px → 44px: chipy reakcji,
  akcje wiadomości (reaguj/odpowiedz/komentarze/więcej), „ponów",
  chipy członków w pickerze, usuwanie naklejki i „+" story
  (hit-area 44px, wizualne kółko nadal 24px).
- **[statycznie]** Akcje wiersza rozmowy (mini-chat/przypnij/
  archiwizuj): były kolumną 3×32px widoczną tylko na hover —
  na tabletach dotykowych niewidoczne, a wiersz wysoki na ~96px.
  Teraz rząd 3×44px, widoczne do `lg`, hover dopiero na `lg`.
- **[statycznie]** Wiersz próśb o wiadomość zawija się (przyciski
  akceptuj/odrzuć DE nie ściskają tekstu); nazwa rozmowy `title`.
- **[statycznie]** Wysokość wątku `svh` → `dvh` (klawiatura
  ekranowa), `min-h-[28rem]` dopiero od `sm` (na małym ekranie
  z klawiaturą wymuszał overflow pod nawigację); lista rozmów
  w kolumnie lg ma własny scroll; fullscreen wątku `h-dvh`.
- **[statycznie]** Ankieta w bańce: `min-w-56` → szerokość
  ograniczona viewportem; inputy paneli (szukaj/ankieta/
  harmonogram/edycja/kod zaproszenia) `text-base`; wyniki
  wyszukiwania w wątku cap `40dvh`; skeleton nagłówka `max-w-full`.
- **[statycznie]** Mini-chat: `max-h` względem `dvh`, panel
  `70dvh`. Dialogi tworzenia/forward: `dvh` + safe-area.

## Profile / settings / explore / search

- **[statycznie]** Profil: akcje nagłówka `min-w-0` (było
  `shrink-0` — przy wielu przyciskach ryzyko overflow), status/
  muzyka/statystyki `break-words`, link strony `py-2.5` (cel
  dotykowy ~44px przy `break-all`), linki profilu `break-all`.
- **[statycznie]** Settings: `min-w-56/48` pól → `min(…,100%)`;
  wiersz próśb o obserwowanie zawija długie nazwy/handle.
- **[statycznie]** Explore: skeletony na listach discover/people/
  top-week (istniejące komponenty) zamiast tekstu ładowania;
  kafelki nawigacji `break-words` (DE); hashtag `title`.
- **[statycznie]** Profile-tabs: skeleton listy osób, zakładki
  ciaśniejsze na telefonie, przyciski list zawijają się.
- **[statycznie]** Search: select sortowania `text-base`,
  `max-w-40`, focus-visible jak pozostałe selecty.

## Modale / dialogi / overlaye

Jednolita zasada po audycie: dialogi z-50 (nad mini-czatem,
feedbackiem i tourem z-40, nad dolną nawigacją z-10),
`max-h` w `dvh` + scroll wewnętrzny + `overscroll-contain`,
dolny padding z safe-area dla bottom-sheetów.

- **[statycznie]** Post-extras, story viewer, lightbox mediów:
  z-30 → z-50 (były pod mini-czatem/feedbackiem).
- **[statycznie]** Feedback dialog: brakowało `max-h`/scrolla —
  z klawiaturą przycisk wysyłki wypadał poza ekran; przycisk
  otwierający nad safe-area, `max-w` viewportu.
- **[statycznie]** Share dialog: safe-area bottom-sheetu, `dvh`,
  nagłówek `break-words`, `title` na URL.
- **[statycznie]** Command palette: offset `min(10dvh,4rem)`,
  lista `min(55dvh,32rem)` (klawiatura nie zasłania wyników).
- **[render]** Call overlay: scrollowalny na niskich ekranach,
  nazwa `break-words`, PiP mniejszy na telefonie.
- **[statycznie]** PWA-update toast: był `bottom-4` — zasłaniał
  dolną nawigację mobilną; teraz nad nią (+safe-area), cap
  wysokości. Tour: safe-area + cap wysokości + scroll.
- **[statycznie]** Stories/notes/foldery czatu: poziome listy
  `overscroll-x-contain` (gest nie przeciąga strony), nazwa
  story `title`.

## Landing / auth

- **[render]** Landing header 360px: wordmark + motyw + CTA
  („Створити обліковий запис" / „Konto erstellen") — CTA może
  się teraz zawinąć/ścisnąć zamiast przelewać; sticky header
  z `padding-top: safe-area` (PWA/notch).
- **[render]** Auth: ciemny panel na telefonie kompaktowy
  (mniejszy tytuł/padding) — formularz osiągalny bez scrolla
  na 360×800; `min-h-dvh` (klawiatura), safe-area na dole,
  animacja wejścia respektuje `motion-reduce`.

## Admin (tylko style ogólne, `components/admin/shared.tsx`)

- **[statycznie]** Tabela: wrapper `max-w-full`, `overscroll-x`,
  `tabIndex=0` (scroll klawiaturą), `min-w` w rem (skaluje się
  z rozmiarem tekstu); komórki/nagłówki `break-words`; statystyki
  `break-all` dla długich liczb. Strona admina i monitoring
  nietknięte.

## Zweryfikowane, bez zmian

- Cele dotykowe nawigacji/akcji: poza wymienionymi wyjątkami
  wszędzie `min-h-11` (Button z packages/ui ma `min-h-11` bazowo,
  warianty icon 44px). Icon-only przyciski mają aria-label
  (przeskanowane automatycznie — brak braków).
- Focus-visible: globalny fallback 2px w `index.css` + jawne
  outline'y w komponentach; forced-colors obsłużone.
- Skeletony: feed, wiadomości, powiadomienia, profil, ludzie
  były; brakujące na głównych listach uzupełnione wyżej.
- Tabele: jedyne `<table>` to admin (wrapper scroll) i kalendarz
  dziennika (7 kolumn, `text-center`, mieści się na 360px).
- `100vh/h-screen`: brak; używane `svh` zamienione na `dvh`
  tam, gdzie klawiatura ma znaczenie (wątek, dialogi, auth,
  onboarding, mini-chat, command palette).

## Wymaga weryfikacji w przeglądarce (żywy render)

1. Shell 1366×768: scroll lewego raila z rozwiniętym „Więcej",
   prawy rail xl (scroll sticky), 768×1024 rail ikonowy.
2. Dolna nawigacja 360px w DE/UK: truncowanie etykiet, badge 99+.
3. Post-card: baner ukrycia i composer cytatu w pełnym rzędzie;
   gęstość rzędów akcji na 360px; przeczytany post 0,92.
4. Composer czatu 360px: układ dwurzędowy; nagłówek wątku
   z zawijaniem przycisków; wysokość wątku z klawiaturą
   (iOS Safari `dvh`, Android Chrome).
5. Kolory akcentu rozmowy w ciemnym motywie (clay/ink/plum/ochre)
   i ochre w jasnym; tło story ochre.
6. Dialogi jako bottom-sheety na urządzeniu z home indicatorem
   (safe-area), feedback z klawiaturą, command palette.
7. Toasty mobilne nad nawigacją; PWA-toast i tour nad nawigacją;
   feedback button vs otwarty mini-chat na md (oba prawy dół —
   mini-chat zasłania przycisk feedbacku, świadomie bez zmian).
8. Landing header 360px UK/DE; auth 360×800 (formularz bez
   scrolla); home pasek zakładek DE.
9. Akcje wiersza rozmowy na md (widoczne) vs lg (hover).

## TODO / poza zakresem (bez nowych kluczy i18n)

- Brak nowych tekstów UI — nic nie wymaga dopisania kluczy.
- `Button` z packages/ui ma `whitespace-nowrap shrink-0` — długie
  etykiety DE w ciasnych rzędach flex mogą przelewać; w audytowanych
  miejscach rzędy mają `flex-wrap`, ale globalna zmiana należy do
  pakietu `packages/` (poza zakresem).
- Border hairline 1,32:1 jest dekoracyjny; gdyby miał nieść
  znaczenie (np. granice kart jako jedyny separator), trzeba by
  podnieść token w packages/ui.

## Weryfikacja

- `apps/web`: vitest 164/164 (baseline 164; jeden przebieg w trakcie
  równoległych edycji i18n/admina pokazał 2 faile, powtórka na
  ustabilizowanym drzewie 164/164), `vite build` OK,
  `node scripts/check-i18n.mjs` clean.
- Wygenerowany CSS zawiera nowe klasy arbitralne i reguły
  `[data-conversation-color]` (sprawdzone w `dist/assets/*.css`).
