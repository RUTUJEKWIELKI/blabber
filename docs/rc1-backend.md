# RC1 backend hardening (2026-12-17)

Zakres: `packages/api`, `apps/server`, `packages/auth`,
`packages/db/prisma`. Bez zmian w web UI. Nic z tego nie zostało
zweryfikowane na żywym Postgresie/Redisie/S3/SMTP — dowody to testy
jednostkowe na atrapach (`packages/api/src/lib/rc1.test.ts` + istniejące).

## Migracja (addytywna, NIE zastosowana)

`20261217010000_rc1_backend`:

- `beta_invite.expiredAt` + indeks `(expiresAt, expiredAt)`,
- tabela `beta_invite_reservation` (FK do `beta_invite`, indeksy,
  **częściowy unikalny indeks** „jeden aktywny claim na e-mail",
  którego Prisma nie umie wyrazić — wymagane `migrate deploy`,
  samo `db:push` tego indeksu nie utworzy).

Przed włączeniem: `pnpm install`, `db:generate`, migracje (w tym
wszystkie wcześniejsze niezastosowane). Bez migracji tryb invite-only
**fail-closed**: claim się nie uda i rejestracja jest odrzucana
(zamiast wpuszczać bez zaproszenia); tryb otwarty działa bez odznaki.

## 1. Atomowe zużycie zaproszenia

Better Auth tworzy konto we własnym flow, więc claim i utworzenie
konta nie mogą dzielić jednej transakcji. Zamiast tego:

1. `prepareBetaSignup` **atomowo claimuje** jedno użycie
   (warunkowy `updateMany`: `usedCount < maxUses`, nie odwołane,
   nie wygasłe) i zapisuje rezerwację (TTL 15 min) — w transakcji DB.
2. Hook `onUserCreateBefore` wpuszcza tylko e-maile z żywą rezerwacją
   (blokuje też pierwsze logowanie OAuth; istniejące konta bez zmian).
3. `onUserCreated` finalizuje rezerwację w redemption (bez drugiego
   claimu; odznaka + waitlist `joined` jak dotąd).
4. Błąd rejestracji (HTTP ≥ 400 / wyjątek) zwalnia rezerwację od razu;
   porzuconą wygasza scheduler (job `beta-expire`, bucket 10 min),
   zwracając użycie. Ponowny submit tego samego formularza reużywa
   claim. Dwa wyścigi o ostatnie miejsce: jeden wygrywa, drugi dostaje
   `403 BETA_INVITE_REQUIRED` **przed** utworzeniem konta.
5. `redeemInvite` (istniejące konto): claim + redemption w transakcji.
6. Sweep wygasza też zaproszenia po `expiresAt` (`expiredAt`);
   wpisy waitlisty zaproszone niewykorzystanym, wygasłym kodem wracają
   do `waiting` z wyczyszczonym kodem (admin może zaprosić ponownie).

## 2. Rate limity współdzielone (Redis)

`lib/rate-limit.ts`: przy `REDIS_URL` limity beta (waitlist/feedback/
client-error/invite-check) i uploadów liczone są w Redisie jedną
atomową operacją Lua (`INCR`+`PEXPIRE`), klucze hashowane SHA-256
(bez e-maili/kodów w keyspace). Timeout 250 ms + circuit breaker;
awaria Redisa = fallback do okna in-memory per instancja, request
nigdy nie pada. Bez `REDIS_URL` zachowanie jak dotąd (per instancja).

## 3. Kolejka e-maili

Job type `email` na istniejącej kolejce (retry: backoff 30 s→30 min,
max 5 prób, status `failed` widoczny w doctorze). Przez kolejkę idą:
weryfikacja/reset hasła (hook `enqueueMail` w `@blabber/auth`),
alert nowego urządzenia, zaproszenie z waitlisty. Gdy zapis do
kolejki się nie uda (np. brak migracji), nadawca wysyła bezpośrednio —
mail autoryzacyjny nigdy nie ginie po cichu. Brak SMTP = terminalny
skip z logiem linku (jak dotąd), bez retry. Payload joba (linki
resetu!) jest **czyszczony** po dostarczeniu/wyczerpaniu prób;
dedupe keye nie zawierają tokenów. W odpowiedzi admina `emailed`
oznacza „wysłane albo zakolejkowane", `emailQueued` rozróżnia.

## 4. Kontrola bucketa S3 + prywatne załączniki

- `checkS3Health` (`lib/s3.ts`): podpisany `HeadBucket` (dowód
  endpointu+kluczy+bucketa, nie anonimowy HEAD), test presignu
  (lokalny, URL musi nieść podpis), opcjonalny write-probe
  PUT/DELETE `private/healthcheck/<uuid>.txt` **tylko** przy
  `S3_HEALTHCHECK_WRITE=true`, zawsze sprząta po sobie; przy write
  sprawdza też anonimowy HEAD obiektu `private/` — 200 oznacza
  `PRIVATE_PREFIX_PUBLIC_READ` (błąd konfiguracji).
- Wynik: procedura admina `admin.doctor` (+ `/health` storage używa
  podpisanego probe'a, cache 30 s, bez write).
- Załączniki czatu dostają klucze `private/uploads/...` (polityka
  bucketa ma odmawiać anonimowego odczytu dla `private/*`, media
  postów/awatarów zostają publiczne). Odczyt tylko presigned GET 1 h;
  `publicUrl` zwracany dla czatu nie może być zapisywany/udostępniany.
  Stare załączniki pod `uploads/` wymagają polityki/migracji obiektów
  po stronie operatora — kod ich nie rusza.

Przykładowa polityka (dostosować do dostawcy): publiczny `GetObject`
tylko dla `uploads/*`, brak publicznego dostępu do `private/*`.

## 5. Awarie usług: timeouty + circuit breaker

`lib/resilience.ts` (`withTimeout`, `fetchWithTimeout`,
`CircuitBreaker`, `retryWithBackoff`; rejestr breakerów widoczny
w `admin.doctor`). Zastosowane: Redis (rate-limit + pub/sub:
`enableOfflineQueue:false`, timeouty 1 s), SMTP (30 s + breaker),
S3 (10 s + breaker: delete/list/head), LiveKit probe (timeout +
breaker), Tenor/Giphy (5 s + breaker → puste wyniki `degraded:true`
zamiast 502), LibreTranslate (10 s + breaker → `translated:null,
degraded:true` zamiast 502), DNS przy weryfikacji domeny (5 s).
Degradacja dotyczy funkcji opcjonalnej, nie całego requestu.

## 6. Ponawianie powiadomień

Push: częściowa porażka nie ginie i nie dubluje — nieudane
subskrypcje wracają jako nowy job `push-send` tylko do nich
(backoff, max 5 prób; 404/410 kasują subskrypcję jak dotąd).
E-mail: pkt 3. Powiadomienia in-app są zapisem DB (bez wysyłki).

## 7. Scheduler, shutdown, utrata DB

- Claim joba: jeden warunkowy `updateMany` (pending-due albo running
  ze starym/brakującym lease); heartbeat odnawia lease podczas
  handlera; zapisy zakończenia/porażki są **fenced** na `lockedBy`
  (worker, który stracił lease, nie nadpisze wyniku nowego właściciela).
  Restart = joby `running` przejmowane po wygaśnięciu lease (5 min),
  bez podwójnego wykonania przy dwóch instancjach.
- Tick izoluje kroki: porażka jednego sweepa nie blokuje kolejki.
- Graceful shutdown SIGTERM/SIGINT: stop przyjmowania
  (`fastify.close`), zamknięcie strumieni SSE, dokończenie aktywnego
  ticka w budżecie `SHUTDOWN_TIMEOUT_MS` (domyślnie 20 s), zamknięcie
  Redisa (bus + rate-limit) i DB; drugi sygnał wymusza exit.
- `/health`: DB niedostępna = `503` + `code:"DB_UNAVAILABLE"` +
  `Retry-After: 10`; probe DB ma jeden retry na transient blip.
  Zdegradowana usługa opcjonalna = `200`, `status:"degraded"`.

## Ograniczenia / do weryfikacji na żywo

- Brak żywego Postgresa/Redisa/S3/SMTP/LiveKita w środowisku autora:
  transakcje, częściowy indeks, Lua rate-limitu, HeadBucket i polityka
  `private/*` wymagają smoke testu na prawdziwej infrastrukturze.
- Claim zaproszenia wiąże `maxUses` z wiersza odczytanego przed
  claimem (Prisma nie porównuje dwóch kolumn); obniżenie `maxUses`
  w trakcie wyścigu może dopuścić jedno użycie ponad nowy limit.
- Fallback rate-limitu przy awarii Redisa liczy per instancja i może
  chwilowo dopuścić więcej niż limit globalny (świadoma degradacja).
- Push retry bez dedupe: porażka zapisu retry-joba cofa do retry
  całego joba (możliwe duplikaty, nic nie ginie).
- Payload e-maila z linkiem resetu leży w tabeli `job` do czasu
  dostarczenia/wyczerpania prób (potem czyszczony) — dostęp do DB =
  dostęp do aktywnych linków; uwzględnić w polityce backupów.
