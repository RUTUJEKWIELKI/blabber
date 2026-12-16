#!/usr/bin/env bash
# Offline CLI tests. Never call a Docker daemon or make real HTTP requests.
set -euo pipefail
cd "$(dirname "$0")/.."
tmp=$(mktemp -d)
trap 'rm -rf -- "$tmp"' EXIT
export HOME=$tmp/home PATH=$tmp:$PATH RECORD=$tmp/actions
unset DOCKER_CONTEXT DOCKER_HOST
mkdir "$HOME"
cat >"$tmp/docker" <<'MOCK'
#!/usr/bin/env bash
echo "$*" >>"$RECORD"
case "$1" in
  context) echo unix:///var/run/docker.sock ;;
  version) echo 28.1.0 ;;
  compose) if [[ $* == *'migrate deploy'* && -n ${FAIL_MIGRATION:-} ]]; then exit 1; fi ;;
  *) exit 2 ;;
esac
MOCK
cat >"$tmp/curl" <<'MOCK'
#!/usr/bin/env bash
echo "$*" >>"$RECORD"
echo '{"db":"ok"}'
MOCK
chmod +x "$tmp/docker" "$tmp/curl"
wizard() { bash scripts/host-linux.sh "$@" >>"$tmp/output" 2>&1; }
reject() { if wizard "$@"; then echo 'Expected failure' >&2; exit 1; fi; }

wizard --dry-run
wizard --public --dry-run
reject --dry-run --stop
[[ ! -e $RECORD && ! -e $HOME/.config ]]
DOCKER_HOST=ssh://untrusted reject </dev/null
reject <<<n
reject --public <<<'https://example.org/path'
reject --public <<< $'social.example.org\nno'
[[ ! -e $HOME/.config ]]
wizard <<<y
config=$HOME/.config/incommon/local.env
cp "$config" "$tmp/original"
grep -q '127.0.0.1' "$RECORD"
grep -q 'migrate deploy' "$RECORD"
grep -q 'http://localhost:8080/health' "$RECORD"
! grep -q public.yaml "$RECORD"
wizard <<<y
cmp "$config" "$tmp/original"
wizard --public <<< $'social.example.org\nsocial.example.org'
grep -q 'https://social.example.org/health' "$RECORD"
wizard --public --stop
wizard --stop
grep -q 'local.yaml down$' "$RECORD"
grep -q 'public.yaml down$' "$RECORD"
if grep -qE 'down .*-[^ ]*v|--volumes|[a-f0-9]{64}' "$tmp/output" "$RECORD"; then exit 1; fi
: >"$RECORD"
FAIL_MIGRATION=1 reject <<<y
if grep -q 'server edge$' <(grep 'up -d' "$RECORD"); then exit 1; fi
printf 'IC_ORIGIN=$(touch %s)\n' "$tmp/executed" >>"$config"
reject <<<y
[[ ! -e $tmp/executed ]]
echo 'Self-host wizard checks passed.'
