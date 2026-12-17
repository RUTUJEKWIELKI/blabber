#!/usr/bin/env bash
# Verify connection isolation and cleanup without starting Docker.
set -euo pipefail
cd "$(dirname "$0")/.."
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
export PATH="$tmp:$PATH" VERIFY_TEST_LOG="$tmp/actions"
cat > "$tmp/docker" <<'STUB'
#!/usr/bin/env bash
printf '%s\n' "$*" >> "$VERIFY_TEST_LOG"
if [[ "$*" == *"CREATE DATABASE"* && "${VERIFY_TEST_EXISTS:-0}" == 1 ]]; then
  exit 1
fi
if [[ "$*" == *'-d isolated_test'* ]]; then
  cat >/dev/null
fi
STUB
cat > "$tmp/pnpm" <<'STUB'
#!/usr/bin/env bash
set -eu
printf '%s\n' "$*" >> "$VERIFY_TEST_LOG"
[[ "$DATABASE_URL" == 'postgresql://test%40role:pw%3A%40%2F@127.0.0.1:55432/isolated_test?schema=public' ]]
[[ "$DATABASE_URL_UNPOOLED" == "$DATABASE_URL" ]]
if [[ "$*" == 'exec prisma migrate deploy' && "${VERIFY_TEST_FAIL:-0}" == 1 ]]; then
  exit 1
fi
STUB
chmod +x "$tmp/docker" "$tmp/pnpm"
export POSTGRES_USER='test@role' POSTGRES_PASSWORD='pw:@/' POSTGRES_PORT=55432
export DATABASE_URL='postgresql://original.invalid/local' DATABASE_URL_UNPOOLED='postgresql://original.invalid/direct'

VERIFY_DB=isolated_test bash scripts/verify-migrations.sh >/dev/null
grep -q 'exec prisma migrate status' "$VERIFY_TEST_LOG"
grep -q 'DROP DATABASE IF EXISTS "isolated_test"' "$VERIFY_TEST_LOG"

: > "$VERIFY_TEST_LOG"
if VERIFY_DB=isolated_test VERIFY_TEST_EXISTS=1 bash scripts/verify-migrations.sh >/dev/null; then
  echo 'Expected refusal to reuse a database' >&2
  exit 1
fi
if grep -Eq 'DROP DATABASE|migrate deploy' "$VERIFY_TEST_LOG"; then
  echo "Unexpected changes after creation refusal" >&2
  exit 1
fi

: > "$VERIFY_TEST_LOG"
if VERIFY_DB=isolated_test VERIFY_TEST_FAIL=1 bash scripts/verify-migrations.sh >/dev/null; then
  echo 'Expected migration failure to propagate' >&2
  exit 1
fi
grep -q 'DROP DATABASE IF EXISTS "isolated_test"' "$VERIFY_TEST_LOG"

: > "$VERIFY_TEST_LOG"
if VERIFY_DB=application bash scripts/verify-migrations.sh >/dev/null 2>&1; then
  echo 'Expected rejection of an unscoped database name' >&2
  exit 1
fi
test ! -s "$VERIFY_TEST_LOG"
echo 'Migration verifier isolation and cleanup passed.'
