# QA Progress — stabilizacja incommon (2026-12-14)

Dokument roboczy śledzenia prac stabilizacyjnych po audycie (`AUDIT.md`, ustalenia A01–A29).
Pełny raport końcowy: `FINAL_QA_REPORT.md`.

## Stan wyjściowy

- Baza: master `7720889` (bug hunt: overlaye, share popover, formatowanie, spoilery);
  lokalnie HEAD `dec23ca`.
- Zakres tej stabilizacji: 107 zmienionych plików w working tree, **bez commita i bez pusha**
  (decyzja właściciela; commit/push tylko po jego wyraźnej zgodzie na ten pakiet).
- Zasady: żadnych atrap ani martwych przycisków, każda funkcja z działającym backendem,
  zero hardcoded tekstów UI w 6 językach (pl/en/de/es/fr/uk), bezpieczne migracje,
  brak operacji destrukcyjnych i wdrożeń produkcyjnych, statusy raportowane z dowodem
  i ograniczeniami. Sam build/testy nie oznaczają weryfikacji w przeglądarce.
- E2EE: nadal brak (tylko plan `docs/e2ee-plan.md`); nie deklarować E2EE.

## Fazy

| Faza | Zakres | Status |
|---|---|---|
| 0+1 (wcześniej) | A01–A07, A13 — prywatność, wiadomości, search, szkice, profil, nawigacja, ustawienia | PARTIALLY VERIFIED, wypchnięte wcześniej (`a732180`) |
| Bug hunt (wcześniej) | Overlaye, share popover, formatowanie **bold**/spoiler, toolbar | Wypchnięte jako `7720889` (lokalnie `dec23ca`); niezweryfikowane żywym renderem |
| 2 | A08–A12 — przejścia, architektura informacji, listy najpierw, picker postów, ustawienia w URL | PARTIALLY VERIFIED / UNIT VERIFIED |
| 3 | A14–A22 — composer, fullscreen, menu posta, rail, master–detail, mini-chat, Explore, Search, Notifications | PARTIALLY VERIFIED / UNIT VERIFIED |
| 4 | A23–A29 — feed, paleta, skróty, mikrocopy/i18n, dostępność, wykresy, drobiazgi wizualne | PARTIALLY VERIFIED / UNIT VERIFIED |
| 5 | Design system: tokeny, skale, nowe prymitywy, unifikacja, responsywność globalna, `docs/design-system.md` | PARTIALLY VERIFIED (prymitywy jeszcze nieadoptowane przez strony) |
| 6 | Nowe defekty C01–C15 znalezione w trakcie stabilizacji (backend, race'y, paginacja, SSE) | PARTIALLY VERIFIED / UNIT VERIFIED |
| 7 | Testy końcowe + dokumentacja (ten plik, `FINAL_QA_REPORT.md`, dopisek w `AUDIT.md`) | Wykonane; E2E niewykonane (blokery poniżej) |

Żadna pozycja A08–A29 ani C01–C15 nie ma statusu „browser verified” — w środowisku
implementacji nie było żywego renderu zalogowanej aplikacji.

## Wykonane

### A08–A29 (skrót; szczegóły w `FINAL_QA_REPORT.md`)

- **A08** Skeleton przejść po 120 ms, tytuł strony natychmiast, koniec pełnoekranowego
  „checking session”.
- **A09** Explore grupuje sekcje: Społeczność / Tworzenie / Na co dzień, z opisami,
  jeden punkt wejścia na funkcję. Ograniczenie: menu More w shellu nadal płaskie.
- **A10** Lista najpierw + formularz tworzenia jako disclosure w: Bookmarks, Events,
  Spaces, Boards, Feeds, Projects, Time Capsule, Notifications.
- **A11** Picker postów zamiast ręcznego Post ID (też Boards).
- **A12** Ustawienia: zakładka w URL (`?section=`), sticky subnawigacja, panele
  pozostają zamontowane.
- **A14** Composer: auto-wysokość, licznik znaków x/limit, etykiety ikon,
  Options zamykane Escape z powrotem fokusu.
- **A15** Fullscreen composera: kolumna 720 px + wyraźny X.
- **A16** Menu posta: grupowanie akcji, separatory, obsługa kolizji (flip/shift).
- **A17** Prawy rail: prawdziwy input wyszukiwania z sugestiami, wspólny próg
  trendów ≥2, rail ukryty w Messages i Settings.
- **A18** Messages: szerszy układ master–detail, akcje w menu „…”, zwijane filtry.
- **A19** Mini-chat: akcje na hover/focus; przycisk Feedback odsuwa się od miniokna.
- **A20** Explore: posty najpierw, puste sekcje ukryte, koniec duplikacji trending
  na xl.
- **A21** Search: jeden system zakładek, koniec nazwy „Search 2.0”, `scroll-mt`
  pod sticky nagłówkiem.
- **A22** Notifications: lista najpierw, ustawienia po liście.
- **A23** Feed: views min. 1, liczniki compact, karta cytatu, komunikat końca
  feedu, podpowiedź dla pustego Following, optimistic update z rollbackiem,
  guard szybkich klików.
- **A24** Paleta poleceń: pełny indeks 26 sekcji + Stories + Groups, deduplikacja,
  grupowanie wyników, pusty stan.
- **A25** Rejestr skrótów klawiaturowych: `g+m` tylko Messages, Media `g+i`,
  guard dla inputów/IME, walidacja konfliktów.
- **A26** Mikrocopy/i18n: koniec jargonu „2.0/3.0/server mail” w 6 językach,
  utility formatowania, macierz pluralizacji, granice czasu względnego, nazwy
  urządzeń zamiast surowych UA/IP.
- **A27** Dostępność: halo fokusu, kontrast stanów disabled, `prefers-reduced-motion`,
  czas posta jako link, etykiety w Journal.
- **A28** Wykres Studio: osie, zakres, pusty stan.
- **A29** „Show on map” opt-in (domyślnie off), puste karty ukryte, jeden komponent
  avatara, kanoniczny zapis hex.
- **A01–A07, A13** naprawione wcześniej; regresje pokryte pełnymi zestawami testów
  końcowych (web 388/388, API 236/236).

### Design system

- Tokeny: statusów, elevated, text-muted, border-strong, scrim; kontrast
  text-secondary `#5F6B7A` ≥ 4.87:1.
- Skale: typografii, spacing, promieni, ikon, ruchu, breakpointów.
- Nowe prymitywy: Select, Switch, Radio, Badge, Avatar, Tabs, Alert, IconButton
  (**jeszcze nieadoptowane przez strony** — osobny krok).
- Unifikacja istniejących komponentów; responsywność globalna: `overflow-x: clip`,
  `dvh`, safe-area, input 16 px na mobile.
- `docs/design-system.md` przepisany.

### Nowe defekty C01–C15 (naprawione)

- **C01 (P1)** Wyciek zaplanowanych postów przez powiadomienia → powiadomienia
  dopiero przy publikacji, idempotentne.
- **C02 (P1)** Listy followers/following konta prywatnego czytelne dla obcych →
  bramka prywatności.
- **C03** `newSince` liczył prywatnych autorów.
- **C04** Race przy toggle'ach: P2002/P2025 kończyły się 500 → operacje idempotentne.
- **C05** Transakcje: edycja posta, pin, block, follow-accept.
- **C06** `createCollection` maskował błędy.
- **C07** `viewCount` kanału rósł przy pollingu co 5 s → deduper z TTL.
- **C08** Feed: `nextCursor` null przy pustej przefiltrowanej stronie.
- **C09** Niestabilna paginacja → tiebreaki (czat, likers, followers, editHistory,
  odpowiedzi z capem 500).
- **C10** `authorStats`: strefa czasowa.
- **C11** `likers.isFollowing` i `safety.state` hardcoded `false`.
- **C12** React Query ponawiał błędy 4xx, a toasty były surowymi angielskimi
  komunikatami → brak retry na 4xx, komunikaty lokalizowane.
- **C13** `reconcileMessages`: kolejność wiadomości.
- **C14** Auth handler: przestarzałe `content-length`/`host`.
- **C15** SSE: EventSource nigdy nie zamykany po ostatnim listenerze → zamykanie
  z grace 5 s (integracja koordynatora).

### Testy końcowe (dowód)

| Zestaw | Wynik | Baseline |
|---|---|---|
| Web vitest | **388/388** (39 plików) | 336 |
| API | **236/236** | 221 |
| Vite build | OK | — |
| check-i18n | clean (0 hardcoded poza allowlistą) | — |
| E2E (Playwright) | **niewykonane** | 204 testy / 12 plików wg `playwright --list` |

Bundle (dist): baseline 4 080 872 B / 122 assety / JS gzip 957 614 B →
po stabilizacji 4 120 669 B / 124 assety / JS gzip 967 311 B.
Delta (+39 797 B, JS gzip +9 697 B) zawiera wszystkie zmiany UI tej stabilizacji;
nie jest to pomiar wydajności runtime (Lighthouse/Web Vitals nadal niezmierzone).

## Pending / otwarte

- **E2E niewykonane.** Wrapper kończy się exit 2 (`localhost:3001` ECONNREFUSED —
  brak działającej aplikacji testowej); zainstalowany chromium headless shell 1255,
  wymagany 1259; brak firefox/webkit; brak Dockera/Postgresa/Redisa w środowisku;
  baza użytkownika celowo nieużyta.
- Polling co 5 s działa nadal mimo SSE (do usunięcia po weryfikacji SSE na żywo).
- Zbędne zależności servera `@hono/trpc-server` i `zod` — usunięcie wymaga pnpm
  i aktualizacji lockfile'a.
- Autocomplete działa na ograniczonym oknie kandydatów (300/500); docelowo indeks
  w DB.
- `enqueueJob`: dedupe po `done`/`failed` jest no-opem (ponowne zadanie o tym samym
  kluczu nie wykona się).
- Martwy parametr `sinceId`.
- Osierocone rekordy plain-id (bez FK) — propozycja: job raportujący osierocone
  rekordy zamiast cichego czyszczenia.
- Nowe prymitywy design systemu nieadoptowane przez strony.
- Menu More w shellu nadal płaskie (A09 częściowo).
- Search: daty tylko w wynikach dodatkowych.
- Trending: próg ≥2 (świadoma decyzja; przy małej aktywności sekcja może być pusta).
- Brak żywego renderu, testów viewportów i przeglądarek (Firefox/WebKit).
- CI GitHub Actions zablokowane billingiem konta właściciela; limitów nie omijano.
- Brak E2EE (tylko plan).
- Funkcje zależne od env (m.in. upload S3 nietestowany na prawdziwym buckecie,
  wymaga env S3 i CORS bucketa — `docs/uploads.md`).

## Blokery

1. **Środowisko bez Dockera/Postgresa/Redisa** — brak żywego backendu, E2E,
   weryfikacji migracji na żywej bazie i renderu zalogowanej aplikacji.
2. **Przeglądarki Playwright** — chromium 1255 vs wymagany 1259, brak firefox/webkit.
3. **CI billing** — GitHub Actions nie startuje; do sprawdzenia przez właściciela
   (Billing & plans) i re-run.
4. **Brak zgody na commit/push tego pakietu** — 107 plików czeka w working tree.

## Następne kroki (kolejność)

1. Właściciel: przegląd working tree, decyzja o commicie/pushu pakietu stabilizacji.
2. Po pullu: restart aplikacji i ręczna checklista klików z `FINAL_QA_REPORT.md`
   (share na pierwszym/ostatnim poście, dark, fullscreen, **bold**, ||spoiler||,
   ścieżki A01–A29 i C01–C15) w zalogowanej sesji.
3. E2E na środowisku z Dockerem:
   `pnpm exec playwright install chromium firefox webkit`,
   `docker compose -f docker-compose.test.yml --profile app up -d --build`,
   `E2E_BASE_URL=http://localhost:3301 pnpm test:e2e`.
4. Właściciel: naprawa billingu CI i re-run workflow.
5. Dopiero po weryfikacji na żywo: usunięcie pollingu 5 s, adopcja prymitywów
   design systemu przez strony, grupowanie menu More, porządki w zależnościach
   servera (pnpm + lockfile), job raportujący osierocone rekordy.
6. Osobne projekty, nie w ramach stabilizacji: E2EE, backup+restore, staging HTTPS,
   pomiar Lighthouse.
