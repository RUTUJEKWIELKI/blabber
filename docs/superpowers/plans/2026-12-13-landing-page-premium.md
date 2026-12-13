# Premium Landing Page Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Przebudować landing (`/`) w dopracowaną, „dużobudżetową” stronę: wielka typografia, żywy podgląd prawdziwego UI aplikacji, sekcje funkcji i kroków, płynne pojawianie się treści przy przewijaniu, bez nowych zależności, obrazów i bez zmiany działania logowania.

**Architecture:** Stronę składają małe, jednoodpowiedzialnościowe komponenty w `apps/web/src/components/landing/`, komponowane w istniejącej trasie `apps/web/src/routes/index.tsx`. Wygląd budują wyłącznie istniejące tokeny semantyczne z `packages/ui/src/styles/globals.css` i prymitywy `@blabber/ui`. Świadomie bez ikon: znaczenie niesie typografia i prawdziwe komponenty aplikacji (powód wyżej). Animacje pojawiania się to czysty CSS + jeden mały hook na `IntersectionObserver`; podgląd produktu to prawdziwe komponenty aplikacji (`HomeEmptyState`), nie statyczny obrazek ani fikcyjne wpisy.

**Tech Stack:** React, TypeScript, Tailwind CSS 4, TanStack Router, Vitest + React Testing Library.

**Spec:** `docs/design-system.md` (sekcje: Kolory i tokeny, Typografia, Układy responsywne, Landing, Zasady systemu)

**Design Read:** Reading this as: strona publiczna mikroblogu dla nowych użytkowników, w spokojnym języku redakcyjnym z istniejących tokenów incommon, dial **ENERGY 2 / RHYTHM 2 / MOTION 2** (podniesienie MOTION z 1 do 2 tylko dla landingu, na wyraźne życzenie „mega dopracowanego” efektu; Task 6 aktualizuje `docs/design-system.md`, żeby dokumentacja nie kłamała).

Powody decyzji wizualnych (jedno zdanie każda):

- Wielka typografia H1: jeden punkt skupienia na ekran, hierarchia robi robotę, którą zwykle robią dekoracje.
- Kropka w kolorze primary w H1 i wordmarku: jedyny motyw tożsamościowy strony, pochodzi z istniejącego znaku marki (`brand-wordmark`), nie jest dokładana jako ozdoba.
- Podgląd z prawdziwych komponentów: użytkownik widzi prawdziwe UI, a nie atrapę ani fikcyjne wpisy.
- Jeden cień tylko na podglądzie: podgląd jest jedynym elementem nad powierzchnią strony, reszta zostaje płaska.
- Inter Variable bez zmian: istniejący, udokumentowany w `docs/design-system.md` wybór pod kątem czytelności długich tekstów, nie domyślny wybór tego projektu.
- Brak ikon w hero i sekcji funkcji: tekst i typografia niosą znaczenie, biblioteka ikon nie udaje treści.
- Brak wzoru w tle i brak blur w nagłówku: powierzchnie zostają płaskie i zgodne z systemem, dekoracja nie zastępuje kompozycji.

## Global Constraints

- Paleta wyłącznie z `docs/design-system.md`: tło `#F5F7FA`, karta `#FFFFFF`, tekst `#172637`, tekst pomocniczy `#526478`, akcja `#2459C6`, separator `#D9E1E9` (motyw ciemny: `#111A24` / `#1A2735` / `#EDF3F9` / `#AFC0D0` / `#91B5FF` / `#74869A`).
- Tylko Inter Variable; żadnych nowych fontów, zależności, obrazów, zdjęć ani awatarów.
- Landing pozostaje po polsku (`<main lang="pl">`); istniejące dokładne teksty przetrwają: H1 `Krótkie wpisy. Własny profil.`, fraza `Publikowanie wpisów nie jest jeszcze dostępne`.
- Zero fikcyjnych treści: żadnych statystyk, testimoniali, logotypów „klientów”, przykładowych wpisów ani liczb użytkowników. Podgląd profilu oznaczony jako podgląd, z placeholderem `@twoja_nazwa`.
- Kontener landinga `max-w-6xl`, wewnętrzne marginesy `px-5 sm:px-8`; kontrolki min. 44px (`min-h-11`), widoczny focus (`focus-visible:outline-2 … outline-ring`), kontrast AA w obu motywach.
- Motion tylko jako jednorazowe pojawianie się całych sekcji przy przewijaniu (cel: skierowanie uwagi na nową sekcję, bez pętli i bez staggeru per karta) oraz stany hover/focus; pełne poszanowanie `prefers-reduced-motion` (treść widoczna od razu, bez transformacji). Gdy JavaScript jest wyłączony, treść sekcji jest widoczna od razu (`@media (scripting: enabled)` dla stanu ukrytego).
- Nagłówek landingu: pełne tło `bg-background` z dolną granicą, bez blur (szkło nie ma tu celu hierarchicznego) i bez cienia. Na ekranach poniżej `md` kotwice nawigacji są ukryte (`hidden md:flex`), żeby nagłówek mieścił się w 320px; zostają wordmark, przełącznik motywu i CTA.
- Akcent (primary) tylko w: głównym CTA, kropce H1/wordmarku i przycisku sekcji końcowej. Numery kroków i tytuły sekcji są w kolorze tekstu podstawowego.
- Link „Przejdź do treści” jako pierwszy element strony (widoczny przy focusie), cel `#tresc` na `<main>`.
- Zachowane zachowanie sesji: użytkownik zalogowany widzi CTA „Otwórz Home” → `/home`, niezalogowany „Utwórz konto” → `/register`; stan pending pokazuje `Sprawdzamy status konta.`
- Pracuj w bieżącym katalogu repo. Nie stage’uj ani nie commituj zmian (konwencja poprzednich planów w `docs/superpowers/plans/`).

## Review Focus

- Użytkownik zalogowany w trakcie ładowania sesji (`isPending`) nie widzi przez chwilę złego CTA; oczekiwane: status `Sprawdzamy status konta.` i CTA dopiero po rozstrzygnięciu sesji — test w Tasku 3.
- Ekran 320px i zoom 200%: hero, podgląd i siatka funkcji nie powodują poziomego przewijania, długie polskie słowa zawijają się — weryfikacja w Tasku 6 (lista szerokości).
- `prefers-reduced-motion: reduce`: sekcje nie są ukryte przed pojawieniem się i nie animują transformacji — test w Tasku 1.
- Motyw ciemny: podgląd produktu, przyklejony nagłówek i duży przycisk CTA zachowują kontrast i widoczny focus — sprawdzenie tokenów w Taskach 2–3, wizualnie w Tasku 6.
- Zakaz fikcyjnych treści: żaden string na stronie nie obiecuje funkcji, której nie ma (publikowanie oznaczone jako niedostępne) — test strażnik w Tasku 4.
- Błąd pobierania sesji na landingu: strona nie zawiesza się na statusie ładowania i nie pokazuje złego CTA; oczekiwane: po błędzie `useSession` zachowuje się jak niezalogowany (CTA rejestracji) — przypadek w teście Taska 3.

---

### Task 1: Prymityw `Reveal` i klasy motion w CSS

**Files:**
- Create: `apps/web/src/components/landing/reveal.tsx`
- Modify: `packages/ui/src/styles/globals.css` (blok `@layer components`, obok `.brand-wordmark`)
- Test: `apps/web/src/routes/landing.test.tsx` (nowy blok `describe("landing reveal motion", …)`)

**Interfaces:**
- Consumes: nic z wcześniejszych tasków.
- Produces: `Reveal({ children, className, delayMs = 0 }: { children: ReactNode; className?: string; delayMs?: number })` — renderuje `<div data-reveal className="reveal …">`; po wejściu w viewport dodaje klasę `is-visible`. Gdy `IntersectionObserver` niedostępny lub `prefers-reduced-motion` aktywne, klasa `is-visible` jest obecna od razu. Użycie wyłącznie raz na sekcję (nie per karta), `delayMs` domyślnie 0 i nie jest używany na MVP tej strony poza hero.

- [ ] **Step 1: Write the failing test** — w `landing.test.tsx` dodaj mock `IntersectionObserver` przechwytujący callback oraz test: element `Reveal` początkowo bez `is-visible`, po wywołaniu callbacka z `isIntersecting: true` ma klasę `is-visible`; drugi test przy `matchMedia("(prefers-reduced-motion: reduce)")` zwracającym `matches: true` klasa `is-visible` jest obecna od razu.
- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter web exec vitest run src/routes/landing.test.tsx -t "reveal"`
Expected: FAIL — brak komponentu `Reveal`.

- [ ] **Step 3: Implement** — `reveal.tsx`: `useRef` + `useEffect` z `IntersectionObserver` (`threshold: 0.15`, `rootMargin: "0px 0px -8% 0px"`), `useState` dla widoczności, czyszczenie observera przy odmontowaniu; `transitionDelay` z `delayMs` tylko gdy nie ma reduced-motion. W `globals.css` dodaj: `.reveal.is-visible { opacity: 1; transform: none; }` oraz objęty zapytaniem `@media (scripting: enabled)` stan początkowy `.reveal { opacity: 0; transform: translateY(16px); transition: opacity .7s ease, transform .7s cubic-bezier(.22,1,.36,1); }` (bez JS treść jest widoczna od razu). W istniejącym bloku `@media (prefers-reduced-motion: reduce)` dopisz `.reveal { opacity: 1; transform: none; transition: none; }`. Dodatkowo w tym samym bloku komponentów: `::selection { background: var(--primary); color: var(--primary-foreground); }` dla całego web (jedna reguła, motywy przez tokeny).
- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter web exec vitest run src/routes/landing.test.tsx -t "reveal"`
Expected: PASS (oba testy).

- [ ] **Step 5: Verify types** — `pnpm --filter web exec tsc --noEmit`; Expected: brak błędów.

### Task 2: Przyklejony nagłówek i stopka landingu

**Files:**
- Create: `apps/web/src/components/landing/landing-header.tsx`
- Create: `apps/web/src/components/landing/landing-footer.tsx`
- Modify: `apps/web/src/routes/index.tsx` (podmień obecny `<header>` na `LandingHeader`, dodaj `LandingFooter` na dole; kontener strony bez zmian)
- Test: `apps/web/src/routes/landing.test.tsx`

**Interfaces:**
- Consumes: `BrandWordmark` z `@/components/brand-wordmark`, `ModeToggle` z `@/components/mode-toggle`, props z Taska 3 nie są tu potrzebne poza flagą sesji.
- Produces: `LandingHeader({ isSignedIn }: { isSignedIn: boolean })` — `sticky top-0 z-40 border-b border-border bg-background`; zawiera link wordmarku `aria-label` z `BrandWordmark`, `<nav aria-label="Nawigacja landingu" className="hidden md:flex">` z kotwicami `Funkcje` → `#funkcje`, `Jak to działa` → `#jak-to-dziala`, `Podgląd` → `#podglad`, `ModeToggle`, link `Zaloguj się` (tylko gdy `!isSignedIn`) oraz główne CTA (`Otwórz Home` → `/home` gdy zalogowany, else `Utwórz konto` → `/register`).
- Produces: `LandingFooter()` — `<footer className="border-t">`: wordmark, zdanie `Publikowanie wpisów nie jest jeszcze dostępne.`, linki `Zaloguj się` → `/login`, `Utwórz konto` → `/register`, `Home` → `/home`.

- [ ] **Step 1: Write the failing test** — testy: nagłówek pokazuje linki-kotwice z `href` równymi `#funkcje`, `#jak-to-dziala`, `#podglad`; niezalogowany widzi w nagłówku `Utwórz konto` i `Zaloguj się`; zalogowany (mock sesji jak w istniejącym teście) widzi `Otwórz Home` i nie widzi `Zaloguj się`; stopka zawiera tekst o niedostępnym publikowaniu i link `Home`.
- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter web exec vitest run src/routes/landing.test.tsx -t "header|footer"`
Expected: FAIL — kotwice i stopka nie istnieją.

- [ ] **Step 3: Implement** — oba komponenty wg interfejsów powyżej; klasy przycisków kopiuj z obecnego hero w `index.tsx` (primary: `bg-primary text-primary-foreground hover:bg-primary/90`, ghost: `hover:bg-muted`), wszystkie linki `min-h-11 inline-flex items-center` z `focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring`. `index.tsx`: usuń dotychczasowy blok `<header>…</header>`, zostaw `<div className="min-h-svh bg-background text-foreground">`, wstaw `<LandingHeader isSignedIn={Boolean(session)} />` przed `<main>`, nadaj `<main>` atrybuty `id="tresc" lang="pl"`, dodaj jako pierwszy element strony link `Przejdź do treści` → `#tresc` o klasach `sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-50 focus:inline-flex focus:min-h-11 focus:items-center focus:rounded-control focus:bg-primary focus:px-4 focus:text-primary-foreground`, oraz `<LandingFooter />` po `<main>`.
- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter web exec vitest run src/routes/landing.test.tsx`
Expected: PASS — także dotychczasowe testy wordmarku, CTA i motywu.

### Task 3: Hero z wielką typografią i podglądem produktu

**Files:**
- Create: `apps/web/src/components/landing/product-preview.tsx`
- Create: `apps/web/src/components/landing/landing-hero.tsx`
- Modify: `apps/web/src/routes/index.tsx` (zastąp siatkę hero sekcją `<LandingHero isSignedIn={Boolean(session)} isPending={isPending} />`)
- Test: `apps/web/src/routes/landing.test.tsx`

**Interfaces:**
- Consumes: `HomeEmptyState({ compact })` z `@/components/home-empty-state`, `Reveal` z Taska 1, type `Link` z TanStack Router.
- Produces: `ProductPreview()` — karta `rounded-panel border border-border bg-card shadow-xl shadow-black/5` (jedyny cień na stronie, powód w sekcji wyżej) bez udawanej ramki okna przeglądarki: na górze wyłącznie widoczna etykieta `Podgląd aplikacji Incommon`, wewnątrz nagłówek `Home` + `<HomeEmptyState compact />`, niżej mini-karta profilu: okrąg z inicjałami `Ty`, tekst `Twój profil`, `@twoja_nazwa`, linia `Krótki bio, który ustawisz na profilu.` Całość w `<figure aria-label="Podgląd aplikacji Incommon">` z widoczną etykietą `Podgląd` (kotwica `#podglad` na figure).
- Produces: `LandingHero({ isSignedIn, isPending }: { isSignedIn: boolean; isPending: boolean })` - lewa kolumna: H1 bez zmian (`Krótkie wpisy. Własny profil.`, ostatnia kropka jako `<span className="text-primary">.</span>`) w klasie `text-[clamp(2.75rem,7vw,5.5rem)] font-semibold leading-[1.02] tracking-tight`, kropka w H1 w kolorze `text-primary` (osobny span, tekst dostępny bez zmian); lede: `Incommon to spokojny mikroblog do krótkich wpisów i własnego profilu. Załóż konto, ustaw nazwę użytkownika i zobacz swój Home. Pusty kanał pokazuje wprost, że wpisów jeszcze nie ma.`; przy `isPending` tekst `Sprawdzamy status konta.` z `role="status"` i żaden przycisk; po rozstrzygnięciu: primary CTA (jak w Tasku 2) + `Zaloguj się` (tylko niezalogowany). Pod przyciskami nie ma rzędu ikon ani obietnic: tylko link tekstowy `Zobacz, jak działa` → `#jak-to-dziala` (widoczny tylko dla niezalogowanych, pod przyciskiem głównym). Prawa kolumna: `ProductPreview` owinięty w `Reveal`, a za nim druga, przesunięta karta wyłącznie dekoracyjna: `absolute inset-0 translate-x-4 translate-y-4 rounded-panel border border-border bg-muted` z `aria-hidden`, rodzic `relative`. Bez rotacji (zgodnie z płaskością systemu).

- [ ] **Step 1: Write the failing test** — testy: H1 ma kropkę w osobnym elemencie o klasie zawierającej `text-primary`; lede pasuje do `/spokojny mikroblog/`; przy `isPending: true` jest status i nie ma linku `Utwórz konto` ani `Otwórz Home`; niezalogowany widzi oba CTA hero; figure `Podgląd aplikacji Incommon` zawiera tekst `Your feed is empty` (z `HomeEmptyState`) i `@twoja_nazwa`; dodatkowy test: mock `useSession` zwracający `{ data: null, isPending: false }` przy błędzie sesji pokazuje CTA rejestracji i nie pokazuje statusu ładowania.
- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter web exec vitest run src/routes/landing.test.tsx -t "hero|preview"`
Expected: FAIL.

- [ ] **Step 3: Implement** — oba komponenty wg interfejsów; hero w siatce `lg:grid-cols-[minmax(0,1.05fr)_minmax(22rem,0.95fr)] lg:items-center gap-12 lg:py-24 py-14 sm:py-20`; tło sekcji hero zostaje czyste (`bg-background`): kompozycję robi wielka typografia i podgląd, bez wzoru w kropki, siatki ani gradientu (świadoma decyzja z powodów wyżej).
- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter web exec vitest run src/routes/landing.test.tsx`
Expected: PASS, w tym istniejące testy CTA/`lang="pl"`.

### Task 4: Sekcje „Funkcje” i „Jak to działa” (kompozycja redakcyjna, nie siatka kart)

**Files:**
- Create: `apps/web/src/components/landing/feature-grid.tsx`
- Create: `apps/web/src/components/landing/how-it-works.tsx`
- Modify: `apps/web/src/routes/index.tsx` (wstaw `<FeatureGrid />` i `<HowItWorks />` między hero a stopką)
- Test: `apps/web/src/routes/landing.test.tsx`

**Interfaces:**
- Consumes: `Reveal` (Task 1), użyty dokładnie raz na sekcję (nie per karta ani per krok).
- Produces: `FeatureGrid()` — sekcja `id="funkcje"`, nagłówek H2 `Wszystko, co działa już dziś`. Kompozycja celowo niesymetryczna (RHYTHM 2): najpierw pełnowymiarowy wiersz flagowy `Profil, który jest Twój` (H3) z opisem „Bio, lokalizacja i link do Twojej strony ustawisz przy zakładaniu konta. Profil pokazuje je od razu po rejestracji.” w `lg:grid-cols-[1fr_auto]` z prawą kolumną zawierającą sam placeholder `@twoja_nazwa` dużą czcionką; poniżej lista `<ul>` trzech wierszy rozdzielonych `border-t`, każdy: H3 + opis, bez ikon i bez kart: `Konto z kompletnym profilem` („Rejestracja z nazwą użytkownika, datą urodzenia i danymi profilu. Wszystkie pola są wymagane, więc konto jest kompletne od startu.”), `Pusty Home, pokazany wprost` („Kanał pokazuje, że wpisów jeszcze nie ma. Ta sama informacja jest na podglądzie wyżej.”), `Jasny, ciemny i systemowy motyw` („Ten sam spokojny wygląd w jasnej, ciemnej i systemowej wersji aplikacji.”).
- Produces: `HowItWorks()` — sekcja `id="jak-to-dziala"`, H2 `Jak to działa`, uporządkowana lista `<ol>` trzech kroków jako oś czasu, nie karty: każdy krok ma górną granicę `border-t-2 border-border pt-4`, numer `01`/`02`/`03` w kolorze tekstu podstawowego (akcent zostaje przy CTA), układ `md:grid-cols-3` z różnymi szerokościami treści (ostatni krok węższy, `md:max-w-xs`): `Załóż konto` („Wypełnij formularz rejestracji. Wszystkie pola są wymagane, więc profil jest kompletny od startu.”), `Uzupełnij profil` („Nazwa użytkownika, bio i lokalizacja pokazują się na Twoim profilu.”), `Zobacz Home` („Publikowanie wpisów nie jest jeszcze dostępne. Home pokazuje to wprost.”). Trzy kroki są prawdziwym procesem produktu (rejestracja, profil, Home), nie zaokrągleniem do szablonu; dlatego forma listy jest dopuszczalna.

- [ ] **Step 1: Write the failing test** — testy istnienia sekcji po tekstach H2 i tytułach kart/kroków; test strażnik zakazu fikcji: `expect(document.body.textContent).not.toMatch(/10\s?000|lorem|testimon/i)` (żadna z przypiętych wyżej fraz tych słów nie zawiera). Test: żaden link sekcji nie prowadzi poza aplikację (`href` nie zaczyna się od `http`).
- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter web exec vitest run src/routes/landing.test.tsx -t "funkcje|jak to działa"`
Expected: FAIL.

- [ ] **Step 3: Implement** — oba komponenty; `Reveal` owija treść każdej sekcji raz na początku sekcji, bez `delayMs`. Numery kroków: `text-4xl font-semibold text-foreground` (kontrast tekstu podstawowego na tle strony jest udokumentowany w `docs/design-system.md` dla obu motywów).

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter web exec vitest run src/routes/landing.test.tsx`
Expected: PASS.

### Task 5: Wielkie CTA końcowe i metadane strony

**Files:**
- Create: `apps/web/src/components/landing/landing-cta.tsx`
- Modify: `apps/web/src/routes/index.tsx` (eksportowana funkcja `landingHead`, sekcja CTA przed stopką)
- Test: `apps/web/src/routes/landing.test.tsx`

**Interfaces:**
- Consumes: `Reveal` (Task 1).
- Produces: `LandingCta({ isSignedIn }: { isSignedIn: boolean })` — sekcja z H2 `Zacznij od własnego profilu.` w rozmiarze `text-4xl sm:text-5xl lg:text-6xl`, ostatnia kropka H2 jako `<span className="text-primary-foreground">.</span>`; jedyne CTA to przycisk odwrócony `bg-primary-foreground text-primary hover:bg-primary-foreground/90` z tekstem `Utwórz konto`→`/register` lub `Otwórz Home`→`/home` oraz pomocniczo link `Zaloguj się` dla niezalogowanych (kolor `text-primary-foreground`, z podkreśleniem na hover); tło sekcji `bg-primary text-primary-foreground` (para tokenów o znanym kontraście z `docs/design-system.md`, weryfikowana ponownie w Tasku 6). Kropka H2 jest w kolorze `text-primary-foreground`, bo kropka w `text-primary` na tle primary byłaby niewidoczna.
- Produces: `export function landingHead()` zwracające `{ meta: [{ title: "Incommon | Krótkie wpisy. Własny profil." }, { name: "description", content: "Incommon to spokojny mikroblog: załóż konto, ustaw profil i zobacz swój Home. Publikowanie wpisów nie jest jeszcze dostępne." }, { property: "og:title", content: "Incommon | Krótkie wpisy. Własny profil." }, { property: "og:description", content: <jak wyżej w description> }, { property: "og:type", content: "website" }] }`; `Route.head` wskazuje tę funkcję.

- [ ] **Step 1: Write the failing test** — testy: sekcja CTA pokazuje H2 i właściwy przycisk dla obu stanów sesji; test jednostkowy `landingHead()` importowany z `@/routes/index` asercuje dokładne stringi title/description/og powyżej.
- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter web exec vitest run src/routes/landing.test.tsx -t "cta|head"`
Expected: FAIL.

- [ ] **Step 3: Implement** — komponent i `landingHead` wg interfejsów; usuń dotychczasowe inline `head` z `Route`.
- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter web exec vitest run src/routes/landing.test.tsx`
Expected: PASS.

### Task 6: Pionowa kontrola jakości, dokumentacja i domknięcie

**Files:**
- Modify: `docs/design-system.md` (sekcja „Układy responsywne → Landing” oraz status na górze pliku)
- Test: pełny zestaw `apps/web` (bez nowych plików testowych, chyba że Task 6 ujawni regresję)

**Interfaces:**
- Consumes: kompletny landing z Tasków 1–5.
- Produces: zaktualizowany opis landingu w `docs/design-system.md`: przyklejony nagłówek z kotwicami, hero z podglądem, sekcje funkcji/kroków/CTA, dials ENERGY 2 / RHYTHM 2 / MOTION 2 dla landingu (zastępujące MOTION 1 tylko na tej stronie), motion `Reveal` z obsługą reduced-motion, tabela dowodu kliknięć z Step 2, brak nowych zależności i treści fikcyjnych.

- [ ] **Step 1: Pełna automatyka**

Run: `pnpm --filter web test` oraz `pnpm --filter web check-types`
Expected: testy zielone (z wyjątkiem znanego, wcześniejszego faila wordmarku w `social-pages.test.tsx`, jeśli nadal występuje — odnotuj go w dokumencie, nie naprawiaj w tym planie); build Vite bez błędów.

- [ ] **Step 2: Kontrola w przeglądarce z dowodem kliknięć** — wykonaj i zapisz w `docs/design-system.md` tabelę: każdy element interaktywny landingu z osobna (wordmark, 3 kotwice, przełącznik motywu, `Zaloguj się`, CTA nagłówka, CTA hero, link `Zobacz, jak działa`, linki stopki, CTA końcowe) otrzymuje wiersz `element → co naprawdę robi → wynik` w obu motywach; dodatkowo: szerokości 320, 375, 768, 1024, 1280, 1440 px; zoom 200% na 1280; przejście klawiaturą Tab/Shift+Tab przez całą stronę (focus zawsze widoczny, link „Przejdź do treści” działa); przewinięcie całej strony (sekcje pojawiają się raz); `prefers-reduced-motion` w DevTools (treść widoczna od razu); brak poziomego overflow (`document.documentElement.scrollWidth <= innerWidth`). Jeśli środowisko nie ma przeglądarki, każdy niesprawdzony wiersz oznacz w tabeli jako `NOT VERIFIED` i nie deklaruj w dokumencie, że strona została zweryfikowana w przeglądarce.

- [ ] **Step 3: Kontrola budżetu (performance)** — z wyniku buildu z Step 1 zapisz w dokumencie rozmiar chunka trasy `/` (plik `register-*.js` nie dotyczy; chodzi o chunk z `index-*`/tras). Wymogi domknięcia: (a) żaden nowy pakiet w `apps/web/package.json` ani `packages/ui/package.json` względem stanu sprzed planu (`git diff HEAD -- apps/web/package.json packages/ui/package.json pnpm-workspace.yaml` nie pokazuje nowych zależności), (b) rozmiar końcowego chunka strony głównej raportujesz w dokumencie; jeśli build pokaże chunk `/` większy niż 200 kB gzip, zatrzymaj się i zgłoś to przed Taskiem 6 Step 4.

- [ ] **Step 4: Udokumentuj** — dopisz w `docs/design-system.md` sekcję landingu wg „Produces” powyżej oraz wynik kontroli z Step 2 (w tym uczciwie listę tego, czego nie udało się zweryfikować).

- [ ] **Step 5: Finalna weryfikacja**

Run: `pnpm --filter web test && pnpm --filter web check-types`
Expected: PASS (poza znanym wcześniejszym failem, jeśli występuje).

---

## Kolejność i zależności

Taski wykonuj w kolejności 1 → 2 → 3 → 4 → 5 → 6. Task 1 (Reveal) jest konsumowany przez 3, 4 i 5; Task 2 i 3 współdzielą flagę `isSignedIn` przekazywaną z `index.tsx`; Task 6 domyka całość i aktualizuje dokumentację. Każdy task kończy się zielonymi, odnoszącymi się do niego testami, zanim ruszy następny.
