# System designu incommon — redesign v2 2026-12-14 (jasny domyślny)

> Status: wdrożony na podstawie referencji wizualnej właściciela (jasny,
> kompaktowy układ platformy społecznościowej: lewy sidebar, centralna
> kolumna, prawy rail). Bez kopiowania brandingu X/Twittera; tożsamość
> incommon (wordmark z kropką) zostaje. Poprzedni kierunek „ciepły papier /
> zieleń / serif” (v2/v3) został zastąpiony w całości.

## Kierunek

Czyste białe i bardzo jasnoszare powierzchnie, cienkie obramowania, promienie
8–16 px, skrajnie subtelne cienie, kompaktowa typografia sans, jeden niebieski
akcent. Bez gradientów, bez glassmorphism, bez dekoracyjnych animacji.
Hierarchię robią wagi fontu i rytm odstępów (siatka 4/8 px).

- Font: Inter Variable / Inter / system sans (`--font-sans` i `--font-display`
  to ten sam stos; serif usunięty z UI). Zero pobierania fontów z sieci.
- Baza tekstu: 15 px / 400, lh 1.45; nagłówki stron 20–22 px / 650; sekcji
  16–18 px / 600; nazwa autora 15 px / 600; liczniki i tekst pomocniczy
  12–13 px; nawigacja 14–15 px / 500. Bez extrabold/black w UI.
- Przyciski główne: pill (pełne zaokrąglenie), semibold, bez glow. Follow: czarny pill,
  Following: outline pill. Inputy: pill lub radius 12, focus w akcencie.
- Przejścia 150–250 ms, `prefers-reduced-motion` respektowane.

## Tokeny kolorów

Zdefiniowane w `packages/ui/src/styles/globals.css` (`:root` i `.dark`),
udostępnione Tailwindowi przez `@theme inline`. Komponenty używają wyłącznie
klas tokenów (`bg-card`, `text-muted-foreground`, `border-border`,
`bg-primary` itd.), nie hexów.

| Rola | Jasny | Ciemny |
| --- | --- | --- |
| Tło strony (`background`) | `#F7F8FA` | `#15181D` |
| Powierzchnia (`surface`/`card`) | `#FFFFFF` | `#1D2128` |
| Sidebar (`sidebar`) | `#F2F3F5` | `#191D23` |
| Hover (`surface-hover`/`muted`) | `#F0F3F7` | `#242A33` |
| Tekst (`text-primary`/`foreground`) | `#101828` | `#F2F4F7` |
| Tekst pomocniczy (`text-secondary`) | `#667085` | `#A6B0BE` |
| Akcent (`primary` / hover) | `#149BF3` / `#0788DB` | `#149BF3` / `#38AFF7` |
| Border jasny (`border-light`) | `#F0F1F3` | `#232933` |
| Separator (`border`) | `#E8EAED` | `#2B313B` |
| Pierścień focus (`ring`) | `#0788DB` | `#38AFF7` |
| Błąd (`destructive`) | `#B42318` | `#F08A7A` |

Uwagi kontrastu: tekst pomocniczy `#667085` ma 4.97:1 na bieli i 4.48:1 na
sidebarze. Biały tekst na akcencie `#149BF3` ma ok. 3.0:1 — przyciski primary
używają semibold 15–17 px; to świadoma konsekwencja koloru referencji.
Cień karty: `0 2px 6px rgba(16,24,40,.035)` (`--shadow-card`).

Motyw jasny jest domyślny. Jednorazowa migracja preferencji
(`incommon:theme-redesign-version`) resetuje zapisany motyw i akcent do
light + blue przy pierwszym wejściu po redesignie v2; późniejszy wybór
użytkownika (też dark/system) jest szanowany. Zsynchronizowana
personalizacja sprzed redesignu nie nadpisuje kolorów do czasu ponownego
wyboru w Personalize.
Wariant wysokiego kontrastu (`data-contrast="high"`) wzmacnia tekst,
obramowania i akcent pod AA.

Promienie: `--radius` 0.75rem, `--radius-control` 0.75rem,
`--radius-panel` 1rem, `--radius-avatar` 50%. Karty postów 14 px, karty
rail/modale 16 px, media 14 px.

Personalizacja działa dalej: `data-accent` (`blue` default; historyczne
`green` parsowane do `blue`; `clay`/`ink` warianty), `data-density`,
`data-contrast`, `data-text-size`, `data-reduce-motion`, własne kolory
z personalizacji nadpisują tokeny inline.

## Układ

Desktop (≥1280 px): siatka sidebar 252 px / kolumna centralna 660 px /
prawy rail 324 px, gap 16–24 px, całość max 1536 px, wyśrodkowana na tle
`#F7F8FA` wypełniającym viewport, bez ciężkich linii pionowych.

- **Lewy sidebar**: tło `sidebar`, logo incommon, nawigacja ikony outline
  20 px + etykiety 15 px / 500, aktywny biały pill na całą szerokość,
  badge powiadomień/wiadomości, przycisk Post pill 44 px w akcencie
  (focus composera), na dole profil zalogowanego użytkownika.
- **Kolumna centralna**: zakładki feedu na górze (For you / Following,
  aktywna z podkreśleniem w akcencie, sticky, półprzezroczyste tło z blur),
  composer jako karta, posty jako białe karty z borderem i odstępem.
- **Prawy rail**: wyszukiwarka pill, karty „Who to follow” i trendy
  (prawdziwe sugestie i hashtagi), białe, radius 16, border, wiersze z hover.

Tablet (768–1279 px): sidebar ikonowy 72 px (przycisk Post jako kółko),
rail węższy lub ukryty zależnie od szerokości. Mobile (<768 px): dolna
nawigacja z blur, treść na pełną szerokość, brak poziomego scrolla, cele
dotykowe ≥44 px dla głównych akcji.

## Komponenty

- **Post**: awatar 40 px, nazwa 600, `@handle · czas` w muted, treść
  15 px/1.4, media radius 14 z borderem, akcje outline kompaktowe
  (odpowiedź/cytat/udostępnij hover w akcencie, like czerwony, repost w akcencie),
  liczniki 13 px tabular.
- **Composer**: karta radius 16, awatar, placeholder muted, rząd ikon akcji
  w akcencie, licznik z pierścieniem, przycisk Post pill (disabled jaśniejszy).
- **Profil**: osobne białe karty sekcji, cover radius 16, awatar z białą
  obwódką, akcje outline pill, zakładki nowrap z przewijaniem poziomym
  i cienkim niebieskim podkreśleniem (bez łamania słów).
- **Czat**: bąbelki radius 24 (własne w akcencie, cudze `muted`), composer
  pill, lista rozmów z separatorami i hover.
- **Formularze/auth**: wyśrodkowana karta radius 16, inputy radius 12/pill,
  submit pill. **Admin/settings**: sekcje kartami, tabele kompaktowe
  z nagłówkiem `muted` i hover wierszy. **Landing**: jasny, sans 600,
  CTA pill w akcencie, spójny z aplikacją.
- Modale/dropdowny: radius 16, border, subtelny cień, backdrop `black/50`.
  Skeletony radius 8, empty states z ikoną w kółku secondary.

## Weryfikacja

Test tokenów: `apps/web/src/test/design-system.test.ts` (paleta, promienie,
kontrasty). Audyt hardcoded: `node scripts/check-i18n.mjs`. Zgodność
pikselowa z referencją wymaga żywego renderu — do sprawdzenia ręcznie:
home, profil, wiadomości, powiadomienia, explore, settings, admin, auth,
landing w motywie jasnym i ciemnym oraz na 1920×1080, 1440×900, 1366×768,
768×1024 i 390×844.
