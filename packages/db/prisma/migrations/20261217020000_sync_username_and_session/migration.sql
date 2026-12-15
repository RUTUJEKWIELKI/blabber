-- Align migration history with the current Prisma schema.
--
-- This database was originally created with `prisma db push` against the
-- then-current schema, so two differences were never captured in a migration:
--   * `user.username` is optional in schema.prisma (`String? @unique`)
--   * `session.impersonatedBy` no longer exists in schema.prisma
-- Both statements are idempotent so the migration also applies cleanly to a
-- database that never had `impersonatedBy`.

ALTER TABLE "user" ALTER COLUMN "username" DROP NOT NULL;

ALTER TABLE "session" DROP COLUMN IF EXISTS "impersonatedBy";
