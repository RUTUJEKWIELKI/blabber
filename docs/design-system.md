# System designu incommon — redesign 2026-12-14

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
- Baza tekstu: 15 px / 1.4; nagłówki stron 20 px / 800; nazwa autora 15 px / 700;
  liczniki 13 px; nawigacja 17 px.
- Przyciski główne: pill (pełne zaokrąglenie), bold. Follow: czarny pill,
  Following: outline pill. Inputy: pill lub radius 12, focus w akcencie.
- Przejścia 150–250 ms, `prefers-reduced-motion` respektowane.

## Tokeny kolorów

Zdefiniowane w `packages/ui/src/styles/globals.css` (`:root` i `.dark`),
udostępnione Tailwindowi przez `@theme inline`. Komponenty używają wyłącznie
klas tokenów (`bg-card`, `text-muted-foreground`, `border-border`,
`bg-primary` itd.), nie hexów.

| Rola | Jasny | Ciemny |
| --- | --- | --- |
| Tło strony (`background`) | `#FFFFFF` | `#000000` |
| Powierzchnia wtórna (`secondary`) | `#F7F8FA` | `#16181C` |
| Sidebar (`sidebar`) | `#F1F3F5` | `#16181C` |
| Karta (`card`) | `#FFFFFF` | `#16181C` |
| Tekst (`foreground`) | `#0F1419` | `#E7E9EA` |
| Tekst pomocniczy (`muted-foreground`) | `#5B6B7A` | `#8B98A5` |
| Akcent (`primary`) | `#1D9BF0` | `#1D9BF0` |
| Hover / wyciszenie (`muted`, `accent`) | `#EFF3F6` | `#1D1F23` / `#202327` |
| Separator (`border`) | `#E5E7EB` | `#2F3336` |
| Pierścień focus (`ring`) | `#1577B5` | `#1D9BF0` |
| Błąd (`destructive`) | `#B42318` | `#F08A7A` |

Uwagi kontrastu: `muted-foreground` przyciemniono względem referencyjnego
`#687684`, żeby mały tekst spełniał AA także na tle secondary/sidebar/hover
(≥4.9:1). Biały tekst na akcencie `#1D9BF0` ma 3.0:1 — przyciski primary
używają bold 15–17 px; to świadoma konsekwencja koloru referencji.
Wariant wysokiego kontrastu (`data-contrast="high"`) wzmacnia tekst,
obramowania i akcent pod AA.

Promienie: `--radius` 0.75rem, `--radius-control` 0.75rem,
`--radius-panel` 1rem, `--radius-avatar` 50%. Karty postów 14 px, karty
rail/modale 16 px, media 14 px.

Personalizacja działa dalej: `data-accent` (historyczna nazwa `green` =
niebieski default, etykieta „Niebieski”; `clay`/`ink` warianty), `data-density`,
`data-contrast`, `data-text-size`, `data-reduce-motion`, własne kolory
z personalizacji nadpisują tokeny inline.

## Układ

Desktop (≥1280 px): siatka sidebar 272 px / kolumna centralna 640 px
z obramowaniem bocznym / prawy rail 350 px, całość max 79 rem, wyśrodkowana,
strona wypełnia viewport.

- **Lewy sidebar**: tło `sidebar`, logo incommon, nawigacja ikony outline
  26 px + etykiety 17 px, aktywny stan jasny zaokrąglony pill + extrabold,
  badge powiadomień/wiadomości, duży przycisk Post pill 52 px w akcencie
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

- **Post**: awatar 40 px, nazwa bold, `@handle · czas` w muted, treść
  15 px/1.4, media radius 14 z borderem, akcje outline kompaktowe
  (odpowiedź/cytat/udostępnij hover w akcencie, like czerwony, repost zielony),
  liczniki 13 px tabular.
- **Composer**: karta radius 16, awatar, placeholder muted, rząd ikon akcji
  w akcencie, licznik z pierścieniem, przycisk Post pill (disabled jaśniejszy).
- **Profil**: banner, awatar nachodzący na banner z ringiem karty, akcje
  outline pill, zakładki z podkreśleniem w akcencie.
- **Czat**: bąbelki radius 24 (własne w akcencie, cudze `muted`), composer
  pill, lista rozmów z separatorami i hover.
- **Formularze/auth**: wyśrodkowana karta radius 16, inputy radius 12/pill,
  submit pill. **Admin/settings**: sekcje kartami, tabele kompaktowe
  z nagłówkiem `muted` i hover wierszy. **Landing**: biały, sans extrabold,
  CTA pill w akcencie, spójny z aplikacją.
- Modale/dropdowny: radius 16, border, subtelny cień, backdrop `black/50`.
  Skeletony radius 8, empty states z ikoną w kółku secondary.

## Weryfikacja

Test tokenów: `apps/web/src/test/design-system.test.ts` (paleta, promienie,
kontrasty). Audyt hardcoded: `node scripts/check-i18n.mjs`. Zgodność
pikselowa z referencją wymaga żywego renderu — do sprawdzenia ręcznie:
home, profil, wiadomości, powiadomienia, explore, settings, admin, auth,
landing w motywie jasnym i ciemnym oraz na 360/768/1280 px.
