# Production: architecture, deployment, scaling

Use the [deployment runbook](deployment.md) for executable steps and
the [verification checklist](verification.md) for release gates. This is
a topology reference, not a record of a successful production deployment.
The server uses `PrismaNeon`. A PostgreSQL TCP container alone does not
supply the application's database transport. Validate that separately
before directing traffic to a new stack. Direct messages are stored on
the server; [end-to-end encryption](e2ee-plan.md) is a plan.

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

  server ──→ PostgreSQL      (PrismaNeon; compatible transport required)
         ──→ redis:6379      (LiveKit, realtime pub/sub, shared limits)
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

The table shows defaults in the [development file](../docker-compose.yml).
The [production stack](../docker-compose.production.yml) has different
bindings: PostgreSQL and Redis are internal; the web, API, object storage
console and LiveKit signaling ports bind to loopback. Keep the public
surface limited to HTTPS and required media ports. The production stack
also includes the isolated reader service and an optional Caddy profile.

| Service | Image | Ports (host) | Data |
|---|---|---|---|
| postgres | `postgres:16.9` (pin, `POSTGRES_IMAGE`) | 5432/tcp | volume `postgres-data` |
| redis | `redis:7.4.5` (pin, `REDIS_IMAGE`) | 6379/tcp | volume `redis-data` (AOF), `--requirepass $REDIS_PASSWORD` |
| minio | `pgsty/silo:RELEASE.2026-11-12T00-00-00Z` (pin, `MINIO_IMAGE`) | 9000/tcp (S3), 9001/tcp (console) | volume `minio-data` |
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

Review [the production template](../.env.production.example) and [API schema](../apps/server/.env.schema). The full Compose stack needs the following settings:

- `DATABASE_URL`, `BETTER_AUTH_SECRET` (≥32 characters, random),
  `BETTER_AUTH_URL`, `CORS_ORIGIN`, `VITE_SERVER_URL` (public HTTPS
  origins), `POLAR_SUCCESS_URL`. Leave the unused `POLAR_ACCESS_TOKEN`
  unset; if supplied, it remains a sensitive value.
- `S3_BUCKET/S3_ENDPOINT/S3_REGION/S3_PUBLIC_URL` +
  `AWS_ACCESS_KEY_ID/AWS_SECRET_ACCESS_KEY` (a MinIO user with limited
  permissions, not root — see the checklist).
- `LIVEKIT_URL=wss://live.example.com`, `LIVEKIT_API_KEY`,
  `LIVEKIT_API_SECRET` (≥32 characters; must match `keys` in the livekit
  service configuration).
- `TURN_URLS=turn:turn.example.com:3478?transport=udp,turns:turn.example.com:5349?transport=tcp`,
  `TURN_STATIC_AUTH_SECRET` (matching the coturn service),
  `TURN_REALM=turn.example.com`, `TURN_EXTERNAL_IP=<public IP>`.
- Compose requires `REDIS_PASSWORD` to build `REDIS_URL`. Outside Compose
  the app can run without Redis. Push and GIF integrations use `VAPID_*`,
  `TENOR_API_KEY` or `GIPHY_API_KEY`.

Keep secrets outside the repo (`.env` is in `.gitignore`); in compose, the
default values are explicitly for development and **must not** be left on a
public host.

## Reverse proxy and TLS

The proxy terminates TLS for HTTP/WS; UDP media bypasses it.
Use the Caddy profile in the production Compose file for the bundled
proxy. For an external reverse proxy, route the app, API, LiveKit
signaling and file domains to their intended services over a protected
network. An internal service name such as `minio:9000` is only reachable
on the Docker network. Do not expose the MinIO console as a files URL.

Client IP identification: rate limits and session records key on the
client IP, resolved by one resolver
([client-ip.ts](../packages/api/src/lib/client-ip.ts)) feeding Fastify
`trustProxy`, Better Auth `trustedProxies` and the tRPC context. The
operator declares the proxy: `TRUSTED_PROXIES` (comma-separated proxy
IPs/CIDRs; `X-Forwarded-For` is honored only from those socket peers)
or `TRUST_PROXY_HOPS` (appending-proxy count for platforms like Vercel
whose edge addresses cannot be listed; only when the API is reachable
exclusively through them). With neither set the header is ignored and
the socket peer is the client — spoof-proof, but all users behind an
undeclared proxy share its address in per-IP limits. Production
Compose pins the backend subnet (`172.30.0.0/24`, `BACKEND_SUBNET`)
and the Caddy address (`172.30.0.2`, `CADDY_IP`) and defaults
`TRUSTED_PROXIES` to it; changing the subnet means changing all three
together and recreating the Docker network on existing deployments.
Self-host Compose does the same with `172.31.0.2`. An external proxy in
front of `127.0.0.1:3000` needs `TRUSTED_PROXIES` set to the address
the server sees it from (often the Docker bridge gateway), or
`TRUSTED_PROXIES=` (empty) plus `TRUST_PROXY_HOPS=1`.

Notes:

- `LIVEKIT_URL` must be `wss://live.example.com` — a browser on an HTTPS
  page will not connect to `ws://` (mixed content), and `getUserMedia`
  requires a secure context.
- LiveKit Cloud rooms use the SDK's authenticated, server-advertised ICE
  (including managed TURN/TLS); the app does not override them with a
  standalone STUN list or direct-call relay configuration. Self-hosted SFUs
  also use their advertised ICE by default, unless the application provides
  an explicitly configured authenticated external TURN relay (as in the
  bundled coturn deployment). The separate 1:1 peer-to-peer call path still
  needs its own TURN configuration for restrictive networks.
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

- **Postgres**: [back up the active database](deployment.md#backups)
  with retention, off-host copies and a restore rehearsal in a scratch
  database. For a smaller recovery window, consider WAL archiving or PITR.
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
- **Application server**: `REDIS_URL` enables
  [cross-instance events](../packages/api/src/lib/realtime.ts) and
  [shared limits](../packages/api/src/lib/rate-limit.ts). Without
  Redis, limits can fall back to per-instance counters. Test failover,
  stream delivery and effective quotas before adding instances.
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
2. [ ] `.env.production` reviewed, placeholders replaced, public
       HTTPS/WSS origins, `TURN_REALM` and `TURN_EXTERNAL_IP` set.
3. [ ] BuildKit input files updated; no secrets in browser variables.
4. [ ] Image versions pinned and available. Authentication configured
       for Redis, LiveKit and object storage.
5. [ ] A limited bucket user instead of root credentials for uploads.
6. [ ] Service health and object storage initialization checked.
7. [ ] Migrations applied once to the same database the API uses.
8. [ ] Smoke tests: sign-in, upload, live room from two networks, TURN,
       waiting room, broadcaster/viewer roles and a group call.
9. [ ] Scheduled database and object backups plus a scratch restore.
10. [ ] Monitoring for health, errors, disk capacity and UDP bandwidth.

## Runtime checks

- Confirm the health probes work in the pinned LiveKit and coturn images.
  Check the bucket CORS policy from a real browser, not just container logs.
- No LiveKit webhooks (room status relies on API bookkeeping and UI
  polling), no recording (egress), and no SFU moderation beyond token
  grants (the host has `roomAdmin`, but the UI does not call the admin
  API). Consequence: promoting a listener to speaker during a session works
  only after rejoining (a new token with grants), because the participant's
  permissions on the SFU are not updated live.
