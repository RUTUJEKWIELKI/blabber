#!/usr/bin/env bash
# Run only INSIDE a disposable CI Postgres service, never against a live database.
# Use that image's pg_dump and pg_restore to keep server/client versions aligned.
set -euo pipefail

if [[ ${CI_RESTORE_DRILL:-} != "ephemeral" || ${POSTGRES_DB:-} != "blabber_test" || ${POSTGRES_USER:-} != "blabber" ]]; then
  echo "Refusing to run outside the isolated blabber_test fixture" >&2
  exit 2
fi
# Do not inherit host, service files or alternate DSNs from the calling shell.
export PGHOST=127.0.0.1 PGPORT=5432 PGUSER=blabber PGDATABASE=postgres
unset PGHOSTADDR PGSERVICE PGSERVICEFILE PGOPTIONS PGPASSFILE
export PGPASSWORD="${POSTGRES_PASSWORD:?Missing test service password}"
export PGCONNECT_TIMEOUT=5

query() { psql -X -w -v ON_ERROR_STOP=1 -Atq -d "$@"; }
# Never write to the migration baseline. Fixed names deliberately abort
# if a previous drill's databases still exist. The CI service is ephemeral.
createdb -w --template=blabber_test blabber_drill_source
createdb -w --template=template0 blabber_drill_restore
query blabber_drill_source <<'SQL'
INSERT INTO "user" (id, name, email, "updatedAt")
VALUES ('drill-author', 'Restore canary', 'drill@example.test', now());
INSERT INTO post (id, "authorId", content, "updatedAt")
VALUES ('drill-post', 'drill-author', 'Synthetic private canary', now());
INSERT INTO post_meta_social ("postId", "authorId", visibility, "updatedAt")
VALUES ('drill-post', 'drill-author', 'onlyMe', now());
INSERT INTO post_publish_receipt ("authorId", "keyHash", "payloadHash", "postId")
VALUES ('drill-author', 'test-key-hash', 'test-payload-hash', 'drill-post');
SQL

# Stream the dump directly. No archives are written to disk or exported as artifacts.
pg_dump -w --format=custom --no-privileges blabber_drill_source |
  pg_restore -w --exit-on-error --single-transaction --no-owner --no-privileges --dbname=blabber_drill_restore

ledger() {
  query "$1" -c 'SELECT migration_name, checksum FROM _prisma_migrations WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL ORDER BY 1, 2'
}
before="$(ledger blabber_test)"
after="$(ledger blabber_drill_restore)"
if [[ -z "$before" || "$before" != "$after" ]]; then
  echo "Missing or inconsistent migration history on the restored database" >&2
  exit 1
fi

query blabber_drill_restore <<'SQL'
DO $$
BEGIN
  IF EXISTS (SELECT FROM _prisma_migrations WHERE finished_at IS NULL AND rolled_back_at IS NULL) THEN
    RAISE EXCEPTION 'Unfinished migration after restore';
  END IF;
  IF NOT EXISTS (
    SELECT FROM post p JOIN "user" u ON u.id = p."authorId"
    JOIN post_meta_social m ON m."postId" = p.id AND m."authorId" = u.id
    JOIN post_publish_receipt r ON r."postId" = p.id AND r."authorId" = u.id
    WHERE r."keyHash" = 'test-key-hash' AND r."payloadHash" = 'test-payload-hash'
      AND u.id = 'drill-author' AND p.id = 'drill-post' AND p.content = 'Synthetic private canary'
      AND m.visibility = 'onlyMe'
  ) THEN
    RAISE EXCEPTION 'Restored post, author, receipt or private audience differs';
  END IF;
END $$;
-- Prove rollback of a real write in the restored copy, not a down migration.
BEGIN;
DELETE FROM post_publish_receipt WHERE "postId" = 'drill-post';
UPDATE post_meta_social SET visibility = 'public' WHERE "postId" = 'drill-post';
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM post_meta_social WHERE "postId" = 'drill-post' AND visibility = 'public') THEN
    RAISE EXCEPTION 'Rollback fixture did not change';
  END IF;
END $$;
ROLLBACK;
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM post_meta_social WHERE "postId" = 'drill-post' AND visibility = 'onlyMe') THEN
    RAISE EXCEPTION 'Transaction rollback lost the private audience';
  END IF;
  IF NOT EXISTS (SELECT FROM post_publish_receipt WHERE "postId" = 'drill-post' AND "authorId" = 'drill-author') THEN
    RAISE EXCEPTION 'Transaction rollback lost the publication receipt';
  END IF;
END $$;
SQL
echo "Restored migration ledger, author, private post, audience and receipt; write rollback verified."
