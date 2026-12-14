# System designu incommon — jasny domyślny, full-width

> Status: wdrożony na podstawie referencji wizualnej właściciela (jasny,
> kompaktowy układ platformy społecznościowej: lewy sidebar, centralna
> kolumna, prawy rail). Bez kopiowania brandingu X/Twittera; tożsamość
> incommon (wordmark z kropką) zostaje. Poprzedni kierunek „ciepły papier /
> zieleń / serif” został zastąpiony w całości.

## Kierunek

Czyste białe i bardzo jasnoszare powierzchnie, cienkie obramowania, promienie
8–16 px, skrajnie subtelne cienie, kompaktowa typografia sans, jeden niebieski
akcent. Bez gradientów, bez glassmorphism, bez dekoracyjnych animacji.
Hierarchię robią wagi fontu i rytm odstępów (siatka 4/8 px).

- Font: Inter Variable / Inter / system sans (`--font-sans` i `--font-display`
  to ten sam stos; serif usunięty z UI). Zero pobierania fontów z sieci.
- Baza tekstu: 15 px / 400, lh 1.45; nagłówki stron 20–22 px / 650; sekcji
  17 px / 600; nazwa autora 15 px / 600; liczniki i tekst pomocniczy
  12–13 px; nawigacja 14–15 px / 500. Bez extrabold/black w UI.
- Przyciski główne: pill, semibold, bez glow. Inputy: promień kontrolki
  10 px, focus w akcencie. Przejścia na tokenach ruchu (150/200/300 ms),
  `prefers-reduced-motion` i preferencja in-app respektowane globalnie.

## Tokeny

Jedyne źródło prawdy: `packages/ui/src/styles/globals.css` (`:root`, `.dark`,
warianty `data-accent`/`data-contrast`, `@theme inline` dla Tailwinda).
`apps/web/src/index.css` nie definiuje kolorów — aliasuje tokeny na nazwy
`v3-*` i mapuje je na zmienne Astryx. Komponenty używają wyłącznie klas
tokenów (`bg-card`, `text-muted-foreground`, `border-border`, `bg-primary`
itd.), nie hexów.

### Kolory (jasny / ciemny)

| Rola | Jasny | Ciemny |
| --- | --- | --- |
| Tło strony (`background`) | `#F7F8FA` | `#15181D` |
| Powierzchnia (`surface`/`card`) | `#FFFFFF` | `#1D2128` |
| Elevated/popover (`surface-elevated`/`popover`) | `#FFFFFF` (+ cień) | `#242A33` |
| Sidebar (`sidebar`) | `#F2F3F5` | `#191D23` |
| Hover (`surface-hover`/`muted`/`accent`) | `#F0F3F7` | `#242A33` |
| Tekst (`text-primary`/`foreground`) | `#101828` | `#F2F4F7` |
| Tekst pomocniczy (`text-secondary`/`text-muted`/`muted-foreground`) | `#5F6B7A` | `#A6B0BE` |
| Akcent (`primary` / `primary-hover` / `primary-text`) | `#149BF3` / `#0788DB` / `#0B6FAE` | `#149BF3` / `#38AFF7` / `#38AFF7` |
| Sukces (`success` / `success-subtle`) | `#067647` / `#ECFDF3` | `#32D583` / `#0B2E1F` |
| Ostrzeżenie (`warning` / `warning-subtle`) | `#B54708` / `#FFFAEB` | `#FDB022` / `#332408` |
| Informacja (`info` / `info-subtle`) | `#0B6FAE` / `#EFF8FF` | `#38AFF7` / `#0B2A3F` |
| Błąd (`destructive` / `destructive-subtle`) | `#B42318` / `#FEF3F2` | `#F08A7A` / `#3A1712` |
| Border jasny (`border-light`) | `#F0F1F3` | `#232933` |
| Separator (`border`) | `#E8EAED` | `#2B313B` |
| Separator mocny (`border-strong`, dekoracyjny) | `#D0D5DD` | `#3A424E` |
| Granica kontrolki (`control-border`/`input`, AA) | `#667085` | `#A6B0BE` |
| Pierścień focus (`ring`) | `#0788DB` | `#38AFF7` |
| Scrim (`scrim`) | `rgb(16 24 40 / .48)` | `rgb(0 0 0 / .6)` |

Każdy status ma też `-foreground` (etykieta na pełnym wypełnieniu).
Kontrast (testowane): tekst pomocniczy ≥ 4.87:1 na każdej jasnej
powierzchni; statusy ≥ 4.5:1 jako tekst na karcie, tle strony i własnym
`subtle` oraz z `-foreground` na pełnym wypełnieniu — w obu motywach.
Biały tekst na akcencie `#149BF3` ma ok. 3.0:1 — przyciski primary używają
semibold 15–17 px; to świadoma konsekwencja koloru referencji, a tekst
akcentowy w rozmiarze body idzie przez `primary-text` (≥ 4.5:1).
Cienie: `--shadow-card`, `--shadow-popover`, `--shadow-dialog`.

Motyw jasny jest domyślny; dark to jawna opcja. Jednorazowa migracja
preferencji (`incommon:theme-redesign-version`) resetuje zapisany motyw
i akcent do light + blue przy pierwszym wejściu po redesignie v2;
późniejszy wybór użytkownika (też dark/system) jest szanowany.
Wariant wysokiego kontrastu (`data-contrast="high"`) wzmacnia tekst,
obramowania, statusy i akcent pod AA i wygrywa z wariantem akcentu.
Personalizacja: `data-accent` (`blue` default; historyczne `green`
parsowane do `blue`; `clay`/`ink` warianty), `data-density`,
`data-text-size` (skaluje root font-size), `data-reduce-motion`, własne
kolory z personalizacji nadpisują tokeny inline.

### Skala niekolorowa

- **Typografia**: `text-meta` 13/18, `text-body` 15/1.45, `text-section`
  17/24, `text-title` 22/28 (+ Tailwind `text-xs/sm/base/lg`);
  `--font-weight-heading` 650; `--leading-body` 1.45, `--leading-tight-ui` 1.35.
- **Spacing**: baza 4 px (`--spacing`) + semantyczne `--space-inline` 8,
  `--space-stack` 12, `--space-card`/`--space-page` 16, `--space-section` 24.
- **Promienie**: `--radius-control` 10 px (inputy/select), `--radius-panel`
  14 px (karty, alerty, toasty), `--radius-popover` 12 px (menu),
  `--radius-dialog` 16 px (modale/sheet), `--radius-bubble` 18 px (czat),
  `--radius-avatar` 50%, `--radius-pill` 999 px; skala Tailwinda
  `rounded-sm…4xl` liczona od `--radius` 12 px.
- **Ikony**: `--icon-xs/sm/md/lg/xl` = 12/14/16/20/24 px.
- **Ruch**: `--duration-fast/normal/slow` = 150/200/300 ms,
  `--ease-standard`, `--ease-out`. Tylko transform/opacity/kolor.
- **Warstwy**: `--layer-sticky` 20, `nav` 30, `floating` 40, `fullscreen` 45,
  `call` 48, `overlay` 50, `popover` 60, `tooltip` 70, `toast` 90
  (lustro w `packages/ui/src/lib/overlay.ts`; szczegóły: `docs/overlay-system.md`).
- **Breakpointy**: `xs` 480, `sm` 640, `md` 768, `lg` 1024, `xl` 1280,
  `2xl` 1536 px (`--breakpoint-*`).
- **Cel dotykowy/focus**: `--target-min` 44 px; `--focus-ring-width` 2 px,
  `--focus-ring-offset` 2 px (halo inputów to ring 3 px w `primary/15`).
- **Viewport**: `--app-height` = `100dvh` (fallback `100vh`),
  `--safe-top/right/bottom/left` = `env(safe-area-inset-*)`.

## Prymitywy (`packages/ui/src/components/`)

Wszystkie na tokenach, bez hexów i `!important`, cel dotykowy ≥ 44 px
(visual może być mniejszy, hit area domyka pseudo-element):

- **Akcje**: `Button` (default/outline/secondary/ghost/destructive/link;
  rozmiary xs–lg i icon*), `IconButton` (wymagany `label` = nazwa dostępna).
- **Formularze**: `Input`, `Textarea`, `Select` (natywny — picker OS,
  brak clipowania), `InputGroup`, `Label`, `Checkbox`, `RadioGroup` +
  `RadioGroupItem`, `Switch`. Inputy 16 px na mobile (brak auto-zoom iOS),
  15 px od `md`; `aria-invalid` = border + ring `destructive`.
- **Treść**: `Card` (+Header/Title/Description/Content/Footer/Action),
  `Badge` (default/secondary/outline/success/warning/info/destructive),
  `Avatar` (xs–xl, Image/Fallback), `Alert` (statusy; błąd `role="alert"`,
  reszta `role="status"`), `Empty` (+Header/Media/Title/Description/Content),
  `Skeleton` (dekoracyjny, `aria-hidden`), `Bubble`, `Message`, `Marker`,
  `Attachment`.
- **Nawigacja/overlay**: `Tabs` (lista przewija się w sobie, aktywna
  zakładka = podkreślenie w akcencie), `DropdownMenu`, `Tooltip`,
  `ModalOverlay`/`AnchoredOverlay` (portal + scrim + safe-area, patrz
  `docs/overlay-system.md`), `Toaster` (ikony statusów w kolorach tokenów,
  akcje 44 px).

Nowe ekrany składają te prymitywy zamiast przepisywać klasy; brakujący
wariant dodaje się do prymitywu, nie jako override na stronie.

## Układ (full-width)

Shell wypełnia viewport (`min-h-dvh`, brak capu szerokości strony):
`md` — rail ikonowy 72 px + kolumna `minmax(0,1fr)`; `lg` — sidebar
`clamp(240px,17vw,320px)`; `xl` — dodatkowo prawy rail
`clamp(300px,23vw,420px)`. Treść stron może mieć własny cap miary
(`--v3-measure` 820 px) wewnątrz kolumny. Mobile (< `md`): dolna
nawigacja z safe-area, treść na pełną szerokość.

## Responsywność i reflow (reguły globalne)

- Brak poziomego scrolla strony: `overflow-x: clip` na `html`/`body`
  (nie tworzy scroll containera, sticky działa), `min-w-0` w prymitywach,
  media/`pre` z `max-width: 100%`, `pre` przewija się w sobie.
- Długie stringi/URL: `overflow-wrap: break-word` dziedziczone z `body`,
  linki i `code` łamią się `anywhere`, nagłówki hyphenate (lang na rootach).
- Wysokości pełnoekranowe przez `dvh` (`--app-height`), stałe chrome
  odsunięte tokenami `--safe-*`; overlaye kapują się do `100dvw` minus padding.
- Zoom/reflow: layout w rem, `text-size-adjust: 100%`, preferencja
  rozmiaru tekstu skaluje root; cele ≥ 44 px także przy powiększeniu.
- Ruch: `prefers-reduced-motion` i `data-reduce-motion` zerują animacje
  i przejścia globalnie; focus-visible ma fallback 2 px w `ring`
  (w forced-colors: `Highlight`).

## Weryfikacja

Test tokenów i prymitywów: `apps/web/src/test/design-system.test.ts`
(paleta, statusy i kontrasty w obu motywach, skala niekolorowa, cele
44 px, nazwy dostępne). Audyt hardcoded/i18n: `node scripts/check-i18n.mjs`.
Zgodność pikselowa wymaga żywego renderu — do sprawdzenia ręcznie: home,
profil, wiadomości, powiadomienia, explore, settings, admin, auth, landing
w motywie jasnym i ciemnym oraz na 1920×1080, 1440×900, 1366×768,
768×1024 i 390×844, w tym nowe prymitywy (select/switch/radio/tabs/badge/
alert/avatar) i menu po zmianie wysokości pozycji na 44 px.
