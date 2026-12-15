# Production: architecture, deployment, scaling

Status as of 2026-12-15 (Stage 2): the configuration and code are ready,
but **have not been run on a live environment** as part of this stage (no
Docker in the authoring environment). Markings: 🟢 verified by a test,
🟡 code/configuration ready, requires a live environment, 🔵 plan.

| Element | Status | Notes |
|---|---|---|
| `docker-compose.yml` (postgres, redis, minio, coturn, livekit, app profile) | 🟡 | YAML validated by a parser; images and healthchecks not verified by booting |
| LiveKit tokens (JWT HS256) + TURN credentials (coturn REST) | 🟢 | unit tests `packages/api/src/lib/livekit.test.ts` (9/9) |
| `live` router (tokens, waiting room, broadcasts, device prefs) | 🟡 | requires the `20261215020000_live` migration + `db:generate` + a live database |
| `/live` UI (livekit-client) | 🟡 | the build passes; connection to the SFU not verified |
| E2EE | 🔵 | plan only: [e2ee-plan.md](e2ee-plan.md) |

## Architecture

```
                        ┌──────────── reverse proxy / TLS ────────────┐
  browser ──HTTPS───────┤  app.example.com        → web (nginx SPA)   │
        │               │  api.example.com        → server (Fastify)  │
        │               │  live.example.com       → livekit :7880 ws  │
        │               │  files.example.com      → minio :9000       │
        │               └─────────────────────────────────────────────┘
        │  WebRTC media (UDP, directly, bypassing the proxy):
        ├──────────────→ livekit  UDP 50000-50100, TCP 7881 (fallback)
        └──────────────→ coturn   UDP/TCP 3478, relay UDP 49152-49252

  server ──→ postgres:5432   (application data, Prisma)
         ──→ redis:6379      (LiveKit room state; eventually pub/sub)
         ──→ minio:9000      (presigned upload PUT/GET)
         ──→ livekit         (only minting JWT tokens locally;
                              the server does not connect to the SFU on join)
  livekit ──→ redis:6379     (shared room state between nodes)
```

Key properties:

- Media (audio/video/screen) **does not pass through the application
  server** or the reverse proxy — the browser connects to LiveKit (SFU)
  over UDP, and coturn is the TURN relay for networks with restrictive NAT
  and for 1:1 WebRTC calls.
- The application server only **authorizes and mints tokens** (JWT HS256
  signed with `LIVEKIT_API_SECRET`, grants depending on role:
  host/speaker/broadcaster publish, listener/viewer only receive) and
  short-lived TURN credentials (coturn REST: `username=<expiry>:<userId>`,
  `credential=HMAC-SHA1(secret, username)`). Without
  `LIVEKIT_URL/API_KEY/API_SECRET`, the API returns `configured: false`,
  and rooms work as text-only.
- Uploads go via presigned PUT straight to MinIO/S3; public read applies
  exclusively to the `uploads/*` prefix (policy in `minio-init`).

## Services and ports

| Service | Image | Ports (host) | Data |
|---|---|---|---|
| postgres | `postgres:16.9` (pin, `POSTGRES_IMAGE`) | 5432/tcp | volume `postgres-data` |
| redis | `redis:7.4.5` (pin, `REDIS_IMAGE`) | 6379/tcp | volume `redis-data` (AOF), `--requirepass $REDIS_PASSWORD` |
| minio | `pgsty/silo:RELEASE.2026-11-12T00-00-00Z` (pin, `MINIO_IMAGE`; a MinIO fork — community images were removed from Docker Hub in 2026) | 9000/tcp (S3), 9001/tcp (console) | volume `minio-data` |
| minio-init | the same silo image (`mcli`) | — (one-shot) | bucket `assets`, policy, CORS |
| coturn | `coturn/coturn:4.19.2-r0` (pin, `COTURN_IMAGE`) | 3478/udp+tcp, 5349/tcp (TURNS, requires certs), 49152-49252/udp (relay) | — |
| livekit | `livekit/livekit-server:v1.13.11` (pin, `LIVEKIT_IMAGE`) | 7880/tcp (ws/http), 7881/tcp (RTC/TCP), 50000-50100/udp (media) | state in Redis |
| server (`app` profile) | `apps/server/Dockerfile` | 3000/tcp | — |
| web (`app` profile) | `apps/web/Dockerfile` | 3001→80/tcp | static SPA |

All ports and secrets come from environment variables with development
defaults — see `.env.example`. The UDP ranges must be **open on the
firewall** and consistent between `docker-compose.yml`, the LiveKit
configuration (generated inline in compose), and coturn
(`--min-port/--max-port`). Each concurrent participant uses ports from the
pool, so a 100-port range is a starting point for a small instance, not a
production limit.

## Environment variables

Full list with comments: `.env.example` (root). Production minimum:

- `DATABASE_URL`, `BETTER_AUTH_SECRET` (≥32 characters, random),
  `BETTER_AUTH_URL`, `CORS_ORIGIN`, `VITE_SERVER_URL` (public HTTPS
  origins), `POLAR_ACCESS_TOKEN`, `POLAR_SUCCESS_URL`.
- `S3_BUCKET/S3_ENDPOINT/S3_REGION/S3_PUBLIC_URL` +
  `AWS_ACCESS_KEY_ID/AWS_SECRET_ACCESS_KEY` (a MinIO user with limited
  permissions, not root — see the checklist).
- `LIVEKIT_URL=wss://live.example.com`, `LIVEKIT_API_KEY`,
  `LIVEKIT_API_SECRET` (≥32 characters; must match `keys` in the livekit
  service configuration).
- `TURN_URLS=turn:turn.example.com:3478?transport=udp,turns:turn.example.com:5349?transport=tcp`,
  `TURN_STATIC_AUTH_SECRET` (matching the coturn service),
  `TURN_REALM=turn.example.com`, `TURN_EXTERNAL_IP=<public IP>`.
- Optionally: `REDIS_URL`, `VAPID_*`, `TENOR_API_KEY`/`GIPHY_API_KEY`.

Keep secrets outside the repo (`.env` is in `.gitignore`); in compose, the
default values are explicitly for development and **must not** be left on a
public host.

## Reverse proxy and TLS

The proxy terminates TLS for HTTP/WS; UDP media bypasses the proxy. A Caddy
example (automatic certificates):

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

Notes:

- `LIVEKIT_URL` must be `wss://live.example.com` — a browser on an HTTPS
  page will not connect to `ws://` (mixed content), and `getUserMedia`
  requires a secure context.
- Behind NAT, LiveKit must know its public IP: in the service configuration,
  set `rtc.use_external_ip: true` (or `rtc.node_ip`), and coturn
  `--external-ip` via `TURN_EXTERNAL_IP`. Without this, ICE candidates will
  point to private addresses and connections from outside the LAN will fail.
- TURNS (5349) requires a certificate for `turn.example.com`: mount the
  cert/key into the coturn container and add
  `--cert=/etc/coturn/cert.pem --pkey=/etc/coturn/key.pem` to the
  entrypoint (compose maps the port but does not enable TLS).
- MinIO behind the proxy: `S3_PUBLIC_URL=https://files.example.com/assets`,
  and `S3_ENDPOINT` can stay internal (`http://minio:9000`) only if
  presigned URLs are generated for the public host — in practice, set
  `S3_ENDPOINT=https://files.example.com` so the signatures match the host
  seen by the browser.
- The MinIO console (9001) and the postgres/redis ports should not be
  exposed publicly: restrict them with the firewall to localhost/VPN or
  remove the port mapping in the production override.

## Backup

- **Postgres**: a daily `pg_dump` + retention, e.g.
  `docker compose exec -T postgres pg_dump -U blabber blabber | gzip > backup-$(date +%F).sql.gz`,
  copies off the host; periodically test a restore into an empty database
  (`gunzip -c … | docker compose exec -T postgres psql -U blabber blabber`).
  For a smaller RPO, consider WAL archiving / PITR.
- **MinIO**: versioning on the bucket (`mc version enable local/assets`)
  and/or `mc mirror` replication to a second bucket/host; the data alone
  without the database is not enough (file URLs live in Postgres) — back up
  both at a similar time.
- **Redis**: AOF is enabled; losing Redis deletes LiveKit room state
  (participants will reconnect), not application data.
- **Secrets**: a copy of `.env` in a password manager; rotating
  `LIVEKIT_API_SECRET`/`TURN_STATIC_AUTH_SECRET` requires restarting
  livekit/coturn and the server respectively (active tokens will stop
  working — that is expected).

## Scaling

- **LiveKit**: several SFU nodes + a shared Redis (`redis.address` in the
  configuration) — rooms are assigned to nodes, signaling goes through any
  node behind the proxy. Each node needs its own UDP port range and public
  IP.
- **Application server**: today realtime (SSE) and rate limits are **in
  process memory** (single-instance; see
  `packages/api/src/lib/realtime.ts`). Horizontal scaling first requires
  moving pub/sub to Redis and shared limits; until then, one server
  instance + possibly a bigger machine.
- **Postgres**: connection pooling (PgBouncer) before multiple server
  instances; run Prisma migrations once, before switching traffic
  (`db:migrate:deploy`).
- **coturn**: stateless apart from allocations; several instances behind
  DNS records (round-robin) or one bigger host; relay bandwidth is the main
  cost — monitor UDP traffic.

## Deployment checklist

1. [ ] DNS: `app`, `api`, `live`, `files`, `turn` → host; firewall:
       80/443, 3478 udp+tcp, 5349 tcp, 7881 tcp, the LiveKit and coturn
       UDP ranges; 5432/6379/9001 localhost/VPN only.
2. [ ] `.env` from `.env.example`: all secrets replaced with random ones
       (≥32 characters), public HTTPS/WSS origins, `TURN_REALM` and
       `TURN_EXTERNAL_IP` set.
3. [ ] `apps/server/.env` and `apps/web/.env` consistent with the root
       `.env` (BuildKit secrets in the `app` profile); `VITE_SERVER_URL`
       public.
4. [x] Image tag pins (Beta 1: all services have exact versions,
       overridable via `*_IMAGE`; Redis always with `--requirepass`, the
       password from `REDIS_PASSWORD` also goes into the server's
       `REDIS_URL` and the LiveKit configuration).
5. [ ] A MinIO user with limited permissions to the `assets` bucket
       instead of root in `AWS_ACCESS_KEY_ID/SECRET`.
6. [ ] `docker compose up -d` (infra), check the healthchecks
       (`docker compose ps`), the `minio-init` logs (bucket + policy).
7. [ ] Migrations: `pnpm db:generate` and `db:migrate:deploy` on the live
       database (including `20261215020000_live`); only then traffic.
8. [ ] `docker compose --profile app up -d --build`; smoke test:
       registration/login, photo upload, a live room from two
       browsers/networks (including from outside the LAN — verifies
       UDP/TURN), waiting room, broadcaster/viewer broadcast, group call.
9. [ ] Backup cron (pg_dump + MinIO mirror) and a restore test.
10. [ ] Monitoring: health endpoints, container logs, UDP bandwidth usage,
        an alert on volumes filling up.

## Known limitations of this stage

- Compose was not booted in the authoring environment (🟡): in particular,
  the livekit healthcheck (`wget` in the image) and coturn
  (`turnutils_stunclient`), `mc cors set` in `minio-init`, and the behavior
  of `configs.content` require confirmation on live Docker.
  `MINIO_API_CORS_ALLOW_ORIGIN` is a safeguard for CORS.
- No LiveKit webhooks (room status relies on API bookkeeping and UI
  polling), no recording (egress), and no SFU moderation beyond token
  grants (the host has `roomAdmin`, but the UI does not call the admin
  API). Consequence: promoting a listener to speaker during a session works
  only after rejoining (a new token with grants), because the participant's
  permissions on the SFU are not updated live.
- Redis without a password in the default compose — before exposing the
  port outside localhost, set `--requirepass` and the password in the
  LiveKit configuration.
