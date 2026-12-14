# Wdrożenie, backupy i rollback

Status na 2026-12-16 (Etap Beta 7): procedury opisane poniżej są gotowe
jako kod i dokumentacja, ale **nie zostały wykonane na żywym środowisku**
w ramach tego etapu (brak Dockera/bazy w środowisku autorskim). Architekturę
i usługi opisuje [production.md](production.md); kryteria zamkniętej bety
są w [beta-readiness.md](beta-readiness.md).

## Kolejność wdrożenia (każdy deploy)

1. **Backup przed deployem** (patrz niżej), zwłaszcza przed migracjami.
2. Pobierz kod, zainstaluj zależności: `pnpm install --frozen-lockfile`.
3. Wygeneruj klienta Prismy: `pnpm db:generate`.
4. Zastosuj migracje: `pnpm db:migrate` (produkcyjnie `prisma migrate deploy`
   w `packages/db`). Migracje są addytywne; lista niezastosowanych jest
   w [IMPLEMENTATION_STATUS.md](IMPLEMENTATION_STATUS.md). Dla bety wymagana
   jest `20261216070000_beta_launch` **przed** włączeniem `BETA_INVITE_ONLY`.
5. Zbuduj: `pnpm build` (web + server).
6. Uruchom/restartuj serwer i web (docker compose: `pnpm docker:up`).
7. **Weryfikacja po deployu:**
   - `GET /health` na serwerze: `status: "ok"`, a `services` pokazuje
     `database/redis/storage/jobs` jako `ok` albo `not_configured`
     (usługi opcjonalne). `error` przy skonfigurowanej usłudze = problem.
   - Zaloguj się kontem testowym, wyślij wpis i wiadomość.
   - Sprawdź panel admina (zakładka Beta: statystyki, kody, opinie).
   - Błędy klienta i serwera lądują w admin → Errors (`ErrorLog`,
     źródła `client`/`trpc`/`http`).

## Zmienne środowiskowe (beta)

| Zmienna | Znaczenie |
|---|---|
| `BETA_INVITE_ONLY` | `true` = rejestracja tylko z kodem zaproszenia. Nowe konta OAuth są wtedy blokowane; istniejące logują się normalnie. Domyślnie wyłączone. |
| `ADMIN_EMAILS` | Bootstrap admina (m.in. zarządzanie kodami bety). |
| `SMTP_HOST`, `SMTP_FROM`, … | Wysyłka kodów z listy oczekujących; bez SMTP kod pokazuje się w panelu do ręcznego przekazania. |
| `REDIS_URL` | Realtime między instancjami; `/health` raportuje `not_configured` bez niej. |
| `S3_BUCKET`, `S3_ENDPOINT`, … | Uploady; `/health` sprawdza osiągalność endpointu (HEAD, bez poświadczeń). |

Pełna lista: `.env.example`. Sekrety trzymaj poza repo.

## Backupy

```bash
DATABASE_URL=postgres://... scripts/backup.sh [katalog]
# -> backups/incommon-<UTC>.dump + .sha256, retencja BACKUP_RETENTION_DAYS (domyślnie 14)
```

- Format custom `pg_dump` (kompresja, selektywny restore), `--no-owner`.
- Wymaga `pg_dump` (pakiet postgresql-client) w wersji ≥ wersji serwera.
- Harmonogram (przykład cron, codziennie 03:17 UTC):

  ```cron
  17 3 * * * cd /srv/incommon && DATABASE_URL=... scripts/backup.sh /srv/backups >> /var/log/incommon-backup.log 2>&1
  ```

- Kopie trzymaj **poza hostem aplikacji**, szyfrowane i z ograniczonym
  dostępem — dump zawiera wszystkie dane użytkowników. Sam backup na tym
  samym dysku nie chroni przed utratą hosta.
- Pliki z S3/MinIO backupuj osobno (replikacja bucketa / `mc mirror`);
  dump bazy zawiera tylko URL-e.

### Restore i test backupu

```bash
# Test na bazie scratch (nie produkcyjnej!):
createdb incommon_restore_test
DATABASE_URL=postgres://.../incommon_restore_test RESTORE_YES=1 \
  scripts/restore.sh backups/incommon-<stamp>.dump
psql "$DATABASE_URL" -c 'select count(*) from "user";'
```

- `scripts/restore.sh` weryfikuje checksumę, pyta o potwierdzenie
  (chyba że `RESTORE_YES=1`) i robi `pg_restore --clean --if-exists` —
  **nadpisuje** obiekty w docelowej bazie.
- Test restore rób co najmniej raz na miesiąc i po każdej zmianie
  procedury backupu; zapisuj datę i wynik (checklista w beta-readiness).
- Restore produkcyjny: zatrzymaj aplikację, przywróć, zastosuj migracje
  nowsze niż dump (`pnpm db:migrate`), uruchom, zweryfikuj `/health`.

## Rollback

Zasada: najpierw kod, baza tylko w ostateczności (migracje są addytywne,
więc starszy kod zwykle działa na nowszym schemacie).

1. **Wycofanie kodu:** wróć do poprzedniego commita/obrazu i zrestartuj.
   Migracje addytywne (nowe tabele/kolumny z defaultami) nie przeszkadzają
   starszemu kodowi.
2. **Wyłączenie bety bez deployu:** `BETA_INVITE_ONLY=false` + restart
   serwera otwiera rejestrację; kody i odznaki zostają w bazie.
3. **Tryb konserwacji:** flaga `maintenance` w panelu admina (Flags)
   blokuje ruch API na czas prac.
4. **Rollback bazy (ostateczność):** restore z backupu sprzed deployu
   według procedury wyżej. Traci dane zapisane po backupie — decyzja
   właściciela, nie automat.
5. Po rollbacku zweryfikuj `/health`, logowanie i panel admina; zapisz
   przyczynę i zakres utraty danych, jeśli wystąpiła.

## Monitoring

- `GET /health` — nadaje się pod uptime-check co 1–5 min; alarmuj na
  HTTP 503 (baza) i na `status: "degraded"` (skonfigurowana usługa padła).
- `ErrorLog` (admin → Errors): błędy tRPC/HTTP oraz błędy klienta
  (`source: "client"`, deduplikowane i rate-limitowane, bez query stringów).
- Logi serwera (Fastify) — rotacja po stronie hosta/compose.
- Brak zewnętrznego APM/Sentry w tym etapie; `reportClientError` jest
  miejscem, pod które da się go podpiąć później.
