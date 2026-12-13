# System designu incommon

> Status: system wizualny jest wdrożony na istniejących trasach. Nie zmieniono
> działania logowania, rejestracji, nawigacji ani płatności. Testy przeglądarkowe,
> zrzuty ekranu i kontrola powiększenia 200% nie były dostępne w tym środowisku.

## Cel i kierunek

incommon to mikroblog do czytania krótkich wpisów i prowadzenia własnego profilu.
Obecna wersja pozwala założyć konto, przejść do Home i obejrzeć profil.
Publikowanie nie jest jeszcze dostępne, dlatego Home i Profile pokazują uczciwe
puste stany zamiast przykładowych wpisów.

**Design Read:** interfejs mikrobloga dla nowych i zalogowanych użytkowników,
w spokojnym języku redakcyjnym z wyraźnym rytmem typografii.
**ENERGY 2 / RHYTHM 2 / MOTION 1.**

Chłodne, papierowe powierzchnie wspierają długie czytanie, a głęboki błękit
wyróżnia działanie i aktywną nawigację. Inter Variable pozostaje czytelny
w gęstych widokach. Tekstowy wordmark `incommon` z małą kropką nawiązuje do
krótkiej formy wypowiedzi i nie wymaga osobnego logo ani ilustracji.

## Zakres

System obejmuje landing (`/`), logowanie (`/login`), rejestrację (`/register`),
Home (`/home`), własny profil (`/profile`), dashboard płatności (`/dashboard`)
i potwierdzenie płatności (`/success`). Wspólne zasady dotyczą też kontrolek,
nawigacji, menu motywu oraz stanów formularzy.

Nie dodano wpisów, statystyk, zdjęć, awatarów ani nowych funkcji. Backend,
autoryzacja, routing i logika checkoutu pozostały bez zmian. Strona dokumentacji
Fumadocs nie należy do zakresu tego systemu.

## Kolory i tokeny

Sześć kolorów buduje tożsamość marki. Czerwony token błędu jest osobnym kolorem
funkcjonalnym, nie częścią palety marki. Mocniejszy obrys kontrolki odróżnia
pola od subtelnych separatorów.

| Rola | Motyw jasny | Motyw ciemny |
| --- | --- | --- |
| Tło strony (`background`) | Mgła `#F5F7FA` | `#111A24` |
| Powierzchnia karty, menu i panelu | Papier `#FFFFFF` | `#1A2735` |
| Tekst podstawowy | Atrament `#172637` | `#EDF3F9` |
| Tekst pomocniczy | Łupek `#526478` | `#AFC0D0` |
| Akcja, focus i aktywna nawigacja | Przypływ `#2459C6` | `#91B5FF` |
| Tekst na głównej akcji | `#FFFFFF` | `#14223A` |
| Separator (`border`) | Reguła `#D9E1E9` | `#74869A` |
| Obrys pola (`input`, `control-border`) | `#74869A` | `#74869A` |
| Tekst błędu (`destructive`) | `#B42318` | `#F07565` |
| Powierzchnia akcji drugorzędnej, karty i menu | Papier `#FFFFFF` | `#1A2735` |
| Powierzchnia wyciszona i akcentowa (`muted`, `accent`) | Mgła `#F5F7FA` | `#1A2735` |

Tokeny sidebaru wskazują te same powierzchnie, teksty i akcenty co reszta
interfejsu. `--ring` używa koloru głównej akcji. Niewykorzystywane zmienne
`--chart-*` pozostają poza aktywną paletą, bo interfejs nie pokazuje wykresów.

Tokeny są zdefiniowane w `packages/ui/src/styles/globals.css` jako semantyczne
zmienne CSS i udostępnione Tailwindowi przez `@theme inline`. Motyw jasny jest
domyślny. Wybór light, dark lub system działa na ekranach publicznych,
auth i zalogowanych.

### Kontrast

Poniższe wartości obliczono ze zdefiniowanych kolorów metodą względnej
luminancji WCAG. Przezroczyste tła przycisków sprawdzono po złożeniu ich
z powierzchnią pod spodem. Wartości są obliczeniami par tokenów, nie wynikiem
testu ręcznego w przeglądarce.

| Para tekstu | Motyw jasny | Motyw ciemny |
| --- | ---: | ---: |
| Tekst podstawowy na tle strony | 14.29:1 | 15.70:1 |
| Tekst podstawowy na karcie | 15.34:1 | 13.56:1 |
| Tekst pomocniczy na tle strony | 5.67:1 | 9.42:1 |
| Tekst pomocniczy na karcie | 6.08:1 | 8.14:1 |
| Tekst głównej akcji na jej tle | 6.33:1 | 7.77:1 |
| Tekst błędu na tle strony | 6.13:1 | 6.21:1 |
| Tekst błędu na karcie | 6.57:1 | 5.37:1 |
| Tekst aktywnej nawigacji na delikatnym tle akcentu | 5.10:1 | 6.06-7.13:1 |
| Tekst na wyłączonej kontrolce | 5.67:1 | 8.14:1 |

Tekst przycisku głównego zachowuje kontrast po najechaniu: 5.19:1 na Mgle,
5.13:1 na Papierze, 6.50:1 na ciemnym tle i 6.60:1 na ciemnej powierzchni.
Wariant przycisku błędu używa jaśniejszego przyciemnienia w trybie ciemnym,
żeby tekst nie tracił czytelności. Najniższy policzony kontrast tekstu w tym
wariancie wynosi 4.69:1.

| Granica lub focus | Motyw jasny | Motyw ciemny |
| --- | ---: | ---: |
| Obrys pola `#74869A` na tle pola | 3.48:1 | 4.69:1 |
| Obrys pola `#74869A` na karcie | 3.74:1 | 4.06:1 |
| Focus głównego akcentu na tle strony | 5.89:1 | 8.57:1 |
| Focus głównego akcentu na karcie | 6.33:1 | 7.40:1 |
| Obrys błędu na tle strony | 6.13:1 | 6.21:1 |

Separator `--border` jest celowo słabszy od obrysu pola, bo oddziela grupy
zawartości i nie zastępuje granicy interaktywnej kontrolki. W polu z błędem
obrys błędu pozostaje pełnym kolorem także w motywie ciemnym. Przycisk błędu i fokusowana akcja destrukcyjna w menu używają
półprzezroczystego tła o niskim kryciu, którego najniższy sprawdzony kontrast
tekstu to 4.69:1.

## Typografia, rytm i kształty

- Inter Variable pozostaje jedynym krojem. Rozmiary korzystają ze skali
  Tailwinda, bez dodatkowej rodziny ani dekoracyjnych etykiet wersalikami.
- Tekst formularzy i czytania ma co najmniej 16 px. Opisy i nawigacja używają
  14 px, a nagłówki rosną wraz z szerokością ekranu.
- `--spacing: 0.25rem` ustala krok 4 px. Mniejsze przerwy grupują elementy
  jednego zadania, większe oddzielają sekcje i główne obszary strony.
- Kontrolki używają `--radius-control: 0.5rem`, panele
  `--radius-panel: 0.75rem`, a avatar inicjałów `--radius-avatar: 50%`.
  Promień rozróżnia rolę elementu zamiast tworzyć jednakowy kształt.
- Powierzchnie pozostają płaskie. Obrysy wyznaczają grupy i pola, a cień
  nie jest domyślną dekoracją kart.
- Przejścia ograniczają się do stanów interakcji. Reguła
  `prefers-reduced-motion: reduce` skraca animacje i przejścia oraz wyłącza
  płynne przewijanie.

## Układy responsywne

### Landing

Kontener ma szerokość `max-w-6xl`. Poniżej `lg` treść i istniejący pusty podgląd
Home układają się pionowo. Od `lg` (1024 px) tworzą dwie kolumny. Lewa część
pokazuje opis i działające linki do rejestracji lub logowania, prawa pokazuje
rzeczywisty pusty stan Home. Układ nie dodaje sekcji bez odpowiadającej im
funkcji.

Landing ma własne diale: `ENERGY 2 / RHYTHM 2 / MOTION 2` (podniesienie MOTION
z 1 tylko dla landingu). Sekcje, od góry: sticky nagłówek z kotwicami (#funkcje,
#jak-to-dziala, #podglad), hero z prawdziwym `HomeEmptyState` w `ProductPreview`,
`FeatureGrid` (wiersz flagowy profilu + lista faktów bez ikon i kart),
`HowItWorks` (oś czasu `<ol>` 01-03), końcowe CTA na `bg-primary` z odwróconym
przyciskiem oraz stopka. Motyw tożsamości to kropka primary w wordmarku i H1.
`Reveal` (IntersectionObserver, raz na sekcję, bez staggeru) odsłania sekcje przy
przewijaniu; przy braku JS i przy `prefers-reduced-motion` treść jest widoczna od
razu (`.reveal` w globals.css).
Nagłówek na ekranach poniżej `sm` ukrywa link „Zaloguj się” (nadal dostępny w hero,
końcowym CTA i stopce), żeby wordmark i główne CTA nie zawijały się przy 320-375 px.
`landingHead()` w `routes/index.tsx` deklaruje title, description i Open Graph.

Dowód kliknięć i kontroli przeglądarkowej (Task 6, headless Chrome przez CDP,
dev server Vite):

| Kontrola | Wynik |
| --- | --- |
| Render 1280/375/320 px (jasny) | VERIFIED — zrzuty `shot-light-1280/375/320.png` w `.superpowers/sdd/2026-12-13-landing-page-premium/`; brak poziomego overflow widocznego w pełnych zrzutach |
| Render 1280 px (ciemny) | NOT VERIFIED — wstrzyknięty skrypt motywu nie zmienił klasy w sesji headless; zrzut `shot-dark-1280.png` wygląda identycznie jak jasny. Menu motywu (Light/Dark/System) jest pokryte testem `theme starts light and both theme options can be selected` |
| Szerokości 640 (zoom 200% przy 1280), 768, 1024, 1440 | NOT VERIFIED — pomiar `scrollWidth` wykonano w sesji, ale wyniki nie zostały zapisane przed błędem skryptu; powtórzenie wymaga zgody na ponowne uruchomienie Chrome z CDP |
| Kliknięcia w każdy przycisk/link landingu | NOT VERIFIED — skrypt przerwał się na pierwszym elemencie (błąd wywołania selektora); poprawiono go, ale kolejna próba uruchomienia została odrzucona przez bramkę uprawnień. Nawigacja jest pokryta testami jsdom (CTA, logowanie, Home, kotwice) |
| Klawiatura (Tab po kolei), focus widoczny | NOT VERIFIED — jak wyżej; skip link `#tresc` i focus rings są pokryte testami |
| Reveal przy przewijaniu | NOT VERIFIED — jak wyżej; zachowanie pokryte testami jednostkowymi (IntersectionObserver + reduced-motion) |
| `prefers-reduced-motion` w przeglądarce | NOT VERIFIED — jak wyżej; pokryte testem jednostkowym |
| Chunk trasy `/` | Entry `index-DpuPVh5B.js`: 445.33 kB / 142.14 kB gzip (limit 200 kB gzip OK). Landing nie dodał zależności runtime; zmiany w `apps/web/package.json` pochodzą z wcześniejszych prac (testy, varlock) |

### Logowanie i rejestracja

Formularze są jednokolumnowe, wyśrodkowane w kontenerze `max-w-lg`. Na wąskim
ekranie zachowują odstępy na klawiaturę ekranową, widoczne etykiety, czytelne
walidacje i kontrolki o wysokości co najmniej 44 px.

### Home i Profile

Wspólny kontener ma maksymalną szerokość `max-w-360` (90 rem). Poniżej `md`
(768 px) nawigacja jest przyklejona do dołu ekranu i uwzględnia bezpieczny
obszar urządzenia. Od `md` pojawia się boczna nawigacja, a kolumna treści ma
`max-w-2xl` (42 rem). Od `lg` (1024 px) boczna nawigacja poszerza się.
Od `xl` (1280 px) po prawej pojawia się panel informacyjny o szerokości 18 rem,
a główna kolumna zachowuje 42 rem. Na telefonie treść rezerwuje miejsce nad
dolną nawigacją.

Nazwa profilu może zawijać się na granicach słów, a adres e-mail używa
`break-all`, żeby długi ciąg nie wypychał układu poza ekran. Avatar tworzą
inicjały z prawdziwej nazwy użytkownika.

### Dashboard i potwierdzenie płatności

Dashboard wykorzystuje wspólny system kart, nagłówków i przycisków, bez
udawania feedu społecznościowego. Potwierdzenie płatności mieści się w
`max-w-3xl`. Identyfikator checkoutu zawija się przez `break-all`, a istniejący
link prowadzi z powrotem do `/dashboard`.

## Wspólne komponenty i stany

- `BrandWordmark` renderuje tekst `incommon`; kropkę tworzy CSS, a czytnik
  ekranu pomija ją przy odczytywaniu nazwy linku. Linki wordmarku mają
  `inline-flex` i minimum 44 px wysokości jako pole dotykowe.
- Primary wskazuje główną akcję. Outline, secondary i ghost obsługują działania
  drugorzędne. Wariant destructive oznacza błąd lub działanie destrukcyjne.
- Przyciski i pola mają minimum 44 px wysokości. Pola mają widoczną etykietę,
  wyraźny obrys, stan focus, tekst błędu i rozróżnialny stan disabled.
- Aktywna pozycja nawigacji różni się obrysem, tłem i wagą tekstu, nie tylko
  kolorem. Dolny pasek na telefonie zastępuje boczną nawigację.
- Panele grupują treści, które należą do jednego zadania. Pusty Home i sekcja
  Posts nie pokazują fikcyjnej aktywności.
- Formularze zachowują własną walidację, komunikaty, stany pending oraz
  istniejące działania. Dashboard pokazuje stan planu albo czytelny błąd
  z możliwością ponowienia.
- Motyw zachowuje te same poziomy hierarchii w trybach jasnym i ciemnym.
  Focus pozostaje widoczny z klawiatury, a interaktywne kontrolki mają
  stany hover, active i disabled.

## Zasady systemu

1. Treść jest ważniejsza niż dekoracja. Na ekranie jest jeden główny punkt
   skupienia.
2. Błękit oznacza akcję lub aktywny stan, nie ozdabia wszystkich elementów.
3. Pusta treść jasno pokazuje ograniczenie produktu, bez udawania aktywnego
   mikrobloga.
4. Telefon, tablet i szeroki ekran mają układ dopasowany do dostępnej treści.
5. Motyw jasny i ciemny zachowują tę samą hierarchię i czytelność.
6. Zmiany wizualne nie zmieniają istniejących przepływów.

## Weryfikacja

W tej sesji dodano regresyjne testy kontrastu tokenów błędu i krycia tła
przycisku w obu motywach, fokusowanego elementu destrukcyjnego menu oraz
pełnego obrysu ciemnego pola z błędem. Testy tras sprawdzają też, że wordmarki
mają pole dotykowe co najmniej 44 px. Sprawdzenie kontrastu używa wartości
tokenów i kompozycji alfa, nie renderowania przeglądarki.

Końcowa walidacja po aktualizacji dokumentacji:

- `pnpm --filter web test`: 5 plików, 42 testy zaliczone. Wybrane testy
  retry wypisują oczekiwane błędy sesji, a renderowane trasy ostrzeżenie
  React o tagu `script`; nie powodują one niepowodzenia testów.
- `pnpm --filter web check-types`: zakończone poprawnie, w tym build Vite
  i `tsc --noEmit`.
- `npm run build`: 3 zadania build zakończone poprawnie. Next.js ostrzega
  o braku `metadataBase` dla obrazów Open Graph, a `tsdown` podpowiada
  konfigurację bundlowanych zależności. Ostrzeżenia nie blokują buildu.

Nie wykonano ręcznego przejścia tras `/`, `/login`, `/register`, `/home`,
`/profile`, `/dashboard` i `/success`, testu każdej akcji w przeglądarce,
zrzutów ekranu ani kontroli przy zoomie 200%. W środowisku nie znaleziono
Playwrighta, Puppeteera ani przeglądarki Chrome lub Edge. Testy RTL nie są
zastępstwem dla tej kontroli.

Przed wydaniem warto ręcznie przejść trasy w obu motywach, obsłużyć formularze
i nawigację klawiaturą oraz sprawdzić szerokości 320, 375, 768, 1024, 1280
i 1440 px, szczególnie długą nazwę profilu, adres e-mail i identyfikator
checkoutu. Do potwierdzenia pozostają też brak overflow, obszary dotykowe,
bezpieczna przestrzeń pod dolną nawigacją i zachowanie przy powiększeniu 200%.
