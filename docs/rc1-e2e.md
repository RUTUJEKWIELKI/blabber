# E2E RC1 — scenariusze A–H i audyt wizualny

Status: 🟡 **przygotowane, nieuruchomione na żywym środowisku.**
W środowisku wykonawczym nie było usług (Postgres/Redis/MinIO/LiveKit/
Mailpit) ani przeglądarek Playwright, więc scenariuszy nie wykonano.
Zweryfikowano wyłącznie statycznie (patrz „Weryfikacja statyczna”).

## Co jest w `e2e/`

| Plik | Zakres |
| --- | --- |
| `helpers.ts` | Współdzielone helpery: konta (rejestracja/logowanie, unikalne e-maile), język `en` przez `localStorage["incommon:language"]`, Mailpit API, zaproszenie/admin seed, posty, czat, TOTP (własna implementacja HMAC, bez zależności) |
| `playwright.config.ts` | Projekty `chromium` / `firefox` / `webkit` / `mobile` (Pixel 7); fake media dla chromium+mobile (`--use-fake-device-for-media-stream`, `--use-fake-ui-for-media-stream`, `--auto-select-desktop-capture-source`); permissions `camera/microphone/notifications`; artefakty przy błędzie: `trace: retain-on-failure`, `screenshot: only-on-failure`, `video: retain-on-failure` → `test-results/` |
| `scenario-a-invite-onboarding.spec.ts` | A: rejestracja przez zaproszenie, weryfikacja e-mail przez Mailpit, onboarding (4 kroki), profil, pierwszy post |
| `scenario-b-social.spec.ts` | B: 3 konta — follow publiczny, konto prywatne + akceptacja prośby, like, odpowiedź, cytat, powiadomienia |
| `scenario-c-chat.spec.ts` | C: DM, zdjęcie (upload), reakcja, odczyt („Seen”), edycja, usunięcie, reconnect offline/online bez duplikatu, blokada; C2: głosówka z fake mikrofonu (tylko chromium/mobile) |
| `scenario-d-group.spec.ts` | D: grupa, dodanie członka, zaproszenie kodem, rola admina, ogłoszenie, usunięcie członka |
| `scenario-e-calls-live.spec.ts` | E: połączenie wideo 1:1 między dwoma kontekstami, mute/kamera, udostępnianie ekranu, rozłączenie; E2: pokój LiveKit (skip bez `E2E_LIVEKIT`) |
| `scenario-f-moderation.spec.ts` | F: zgłoszenie → admin uphold `hide_post` → post ukryty → odwołanie autora (`post_removal`) → admin akceptuje → admin Unhide → post wraca |
| `scenario-g-account-security.spec.ts` | G1: reset hasła przez Mailpit; G2: 2FA TOTP + challenge przy logowaniu; G3: passkey przez wirtualny authenticator CDP (tylko projekt `chromium`); G4: urządzenia/revoke sesji, eksport danych (JSON), usunięcie konta (grace + anulowanie) |
| `scenario-h-offline-pwa.spec.ts` | H1: szkic composera po reloadzie; H2: wysyłka offline → „Not sent” → Retry po reconnect, dokładnie raz; H3: strona offline z SW (tylko build produkcyjny, inaczej skip z powodem); H4: prompt aktualizacji PWA na **mockowanym** `navigator.serviceWorker` |
| `visual-audit.spec.ts` | 9 stron × 5 rozdzielczości (360×800, 390×844, 768×1024, 1366×768, 1920×1080) × motyw jasny/ciemny × języki pl/en/de; screenshoty do `test-results/visual/<lang>-<theme>/`; asercja braku poziomego scrolla (`scrollWidth <= clientWidth + 1`); tylko projekt `chromium` |
| `tsconfig.json` | Typy e2e (`tsc --noEmit -p e2e/tsconfig.json`) |

Wcześniejsze specy (`auth-post`, `chat-two-accounts`, `upload-offline`)
zostają; korzystają z tych samych helperów (`register`/`uniqueUser`).

Selektory: role/label/tekst angielskiego i18n (`apps/web/src/lib/i18n/en.ts`),
ustawianego przed startem aplikacji przez init-script
(`incommon:language=en`, motyw `vite-ui-theme`, tour bety odrzucony przez
`incommon:beta7-tour`). Brak `data-testid` w aplikacji — wiadomości czatu
lokalizowane są po dokładnym tekście bąbelka i najbliższym przodku z akcjami
React/Reply/More options (najbardziej kruchy selektor, patrz ograniczenia).

## Uruchomienie lokalnie

Wymagane usługi: Postgres + Redis + MinIO (uploady C/C2, zdjęcie w C),
opcjonalnie LiveKit + coturn (E2), Mailpit (A, G1). Migracje zastosowane,
w tym beta/passkeys.

```bash
cp .env.example .env   # sekrety dev; patrz docs/verification.md
docker compose up -d postgres redis minio livekit coturn
pnpm install
pnpm run db:generate && pnpm run db:migrate

# Mailpit (nie ma go w compose) + SMTP serwera skierowane na niego:
docker run -d --name mailpit -p 8025:8025 -p 1025:1025 axllent/mailpit
# w env serwera: SMTP_HOST=localhost SMTP_PORT=1025 SMTP_FROM=incommon <no-reply@example.test>

# serwer + web (build produkcyjny, żeby działał service worker — H3):
pnpm --filter server dev        # :3000
pnpm --filter web build && pnpm --filter web preview   # :3001

pnpm exec playwright install chromium firefox webkit
pnpm test:e2e
# pojedynczy scenariusz / projekt:
pnpm exec playwright test --config e2e/playwright.config.ts e2e/scenario-b-social.spec.ts --project=chromium
pnpm exec playwright test --config e2e/playwright.config.ts e2e/visual-audit.spec.ts --project=chromium
```

### Zmienne środowiskowe testów

| Zmienna | Do czego |
| --- | --- |
| `E2E_BASE_URL` | Adres weba (domyślnie `http://localhost:3001`) |
| `MAILPIT_URL` | A, G1 — np. `http://localhost:8025`; bez niej testy skipują z powodem |
| `E2E_INVITE_CODE` | A — kod `BETA-XXXXX-XXXXX` z wolnym użyciem; alternatywnie kod tworzy admin (niżej) |
| `E2E_ADMIN_EMAIL`, `E2E_ADMIN_PASSWORD` | A (tworzenie kodu), F — konto admina; e-mail musi być w `ADMIN_EMAILS` serwera. Helper loguje się, a przy pierwszym uruchomieniu rejestruje (przed włączeniem `BETA_INVITE_ONLY` albo z wieloużytkowym `E2E_INVITE_CODE`) |
| `E2E_LIVEKIT=1` | E2 — ustawiaj tylko, gdy serwer ma `LIVEKIT_URL`/`LIVEKIT_API_KEY`/`LIVEKIT_API_SECRET`; inaczej skip z powodem |

Skip występuje wyłącznie z konkretnym powodem env/projektu (brak Mailpita,
brak seeda admina/kodu, brak LiveKit, fake media poza Chromium, passkey
poza projektem `chromium`, brak SW w buildzie dev).

## Weryfikacja statyczna (wykonana)

- `tsc --noEmit -p e2e/tsconfig.json` (TypeScript z repo) — **0 błędów**,
  obejmuje stare i nowe specy.
- `playwright test --config e2e/playwright.config.ts --list` — wykrywa
  **204 testy w 12 plikach** (audyt wizualny liczy się ×4 projekty, realnie
  działa tylko na `chromium`), config i specy ładują się bez błędów.
- TOTP z helpera sprawdzony na wektorze RFC 6238 (SHA-1, t=59 s →
  `287082`) — zgodny.
- **Nie uruchomiono żadnego scenariusza** — brak usług i przeglądarek.

## Ograniczenia i ryzykowne selektory

- **Wiadomości czatu** nie mają roli/testid: `messageRow()` idzie po
  dokładnym tekście `<p>` i najbliższym przodku z przyciskiem „React”.
  Zmiana struktury DOM wątku może to zepsuć; docelowo warto dodać
  `data-testid="message"` w `message-thread.tsx` (poza zakresem tego zadania).
- **Wiersz zaproszenia w adminie** (A, tworzenie kodu): kod parsowany
  regexem z wiersza zawierającego unikalną etykietę — struktura listy
  zakładki Beta nie była weryfikowana na żywo.
- **Udostępnianie ekranu** (E) zakłada, że headless Chromium z
  `--auto-select-desktop-capture-source` nie pokaże pickera; jeśli pokaże,
  asercja „Stop sharing” będzie sygnałem błędu.
- **Akceptacja odwołania nie przywraca posta** (sprawdzone w
  `packages/api/src/routers/admin.ts`: `reviewAppeal` zdejmuje tylko
  zawieszenie). F robi więc osobny krok Unhide w zakładce Posts — to
  zachowanie produktu, nie obejście w teście.
- **Usunięcie konta** (G4) kończy się na grace period + anulowaniu;
  trwałe usunięcie po 30 dniach robi worker i nie da się go zaobserwować
  w E2E.
- **Prompt PWA** (H4) jest na mockowanym SW — prawdziwy przepływ wymaga
  dwóch kolejnych deployów; mock pokrywa UI promptu i akcję „Later”.
- **Rejestracja** zakłada `requireEmailVerification: false` (jak w
  `packages/auth`): konto działa od razu, weryfikacja e-mail to osobny
  krok w ustawieniach (A).
- Scenariusze tworzą prawdziwe konta/posty/wiadomości na docelowej bazie —
  uruchamiać wyłącznie na środowisku testowym, nie produkcyjnym.
