# Produkcja: architektura, wdrożenie, skalowanie

Status na 2026-12-15 (Etap 2): konfiguracja i kod są gotowe, ale **nie
zostały uruchomione na żywym środowisku** w ramach tego etapu (brak
Dockera w środowisku autorskim). Oznaczenia: 🟢 zweryfikowane testem,
🟡 kod/konfiguracja gotowe, wymaga żywego środowiska, 🔵 plan.

| Element | Status | Uwagi |
|---|---|---|
| `docker-compose.yml` (postgres, redis, minio, coturn, livekit, profil app) | 🟡 | YAML zwalidowany parserem; obrazy i healthchecki niezweryfikowane bootem |
| Tokeny LiveKit (JWT HS256) + poświadczenia TURN (coturn REST) | 🟢 | testy jednostkowe `packages/api/src/lib/livekit.test.ts` (9/9) |
| Router `live` (tokeny, poczekalnia, transmisje, device prefs) | 🟡 | wymaga migracji `20261215020000_live` + `db:generate` + żywej bazy |
| UI `/live` (livekit-client) | 🟡 | build przechodzi; połączenie z SFU niezweryfikowane |
| E2EE | 🔵 | tylko plan: [e2ee-plan.md](e2ee-plan.md) |

## Architektura

```
                        ┌──────────── reverse proxy / TLS ────────────┐
  przeglądarka ──HTTPS──┤  app.example.com        → web (nginx SPA)   │
        │               │  api.example.com        → server (Fastify)  │
        │               │  live.example.com       → livekit :7880 ws  │
        │               │  files.example.com      → minio :9000       │
        │               └─────────────────────────────────────────────┘
        │  WebRTC media (UDP, bezpośrednio, poza proxy):
        ├──────────────→ livekit  UDP 50000-50100, TCP 7881 (fallback)
        └──────────────→ coturn   UDP/TCP 3478, relay UDP 49152-49252

  server ──→ postgres:5432   (dane aplikacji, Prisma)
         ──→ redis:6379      (stan pokoi LiveKit; docelowo pub/sub)
         ──→ minio:9000      (presigned PUT/GET uploadów)
         ──→ livekit         (tylko mintowanie tokenów JWT lokalnie;
                              serwer nie łączy się z SFU przy dołączaniu)
  livekit ──→ redis:6379     (współdzielony stan pokoi między węzłami)
```

Kluczowe własności:

- Media (audio/wideo/ekran) **nie przechodzą przez serwer aplikacji**
  ani reverse proxy — przeglądarka łączy się z LiveKit (SFU) po UDP,
  a coturn jest relajem TURN dla sieci z restrykcyjnym NAT-em oraz dla
  rozmów 1:1 WebRTC.
- Serwer aplikacji tylko **autoryzuje i mintuje tokeny** (JWT HS256
  podpisany `LIVEKIT_API_SECRET`, granty zależne od roli:
  host/speaker/broadcaster publikują, listener/viewer tylko odbierają)
  oraz krótkotrwałe poświadczenia TURN (coturn REST:
  `username=<expiry>:<userId>`, `credential=HMAC-SHA1(secret, username)`).
  Bez `LIVEKIT_URL/API_KEY/API_SECRET` API zwraca `configured: false`,
  a pokoje działają tekstowo.
- Uploady idą presigned PUT-em prosto do MinIO/S3; publiczny odczyt
  dotyczy wyłącznie prefiksu `uploads/*` (polityka w `minio-init`).

## Usługi i porty

| Usługa | Obraz | Porty (host) | Dane |
|---|---|---|---|
| postgres | `postgres:16.9` (pin, `POSTGRES_IMAGE`) | 5432/tcp | volume `postgres-data` |
| redis | `redis:7.4.5` (pin, `REDIS_IMAGE`) | 6379/tcp | volume `redis-data` (AOF), `--requirepass $REDIS_PASSWORD` |
| minio | `pgsty/silo:RELEASE.2026-11-12T00-00-00Z` (pin, `MINIO_IMAGE`; fork MinIO — obrazy community usunięto z Docker Huba w 2026) | 9000/tcp (S3), 9001/tcp (konsola) | volume `minio-data` |
| minio-init | ten sam obraz silo (`mcli`) | — (one-shot) | bucket `assets`, polityka, CORS |
| coturn | `coturn/coturn:4.19.2-r0` (pin, `COTURN_IMAGE`) | 3478/udp+tcp, 5349/tcp (TURNS, wymaga certów), 49152-49252/udp (relay) | — |
| livekit | `livekit/livekit-server:v1.13.11` (pin, `LIVEKIT_IMAGE`) | 7880/tcp (ws/http), 7881/tcp (RTC/TCP), 50000-50100/udp (media) | stan w Redis |
| server (profil `app`) | `apps/server/Dockerfile` | 3000/tcp | — |
| web (profil `app`) | `apps/web/Dockerfile` | 3001→80/tcp | statyczny SPA |

Wszystkie porty i sekrety pochodzą ze zmiennych środowiskowych
z domyślnymi wartościami deweloperskimi — patrz `.env.example`.
Zakresy UDP muszą być **otwarte na firewallu** i zgodne między
`docker-compose.yml`, konfiguracją LiveKit (generowaną inline w
compose) i coturn (`--min-port/--max-port`). Każdy równoczesny
uczestnik zużywa porty z puli, więc zakres 100 portów to punkt
startowy dla małej instancji, nie limit produkcyjny.

## Zmienne środowiskowe

Pełna lista z komentarzami: `.env.example` (root). Minimum produkcyjne:

- `DATABASE_URL`, `BETTER_AUTH_SECRET` (≥32 znaki, losowy),
  `BETTER_AUTH_URL`, `CORS_ORIGIN`, `VITE_SERVER_URL` (publiczne
  originy HTTPS), `POLAR_ACCESS_TOKEN`, `POLAR_SUCCESS_URL`.
- `S3_BUCKET/S3_ENDPOINT/S3_REGION/S3_PUBLIC_URL` +
  `AWS_ACCESS_KEY_ID/AWS_SECRET_ACCESS_KEY` (użytkownik MinIO o
  ograniczonych uprawnieniach, nie root — patrz checklistę).
- `LIVEKIT_URL=wss://live.example.com`, `LIVEKIT_API_KEY`,
  `LIVEKIT_API_SECRET` (≥32 znaki; musi zgadzać się z `keys` w
  konfiguracji usługi livekit).
- `TURN_URLS=turn:turn.example.com:3478?transport=udp,turns:turn.example.com:5349?transport=tcp`,
  `TURN_STATIC_AUTH_SECRET` (zgodny z usługą coturn),
  `TURN_REALM=turn.example.com`, `TURN_EXTERNAL_IP=<publiczne IP>`.
- Opcjonalnie: `REDIS_URL`, `VAPID_*`, `TENOR_API_KEY`/`GIPHY_API_KEY`.

Sekrety trzymaj poza repo (`.env` jest w `.gitignore`); w compose
wartości domyślne są jawnie deweloperskie i **nie wolno** ich zostawić
na publicznym hoście.

## Reverse proxy i TLS

Proxy terminuje TLS dla HTTP/WS; media UDP omijają proxy. Przykład
Caddy (automatyczne certyfikaty):

```caddy
app.example.com {
    reverse_proxy localhost:3001
}
api.example.com {
    reverse_proxy localhost:3000
}
live.example.com {
    reverse_proxy localhost:7880
}
files.example.com {
    reverse_proxy localhost:9000
}
```

Uwagi:

- `LIVEKIT_URL` musi być `wss://live.example.com` — przeglądarka na
  stronie HTTPS nie połączy się z `ws://` (mixed content), a
  `getUserMedia` wymaga secure context.
- Za NAT-em LiveKit musi znać swoje publiczne IP: w konfiguracji
  usługi ustaw `rtc.use_external_ip: true` (albo `rtc.node_ip`), a
  coturn `--external-ip` przez `TURN_EXTERNAL_IP`. Bez tego kandydaci
  ICE będą wskazywać adresy prywatne i połączenia spoza LAN padną.
- TURNS (5349) wymaga certyfikatu dla `turn.example.com`:
  zamontuj cert/klucz do kontenera coturn i dodaj
  `--cert=/etc/coturn/cert.pem --pkey=/etc/coturn/key.pem` do
  entrypointu (compose mapuje port, ale nie włącza TLS).
- MinIO za proxy: `S3_PUBLIC_URL=https://files.example.com/assets`,
  a `S3_ENDPOINT` może zostać wewnętrzny (`http://minio:9000`) tylko
  jeśli presigned URL-e są generowane dla publicznego hosta — w
  praktyce ustaw `S3_ENDPOINT=https://files.example.com`, żeby podpisy
  zgadzały się z hostem widzianym przez przeglądarkę.
- Konsola MinIO (9001) i porty postgres/redis nie powinny być
  wystawione publicznie: ogranicz je firewallem do localhost/VPN albo
  usuń mapowanie portów w override produkcyjnym.

## Backup

- **Postgres**: codzienny `pg_dump` + retencja, np.
  `docker compose exec -T postgres pg_dump -U blabber blabber | gzip > backup-$(date +%F).sql.gz`,
  kopie poza hostem; okresowo testuj restore do pustej bazy
  (`gunzip -c … | docker compose exec -T postgres psql -U blabber blabber`).
  Dla mniejszego RPO rozważ WAL archiving / PITR.
- **MinIO**: versioning na buckecie (`mc version enable local/assets`)
  i/lub replikacja `mc mirror` do drugiego bucketa/hostu; same dane
  bez bazy nie wystarczą (URL-e plików żyją w Postgresie) — backupuj
  oba w zbliżonym czasie.
- **Redis**: AOF jest włączone; utrata Redisa kasuje stan pokoi
  LiveKit (uczestnicy połączą się ponownie), nie dane aplikacji.
- **Sekrety**: kopia `.env` w menedżerze haseł; rotacja
  `LIVEKIT_API_SECRET`/`TURN_STATIC_AUTH_SECRET` wymaga restartu
  odpowiednio livekit/coturn i serwera (aktywne tokeny przestaną
  działać — to oczekiwane).

## Skalowanie

- **LiveKit**: kilka węzłów SFU + wspólny Redis (`redis.address` w
  konfiguracji) — pokoje są przypisywane do węzłów, sygnalizacja idzie
  przez dowolny węzeł za proxy. Każdy węzeł potrzebuje własnego
  zakresu portów UDP i publicznego IP.
- **Serwer aplikacji**: dziś realtime (SSE) i rate limity są
  **w pamięci procesu** (single-instance; patrz
  `packages/api/src/lib/realtime.ts`). Skalowanie poziome wymaga
  najpierw przeniesienia pub/sub na Redis i współdzielonych limitów;
  do tego czasu jedna instancja serwera + ewentualnie większa maszyna.
- **Postgres**: connection pooling (PgBouncer) przed wieloma
  instancjami serwera; migracje Prisma uruchamiaj raz, przed
  przełączeniem ruchu (`db:migrate:deploy`).
- **coturn**: bezstanowy poza alokacjami; kilka instancji za rekordami
  DNS (round-robin) albo jeden większy host; przepustowość relayów
  jest głównym kosztem — monitoruj ruch UDP.

## Checklista deployu

1. [ ] DNS: `app`, `api`, `live`, `files`, `turn` → host; firewall:
       80/443, 3478 udp+tcp, 5349 tcp, 7881 tcp, zakresy UDP
       LiveKit i coturn; 5432/6379/9001 tylko localhost/VPN.
2. [ ] `.env` z `.env.example`: wszystkie sekrety wymienione na
       losowe (≥32 znaki), publiczne originy HTTPS/WSS, `TURN_REALM`
       i `TURN_EXTERNAL_IP` ustawione.
3. [ ] `apps/server/.env` i `apps/web/.env` zgodne z root `.env`
       (BuildKit secrets w profilu `app`); `VITE_SERVER_URL` publiczny.
4. [x] Pin tagów obrazów (Beta 1: wszystkie usługi mają dokładne
       wersje, nadpisywalne przez `*_IMAGE`; Redis zawsze z
       `--requirepass`, hasło z `REDIS_PASSWORD` trafia też do
       `REDIS_URL` serwera i konfiguracji LiveKit).
5. [ ] Użytkownik MinIO o ograniczonych uprawnieniach do bucketa
       `assets` zamiast roota w `AWS_ACCESS_KEY_ID/SECRET`.
6. [ ] `docker compose up -d` (infra), sprawdź healthchecki
       (`docker compose ps`), logi `minio-init` (bucket + polityka).
7. [ ] Migracje: `pnpm db:generate` i `db:migrate:deploy` na żywej
       bazie (w tym `20261215020000_live`); dopiero potem ruch.
8. [ ] `docker compose --profile app up -d --build`; smoke test:
       rejestracja/logowanie, upload zdjęcia, pokój na żywo z dwóch
       przeglądarek/sieci (w tym spoza LAN — weryfikuje UDP/TURN),
       poczekalnia, transmisja nadawca/widz, rozmowa grupowa.
9. [ ] Backup cron (pg_dump + mirror MinIO) i test restore.
10. [ ] Monitoring: health endpointy, logi kontenerów, zużycie
        pasma UDP, alert na zapełnienie volume'ów.

## Znane ograniczenia tego etapu

- Compose nie był bootowany w środowisku autorskim (🟡): w
  szczególności healthcheck livekit (`wget` w obrazie) i coturn
  (`turnutils_stunclient`), `mc cors set` w `minio-init` oraz
  zachowanie `configs.content` wymagają potwierdzenia na żywym
  Dockerze. `MINIO_API_CORS_ALLOW_ORIGIN` jest zabezpieczeniem dla CORS.
- Brak webhooków LiveKit (status pokoju opiera się na bookkeepingu
  API i pollingu UI), brak nagrywania (egress) i brak moderacji SFU
  poza grantami tokenów (host ma `roomAdmin`, ale UI nie wywołuje
  admin API). Konsekwencja: awans słuchacza na mówcę w trakcie sesji
  działa dopiero po ponownym dołączeniu (nowy token z grantami),
  bo uprawnienia uczestnika na SFU nie są aktualizowane na żywo.
- Redis bez hasła w domyślnym compose — przed wystawieniem portu
  poza localhost ustaw `--requirepass` i hasło w konfiguracji LiveKit.
