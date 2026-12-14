# Zamknięta beta: mechanika i kryteria

Status na 2026-12-16 (Etap Beta 7). Ten dokument **nie deklaruje
gotowości** do uruchomienia bety — to checklista kryteriów do odhaczenia
na żywym środowisku oraz opis mechaniki. Wiele pozycji zależy od
wcześniejszych etapów (migracje, Docker, SMTP, S3, LiveKit), których
stan opisuje [IMPLEMENTATION_STATUS.md](IMPLEMENTATION_STATUS.md).

## Mechanika (zaimplementowana w kodzie)

- **Tryb invite-only:** `BETA_INVITE_ONLY=true` na serwerze. Rejestracja
  e-mailem wymaga ważnego kodu (`betaInviteCode` w formularzu / link
  `/register?invite=BETA-XXXXX-XXXXX`); egzekwowanie w hooku tworzenia
  użytkownika Better Auth, więc pierwsze logowanie OAuth (nowe konto)
  też jest blokowane, a istniejące konta logują się normalnie.
- **Kody:** panel admina → Beta. Limit użyć, data wygaśnięcia, etykieta,
  unieważnianie. Zużycie jest atomowe (warunkowy update), jedno
  wykorzystanie na konto, odznaka **Beta Tester** (`beta-tester`)
  przyznawana automatycznie.
- **Lista oczekujących:** formularz na landingu (widoczny w trybie
  invite-only). Admin zaprasza z listy — powstaje kod jednorazowy na
  14 dni; e-mail wychodzi tylko przy skonfigurowanym SMTP, panel mówi
  wprost, czy wysyłka się udała.
- **Feedback:** przycisk w aplikacji → tabela `feedback` → panel admina
  → Beta (triage open/reviewed/closed).
- **Changelog / pomoc:** publiczne `/changelog` (dane w
  `apps/web/src/lib/beta7.ts`, treści i18n ×6) i `/help` (FAQ i18n ×6).
- **Przewodnik:** tour po zalogowaniu, pomijalny, stan per konto
  (`beta_tour_state`) + fallback localStorage, restart z `/help`.
- **Status:** `/status` (po zalogowaniu) + `GET /health` z usługami
  database/redis/storage/jobs (`ok`/`error`/`not_configured`).
- **PWA:** prompt aktualizacji — nowy service worker czeka na zgodę
  użytkownika zamiast podmieniać assety w trakcie sesji.
- **Błędy klienta:** `window.onerror` + unhandledrejection →
  `beta.reportClientError` → `ErrorLog` (`source: "client"`), z
  deduplikacją, rate limitem i czyszczeniem sekretów z URL-i.
- **Backupy:** `scripts/backup.sh` / `scripts/restore.sh`,
  procedury w [deployment.md](deployment.md).

Migracja: `20261216070000_beta_launch` (addytywna, **niezastosowana**
na żadnej żywej bazie w ramach tego etapu; przed włączeniem trybu
invite-only wymagane `db:generate` + migracja).

## Kryteria zamkniętej bety (checklista)

### Infrastruktura i dane
- [ ] Żywe środowisko wstaje z docker-compose (postgres, redis, minio,
      coturn, livekit) i przechodzi smoke test z deployment.md.
- [ ] Wszystkie migracje zastosowane, w tym `20261216070000_beta_launch`;
      `db:generate` wykonane, typy się zgadzają.
- [ ] Backup wykonany i **przetestowany restore** na bazie scratch
      (data + wynik zapisane); harmonogram backupów działa poza hostem.
- [ ] `/health` monitorowane z zewnątrz, alarm na 503/degraded działa.
- [ ] TLS na web/api, poprawne `BETTER_AUTH_URL`/`CORS_ORIGIN`.

### Konta i zaproszenia
- [ ] `BETA_INVITE_ONLY=true` przetestowane na żywo: rejestracja bez kodu
      odrzucona, z kodem działa, kod jednorazowy nie działa drugi raz,
      OAuth nowego konta zablokowane, istniejące konto loguje się.
- [ ] SMTP działa: maile weryfikacji/resetu i zaproszenia z listy
      oczekujących dochodzą (nie do spamu) z poprawną domeną nadawcy.
- [ ] Pierwszy admin przez `ADMIN_EMAILS`, panel Beta dostępny tylko dla
      adminów (moderator nie widzi zakładki).
- [ ] Decyzja: limit miejsc bety i tempo zapraszania z listy.

### Produkt
- [ ] Feedback z aplikacji dociera do panelu i ktoś go przegląda
      (właściciel + rytm triage).
- [ ] Tour, changelog i help sprawdzone w przeglądarce (PL + EN min.),
      landing z formularzem listy oczekujących działa na mobile.
- [ ] Status page pokazuje prawdziwy stan usług; celowe wyłączenie
      redisa/S3 daje `error`, brak konfiguracji daje `not_configured`.
- [ ] PWA: deploy nowej wersji pokazuje prompt aktualizacji, reload
      nie gubi szkicu wpisu.
- [ ] Błędy klienta widoczne w admin → Errors po celowym błędzie testowym.

### Bezpieczeństwo i prawo
- [ ] Rate limity (lista oczekujących, feedback, błędy klienta) — świadoma
      decyzja, że in-memory per instancja wystarcza na skalę bety.
- [ ] Prywatność: użytkownicy bety wiedzą, że DM nie mają jeszcze E2EE
      (help Q4 mówi to wprost); polityka prywatności i regulamin
      opublikowane przed zaproszeniami spoza kręgu znajomych.
- [ ] Eksport i usunięcie konta działają na żywej bazie (Etap 5).
- [ ] Sekrety produkcyjne poza repo, rotacja po osobach z dostępem.

### Operacje
- [ ] Plan rollbacku przećwiczony lub przynajmniej przeczytany przez
      osobę dyżurną (deployment.md).
- [ ] Kanał komunikacji z testerami (gdzie zgłaszać awarie poza feedbackiem).
- [ ] Kryteria zakończenia bety ustalone z góry (liczba użytkowników,
      stabilność, lista funkcji) — decyzja właściciela, nie tego dokumentu.

## Znane ograniczenia mechaniki

- Wyścig o ostatnie użycie kodu: walidacja przy rejestracji i zużycie po
  utworzeniu konta są dwoma krokami. Przy równoczesnej rejestracji na
  ostatnie użycie konto powstanie, ale bez odznaki (log serwera
  `[beta] invite no longer redeemable`). Kody jednorazowe z listy
  oczekujących nie są współdzielone, więc dotyczy to głównie kodów
  wielokrotnych na granicy limitu.
- Zatwierdzenia rejestracji i rate limity są w pamięci instancji;
  przy wielu instancjach serwera rejestracja musi trafiać na tę samą
  instancję w ramach jednego żądania (spełnione — jeden request HTTP),
  a rate limity liczą się per instancja.
- E-mail z zaproszeniem wysyła się synchronicznie w mutacji admina;
  brak kolejki ponowień — przy błędzie SMTP kod zostaje w panelu.
- `/health` storage sprawdza tylko osiągalność endpointu (HEAD bez
  poświadczeń), nie poprawność kluczy ani zapisywalność bucketa.
- Feedback wymaga zalogowania; niezalogowani mają tylko listę oczekujących.
