# Audyt incommon — raport kompleksowy

**Data audytu:** 14 grudnia 2026, 20:42–20:57 CET
**Zakres:** audyt przeglądarkowy zalogowanej sesji na `http://localhost:3001` (viewport 1534×847) oraz przegląd kodu i dokumentacji repozytorium.
**Tryb:** wyłącznie odczyt (read-only). Podczas audytu nic nie opublikowano, nie wysłano, nie usunięto i nie zapisano. Język interfejsu po teście polskiej wersji przywrócono do angielskiego. Raport nie zawiera adresu e-mail ani treści prywatnych wiadomości.
**Ograniczenia narzędzi:** zmiana rozmiaru viewportu (resize) była niedostępna, konsola przeglądarki i podgląd sieci były niedostępne. Kategorie, których nie dało się sprawdzić, oznaczono jako niezweryfikowane zamiast zgadywać oceny.

W raporcie fakty z obserwacji oddzielono od rekomendacji. Identyfikatory A01–A29 odnoszą się do ustaleń z audytu przeglądarkowego; priorytety P0–P4 i trudność S/M/L zdefiniowano w sekcji 14.

---

## 1. Podsumowanie audytu

### Werdykt

**incommon nie jest gotowe do publicznego wydania.** Produkt ma działający szkielet platformy społecznościowej i bardzo szeroki zakres funkcji, ale kluczowe ścieżki (wiadomości, wyszukiwanie, szkice, prywatność profilu) mają potwierdzone defekty, a architektura informacji rozpadła się pod ciężarem dziesiątek równoległych modułów. Najpoważniejsze ustalenie ma charakter prywatnościowy: podgląd profilu „jako inna osoba” pokazuje adres e-mail mimo ustawienia widoczności „tylko ja” (A01, P0). Do czasu naprawy tego defektu i zweryfikowania ścieżek krytycznych testami end-to-end wydanie publiczne byłoby nieodpowiedzialne.

### Mocne strony (fakty z obserwacji)

- Czysty, trzykolumnowy układ (nawigacja / treść / prawy rail) zgodny z konwencjami platform społecznościowych.
- Czytelna typografia i spójny jasny motyw po redesignach.
- Dialogi skrótów klawiaturowych i feedbacku zamykają się klawiszem Escape; pole wyszukiwania dostaje autofocus.
- Skeletony ładowania istnieją; przycisk Wstecz przeglądarki działa poprawnie.
- Polska wersja językowa jest kompletna (audyt i18n w kodzie: zero hardcoded stringów poza allowlistą, 6 języków).
- Stany puste (empty states) zawierają podpowiedź kolejnego kroku, a nie tylko komunikat o braku treści.
- Dyscyplina kodu: tylko 14 hardcoded kolorów hex w 4 plikach, zero klas palety Tailwinda, zero znaczników TODO, wszystkie obrazy mają atrybut `alt`.

### Słabe strony (fakty z obserwacji)

- **Prywatność:** podgląd „View as someone else” ujawnia e-mail i pokazuje prywatne zakładki oraz przycisk edycji profilu (A01).
- **Wiadomości:** kliknięcie rozmowy zmienia URL, ale panel wątku pozostaje na „Select a conversation” także po ponad 8 sekundach (A02). To jest podstawowa funkcja komunikatora i nie działa w zaobserwowanej sesji.
- **Wyszukiwanie:** fraza obecna w postach feedu daje „No posts found”, mimo że hashtag z tą treścią istnieje i zawiera 1 post (A03).
- **Szkice:** duplikaty, szkic z surowym znacznikiem czasu ISO jako treścią, czas aktualizacji zmieniający się przy każdej wizycie (A04).
- **Architektura informacji:** dziesiątki sekcji o podobnych nazwach (Common, Common Ground, Projects, Boards, Spaces, Feeds, Studio, Time Capsule, Ask Me, Daily, Live…), formularze tworzenia przed listą treści, ustawienia jako jedna gigantyczna strona (A09, A10, A12).
- **Niespójne stany ustawień:** przełączniki nadrzędne i podrzędne przeczą sobie (Quiet Off przy podpunktach On, „Hide counters” On przy widocznych licznikach, automatyczny ciemny motyw „od 19:00”, a o 20:51 interfejs jasny, turkusowy akcent przy niebieskich przyciskach) (A13).
- **Weryfikacja:** dokumentacja projektu nie oznacza żadnej funkcji jako zweryfikowanej end-to-end (✅); 204 testy Playwright są napisane, ale wykonanych jest 0; Lighthouse niezmierzony; CI zablokowane billingiem GitHub Actions; RC1 określone w dokumentacji jako niegotowe dla testerów bez `verify:all` z Dockerem, E2E, backup+restore i HTTPS.

### Gotowość do wydania

Produkt jest na etapie rozbudowanego prototypu / bety zamkniętej. Warunkiem wejścia w testy zewnętrzne powinno być: naprawa A01–A05, działające wątki wiadomości i wyszukiwanie potwierdzone testami E2E na żywej bazie, zielone CI oraz backup+restore zweryfikowane w praktyce. Funkcje zależne od konfiguracji środowiskowej (GIF-y, Web Push, SMTP, OAuth, tłumaczenia, passkeys) oraz brak E2EE muszą być komunikowane wprost, bez sugestii, że działają domyślnie.

---

## 2. Ocena jakości

Skala 1–10. Kategorie niezweryfikowane oznaczono jawnie zamiast nadawać ocenę.

| Kategoria | Ocena | Uzasadnienie |
|---|---|---|
| Wygląd ogólny | 6/10 | Czysty jasny układ trzykolumnowy, ale formularze przed treścią, puste sekcje i rozjazdy akcentów obniżają wrażenie dopracowania. |
| UI | 5/10 | Komponenty istnieją i są rozpoznawalne, lecz composer, menu posta i prawy rail mają problemy z hierarchią i kolizjami (A14–A17). |
| UX | 4/10 | Podstawowe ścieżki (wiadomości, wyszukiwanie, szkice) zawodzą; architektura informacji przytłacza (A02–A04, A09). |
| Spójność wizualna | 4/10 | Rozrzut promieni, paddingów i wag fontu w kodzie; sprzeczne stany ustawień; dwa systemy zakładek w wyszukiwaniu (A13, A21). |
| Responsywność | niezweryfikowana | Resize viewportu niedostępny w narzędziu audytu. |
| Funkcjonalność | 5/10 | Szeroki zakres działa na poziomie nawigacji i odczytu, ale potwierdzono defekty w funkcjach podstawowych. |
| Intuicyjność | 4/10 | Nowy użytkownik nie odróżni Common od Common Ground, a aktywna pozycja nawigacji często wskazuje złą sekcję (A07, A09). |
| Nawigacja | 4/10 | Błędne podświetlenie aktywnej pozycji na co najmniej 7 trasach; grupy nieosiągalne z nawigacji (A07). |
| Typografia | 6/10 | Czytelna, lecz hierarchia wag słaba (`font-semibold` ×738 wobec `font-medium` ×282 i `font-normal` ×21 w kodzie). |
| Wydajność | 4/10 (odczuwalna) | Przejścia zostawiają starą treść przy nowym URL; `/live` pokazuje pełnoekranowe „Checking your session” (A08). Metryk nie zmierzono. |
| Dostępność | 4/10 | Słaby wskaźnik fokusu, zagnieżdżone linki w poście, surowe ID użytkowników, jasne stany disabled (A27). |
| Jakość wersji mobilnej | niezweryfikowana | Brak możliwości zmiany viewportu; z kodu wiadomo, że mobilna nawigacja ukrywa Szukaj/Zakładki/Szkice. |
| Dopasowanie do dużych ekranów | 5/10 | Przy 1534×847 układ jest poprawny, ale prawy rail zostaje także w widokach zadaniowych (Wiadomości, Ustawienia), marnując przestrzeń (A17, A18). |
| Profesjonalizm | 4/10 | Komunikaty z nazwami zmiennych środowiskowych, jargon „Search 2.0 / Profile 3.0”, surowe UA/IP (A06, A26). |
| Gotowość do publicznego wydania | 3/10 | Defekt prywatności P0, niedziałające wątki i wyszukiwanie, zero wykonanych testów E2E, zablokowane CI. |


---

## 3. Największe problemy

Kolejność według wpływu na użytkownika i ryzyko wydania:

1. **A01 (P0) — wyciek e-maila w podglądzie profilu.** „View as someone else” pokazuje adres e-mail mimo ustawienia „Only me”, a do tego przycisk „Edit profile” i prywatne zakładki. Podgląd nie odwzorowuje widoku publicznego, więc użytkownik nie ma jak zweryfikować, co naprawdę widzą inni. To defekt zaufania, nie kosmetyka.
2. **A02 (P1) — wątek wiadomości się nie otwiera.** URL zmienia się na `/messages/[id]`, panel dalej pokazuje „Select a conversation” po ponad 8 sekundach. „Open full conversation” w minioknie tylko zamyka miniokno. Komunikator bez otwieralnego wątku nie spełnia podstawowej obietnicy.
3. **A03 (P1) — wyszukiwanie nie znajduje istniejących postów.** Fraza z feedu daje „No posts found”, choć hashtag zawiera post. Wyszukiwanie jest głównym mechanizmem odkrywania treści; fałszywe zero wyników podważa zaufanie do całego produktu.
4. **A04 (P1) — szkice duplikują się i zawierają śmieci.** Duplikaty, surowy timestamp ISO jako treść, czas aktualizacji odświeżany przy każdej wizycie. Użytkownik traci orientację, który szkic jest właściwy.
5. **A09 (P2) — feature creep i rozpad architektury informacji.** Dziesiątki sekcji, duplikaty nazw (Common / Common Ground / Projects), brak jednego punktu wejścia. Nawet sprawne funkcje są nieodnajdywalne.
6. **A07 (P1) — aktywna nawigacja wskazuje złą sekcję** na trasach `/live`, `/daily`, `/projects`, `/friends`, `/studio`, `/spaces`, `/boards`; `/personalize` nie podświetla nic. Użytkownik traci poczucie miejsca.
7. **A13 (P2) — ustawienia przeczą same sobie.** Stany przełączników, liczników, motywu automatycznego i akcentu nie zgadzają się z rzeczywistym zachowaniem interfejsu.
8. **Brak weryfikacji end-to-end.** 204 testy Playwright napisane, 0 wykonanych; CI zablokowane billingiem; dokumentacja sama określa RC1 jako niegotowe dla testerów. Bez tego każdy kolejny pakiet funkcji zwiększa ryzyko regresji, której nikt nie zauważy.

---

## 4. Pełna lista błędów funkcjonalnych

Każdy wpis: lokalizacja, zachowanie zaobserwowane, dlaczego to problem, rekomendowane rozwiązanie, priorytet i trudność.

### A01 — Podgląd profilu ujawnia e-mail (P0, trudność M)
- **Lokalizacja:** `/profile`, tryb „View as someone else”.
- **Fakt:** w podglądzie widoczny jest adres e-mail konta, mimo że ustawienie widoczności e-maila to „Only me”. Widoczne są też przycisk „Edit profile” i prywatne zakładki.
- **Dlaczego:** podgląd ma pokazywać dokładnie widok publiczny. Jeśli pokazuje więcej, użytkownik nie może zweryfikować swojej prywatności; jeśli ten sam mechanizm zasila prawdziwy widok publiczny, e-mail może być ujawniany innym użytkownikom.
- **Rozwiązanie:** widok publiczny i podgląd budować po stronie serwera z tego samego, przefiltrowanego DTO (bez pól prywatnych), ukryć akcje właściciela w podglądzie, dodać test regresji: konto z e-mailem „Only me” nie zwraca e-maila ani właścicielowi w podglądzie, ani innemu użytkownikowi przez API.
- **Oczekiwany rezultat:** podgląd identyczny z widokiem osoby trzeciej; brak pól prywatnych w odpowiedzi API.

### A02 — Wątek wiadomości nie ładuje się (P1, M)
- **Lokalizacja:** `/messages/[id]`, miniokno czatu.
- **Fakt:** kliknięcie rozmowy zmienia URL, panel nadal pokazuje „Select a conversation” po ponad 8 sekundach. Akcja „Open full conversation” tylko zamyka miniokno.
- **Dlaczego:** podstawowa ścieżka komunikatora jest niedostępna; deep-link do rozmowy nie działa.
- **Rozwiązanie:** zdiagnozować ładowanie wątku (zapytanie, parametr trasy, warunek renderu), dodać skeleton i stan błędu z przyciskiem ponowienia, naprawić akcję miniokna, pokryć scenariuszem E2E otwierania wątku z listy, z miniokna i z bezpośredniego URL.
- **Oczekiwany rezultat:** wątek otwiera się z listy, z miniokna i po wklejeniu URL; błąd ładowania jest widoczny i odwracalny.

### A03 — Wyszukiwanie zwraca fałszywe zero wyników (P1, M)
- **Lokalizacja:** `/search?q=test`.
- **Fakt:** komunikat „No posts found”, mimo że posty z tą frazą są widoczne w feedzie, a hashtag zawiera 1 post.
- **Dlaczego:** wyszukiwanie, które nie znajduje istniejącej treści, jest gorsze niż brak wyszukiwania — uczy użytkownika, że treści nie ma.
- **Rozwiązanie:** sprawdzić normalizację zapytania (wielkość liter, znaki diakrytyczne, cytaty), indeks i zakres przeszukiwanych pól; dodać testy na frazach z treści, hashtagu i cytatu.
- **Oczekiwany rezultat:** post widoczny w feedzie jest znajdowany po fragmencie treści i po hashtagu.

### A04 — Duplikaty i śmieci w szkicach (P1, S)
- **Lokalizacja:** `/drafts`, composer.
- **Fakt:** lista zawiera duplikaty szkiców; jeden szkic ma jako treść surowy znacznik czasu ISO; czas aktualizacji szkicu zmienia się przy każdej wizycie w composerze.
- **Dlaczego:** szkice mają chronić pracę użytkownika; duplikaty i fałszywe daty niszczą zaufanie i utrudniają wybór właściwej wersji.
- **Rozwiązanie:** jeden rekord autosave na szkic (upsert po stabilnym ID), deduplikacja istniejących, czytelny format daty, aktualizacja `updatedAt` tylko przy rzeczywistej zmianie treści.
- **Oczekiwany rezultat:** jeden szkic = jeden wpis, data odzwierciedla ostatnią edycję treści.

### A05 — Formularz profilu nie jest wstępnie wypełniony (P1, S)
- **Lokalizacja:** `/settings`, sekcja Edit profile.
- **Fakt:** pole Username jest puste mimo istniejącego konta; placeholdery Country/City wyglądają jak wpisane wartości.
- **Dlaczego:** puste pole sugeruje brak nazwy użytkownika i grozi nadpisaniem danych przy zapisie; placeholder udający wartość wprowadza w błąd.
- **Rozwiązanie:** prefill wszystkich pól z konta, placeholdery wyraźnie oznaczone jako podpowiedź (np. „np. Polska”), blokada zapisu do czasu załadowania danych.
- **Oczekiwany rezultat:** formularz odzwierciedla stan konta; zapis bez zmian niczego nie kasuje.

### A06 — Komunikat z nazwami zmiennych środowiskowych (P1, S)
- **Lokalizacja:** `/live`.
- **Fakt:** komunikat o niedostępności funkcji wymienia nazwy zmiennych środowiskowych.
- **Dlaczego:** użytkownik nie ma dostępu do konfiguracji serwera; taki komunikat wygląda jak wyciek wnętrzności systemu i nie mówi, co zrobić.
- **Rozwiązanie:** komunikat produktowy („Transmisje na żywo nie są jeszcze włączone w tej instancji”) z ewentualnym linkiem do pomocy; szczegóły techniczne tylko w logach i panelu admina.
- **Oczekiwany rezultat:** komunikat zrozumiały dla użytkownika, bez nazw zmiennych.

### A07 — Błędne podświetlenie aktywnej nawigacji (P1, M)
- **Lokalizacja:** globalna nawigacja.
- **Fakt:** `/live` podświetla Messages, `/daily` i `/projects` — Explore, `/friends` i `/studio` — Profile, `/spaces` — Messages, `/boards` — Bookmarks, `/personalize` nie podświetla niczego.
- **Dlaczego:** aktywny stan jest głównym sygnałem „gdzie jestem”; błędny sygnał jest gorszy niż brak.
- **Rozwiązanie:** jawne mapowanie trasa → pozycja nawigacji (z prefiksami), `aria-current="page"` na aktywnej pozycji, test jednostkowy mapowania dla wszystkich tras zalogowanych.
- **Oczekiwany rezultat:** każda trasa podświetla swoją sekcję albo świadomie żadną (np. strony prawne), a czytnik ekranu ogłasza bieżącą stronę.

### A08 — Przejścia między stronami zostawiają starą treść (P2, M)
- **Lokalizacja:** globalnie; szczególnie `/live`.
- **Fakt:** URL zmienia się, a stara treść i tytuł karty zostają do czasu załadowania nowej strony; `/live` pokazuje pełnoekranowe „Checking your session”.
- **Dlaczego:** użytkownik nie wie, czy kliknięcie zadziałało; pełnoekranowy komunikat sesji przy zalogowanym koncie wygląda jak wylogowanie.
- **Rozwiązanie:** skeleton w obszarze `main` przy zmianie trasy, natychmiastowa aktualizacja tytułu, komunikat sesji tylko przy rzeczywistym braku sesji.
- **Oczekiwany rezultat:** każde przejście daje natychmiastowy sygnał postępu w miejscu treści.

### A11 — Dodawanie do kolekcji wymaga ręcznego ID posta (P2, S)
- **Lokalizacja:** `/bookmarks`.
- **Fakt:** „Add to collection” wymaga wpisania Post ID ręcznie.
- **Dlaczego:** użytkownik nie zna i nie powinien znać wewnętrznych identyfikatorów.
- **Rozwiązanie:** picker z listą zapisanych postów (miniatura, autor, fragment treści) i wyszukiwaniem.
- **Oczekiwany rezultat:** dodanie do kolekcji bez znajomości ID.

### A13 — Sprzeczne stany ustawień (P2, S)
- **Lokalizacja:** `/settings`, personalizacja.
- **Fakt:** Quiet master Off przy podpunktach On; „Hide counters” On przy widocznych licznikach; passkeys oznaczone jako niedostępne, a sekcja „Add” widoczna; auto theme „Dark from 19:00”, a o 20:51 interfejs jasny; wybrany akcent turkusowy, przyciski niebieskie.
- **Dlaczego:** ustawienia, które nie opisują rzeczywistości, są gorsze niż ich brak — użytkownik nie może przewidzieć skutku zmiany.
- **Rozwiązanie:** jeden model stanu (źródło prawdy) dla każdego ustawienia; podpunkty wyłączone wizualnie i funkcjonalnie przy master Off; ukrycie sekcji niedostępnych funkcji; testy zgodności stanu z renderem.
- **Oczekiwany rezultat:** każdy przełącznik opisuje faktyczne zachowanie interfejsu.

### A14 — Composer: pusta powierzchnia i nieopisane ikony (P2, S)
- **Lokalizacja:** composer posta (home i inne miejsca).
- **Fakt:** duża pusta powierzchnia pola, ikony bez etykiet, pierścień znaków bez liczby, panel Options rozjechany wizualnie, Escape nie zamyka Options.
- **Dlaczego:** composer jest najważniejszą akcją produktu; nieopisane ikony wymuszają zgadywanie, a brak liczby znaków utrudnia pisanie pod limit.
- **Rozwiązanie:** auto-wysokość pola, tooltipy i `aria-label` na ikonach, licznik „x/limit” obok pierścienia, Escape zamyka Options i wraca fokusem do przycisku.
- **Oczekiwany rezultat:** zwarty composer, który rośnie z treścią i komunikuje limit liczbowo.

### A15 — Fullscreen composera bez kolumny treści (P2, S)
- **Lokalizacja:** composer w trybie pełnoekranowym.
- **Fakt:** tekst przyklejony do góry ekranu, toolbar w rogu, brak maksymalnej szerokości kolumny i wyraźnego przycisku zamknięcia (X). Escape działa.
- **Dlaczego:** na szerokim ekranie linie tekstu są za długie do czytania, a wyjście z trybu jest nieoczywiste.
- **Rozwiązanie:** wyśrodkowana kolumna ok. 720 px, toolbar przy kolumnie, widoczny przycisk X, zachowanie szkicu i załączników (już działa po wcześniejszej naprawie overlayu).
- **Oczekiwany rezultat:** fullscreen wygląda jak edytor, nie jak rozciągnięty formularz.

### A16 — Menu posta nachodzi na composer (P2, S)
- **Lokalizacja:** karta posta, menu „…”.
- **Fakt:** 8 pozycji menu nachodzi na composer i przycisk Post; brak grupowania pozycji.
- **Dlaczego:** menu zasłaniające akcję publikacji grozi przypadkowym kliknięciem; płaska lista 8 pozycji jest trudna do skanowania.
- **Rozwiązanie:** wykrywanie kolizji (flip/shift), grupowanie: akcje na treści / zarządzanie / niebezpieczne (usuń, zgłoś) oddzielone separatorem.
- **Oczekiwany rezultat:** menu nigdy nie zasłania composera; akcje destrukcyjne wyraźnie oddzielone.

### A23 — Drobne niespójności feedu (P3, S)
- **Fakt:** licznik wyświetleń 0 przy polubionym poście; cytat bez karty cytowanego posta; brak oznaczenia końca feedu; zakładka Following pokazuje to samo co For you bez wyjaśnienia.
- **Rozwiązanie:** licznik views co najmniej 1 dla autora/widza, karta cytatu, komunikat końca feedu, wyjaśnienie pustej zakładki Following („Obserwuj kogoś, aby zobaczyć tu posty”).

### A24 — Paleta poleceń Ctrl+K (P3, S)
- **Fakt:** zdublowane pozycje Actions, lista ucięta, brak wpisów Stories i Groups.
- **Rozwiązanie:** deduplikacja, przewijana lista z widocznym paskiem, komplet sekcji zgodny z nawigacją.

### A25 — Konflikt skrótów klawiaturowych (P3, S)
- **Fakt:** sekwencja `g`+`m` oznacza jednocześnie Messages i Media.
- **Rozwiązanie:** unikalne przypisania, lista skrótów generowana z tego samego rejestru, który obsługuje klawisze.


---

## 5. Pełna lista problemów wizualnych

### A17 — Prawy rail myli i przeszkadza (P2, S)
- Pole Search w railu wygląda jak input, ale jest linkiem — użytkownik klika, by pisać, i zostaje przeniesiony.
- Sekcja Trending jest niespójna: raz pokazuje hashtag z 1 postem, raz komunikat „No hashtags”.
- Rail jest widoczny także w widokach zadaniowych (Messages, Settings), gdzie zabiera szerokość treści roboczej.
- **Rozwiązanie:** prawdziwy input wyszukiwania w railu (lub wyraźny przycisk), jeden próg dla trendów, ukrywanie railu w widokach zadaniowych.

### A18 — Wiadomości bez układu master–detail (P2, M)
- Brak podziału lista/wątek; prawy rail zostaje; akcje rozmowy dostępne tylko po najechaniu (hover); 5 filtrów przy jednej rozmowie.
- **Rozwiązanie:** master–detail (lista po lewej, wątek po prawej), akcje osiągalne z klawiatury i dotyku, filtry zwijane przy małej liczbie rozmów.

### A19 — Miniokno czatu i przycisk Feedback (P2, S)
- Akcje tekstowe miniokna są zawsze widoczne i zaśmiecają nagłówek; pływający przycisk Feedback nachodzi na miniokno.
- **Rozwiązanie:** akcje miniokna jako ikony z tooltipami, strefa wyłączona dla przycisku Feedback (offset, gdy miniokno otwarte).

### A20 — Explore: puste sekcje i duplikacja (P2, S)
- Puste sekcje jedna pod drugą, Trending zduplikowany względem railu, 11 kafelków bez priorytetu wizualnego.
- **Rozwiązanie:** ukrywać puste sekcje, jeden Trending w jednym miejscu, hierarchia: najpierw treść, potem katalog funkcji.

### A21 — Search: dwa systemy zakładek (P2, S)
- Dwa równoległe systemy zakładek, nagłówek „Search 2.0” (jargon wersjonowania), nagłówek ucięty pod sticky paskiem.
- **Rozwiązanie:** jeden system zakładek, nazwa produktowa bez numeru wersji, offset sticky nagłówka.

### A22 — Notifications: ustawienia przed listą (P2, S)
- Sekcja ustawień powiadomień poprzedza listę; dwa komunikaty pustki jednocześnie.
- **Rozwiązanie:** lista najpierw, ustawienia za przyciskiem/ikona; jeden komunikat pustki.

### A28 — Wykresy bez kontekstu (P3, S)
- Studio: pusty wykres bez osi i etykiet; aktywność „total 0” z zakresem kończącym się wczoraj.
- **Rozwiązanie:** osie i jednostki albo komunikat „brak danych w tym okresie”; zakres obejmujący dziś.

### A29 — Drobne niespójności wizualne (P3, S)
- Puste białe paski na profilu; avatar raz literą, raz zdjęciem w różnych miejscach; różne promienie i cienie między kartami; kolory hex raz małymi, raz wielkimi literami w interfejsie personalizacji; „Show on map” zaznaczone domyślnie (decyzja prywatnościowa podjęta za użytkownika).
- **Rozwiązanie:** jeden komponent avatara z fallbackiem, tokeny promieni/cieni (sekcja 9), spójny zapis hex, opt-in dla lokalizacji na mapie.

### Obserwacje z kodu (fakty)
- Promienie: `rounded-full` ×510, `rounded-xl` ×146, wartości arbitralne 8–18 px oraz równoległe tokeny semantyczne — brak jednej skali.
- Cień karty wklejany per komponent: 118 wystąpień inline `rgba`.
- Paddingi bez jednej skali; typografia arbitralna (np. `text-[17px]` ×97).
- Z-index bez skali: `z-50` ×18 aż po `z-[70]` — ryzyko kolizji warstw (widoczne w A16, A19).
- Nazwy wewnętrzne wycieknące do kodu/UI: komponenty `beta5`/`beta7`/`unique`/`extras`, klasa `v3-title`, martwy komponent `home-empty-state`.

---

## 6. Problemy UX i użyteczności

### A09 — Feature creep i architektura informacji (P2, M)
- **Fakt:** dziesiątki sekcji: Stories, Notes, Daily, Projects, Friends, Common, Media, Live, Spaces, Boards, Feeds, Studio, Time Capsule, Ask Me, Polls, Map, Journal, Challenges, Rewind i inne; duplikaty znaczeniowe Common / Common Ground / Projects.
- **Dlaczego:** użytkownik nie buduje modelu mentalnego produktu; funkcje konkurują o uwagę zamiast się uzupełniać; każda nowa sekcja podnosi koszt utrzymania i testów.
- **Rekomendacja:** pogrupować funkcje w 4–5 obszarów (Feed, Wiadomości, Społeczność, Tworzenie, Konto), jeden punkt wejścia na funkcję, funkcje eksperymentalne za flagami/beta, katalog „Więcej” z opisami zamiast płaskiej listy. Nie usuwać funkcji — uporządkować dostęp do nich.

### A10 — Formularze tworzenia przed treścią (P2, S)
- **Fakt:** na stronach Bookmarks, Events, Spaces, Boards, Feeds, Projects, Time Capsule i Notifications formularz tworzenia poprzedza listę istniejących elementów.
- **Dlaczego:** użytkownik przychodzi po treść, a dostaje formularz; przy pustej liście formularz dominuje ekran i wygląda jak wymóg.
- **Rekomendacja:** lista najpierw, tworzenie w modalu spod przycisku „Nowy…”, pusty stan z jedną akcją tworzenia.

### A12 — Ustawienia jako jedna gigantyczna strona (P2, M)
- **Fakt:** wszystkie sekcje ustawień na jednej stronie bez subnawigacji; sticky nagłówek zasłania treść przy przewijaniu.
- **Dlaczego:** znalezienie konkretnego ustawienia wymaga przewijania; brak adresów URL do sekcji uniemożliwia linkowanie i pomoc.
- **Rekomendacja:** podstrony lub zakładki z URL (`/settings/profile`, `/settings/privacy`, …), spis treści na desktopie, poprawny offset sticky.

### A26 — Mikrocopy i lokalizacja (P3, S)
- **Fakt:** jargon wersjonowania w UI („Search 2.0”, „Profile 3.0”), komunikat „server mail”, surowe User-Agent i „IP unknown”, polskie błędy odmiany i spacji („2wpisów”, „Dołączył(a)grudzień”), natywne daty przeglądarki po polsku przy interfejsie angielskim.
- **Dlaczego:** takie detale sygnalizują prototyp; mieszane języki dat wyglądają jak błąd, nawet gdy wynikają z ustawień systemu.
- **Rekomendacja:** nazwy produktowe bez numerów wersji, komunikaty pisane dla użytkownika, formatowanie dat przez `Intl` w języku interfejsu, pluralizacja przez `Intl.PluralRules` (mechanizm istnieje — zweryfikować pokrycie), forma „Dołączył(a)” zastąpiona neutralną konstrukcją.

### Inne obserwacje UX
- Mobilna nawigacja ukrywa Szukaj, Zakładki i Szkice (fakt z kodu) — funkcje podstawowe wymagają dodatkowych kroków na telefonie.
- Grupy nie zostały znalezione w nawigacji podczas audytu — jeśli istnieją, są nieodnajdywalne; to samodzielny defekt IA.
- Pusty feed i puste sekcje Explore nie prowadzą użytkownika do pierwszej wartościowej akcji poza ogólną podpowiedzią.

---

## 7. Audyt każdej podstrony

Poniżej wyłącznie strony faktycznie odwiedzone podczas audytu przeglądarkowego. „Działa” oznacza zaobserwowane zachowanie w trybie read-only; akcje zapisu były wyłączone z audytu.

### Home (feed)
- **Dobrze:** czysty układ, composer na górze, karty postów czytelne, skeletony.
- **Źle:** composer za duży i nieopisany (A14), menu posta nachodzi na composer (A16), views 0 przy polubionym poście, cytat bez karty, brak końca feedu, Following = For you bez wyjaśnienia (A23).
- **Zmienić:** zwarty composer z licznikiem znaków, grupowane menu, stany końca i pustej zakładki.

### Explore
- **Dobrze:** bogaty katalog treści i funkcji w jednym miejscu.
- **Źle:** puste sekcje jedna pod drugą, duplikacja Trending, 11 kafelków bez priorytetu (A20); aktywna nawigacja myli także dla podstron Explore (A07).
- **Zmienić:** ukrywać puste sekcje, hierarchia treści nad katalogiem.

### Search
- **Dobrze:** autofocus pola.
- **Źle:** nie znajduje istniejących postów (A03), dwa systemy zakładek, „Search 2.0”, nagłówek ucięty pod sticky (A21).
- **Zmienić:** naprawić indeks/normalizację i testy, jeden system zakładek.

### Notifications
- **Dobrze:** sekcja istnieje z ustawieniami.
- **Źle:** ustawienia przed listą, dwa komunikaty pustki (A22).
- **Zmienić:** lista najpierw, jeden pusty stan.

### Messages i miniokno
- **Dobrze:** lista rozmów i miniokno istnieją; filtry obecne.
- **Źle:** wątek się nie otwiera (A02), brak master–detail, rail zostaje, akcje tylko hover, 5 filtrów przy 1 rozmowie (A18), Feedback nachodzi na miniokno (A19).
- **Zmienić:** naprawić ładowanie wątku jako priorytet P1, układ master–detail, akcje osiągalne bez hover.

### Bookmarks
- **Dobrze:** kolekcje istnieją.
- **Źle:** formularz przed listą (A10), dodawanie do kolekcji wymaga Post ID (A11), aktywna nawigacja myli dla Boards (A07).
- **Zmienić:** picker postów, lista najpierw.

### Drafts
- **Dobrze:** szkice są zapisywane automatycznie.
- **Źle:** duplikaty, timestamp ISO jako treść, fałszywe daty aktualizacji (A04).
- **Zmienić:** upsert jednego autosave, deduplikacja, czytelne daty.

### Profile (w tym View as, followers/following)
- **Dobrze:** kompletna prezentacja profilu, listy obserwujących działają.
- **Źle:** podgląd ujawnia e-mail i prywatne elementy (A01), puste białe paski, niespójny avatar (A29).
- **Zmienić:** serwerowy widok publiczny i test regresji prywatności przed jakimkolwiek wydaniem.

### Settings (wszystkie sekcje)
- **Dobrze:** zakres ustawień szeroki, w tym prywatność i personalizacja.
- **Źle:** jedna gigantyczna strona, sticky zasłania treść (A12), sprzeczne stany (A13), pusty Username i mylące placeholdery (A05), jargon i surowe dane techniczne (A26).
- **Zmienić:** podstrony z URL, jeden model stanu, prefill formularzy.

### Friends
- **Dobrze:** sekcja istnieje niezależnie od follow.
- **Źle:** aktywna nawigacja pokazuje Profile (A07); formularzowe podejście zamiast listy (wzorzec A10).
- **Zmienić:** mapowanie nawigacji, lista najpierw.

### Live
- **Dobrze:** strona istnieje i komunikuje niedostępność.
- **Źle:** komunikat z nazwami zmiennych środowiskowych (A06), pełnoekranowe „Checking your session” (A08), aktywna nawigacja pokazuje Messages (A07).
- **Zmienić:** komunikat produktowy, skeleton w main, poprawne podświetlenie.

### Daily, Projects
- **Dobrze:** funkcje Daily Question i projektów istnieją.
- **Źle:** aktywna nawigacja pokazuje Explore (A07), formularz przed listą w Projects (A10).
- **Zmienić:** mapowanie nawigacji, lista najpierw, jasne umiejscowienie w IA (A09).

### Common (wszystkie zakładki) i Common Ground
- **Dobrze:** rozbudowane funkcje wspólnotowe i dopasowania zainteresowań.
- **Źle:** duplikacja znaczeniowa Common / Common Ground / Projects (A09); użytkownik nie wie, gdzie zacząć.
- **Zmienić:** jeden punkt wejścia, opisy różnic, ewentualne połączenie sekcji.

### Media
- **Dobrze:** centrum mediów istnieje.
- **Źle:** konflikt skrótu `g`+`m` z Messages (A25).
- **Zmienić:** unikalny skrót i rejestr skrótów jako źródło prawdy.

### Personalize
- **Dobrze:** personalizacja akcentu i motywu istnieje.
- **Źle:** brak aktywnej nawigacji (A07), akcent niezgodny z przyciskami, auto-theme niezgodny z godziną (A13), hex raz małymi, raz wielkimi literami (A29).
- **Zmienić:** jeden model stanu motywu/akcentu, spójny zapis kolorów.

### Events, Local, Spaces, Feeds, Boards
- **Dobrze:** funkcje istnieją i są osiągalne z menu „Więcej”.
- **Źle:** formularze przed listą (A10), aktywna nawigacja myli dla Spaces i Boards (A07), „Show on map” domyślnie zaznaczone (A29).
- **Zmienić:** lista najpierw, mapowanie nawigacji, opt-in lokalizacji.

### Studio
- **Dobrze:** statystyki twórcy istnieją.
- **Źle:** pusty wykres bez osi, zakres aktywności do wczoraj (A28), aktywna nawigacja pokazuje Profile (A07).
- **Zmienić:** osie/jednostki albo komunikat braku danych, zakres do dziś.

### Time Capsule, Ask Me
- **Dobrze:** unikalne funkcje wyróżniające produkt.
- **Źle:** formularz przed listą w Time Capsule (A10); funkcje giną w gąszczu sekcji (A09).
- **Zmienić:** lista najpierw, wyraźne miejsce w IA jako funkcje wyróżniające, nie kolejne pozycje katalogu.

### Post detail
- **Dobrze:** strona posta istnieje z akcjami.
- **Źle:** zagnieżdżone linki w karcie posta (A27), menu nachodzące na composer (A16).
- **Zmienić:** jeden element interaktywny na akcję, kolizje menu.

### Dialogi: Feedback, Shortcuts, More menu, paleta Ctrl+K
- **Dobrze:** Escape zamyka dialogi Feedback i Shortcuts; menu „Więcej” porządkuje nadmiar sekcji.
- **Źle:** Feedback nachodzi na miniokno (A19), paleta ma duplikaty i braki (A24), Options composera nie zamyka się Escape (A14).
- **Zmienić:** strefy wyłączone dla elementów pływających, kompletna paleta, spójne zachowanie Escape.

### Strony z kodu, nieodwiedzone w przeglądarce
Z definicji tras istnieją ponadto: publiczne `/`, `/changelog`, `/help`; auth (login, register, forgot, reset); `users/$id`, `users/by-username/$username`, `tags/$tag`, `onboarding`, `status`; panel admina z 14 zakładkami; serwerowe share/embed/sitemap/health. Nie były przedmiotem obserwacji przeglądarkowej w tym audycie (sekcja 17), więc nie ocenia się ich wyglądu ani działania.


---

## 8. Responsywność i urządzenia mobilne

**Fakt:** narzędzie audytu nie pozwalało zmienić rozmiaru viewportu, więc responsywność i wersja mobilna są **niezweryfikowane**. Nie przetestowano żadnego z rozmiarów: 3440×1440, 2560×1440, 1920×1080, 1536×864, 1440×900, 1366×768, 1024×768, 768×1024, 430×932, 390×844, 360×800, 320×568. Jedyny zaobserwowany rozmiar to 1534×847.

Co wiadomo z kodu (fakty, nie obserwacje renderu):
- Nawigacja główna ma 8 pozycji, menu „Więcej” kolejne 8 plus admin; na mobile ukrywane są Szukaj, Zakładki i Szkice.
- Layout po redesignie: sidebar `clamp(240px,17vw,320px)`, treść `minmax(0,1fr)` ograniczona do 820 px, rail `clamp(300px,23vw,420px)` od breakpointu xl; tablet z sidebarem ikonowym, mobile z dolną nawigacją.

Ryzyka wymagające weryfikacji na żywo (rekomendacje testów, nie stwierdzone defekty):
- Ultrawide: czy treść ograniczona do 820 px nie zostawia nadmiernych pustek przy railu 420 px.
- 360×800 i 320×568: rząd akcji posta, composer, menu „…”, dialogi i fullscreen composera.
- Cele dotykowe poniżej 44 px, akcje dostępne tylko hover (A18) na urządzeniach dotykowych.
- Sticky nagłówki zasłaniające treść (zaobserwowane na desktopie w Settings i Search — A12, A21) na małych wysokościach ekranu.

---

## 9. Spójność całego interfejsu

Fakty z obserwacji i kodu:

- **Stany ustawień niespójne z zachowaniem** (A13) — najpoważniejsza niespójność, bo dotyczy zaufania, nie estetyki.
- **Dwa systemy zakładek** w Search (A21); zakładki feedu, profilu i wyszukiwania zachowują się inaczej.
- **Promienie:** `rounded-full` ×510, `rounded-xl` ×146, arbitralne 8–18 px i tokeny semantyczne równolegle. Karty, przyciski i inputy nie dzielą jednej skali.
- **Cienie:** 118 inline `rgba` — cień karty wklejany per komponent zamiast tokenu.
- **Typografia:** rozmiary arbitralne (`text-[17px]` ×97 i inne), słaba hierarchia wag (`font-semibold` ×738, `font-medium` ×282, `font-normal` ×21). Za dużo tekstu półgrubego = nic nie jest wyróżnione.
- **Z-index bez skali** (`z-50` ×18 … `z-[70]`), co widać w kolizjach menu i przycisku Feedback (A16, A19).
- **Nazewnictwo:** „Search 2.0”, „Profile 3.0”, komponenty `beta5`/`beta7`/`unique`/`extras`, klasa `v3-title`, martwy `home-empty-state`. Wersjonowanie wewnętrzne nie powinno być widoczne dla użytkownika ani utrwalane w nazwach.
- **Pozytyw:** kolory są zdyscyplinowane (14 hardcoded hex w 4 plikach, zero klas palety Tailwinda), a i18n kompletne w 6 językach bez hardcoded stringów. Fundament tokenów istnieje — brakuje konsekwencji w promieniach, cieniach, odstępach i wagach.

Rekomendacja: jeden zestaw tokenów (sekcja 13) i audyt grep w CI pilnujący: zakaz arbitralnych promieni/rozmiarów poza tokenami, zakaz inline `rgba` cieni, skala z-index jako tokeny.

---

## 10. Dostępność i wydajność

### Dostępność (A27, P3, M) — fakty z obserwacji i kodu
- Słaby, trudno dostrzegalny wskaźnik fokusu przy nawigacji Tab.
- Zagnieżdżone linki w karcie posta (element interaktywny w elemencie interaktywnym) — problem dla czytników ekranu i nawigacji klawiaturą.
- Etykiety „Previous/Next photo” w kalendarzu Journal nie opisują rzeczywistej akcji.
- Surowe ID użytkowników widoczne w interfejsie zamiast nazw.
- Jasne stany disabled o niskim kontraście.
- Z kodu: `aria-label` ×338 (dobry znak), 6 kandydatów przycisków ikonowych bez etykiety, 0 obrazów bez `alt`, 176 inputów bez `id`/`aria` heurystycznie (część może być owinięta w `<label>` — wymaga weryfikacji, nie jest to stwierdzony defekt).
- Aktywna nawigacja bez `aria-current` (A07) — czytnik ekranu nie ogłasza bieżącej strony.

Odniesienie: WCAG 2.2 AA — kryteria 1.4.3 (kontrast), 2.4.7 (widoczny fokus), 4.1.2 (nazwa/rola/wartość), 2.5.8 (rozmiar celu, AA w 2.2). Powyższe to potwierdzone obserwacje; pełny audyt WCAG wymaga testów z czytnikiem ekranu i powiększeniem 200%, których nie wykonano.

### Wydajność — fakty
- Odczuwalna wydajność oceniona na 4/10 na podstawie przejść zostawiających starą treść (A08) i pełnoekranowego komunikatu sesji na `/live`.
- Skeletony istnieją, co poprawia percepcję ładowania.
- **Nie zmierzono:** Lighthouse, Web Vitals, czasu nawigacji, liczby zapytań. Konsola i sieć były niedostępne, więc błędów konsoli ani nieudanych żądań nie stwierdzono ani nie wykluczono.
- Z dokumentacji: entry bundle po optymalizacji 296 kB (gzip 91 kB) — to dana z buildu, nie pomiaru na urządzeniu użytkownika.

Rekomendacja: zmierzyć Lighthouse i Web Vitals na home, profilu i wiadomościach; dodać budżet wydajności do CI, gdy CI odblokuje się billingowo.

---

## 11. Co usunąć, uprościć lub przenieść

Rekomendacje (nie fakty). Zasada: nie usuwać funkcji, usuwać nadmiar punktów wejścia i formularzy.

- **Połączyć / jeden punkt wejścia:** Common + Common Ground + Projects (A09); Trending tylko w jednym miejscu (A20); dwa systemy zakładek Search w jeden (A21).
- **Przenieść za modal:** wszystkie formularze tworzenia stojące przed listą — Bookmarks, Events, Spaces, Boards, Feeds, Projects, Time Capsule (A10); ustawienia powiadomień za przycisk (A22).
- **Ukryć kontekstowo:** prawy rail w Messages i Settings (A17); filtry rozmów przy małej liczbie rozmów (A18); sekcje Explore bez treści (A20); sekcja passkeys, gdy niedostępna (A13).
- **Uprościć:** composer do auto-wysokości z opcjami w panelu (A14); menu posta do grup (A16); akcje miniokna do ikon (A19); paleta Ctrl+K bez duplikatów (A24).
- **Usunąć z interfejsu:** nazwy zmiennych środowiskowych (A06), jargon wersjonowania (A26), surowe ID użytkowników i User-Agent (A26, A27), ręczne pole Post ID (A11), martwy komponent `home-empty-state` z kodu.
- **Przenieść do ustawień zaawansowanych:** opcje rzadkie (np. szczegóły personalizacji) z głównego widoku Settings po podziale na podstrony (A12).

---

## 12. Czego brakuje

Braki stwierdzone lub wynikające wprost z ustaleń (oddzielone od pomysłów opcjonalnych):

**Braki krytyczne dla wydania:**
- Testy E2E wykonane na żywej bazie (204 napisane, 0 wykonanych) i zielone CI (zablokowane billingiem).
- Backup + restore zweryfikowane w praktyce; staging HTTPS (warunki RC1 z dokumentacji).
- Test regresji prywatności widoku profilu (A01).
- E2EE — brak; plan istnieje, ale komunikacja nie może sugerować szyfrowania end-to-end.
- Funkcje zależne od env (GIF, Web Push, SMTP, OAuth, tłumaczenia, passkeys) wymagają konfiguracji; interfejs powinien to komunikować produktowo (A06), a checklisty beta invite-only są nieodznaczone.

**Braki UX:**
- Odnajdywalny punkt wejścia do grup (nie znaleziono w nawigacji).
- Onboarding prowadzący nowego użytkownika przez dziesiątki sekcji do pierwszej wartości (A09).
- Stan końca feedu i wyjaśnienie pustej zakładki Following (A23).
- Picker postów do kolekcji (A11), licznik znaków liczbowy (A14), wyraźne wyjście z fullscreen composera (A15).
- Adresy URL sekcji ustawień (A12).

**Pomysły opcjonalne (P4, nie defekty):**
- Tryb „prosty” interfejsu ukrywający moduły eksperymentalne dla nowych kont.
- Wskaźnik kompletności profilu zamiast pustych sekcji na profilu.
- Skróty i paleta generowane z jednego rejestru sekcji (usuwa A24/A25 na stałe).

---

## 13. Rekomendowany kierunek wizualny

Kierunek: jasny, spokojny, „papierowy” interfejs społecznościowy o gęstości zbliżonej do X/Bluesky, z własną tożsamością incommon (logo, nazwa, funkcje wspólnotowe), bez kopiowania brandingu. Konkretne tokeny — kontynuacja obecnego systemu, z domknięciem niespójności z sekcji 9:

### Kolory
- Tło strony: `#F7F8FA`; powierzchnia/karta: `#FFFFFF`; sidebar: `#F2F3F5`; hover powierzchni: `#F0F3F7`.
- Tekst główny: `#101828`; tekst drugorzędny: `#667085` (zweryfikować kontrast AA na `#F2F3F5` dla małych rozmiarów; w razie potrzeby przyciemnić do `#5B6B7A`).
- Akcent: `#149BF3`, hover akcentu: `#0788DB`. Jeden akcent w całym UI; personalizacja akcentu zmienia token `--primary` globalnie, nigdy pojedyncze przyciski (A13).
- Border: `#E8EAED`; border lekki: `#F0F1F3`.
- Ciemny motyw jako opcja: grafity `#15181D` / `#191D23` / `#1D2128`, ten sam akcent; bez czystej czerni.

### Typografia
- Inter/system sans. Baza 15 px / line-height 1.45, waga 400.
- Nawigacja 15 px / 500; tekst drugorzędny 13 px / 400; nagłówki kart 17 px / 600; nagłówki stron 20–22 px / 650.
- Zakaz rozmiarów arbitralnych poza skalą 12/13/15/17/20/22; `font-semibold` tylko dla nagłówków i nazw, nie dla treści.

### Układ i odstępy
- Grid 100% viewportu: sidebar `clamp(240px,17vw,320px)`, treść `minmax(0,1fr)` z kolumną tekstu maks. 820 px, rail `clamp(300px,23vw,420px)` od xl; gap 20–28 px.
- Rail ukrywany w widokach zadaniowych (Messages, Settings, composer fullscreen).
- Skala odstępów 4/8/12/16/20/24; padding kart 16–20 px.

### Komponenty
- Promienie: karty 14 px, inputy 10 px, dropdowny 12 px, pille tylko: główny przycisk Post, nawigacja mobilna, badge, avatary.
- Cień karty jako jeden token: `0 2px 6px rgba(16,24,40,.035)`; zakaz inline `rgba` w komponentach.
- Ikony outline 20 px (nawigacja), 18 px (akcje posta), spójna grubość kreski; każdy przycisk ikonowy ma `aria-label` i tooltip.
- Przyciski: primary pill niebieski, secondary outline, destrukcyjne czerwone i oddzielone w menu.
- Skala z-index jako tokeny: treść 0, sticky 10, dropdown 20, miniokno 30, modal 40, fullscreen 60, wideo 70.
- Fokus: widoczny pierścień 2 px w kolorze akcentu z offsetem, na każdym elemencie interaktywnym (WCAG 2.4.7).
- Przejścia 150–200 ms, respektowanie `prefers-reduced-motion`.

### Benchmark (jakość, nie kopiowanie)
- X/Bluesky: gęstość feedu, jeden rząd akcji, composer zwarty.
- Discord: master–detail wiadomości, grupowanie sekcji.
- Linear/Notion: paleta poleceń bez duplikatów, ustawienia z subnawigacją i URL.
- incommon zachowuje własne wyróżniki (Common Ground, Time Capsule, Ask Me), ale jako funkcje odkrywane stopniowo, nie katalog na start.


---

## 14. Lista zmian według priorytetów

Priorytety: **P0** krytyczne (blokuje korzystanie lub grozi utratą danych/prywatności), **P1** poważne funkcjonalne i UX, **P2** istotne wizualne i użyteczności, **P3** drobne i dopracowanie, **P4** opcjonalne. Trudność: S (mała), M (średnia), L (duża).

| ID | Priorytet | Lokalizacja | Problem | Dlaczego | Rozwiązanie | Trudność |
|---|---|---|---|---|---|---|
| A01 | P0 | /profile (View as) | Podgląd pokazuje e-mail mimo „Only me”, Edit profile i prywatne zakładki | Użytkownik nie może zweryfikować prywatności; ryzyko ujawnienia e-maila | Serwerowy widok publiczny z przefiltrowanego DTO, ukrycie akcji właściciela, test regresji | M |
| A02 | P1 | /messages/[id] | Wątek nie otwiera się, panel zostaje na „Select a conversation” | Podstawowa funkcja komunikatora niedostępna | Naprawa ładowania wątku/deep-linka, skeleton i błąd z retry, E2E | M |
| A03 | P1 | /search | „No posts found” dla frazy obecnej w feedzie i hashtagu | Fałszywe zero wyników niszczy odkrywanie treści | Normalizacja/indeks/cytaty, testy wyszukiwania | M |
| A04 | P1 | /drafts | Duplikaty szkiców, timestamp ISO jako treść, fałszywe daty | Utrata orientacji w pracy użytkownika | Jeden autosave (upsert), deduplikacja, czytelna data | S |
| A05 | P1 | /settings | Username puste, placeholdery udają wartości | Ryzyko nadpisania danych, mylący formularz | Prefill z konta, oznaczone placeholdery | S |
| A06 | P1 | /live | Komunikat z nazwami zmiennych środowiskowych | Wyciek wnętrzności, brak wskazówki dla użytkownika | Komunikat produktowy, szczegóły tylko w admin/logach | S |
| A07 | P1 | nawigacja globalna | Aktywna pozycja błędna na 7 trasach, brak na /personalize | Utrata poczucia miejsca, brak aria-current | Mapowanie trasa→pozycja, aria-current, test mapowania | M |
| A08 | P2 | globalnie, /live | Stara treść przy nowym URL, pełnoekranowe „Checking your session” | Brak sygnału postępu przejścia | Skeleton w main, tytuł od razu, komunikat sesji tylko bez sesji | M |
| A09 | P2 | architektura informacji | Dziesiątki sekcji, duplikaty Common/Common Ground/Projects | Funkcje nieodnajdywalne, przytłoczenie | Grupowanie w obszary, jeden punkt wejścia, flagi beta | M |
| A10 | P2 | Bookmarks, Events, Spaces, Boards, Feeds, Projects, Time Capsule, Notifications | Formularz tworzenia przed listą treści | Użytkownik dostaje formularz zamiast treści | Lista najpierw, tworzenie w modalu | S |
| A11 | P2 | /bookmarks | Dodawanie do kolekcji wymaga ręcznego Post ID | Wewnętrzny identyfikator w UI | Picker postów z wyszukiwaniem | S |
| A12 | P2 | /settings | Jedna gigantyczna strona, sticky zasłania treść | Nie da się znaleźć ani linkować ustawień | Podstrony/zakładki z URL, offset sticky | M |
| A13 | P2 | /settings, personalizacja | Sprzeczne stany przełączników, motywu i akcentu | Ustawienia nie opisują rzeczywistości | Jeden model stanu, ukrywanie niedostępnych sekcji | S |
| A14 | P2 | composer | Pusta powierzchnia, ikony bez etykiet, brak liczby znaków, Escape nie zamyka Options | Najważniejsza akcja jest nieczytelna | Auto-wysokość, tooltipy/aria, licznik x/limit, Escape | S |
| A15 | P2 | composer fullscreen | Tekst przyklejony do góry, brak max-width i wyraźnego X | Linie za długie, wyjście nieoczywiste | Kolumna 720 px, toolbar przy kolumnie, widoczny X | S |
| A16 | P2 | menu posta „…” | 8 pozycji nachodzi na composer/Post, brak grupowania | Ryzyko przypadkowego kliknięcia | Kolizje flip/shift, grupowanie akcji | S |
| A17 | P2 | prawy rail | Search udaje input, niespójny Trending, rail w widokach zadaniowych | Myląca affordancja, marnowanie szerokości | Prawdziwy input, jeden próg trendów, ukrywanie railu | S |
| A18 | P2 | /messages | Brak master–detail, akcje tylko hover, 5 filtrów przy 1 rozmowie | Komunikator nieużywalny bez myszy | Master–detail, akcje z klawiatury/dotyku | M |
| A19 | P2 | miniokno czatu | Akcje tekstowe zawsze widoczne, Feedback nachodzi na miniokno | Kolizje elementów pływających | Ikony z tooltipami, strefa wyłączona Feedback | S |
| A20 | P2 | /explore | Puste sekcje, duplikacja Trending, 11 kafelków bez priorytetu | Szum zamiast odkrywania | Ukrywać puste, jeden Trending, hierarchia | S |
| A21 | P2 | /search | Dwa systemy zakładek, „Search 2.0”, nagłówek pod sticky | Niespójność i jargon | Jeden system zakładek, nazwa produktowa, offset | S |
| A22 | P2 | /notifications | Ustawienia przed listą, dwa komunikaty pustki | Treść odsunięta, redundancja | Lista najpierw, jeden pusty stan | S |
| A23 | P3 | feed | Views 0 przy polubionym, cytat bez karty, brak końca feedu, Following = For you | Drobne niespójności zaufania | Licznik min. 1, karta cytatu, koniec feedu, wyjaśnienie pustej zakładki | S |
| A24 | P3 | paleta Ctrl+K | Duplikaty Actions, ucięta lista, brak Stories/Groups | Narzędzie produktywności niekompletne | Deduplikacja, przewijanie, komplet sekcji | S |
| A25 | P3 | skróty | g+m = Messages i Media jednocześnie | Niedeterministyczne zachowanie | Unikalne przypisania z jednego rejestru | S |
| A26 | P3 | mikrocopy/i18n | „Search 2.0”, „server mail”, surowe UA/IP, błędy PL, daty natywne PL przy UI EN | Wrażenie prototypu | Nazwy produktowe, Intl w języku UI, pluralizacja | S |
| A27 | P3 | dostępność | Słaby fokus, zagnieżdżone linki, złe etykiety, surowe ID, jasne disabled | WCAG 2.2 AA: 1.4.3, 2.4.7, 4.1.2 | Pierścień fokusu, jeden element interaktywny, etykiety, nazwy zamiast ID | M |
| A28 | P3 | /studio | Pusty wykres bez osi, zakres aktywności do wczoraj | Dane bez kontekstu | Osie/jednostki albo komunikat braku danych, zakres do dziś | S |
| A29 | P3 | profil, personalizacja | Białe paski, niespójny avatar, różne promienie/cienie, hex mieszany, „Show on map” domyślnie on | Drobne niespójności, decyzja prywatności za użytkownika | Jeden komponent avatara, tokeny, opt-in mapy | S |

Pozycje P4 (opcjonalne, poza tabelą ustaleń): tryb prosty dla nowych kont, wskaźnik kompletności profilu, rejestr sekcji generujący nawigację/paletę/skróty.

---

## 15. Plan wdrożenia poprawek

Fazy w kolejności zależności; żadna faza nie dokłada nowych modułów.

**Faza 0 — bezpieczeństwo i prawda o stanie (P0/P1).**
A01 (widok publiczny + test regresji), A05 (prefill), A06 (komunikat produktowy), A13 (jeden model stanu ustawień). Kryterium wyjścia: test prywatności zielony, ustawienia opisują rzeczywistość.

**Faza 1 — ścieżki podstawowe (P1).**
A02 (wątek wiadomości + E2E), A03 (wyszukiwanie + testy), A04 (szkice), A07 (mapowanie nawigacji). Kryterium: scenariusze E2E dla wiadomości, wyszukiwania i szkiców wykonane na żywej bazie.

**Faza 2 — weryfikacja i infrastruktura.**
Odblokowanie CI (billing), wykonanie 204 testów Playwright, `verify:all` z Dockerem, backup+restore, staging HTTPS, pomiar Lighthouse. Kryterium: zielone CI na masterze, raport E2E z artefaktami.

**Faza 3 — architektura informacji i gęstość (P2).**
A09 (grupowanie sekcji, flagi), A10 (lista najpierw), A12 (ustawienia z URL), A17–A22 (rail, messages master–detail, explore, search, notifications), A08 (skeletony przejść), A11 (picker). Kryterium: każda funkcja ma jeden punkt wejścia; formularze nie poprzedzają treści.

**Faza 4 — composer i post (P2).**
A14, A15, A16. Kryterium: composer zwarty z licznikiem, fullscreen z kolumną 720 px, menu bez kolizji.

**Faza 5 — dopracowanie (P3).**
A23–A29, tokeny promieni/cieni/z-index, audyt grep w CI, mikrocopy i pluralizacja, dostępność (fokus, etykiety, kontrast). Kryterium: brak arbitralnych wartości poza tokenami, fokus widoczny wszędzie.

**Faza 6 — responsywność i wydanie.**
Testy viewportów 3440×1440 … 320×568 i przeglądarek Chromium/Firefox/WebKit, testy z czytnikiem ekranu i zoomem 200%, beta invite-only z odznaczoną checklistą, komunikacja ograniczeń (brak E2EE, funkcje env). Kryterium: gotowość do testów zewnętrznych, nie od razu do wydania publicznego.

---

## 16. Zakres przeprowadzonych testów

**Środowisko:** `http://localhost:3001`, zalogowana sesja, viewport 1534×847, 14.12.2026 20:42–20:57 CET, tryb read-only (nic nie opublikowano, nie wysłano, nie usunięto, nie zapisano). Język EN, z testem PL i przywróceniem EN.

**Odwiedzone strony i elementy:**
- Home (feed, zakładki, composer, Options, fullscreen composera, menu posta „…”)
- Explore, Search (z zapytaniem), Notifications
- Messages (lista, próba otwarcia wątku, miniokno, „Open full conversation”)
- Bookmarks (kolekcje), Drafts
- Profile, „View as someone else”, followers/following
- Settings — wszystkie sekcje, w tym Edit profile, prywatność, personalizacja
- Friends, Live, Daily, Projects
- Common (wszystkie zakładki), Common Ground, Media, Personalize
- Events, Local, Spaces, Feeds, Boards, Studio, Time Capsule, Ask Me
- Post detail
- Dialogi Feedback i Shortcuts (Escape), menu „Więcej”, paleta Ctrl+K, skróty klawiaturowe, prawy rail (Search, Trending, rekomendacje)
- Nawigacja Wstecz przeglądarki, przełączenie języka PL i powrót do EN

**Przegląd kodu i dokumentacji:** definicje tras (publiczne, auth, zalogowane, admin 14 zakładek, serwerowe share/embed/sitemap/health), statystyki stylów (hex, promienie, cienie, typografia, aria, z-index), dokumentacja statusu implementacji, roadmapy, weryfikacji i gotowości beta.

**Wykonane ścieżki użytkownika (read-only):** przeglądanie feedu i posta, próba otwarcia rozmowy, wyszukiwanie frazy, przegląd szkiców, podgląd profilu jako inna osoba, przegląd ustawień, otwieranie dialogów i palety, nawigacja między sekcjami i Wstecz.

---

## 17. Elementy niezweryfikowane

Poniższych elementów nie sprawdzono; powody podano wprost, bez zastępowania ich przypuszczeniami:

- **Responsywność i wersja mobilna** — narzędzie audytu nie pozwalało zmienić viewportu; żaden rozmiar z listy 3440×1440 … 320×568 nie został przetestowany. Oceny responsywności i mobilnej celowo nie nadano.
- **Konsola przeglądarki i ruch sieciowy** — niedostępne; błędów konsoli, nieudanych żądań i duplikatów zapytań nie stwierdzono ani nie wykluczono.
- **Story viewer** — brak stories do otwarcia w sesji audytu.
- **Fullscreen wątku i grupy** — wątek wiadomości nie otwiera się (A02), a grup nie znaleziono w nawigacji; fullscreen composera sprawdzono, wątku/grupy nie.
- **Akcje zapisu** — publikacja posta, wysyłka wiadomości, usuwanie, zapis ustawień i profilu były wyłączone zakazem audytu read-only; ich działanie po zapisie (persystencja, odświeżenie danych) jest niezweryfikowane.
- **Ciemny motyw ręczny** — nie przełączano; sprawdzono jedynie niespójność auto-theme (A13).
- **Metryki wydajności** — Lighthouse/Web Vitals niezmierzone; ocena wydajności jest odczuwalna, nie pomiarowa.
- **Strony nieodwiedzone w przeglądarce:** landing `/`, `/changelog`, `/help`, ekrany auth (login/register/forgot/reset), `users/$id`, `users/by-username/$username`, `tags/$tag`, `onboarding`, `status`, panel admina (14 zakładek), share/embed. Ich istnienie potwierdzono w kodzie, wyglądu i działania nie oceniano.
- **Czytnik ekranu i zoom 200%** — nie testowano; ustalenia dostępności ograniczają się do obserwacji i kodu.
- **Przeglądarki Firefox/WebKit** — audyt wykonano w jednej przeglądarce; zgodność cross-browser niezweryfikowana.

---

*Raport sporządzono wyłącznie na podstawie obserwacji z audytu przeglądarkowego oraz przeglądu kodu i dokumentacji. Rekomendacje oznaczono jako rekomendacje; fakty jako fakty. Żadne ustalenie nie zostało wymyślone dla zwiększenia liczby pozycji.*

---

## Śledzenie implementacji — Faza 0+1 (2026-12-14)

Statusy: OPEN / IN PROGRESS / IMPLEMENTED / VERIFIED / PARTIALLY VERIFIED / BLOCKED. Weryfikacja przeglądarkowa na żywo nie była możliwa w środowisku implementacji (brak DB/Dockera/sesji), dlatego naprawy oznaczone są PARTIALLY VERIFIED (testy jednostkowe/integracyjne logiki + build), nie VERIFIED. CI GitHub Actions nadal zablokowane billingiem konta (failed payments / spending limit) — przyczyna po stronie konta właściciela, nie workflow; nie omijano limitów.

| ID | Status | Root cause | Rozwiązanie | Testy |
|---|---|---|---|---|
| A01 | PARTIALLY VERIFIED | Preview był lokalnym stanem wpływającym tylko na guestbook; strona renderowała owner DTO z prywatnymi detalami, Edit i Bookmarks. API innemu userowi e-maila nie wysyłało, ale preview nie był reprezentacją publiczną; dodatkowo profileMeta zwracał ukryty guestbook/token, followers bez bramki visibility | Serwerowy tryb previewAsOther (downgrade-only) w user.profile/followers, social.profileMeta/listHighlights; applyProfilePrivacy jako twarda bramka API; preview bez owner controls, brak flasha (skeleton) | API user-profile-privacy + account: owner/inny/preview/anonim; łącznie API 213/213 |
| A02 | PARTIALLY VERIFIED | messages.tsx był rodzicem-layoutem trasy wątku bez <Outlet/> — wątek matchował URL, ale nigdy się nie renderował | Rename na messages.index.tsx (rodzeństwo wątku), dwupanelowy desktop, błąd wiadomości+retry, skeleton, szkice kluczowane per rozmowa | messages-routing na prawdziwym drzewie tras (deep-link, klik, back/forward, izolacja szkiców); web 228/228 |
| A03 | PARTIALLY VERIFIED | Tylko content contains: brak diakrytyków, autor/link nieprzeszukiwane, #tag łapał prefiksy; searchAll ukrywał opublikowane zaplanowane i nie filtrował visibility; panel all nie renderował postów/ludzi; brak debounce | lib/search.ts: folding PL, tokeny AND, frazy, #tag cały, from:@user, autor+link+alt; filtry prywatności w DB; debounce, klucze per termin, sekcje w all | search.test.ts 9 + search-query 6; API 213/213 |
| A04 | PARTIALLY VERIFIED | Legacy: tekst i timestamp pod osobnymi kluczami, listowanie skanowało prefiks, więc :updated stawał się szkicem z ISO jako treścią; autosave przy montowaniu bumpował updatedAt | Jeden rekord JSON per konto+kontekst, upsert po stabilnym kluczu, brak pustych szkiców, legacy adoptowane/grupowane bez kasowania, daty lokalizowane, opcje/załączniki zapisywane | drafts.test.ts 10 |
| A05 | PARTIALLY VERIFIED | Formularz brał defaultValues z sesji i nigdy nie odświeżał; puste pola dodatkowe sesji = puste Username, zapis mógł wyczyścić | Źródło prawdy trpc.user.profile, prefill raz i nigdy na dirty, blokada do załadowania, walidacja aria, Cancel, inwalidacja po zapisie; podobne formularze naprawione | profile-form.test.ts |
| A06 | PARTIALLY VERIFIED | Tekst słownikowy zawierał nazwy env i ścieżkę operatorską; formularze renderowane bez konfiguracji | Lokalizowany stan niedostępności z retry i przejściem do wiadomości, bez formularzy; diagnostyka serwer/admin | check-i18n clean, build |
| A07 | PARTIALLY VERIFIED | Każda trasa ręcznie przekazywała activePage, wiele błędnie | Centralne lib/navigation.ts dla wszystkich tras, aktywność z pathname, aria-current, More rozszerzone, mobile More sheet | navigation.test.ts (wszystkie trasy) |
| A13 | PARTIALLY VERIFIED | Defaulty przed wczytaniem, supresja personalizacji po cichu blokowała zapisane wartości, shell stosował raz, mirrory bez zakresu konta | Brak toggle'ów przed wczytaniem, disabled zależnych, rollback przy błędzie zapisu, nota supresji + Save zdejmuje, timer auto-theme, jeden tor akcentu, syncAccountScope | quiet/preferences/passkey-state testy |

Ograniczenia pozostałe: preview postów onlyMe/friends w zakładkach (post.list bez trybu preview — nie wyciek, wierność podglądu); search/suggestions followerCount bez bramki visibility; search na ograniczonym oknie kandydatów (docelowo indeks/unaccent w DB); szkice legacy nieprzypisane do konta (nie kasowano); endpoint statusu Live zwraca flagi konfiguracji (niewyświetlane); nowe pozycje More poza enumem hiddenModules Personalize. Pozostałe ustalenia audytu (A08-A12, A14-A29) pozostają OPEN na kolejne fazy.

---

## Śledzenie implementacji — stabilizacja A08–A29 + C01–C15 (2026-12-14)

Dopisek do oryginalnego raportu (treść powyżej bez zmian). Baza: master
`7720889`, lokalnie HEAD `dec23ca`; pakiet stabilizacji to 107 zmienionych
plików w working tree, bez commita i bez pusha (decyzja właściciela).
Pełny raport: `FINAL_QA_REPORT.md`; postęp prac: `QA_PROGRESS.md`.

Statusy jak w fazie 0+1: naprawy są **PARTIALLY VERIFIED / UNIT VERIFIED**
(testy jednostkowe/integracyjne logiki + build), **nie** „browser verified” —
w środowisku implementacji nie było żywego renderu zalogowanej aplikacji,
Dockera/Postgresa/Redisa ani przeglądarek Playwright (chromium headless
shell 1255 zainstalowany, wymagany 1259; brak firefox/webkit). Baza
użytkownika celowo nieużyta. CI GitHub Actions nadal zablokowane billingiem
konta właściciela; limitów nie omijano. E2EE nadal brak (tylko plan
`docs/e2ee-plan.md`).

### A08–A29

| ID | Status | Rozwiązanie (skrót) |
|---|---|---|
| A08 | PARTIALLY VERIFIED | Skeleton przejść po 120 ms, tytuł natychmiast, koniec pełnoekranowego „checking session” |
| A09 | PARTIALLY VERIFIED | Explore grupuje Społeczność/Tworzenie/Na co dzień z opisami, jeden punkt wejścia; More w shellu nadal płaskie (ograniczenie) |
| A10 | PARTIALLY VERIFIED | Lista najpierw + create disclosure: Bookmarks, Events, Spaces, Boards, Feeds, Projects, Time Capsule, Notifications |
| A11 | PARTIALLY VERIFIED | Picker postów zamiast Post ID (też Boards) |
| A12 | PARTIALLY VERIFIED | Ustawienia: zakładka w URL `?section=`, sticky subnawigacja, panele zamontowane |
| A14 | PARTIALLY VERIFIED | Composer: auto-wysokość, licznik x/limit, etykiety, Options Escape + fokus |
| A15 | PARTIALLY VERIFIED | Fullscreen composera 720 px + X |
| A16 | PARTIALLY VERIFIED | Menu posta: grupowanie, separatory, obsługa kolizji |
| A17 | PARTIALLY VERIFIED | Rail: prawdziwy search input z sugestiami, wspólny próg trendów ≥2, rail ukryty w messages/settings |
| A18 | PARTIALLY VERIFIED | Messages: master–detail szerszy, akcje w menu „…”, filtry zwijane |
| A19 | PARTIALLY VERIFIED | Mini-chat: akcje hover/focus; Feedback odsuwa się od miniokna |
| A20 | PARTIALLY VERIFIED | Explore: posty najpierw, puste sekcje ukryte, koniec duplikacji trending xl |
| A21 | PARTIALLY VERIFIED | Search: jeden system zakładek, koniec „Search 2.0”, scroll-mt |
| A22 | PARTIALLY VERIFIED | Notifications: lista najpierw |
| A23 | PARTIALLY VERIFIED | Feed: views min. 1, liczniki compact, karta cytatu, koniec feedu, Following hint, optimistic rollback, guard szybkich klików |
| A24 | PARTIALLY VERIFIED | Paleta: pełny indeks 26 sekcji + Stories + Groups, deduplikacja, grupowanie, pusty stan |
| A25 | PARTIALLY VERIFIED | Rejestr skrótów: g+m tylko Messages, Media g+i, guard input/IME, walidacja konfliktów |
| A26 | PARTIALLY VERIFIED | Koniec jargonu 2.0/3.0/server mail w 6 językach, utility formatowania, macierz pluralizacji, granice czasu względnego, nazwy urządzeń zamiast UA/IP |
| A27 | PARTIALLY VERIFIED | Focus halo, kontrast disabled, reduced motion, link czasu posta, etykiety Journal |
| A28 | PARTIALLY VERIFIED | Wykres Studio: osie, zakres, empty state |
| A29 | PARTIALLY VERIFIED | „Show on map” opt-in off, puste karty ukryte, jeden awatar, hex kanoniczny |

A01–A07 i A13 pozostają PARTIALLY VERIFIED z fazy 0+1 (tabela wyżej);
regresje pokryte pełnymi zestawami testów końcowych.

Design system w tym pakiecie: tokeny statusów/elevated/text-muted/
border-strong/scrim, kontrast text-secondary `#5F6B7A` ≥ 4.87:1, skale
typografii/spacing/promieni/ikon/ruchu/breakpointów, nowe prymitywy
Select/Switch/Radio/Badge/Avatar/Tabs/Alert/IconButton (jeszcze
nieadoptowane przez strony), unifikacja istniejących, responsywność
globalna (overflow-x clip, dvh, safe-area, input 16 px mobile),
`docs/design-system.md` przepisany.

### C01–C15 (nowe defekty znalezione w stabilizacji, naprawione)

| ID | Status | Defekt → naprawa |
|---|---|---|
| C01 (P1) | PARTIALLY VERIFIED | Wyciek zaplanowanych postów przez powiadomienia → powiadomienia przy publikacji, idempotentne |
| C02 (P1) | PARTIALLY VERIFIED | Listy followers/following konta prywatnego czytelne → bramka prywatności |
| C03 | PARTIALLY VERIFIED | newSince liczył prywatnych autorów → filtr prywatności |
| C04 | PARTIALLY VERIFIED | Toggle race P2002/P2025 kończył się 500 → operacje idempotentne |
| C05 | PARTIALLY VERIFIED | Brak transakcji → transakcje edycja/pin/block/follow-accept |
| C06 | PARTIALLY VERIFIED | createCollection maskował błędy → błędy propagowane |
| C07 | PARTIALLY VERIFIED | viewCount kanału rósł przy pollingu 5 s → deduper z TTL |
| C08 | PARTIALLY VERIFIED | Feed nextCursor null przy pustej przefiltrowanej stronie → poprawny kursor |
| C09 | PARTIALLY VERIFIED | Niestabilna paginacja → tiebreaki (czat/likers/followers/editHistory/odpowiedzi cap 500) |
| C10 | PARTIALLY VERIFIED | authorStats: zła strefa czasowa → poprawna |
| C11 | PARTIALLY VERIFIED | likers.isFollowing i safety.state hardcoded false → prawdziwy stan |
| C12 | PARTIALLY VERIFIED | React Query retry 4xx + surowe angielskie toasty → brak retry 4xx, toasty lokalizowane |
| C13 | PARTIALLY VERIFIED | reconcileMessages: zły porządek → poprawny |
| C14 | PARTIALLY VERIFIED | Auth handler: stale content-length/host → odświeżane |
| C15 | PARTIALLY VERIFIED | SSE EventSource nigdy nie zamykany po ostatnim listenerze → grace close 5 s (integracja koordynatora) |

### Testy końcowe i ograniczenia

- Web vitest **388/388** (39 plików; baseline 336), API **236/236**
  (baseline 221), vite build OK, check-i18n clean.
- E2E **niewykonane**: Playwright `--list` 204 testy / 12 plików; wrapper
  exit 2 (`localhost:3001` ECONNREFUSED); chromium 1255 vs wymagany 1259;
  brak firefox/webkit, Dockera/Postgresa/Redisa. Komendy:
  `pnpm exec playwright install chromium firefox webkit`;
  `docker compose -f docker-compose.test.yml --profile app up -d --build`;
  `E2E_BASE_URL=http://localhost:3301 pnpm test:e2e`.
- Bundle: baseline dist 4 080 872 B / 122 assety / JS gzip 957 614 B →
  po stabilizacji 4 120 669 B / 124 assety / JS gzip 967 311 B (delta
  zawiera wszystkie zmiany UI).
- Otwarte: polling 5 s mimo SSE; zbędne zależności servera
  `@hono/trpc-server`/`zod` (pnpm + lockfile); autocomplete okno 300/500;
  enqueueJob dedupe po done/failed no-op; martwy sinceId; osierocone
  rekordy plain-id (propozycja joba raportującego); prymitywy nieadoptowane;
  More płaskie; search daty tylko wyniki dodatkowe; trending próg 2; brak
  żywego renderu/viewportów/przeglądarek; CI billing; brak E2EE; funkcje
  zależne od env.
