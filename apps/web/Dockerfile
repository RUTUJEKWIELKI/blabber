FROM node:26-slim AS builder
RUN npm install -g pnpm@12
WORKDIR /app

COPY . .
# Only the web app's own env (public VITE_* values, see
# apps/web/.env.schema) is mounted. Server secrets must never enter
# this build: anything Vite can read can end up in the public bundle.
RUN --mount=type=secret,id=web_env,target=/app/apps/web/.env.local --mount=type=cache,target=/pnpm-store pnpm install --store-dir /pnpm-store

# Public web configuration only (all values ship in the bundle).
ARG VITE_SERVER_URL
ARG VITE_FOR_YOU_PREFERENCES_ENABLED=false
ARG VITE_E2EE_EXPERIMENTAL=false
ARG VITE_E2EE_ACCOUNT_ENABLED=false
ARG VITE_E2EE_CONVERSATION_CUTOVER_ENABLED=false
ARG VITE_E2EE_MATRIX_HOMESERVER
ARG VITE_WEB_VITALS_ENDPOINT
ARG VITE_PUBLIC_STATUS_URL
ENV VITE_SERVER_URL=${VITE_SERVER_URL}
ENV VITE_FOR_YOU_PREFERENCES_ENABLED=${VITE_FOR_YOU_PREFERENCES_ENABLED}
ENV VITE_E2EE_EXPERIMENTAL=${VITE_E2EE_EXPERIMENTAL}
ENV VITE_E2EE_ACCOUNT_ENABLED=${VITE_E2EE_ACCOUNT_ENABLED}
ENV VITE_E2EE_CONVERSATION_CUTOVER_ENABLED=${VITE_E2EE_CONVERSATION_CUTOVER_ENABLED}
ENV VITE_E2EE_MATRIX_HOMESERVER=${VITE_E2EE_MATRIX_HOMESERVER}
ENV VITE_WEB_VITALS_ENDPOINT=${VITE_WEB_VITALS_ENDPOINT}
ENV VITE_PUBLIC_STATUS_URL=${VITE_PUBLIC_STATUS_URL}
ENV NODE_ENV=production
RUN --mount=type=secret,id=web_env,target=/app/apps/web/.env.local cd apps/web && pnpm run build

FROM nginx:alpine AS runner
COPY --from=builder /app/apps/web/dist /usr/share/nginx/html
COPY apps/web/nginx.conf /etc/nginx/conf.d/default.conf
EXPOSE 80
CMD ["nginx", "-g", "daemon off;"]
