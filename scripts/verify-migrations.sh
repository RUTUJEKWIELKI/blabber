#!/usr/bin/env bash
# Weryfikacja migracji na CZYSTEJ bazie (wymaga Dockera i pnpm).
# Użycie: ./scripts/verify-migrations.sh
set -euo pipefail
cd "$(dirname "$0")/.."
docker compose up -d postgres redis minio livekit coturn
echo "Czekam na Postgresa..."
for i in $(seq 1 30); do
  docker compose exec -T postgres pg_isready -U "${POSTGRES_USER:-incommon}" && break
  sleep 2
done
export DATABASE_URL="${DATABASE_URL:-postgresql://incommon:incommon@localhost:5432/incommon}"
pnpm run db:generate
# Czysta baza: reset tylko na bazie testowej wskazanej przez DATABASE_URL.
# UWAGA: destrukcyjne dla tej bazy — nie uruchamiać na produkcji.
(cd packages/db && pnpm exec prisma migrate reset --force --skip-seed)
(cd packages/db && pnpm exec prisma migrate status)
echo "OK: migracje zastosowane na czystej bazie."
