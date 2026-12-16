FROM node:24-slim AS workspace
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates \
    && rm -rf /var/lib/apt/lists/* && npm install -g pnpm@12.26.0
WORKDIR /app
COPY . .
# No real runtime credentials enter the build. Prisma generate does not connect.
RUN pnpm install --frozen-lockfile && \
    DATABASE_URL=postgresql://localhost/build_only pnpm --filter @blabber/db build

FROM workspace AS server
WORKDIR /app/apps/server
COPY --chmod=0555 deploy/self-host/docker-entrypoint.sh /usr/local/bin/incommon-entrypoint
USER node
ENTRYPOINT ["/usr/local/bin/incommon-entrypoint"]
# Use the same module graph as the unbundled server and the local CI transport.
CMD ["node", "--import", "../../packages/db/self-host.mjs", "--import", "tsx", "src/index.ts"]

FROM workspace AS frontend
RUN pnpm --filter web build

FROM caddy:2.11.9-alpine AS edge
COPY --from=frontend /app/apps/web/dist /srv
COPY deploy/self-host/Caddyfile /etc/caddy/Caddyfile
