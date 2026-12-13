# System designu incommon — v2 (2026-12-13)

> Status: wdrożony w mega update z 2026-12-13. Ewolucja tożsamości, nie rebrand:
> wordmark `incommon` z kropką zostaje, zmienia się paleta i typografia nagłówków.

## Kierunek

**Design Read:** spokojny mikroblog redakcyjny. Ciepły papier, atramentowa zieleń
i jeden mocny akcent — głęboka zieleń „wspólnego gruntu” (in common). Bez gradientów,
bez glassmorphism, bez dekoracyjnych animacji. Hierarchię robi typografia i rytm,
nie kolor.

- Nagłówki i wordmark: `--font-display` — systemowy serif
  (`Iowan Old Style`, Palatino, Georgia). Zero pobierania fontów z sieci.
- Tekst i UI: Inter Variable (`--font-sans`).
- Composer pisze się serifem w rozmiarze 18 px — wpis ma wyglądać jak tekst,
  nie jak pole formularza.

## Tokeny kolorów

Zdefiniowane w `packages/ui/src/styles/globals.css` (`:root` i `.dark`),
udostępnione Tailwindowi przez `@theme inline`.

| Rola | Jasny | Ciemny |
| --- | --- | --- |
| Tło strony (`background`) | Ciepły papier `#F7F3EC` | `#121613` |
| Powierzchnia (`card`) | `#FFFDF8` | `#1B211D` |
| Tekst (`foreground`) | Atrament `#1C2420` | `#EDF2EE` |
| Tekst pomocniczy (`muted-foreground`) | `#59645D` | `#B7C2B9` |
| Akcent (`primary`) | Głęboka zieleń `#175E4C` | `#7FC8A9` |
| Tekst na akcencie (`primary-foreground`) | `#FFFFFF` | `#0E241D` |
| Separator (`border`) | `#DDD5C6` | `#39423C` |
| Obrys kontrolki (`control-border`) | `#7A7F76` | `#8A948C` |
| Błąd (`destructive`) | `#B42318` | `#F08A7A` |
| Powierzchnia wyciszona (`muted`) | `#EFE9DC` | `#232B26` |
| Aktywna nawigacja (`accent`) | `#E4EFE8` | `#22352C` |

Awatary bez zdjęcia dostają deterministyczny kolor z hasha nazwy
(`getAvatarToken`, tokeny `--avatar-1` … `--avatar-6`, tekst `--avatar-foreground`).
Ta sama osoba ma zawsze ten sam kolor w obu motywach.

### Kontrast (policzony metodą względnej luminancji WCAG)

| Para | Jasny | Ciemny |
| --- | ---: | ---: |
| Tekst na tle strony | 14.36:1 | 16.12:1 |
| Tekst na karcie | 15.62:1 | 14.46:1 |
| Tekst pomocniczy na tle | 5.57:1 | 9.94:1 |
| Tekst pomocniczy na karcie | 6.07:1 | 8.92:1 |
| Akcent na tle strony | 6.92:1 | 9.34:1 |
| Tekst na akcencie | 7.66:1 | 8.33:1 |
| Błąd na tle strony | 5.94:1 | 7.50:1 |
| Błąd na karcie | 6.47:1 | 6.73:1 |
| Obrys kontrolki na karcie | 4.03:1 | 5.22:1 |
| Inicjały awatara (biały na tokenach 1–6) | 6.78–7.66:1 | 6.78–7.66:1 |

Test `apps/web/src/test/design-system.test.ts` pilnuje wartości tokenów
i kontrastów tekstu, akcentu oraz błędu w obu motywach.

## Kształty, rytm, gęstość

- `--radius-control: 0.375rem` (przyciski, pola, nawigacja),
  `--radius-panel: 0.625rem` (panele, karty feedu), `--radius-avatar: 50%`.
  Mniejsze promienie niż w v1 — interfejs ma być redakcyjny, nie „aplikacyjny”.
- Cienie tylko funkcyjne: dialog skrótów, podgląd na landingu. Karty są płaskie,
  oddzielone obrysem.
- Gęstość feedu: `data-density="comfortable|compact"` na `<html>`, klasa
  `.post-card` zmienia padding pionowy posta (1rem / 0.625rem). Wybór w
  Settings → Appearance, zapisywany w `localStorage` (`incommon:feed-density`).
- Cele dotykowe min. 44 px (`min-h-11`), focus widoczny (`outline-ring`),
  `prefers-reduced-motion` skraca przejścia i wyłącza reveal na landingu.

## Układ aplikacji

- Nawigacja: Home, Search, Notifications (badge nieprzeczytanych, polling 60 s),
  Bookmarks, Profile — z ikonami lucide. Aktywna pozycja: tło `accent`,
  pogrubienie i 2 px kreska akcentu z lewej (nie tylko kolor).
  Na telefonie dolny pasek z 5 pozycjami, od `md` wąska kolumna ikon,
  od `lg` pełne etykiety.
- Prawy rail (od `xl`): prawdziwe dane z API — trending hashtagi z 7 dni
  (`post.trendingHashtags`) i sugestie ludzi (`user.suggestions`) z przyciskiem
  Follow. Puste stany mówią wprost, że danych nie ma.
- Feed: zakładki For you / Following, sort Latest / Top, przycisk Refresh,
  infinite scroll (IntersectionObserver) z przyciskiem „Load more posts”
  jako fallbackiem.
- Post: rich text (linki, #hashtag → `/search?q=%23tag`, @wzmianka →
  `/users/by-username/$username`), akcje Like / Reply / Save / Copy link,
  dla własnych: Edit (inline), Pin, Delete. Znaczniki `Pinned` i `Edited`.
  Like i bookmark aktualizują się optymistycznie, z cofnięciem przy błędzie.
- Composer: szkic w `localStorage` (osobny dla posta i każdej odpowiedzi),
  pierścień licznika znaków, Ctrl+Enter publikuje.
- Profil: zakładki Posts / Replies / Likes (+ Bookmarks na własnym),
  przypięty post nad zakładkami, listy Followers / Following z paginacją
  offsetową i przyciskiem Follow.
- Skróty klawiaturowe: `n` fokus composera na Home, `/` Search, `?` pomoc,
  `Esc` zamyka pomoc. Nie działają podczas pisania w polach.

## Trasy

Publiczne: `/` (landing PL), `/login`, `/register`.
Zalogowane: `/home`, `/search` (`?q=`, w tym `#hashtag`), `/notifications`,
`/bookmarks`, `/profile`, `/settings`, `/posts/$postId`, `/users/$userId`,
`/users/by-username/$username`.

## Zasady

1. Treść ważniejsza niż dekoracja; jeden główny punkt skupienia na ekranie.
2. Zieleń oznacza akcję albo aktywny stan, nie ozdabia wszystkiego.
3. Puste stany mówią prawdę — żadnych przykładowych wpisów udających aktywność
   (wyjątek: oznaczony podgląd na landingu, działający tylko lokalnie).
4. Landing po polsku, aplikacja po angielsku.
5. Zmiany wizualne nie zmieniają przepływów auth.
