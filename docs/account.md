# Konto i bezpieczeństwo (Etap 5)

Stan na 2026-12-15. Migracja `20261215060000_account` **nie jest zastosowana
na żadnej żywej bazie** — przed deployem `db:generate` + `migrate deploy`
(albo `db:push`). Do tego czasu router `account` zgłasza
`migrationPending: true`, a włączenie 2FA kończy się błędem adaptera;
logowanie e-mail/hasło działa jak wcześniej.

## Co jest czym

| Funkcja | Status | Uwagi |
|---|---|---|
| Weryfikacja e-mail | ✅ kod, 🔵 wysyłka bez SMTP | `sendOnSignUp`, baner + resend w ustawieniach |
| Reset hasła | ✅ kod, 🔵 wysyłka bez SMTP | `/forgot-password`, `/reset-password?token=`, reset odwołuje inne sesje |
| Wymagana weryfikacja przy logowaniu | świadomie wyłączona | istniejące konta nie mają zweryfikowanego e-maila; włączenie = decyzja produktowa |
| OAuth Google/GitHub/Apple | 🔵 bez kluczy | przyciski tylko dla skonfigurowanych providerów (`account.providers`) |
| 2FA TOTP + kody odzyskiwania | ✅ plugin better-auth | QR, kody pokazywane raz, sekret szyfrowany przez plugin, kody hashowane |
| Passkeys | 🔴 niedostępne | brak w core better-auth 1.7.30; wymaga osobnego pakietu `@better-auth/passkey` (niezainstalowany) + konfiguracji RP ID/domeny |
| Urządzenia/sesje | ✅ | lista bez tokenów, revoke pojedynczej sesji |
| Powiadomienia o nowych logowaniach | ✅ in-app, 🔵 e-mail bez SMTP | `LoginEvent`, wykrywanie nowego urządzenia (platforma/przeglądarka + IP), alert w ustawieniach |
| Multi-account | ✅ | plugin `multiSession` (max 5), przełączanie bez hasła; lokalna lista kont bez haseł |
| Dezaktywacja | ✅ | profil ukryty (profil + embedy), wylogowanie wszędzie, logowanie reaktywuje |
| Usuwanie konta | ✅ | grace 30 dni, anulowanie, job `account-delete` + sweep workera co godzinę |
| Centrum prywatności | ✅ | widoczność pól per pole, konto prywatne, kto może pisać/dzwonić, potwierdzenia odczytu, status aktywności |
| Eksport danych | ✅ | JSON + `mediaManifest` (URL-e wszystkich plików: posty, wiadomości, relacje, awatar, banner) |

## better-auth 1.7.30 — co faktycznie jest w paczce

Sprawdzone w `node_modules`: pluginy `two-factor` i `multi-session` są w
core (`better-auth/plugins`), social providery (google/github/apple) są w
core, weryfikacja e-mail i reset hasła to opcje core. **Passkey nie ma w
core** — to osobny pakiet `@better-auth/passkey`, którego nie ma w
zależnościach ani w lockfile; nie instalowałem go w trakcie równoległych
prac (konflikt lockfile), więc passkeys są udokumentowanym brakiem, a UI
mówi o tym wprost zamiast pokazywać martwy przycisk.

Własnego TOTP nie pisałem — plugin robi to standardowo i lepiej
(rate-limit prób, `lockedUntil`, hashowane backup codes).

## Konfiguracja (env)

Wszystkie opcjonalne, czytane z `process.env` w `apps/server/src/services.ts`
(jak S3/TURN), opisane też w `.env.example` i `apps/server/.env.schema`:

- OAuth: `GOOGLE_CLIENT_ID/SECRET`, `GITHUB_CLIENT_ID/SECRET`,
  `APPLE_CLIENT_ID/SECRET`. Provider włączany tylko przy obu wartościach.
  Callback: `<BETTER_AUTH_URL>/api/auth/callback/<provider>`.
  Apple: `APPLE_CLIENT_SECRET` to wygenerowany JWT klienta (wymaga konta
  Apple Developer) — sam kod tego nie wygeneruje.
- SMTP: `SMTP_HOST`, `SMTP_PORT` (domyślnie 587), `SMTP_USER`, `SMTP_PASS`,
  `SMTP_FROM`, `SMTP_SECURE` (`true` = implicit TLS, wymuszane na porcie
  465; w przeciwnym razie STARTTLS, gdy serwer go ogłasza). Klient SMTP jest
  własny i minimalny (`packages/auth/src/mailer.ts`, bez zależności):
  AUTH LOGIN, tekst plain, dot-stuffing, timeout 15 s. Bez
  `SMTP_HOST`+`SMTP_FROM` mail **nie jest wysyłany** — link trafia do logu
  serwera (`[auth-mail] ...`), a UI pokazuje, że poczta nie jest
  skonfigurowana. Nigdy nie raportujemy wysyłki, która nie nastąpiła.
- Treść maili jest po angielsku (pakiet auth nie ma i18n) — znane
  ograniczenie.

## Model danych

`packages/db/prisma/schema/account.prisma` + migracja
`20261215060000_account`:

- `two_factor` + `user.twoFactorEnabled` — kształt wymagany przez plugin.
- `account_state` — `deactivatedAt`, `fieldVisibility` (JSON).
- `account_deletion` — żądanie, `deleteAfter` = +30 dni, `cancelledAt`,
  `completedAt`.
- `login_event` — każde utworzenie sesji (hook `databaseHooks.session.create`),
  `isNewDevice`, `seenAt`.

Tabele boczne mają plain `userId` bez FK (konwencja etapów 3/6), więc po
twardym usunięciu użytkownika mogą zostać osierocone wiersze w tabelach
bocznych innych etapów; główne relacje (posty, sesje, konta, wiadomości)
kasują się kaskadowo z wierszem `user`.

## Widoczność pól profilu

Pola: `email`, `birthday`, `location`, `website`, `followers`; wartości
`everyone | followers | onlyMe`. Domyślne zachowują dotychczasowe
zachowanie (e-mail tylko dla siebie, reszta publiczna; urodziny dodatkowo
podlegają istniejącemu opt-in `showBirthday`). Egzekwowanie:
`user.profile` (DTO), embedy/share (traktowane jak obcy — tylko
`everyone`). Ukryta liczba obserwujących to `null`, nigdy fałszywe 0.

Ograniczenia: posty dezaktywowanego konta nadal widać w feedach (ukryty
jest profil i powierzchnie publiczne); wyszukiwarka ludzi nie filtruje
dezaktywowanych. To świadomy zakres tego etapu, nie przeoczenie w kodzie
profilu.

## Domknięta luka widoczności postów

Feedy extras (custom/discover/local przez `postPage`, boards, shared
collections) oraz publiczne embedy/share nie filtrowały widoczności
friends-only z Etapu 3. Teraz: `filterPostsByVisibility` w `postPage`,
boards i shared collections (wraz z zerowaniem cytatów, których widz nie
może zobaczyć), a embedy odrzucają posty o widoczności innej niż
`public`/brak oraz posty dezaktywowanych autorów.

## Testy

`packages/api/src/lib/account.test.ts` — providery/SMTP z env, grace
period (30 dni, stany, due), widoczność pól (normalizacja, defaulty,
followers, DTO), wykrywanie nowego urządzenia, manifest mediów.
