#!/bin/sh
set +x
set -eu

password=${IC_DB_PASSWORD:?Missing self-host database password. Run the hosting wizard.}
case "$password" in
  *[!0-9a-f]*)
    printf '%s\n' 'Invalid self-host database password format.' >&2
    exit 1
    ;;
esac
if [ "${#password}" -ne 64 ]; then
  printf '%s\n' 'Invalid self-host database password length.' >&2
  exit 1
fi

# Construct the runtime URI without putting a credential in the image
# or a connection string with credentials in the Compose configuration.
DATABASE_URL=$(printf 'postgresql://%s:%s@%s/%s' incommon "$password" postgres:5432 incommon)
unset IC_DB_PASSWORD password
export DATABASE_URL
exec "$@"
