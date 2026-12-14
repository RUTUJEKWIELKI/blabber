# Plan E2EE (szyfrowanie end-to-end)

Status: 🔵 **plan, zero implementacji** (2026-12-15, Etap 2).
Dziś wiadomości, czaty i media **nie są** szyfrowane end-to-end:
serwer widzi treść (transport jest chroniony TLS, dane w bazie i
bucketcie są czytelne dla operatora). Interfejs nie pokazuje kłódek
ani nie sugeruje E2EE i tak ma zostać do czasu spełnienia kryteriów
z końca tego dokumentu.

## Model zagrożeń i zakres

E2EE ma chronić treść przed: operatorem serwera (w tym przejęciem
bazy/bucketa), pasywną obserwacją infrastruktury oraz wymuszeniem
ujawnienia danych z serwera. **Nie** chroni przed: przejętym
urządzeniem odbiorcy, złośliwym klientem, ani nie ukrywa metadanych
(kto z kim, kiedy, rozmiary wiadomości, przynależność do grup) —
metadane trzeba minimalizować osobno i uczciwie opisywać.

Zakres docelowy, w kolejności:

1. Wiadomości DM 1:1 (tekst + załączniki).
2. Rozmowy grupowe (małe grupy czatu).
3. Media rozmów LiveKit (audio/wideo/ekran) — osobny mechanizm
   (szyfrowanie ramek), niezależny od protokołu wiadomości.
4. Poza zakresem na start: kanały publiczne, pokoje na żywo,
   transmisje, posty (treść z definicji publiczna/półpubliczna),
   wyszukiwanie po treści po stronie serwera (przy E2EE tylko lokalne).

## Wybór protokołu: Signal Double Ratchet vs MLS

| Kryterium | Signal (X3DH + Double Ratchet, sender keys dla grup) | MLS (RFC 9420) |
|---|---|---|
| DM 1:1 | Dojrzały standard, forward secrecy + post-compromise security per wiadomość | Działa, ale cięższy (grupa 2-osobowa) |
| Grupy | Sender keys: prostsze, słabsze gwarancje przy zmianie składu, brak pełnego PCS dla grupy | Zaprojektowany do grup: efektywne rekey przy join/leave, PCS, skalowanie do dużych grup |
| Multi-device | Sesje per urządzenie (fan-out), znane wzorce (Signal/WhatsApp) | Liście drzewa per urządzenie; naturalne, ale mniej gotowych wzorców UX |
| Biblioteki | `libsignal` (oficjalna, Rust + bindingi; licencja AGPL — wymaga analizy prawnej dla tego projektu), `vodozemac` (Olm/Megolm z Matrixa, Apache-2.0) | OpenMLS (Rust, MIT/Apache; WASM), `mls-rs` (AWS, Apache-2.0), implementacje TS mniej dojrzałe |
| Dojrzałość w przeglądarce | libsignal ma build WASM/JS używany produkcyjnie; vodozemac ma WASM | OpenMLS przez WASM — działa, ale ekosystem web jest młodszy, audyty węższe |
| Interoperacyjność | Brak (protokół de facto, nie RFC) | Standard IETF, przyszła interoperacyjność |

**Rekomendacja robocza** (do potwierdzenia prototypem i przeglądem
licencji):

- DM: Double Ratchet przez **vodozemac** (Olm) albo libsignal, jeśli
  licencja AGPL będzie akceptowalna. Decyzja licencyjna jest
  blokująca i zapada przed kodem.
- Grupy: **MLS (OpenMLS przez WASM)** od razu, zamiast sender keys —
  unikamy migracji protokołu grupowego w przyszłości; koszt to
  młodszy ekosystem i konieczność własnego testowania.
- Alternatywa jednolita: MLS także dla DM (jedna biblioteka, jeden
  model kluczy). Rozważyć w prototypie, jeśli OpenMLS WASM okaże się
  stabilny w docelowych przeglądarkach; ceną jest brak dojrzałych
  wzorców UX dla DM (np. historia po dodaniu urządzenia).
- Media LiveKit: wbudowane E2EE livekit-client (insertable streams /
  frame cryptor) z kluczem pokoju dystrybuowanym kanałem E2EE
  wiadomości. Uwaga: SFU nadal widzi metadane i nie może wtedy robić
  nagrywania/transkrypcji serwerowej; wsparcie przeglądarek
  (Safari) trzeba zweryfikować.

## Zarządzanie kluczami urządzeń

- Każde urządzenie (przeglądarka/instalacja) generuje lokalnie:
  klucz tożsamości (identity key), signed prekey i pulę one-time
  prekeyów (Signal) albo key packages (MLS). Klucze prywatne nigdy
  nie opuszczają urządzenia w formie jawnej; w przeglądarce trzymane
  w IndexedDB z `CryptoKey` non-extractable tam, gdzie protokół na
  to pozwala (biblioteki WASM mogą wymagać własnych magazynów —
  ocenić ryzyko XSS: E2EE w webie jest tak silne, jak integralność
  dostarczonego JS; rozważyć CSP, SRI i podpisy buildów).
- Serwer prowadzi **katalog kluczy publicznych** (prekeys/key
  packages) z rotacją i uzupełnianiem puli; serwer może podstawić
  fałszywy klucz (MITM), dlatego potrzebna jest weryfikacja
  tożsamości (niżej) i/lub key transparency.
- Utrata urządzenia = utrata historii lokalnej, chyba że użytkownik
  włączy **szyfrowany backup** (klucz backupu z hasła/PIN-u,
  Argon2id, serwer trzyma tylko ciphertext). Backup jest opt-in i
  osobną decyzją produktową, bo zmienia model zagrożeń.
- Rotacja: signed prekey okresowo, one-time prekeys jednorazowo,
  MLS epoch przy każdej zmianie składu grupy; kompromitacja
  urządzenia wymaga revoke i rekey wszystkich grup.

## Weryfikacja tożsamości

- Safety numbers / kod QR z odcisków kluczy tożsamości obu stron
  (DM) i listy urządzeń; UI pokazuje stan „zweryfikowano” per
  kontakt/urządzenie i ostrzega przy zmianie klucza (TOFU z jawnym
  alarmem, nie cicha akceptacja).
- Dla grup MLS: weryfikacja credentiali członków i sygnalizacja
  dołączenia nowego urządzenia.
- Długoterminowo: key transparency log (append-only, audytowalny),
  żeby podstawienie klucza przez serwer było wykrywalne bez ręcznej
  weryfikacji przez każdego użytkownika.

## Multi-device

- Każde urządzenie ma własne klucze i jest osobnym odbiorcą
  (fan-out dla DM, osobny liść MLS dla grup); dodanie urządzenia
  wymaga zatwierdzenia przez istniejące urządzenie (QR/kod) albo
  odzyskania z szyfrowanego backupu.
- Nowe urządzenie nie dostaje historii sprzed dołączenia (DM:
  brak kluczy sesji; MLS: brak wcześniejszych epoch) — UX musi to
  mówić wprost, a synchronizacja historii między własnymi
  urządzeniami (jeśli w ogóle) idzie osobnym szyfrowanym kanałem.
- Lista urządzeń i revoke w ustawieniach konta; revoke wymusza
  rekey grup i rotację prekeyów.

## Migracja danych i współistnienie

- E2EE włączane **per rozmowa** (nowe rozmowy DM domyślnie, istniejące
  po zgodzie obu stron); historia sprzed włączenia zostaje na
  serwerze w formie jawnej i jest oznaczona w UI jako
  niezaszyfrowana — nie udajemy, że migracja wstecznie ją chroni.
- Serwer po włączeniu E2EE przechowuje wyłącznie ciphertext +
  metadane routingu; załączniki szyfrowane kluczem losowym per plik,
  klucz w zaszyfrowanej wiadomości, blob w buckecie bez publicznego
  odczytu dla tych obiektów (osobny prefiks/polityka niż `uploads/*`).
- Funkcje serwerowe zależne od treści (wyszukiwanie, podglądy
  linków, moderacja, powiadomienia push z treścią) dla rozmów E2EE
  działają tylko lokalnie albo w formie zredukowanej (push bez
  treści); trzeba to zaplanować przed włączeniem, nie po.
- Klient bez obsługi E2EE (starsza wersja) nie może wysłać jawnej
  wiadomości do rozmowy E2EE — blokada z komunikatem, zero cichego
  fallbacku do plaintextu.

## Etapy wdrożenia (proponowane)

1. Decyzja licencyjna + prototyp biblioteki w przeglądarce
   (DM między dwiema przeglądarkami, pomiar rozmiaru WASM i czasu).
2. Katalog kluczy na serwerze + rejestracja urządzeń + safety
   numbers, bez zmiany wysyłki (shadow mode).
3. DM E2EE opt-in dla nowych rozmów; załączniki; push bez treści.
4. Multi-device (dodawanie/revoke) + szyfrowany backup opt-in.
5. Grupy MLS; media LiveKit E2EE z dystrybucją klucza przez czat.
6. Key transparency; audyt zewnętrzny; dopiero potem komunikacja
   marketingowa.

## Kryteria deklaracji „E2EE” w produkcie

Wolno nazwać funkcję E2EE dopiero, gdy **wszystkie** punkty są
spełnione dla danego zakresu (np. osobno DM, osobno grupy):

- [ ] Treść i załączniki opuszczają urządzenie wyłącznie jako
      ciphertext; serwer nie ma kluczy ani ścieżki ich odzyskania
      (poza jawnym, opt-in backupem użytkownika).
- [ ] Brak cichego fallbacku do plaintextu przy błędach, starych
      klientach i nowych urządzeniach.
- [ ] Weryfikacja tożsamości dostępna w UI, zmiana klucza alarmuje.
- [ ] Forward secrecy i post-compromise security zgodne z protokołem
      (testy interoperacyjności/znane wektory biblioteki).
- [ ] Metadane opisane uczciwie w polityce prywatności i UI
      (co serwer nadal widzi).
- [ ] Przegląd bezpieczeństwa (wewnętrzny + zewnętrzny audyt przed
      szerokim włączeniem) i plan reagowania na kompromitację kluczy.
- [ ] Dokumentacja dla użytkownika: co E2EE chroni, czego nie,
      co się stanie po utracie urządzenia.
