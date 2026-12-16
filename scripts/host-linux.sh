#!/usr/bin/env bash
# Guided, single-host install. No sudo, router, DNS or firewall automation.
set +x
set -euo pipefail
umask 077

usage() {
  cat <<'HELP'
Usage: bash scripts/host-linux.sh [--public] [--dry-run | --stop | --help]
  Default    Start/update a private instance at http://localhost:8080
  --public   Separate instance with public HTTPS; requires your own domain
  --dry-run  Explain steps without writing files or contacting Docker
  --stop     Stop this instance without deleting data or certificates
Requires a local Docker Engine 28+ with Compose v2 plugin, curl and openssl.
Only the core app is included. External integrations, uploads, mail, media
servers, billing and the separate documentation site are not configured.
HELP
}
fail() { printf 'Error: %s\n' "$*" >&2; exit 1; }
forwarding() {
  cat <<'NAT'
Public hosting checklist (manual, only on networks you administer):
  1. Reserve a LAN address for this host. Point the domain's DNS A record
     at your public IPv4. Add AAAA only with working IPv6 and firewall rules.
  2. In your router's NAT/Port Forwarding page, forward TCP 80 to this host's
     TCP 80 and TCP 443 to TCP 443. Permit only these web ports as needed.
     Check Docker's own firewall rules too. Never forward DB, proxy, admin
     or app-internal ports (5432, 2019, 2112, 3000, 8080).
  3. Double NAT needs both routers. With CGNAT, ask your ISP for a public IP
     instead. Do not enable DMZ or UPnP. Caddy needs public DNS and inbound
     reachability to request and renew a certificate.
  4. Test HTTPS on a phone off Wi-Fi. Remove both forwards, DNS and firewall
     exceptions when retiring the public instance.
NAT
}

mode=local
action=start
for arg in "$@"; do
  case "$arg" in
    --public) mode=public ;;
    --dry-run|--stop)
      [[ $action == start ]] || fail 'Choose either --dry-run or --stop.'
      action=${arg#--} ;;
    --help|-h) usage; exit 0 ;;
    *) usage >&2; exit 2 ;;
  esac
done

root=$(cd -P -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)
stack=$root/deploy/self-host
project=incommon-$mode
dir=${HOME:?Set HOME to a private directory}/.config/incommon
settings=$dir/$mode.env
origin=http://localhost:8080
if [[ $mode == public ]]; then origin='https://<your-domain>'; fi

if [[ $action == dry-run ]]; then
  usage
  printf '\nPlan for %s (%s):\n' "$project" "$origin"
  printf '1. Check Docker. Generate or reuse private settings: %s\n' "$settings"
  echo '2. Build the web and API images. Start internal PostgreSQL and wsproxy.'
  echo '3. Apply tracked Prisma migrations to this project-specific PostgreSQL volume.'
  echo '4. Start the API. Caddy serves the SPA after /health confirms the DB.'
  if [[ $mode == public ]]; then forwarding; else echo 'Only 127.0.0.1:8080 is published. No port forwarding.'; fi
  exit 0
fi

echo '1/5  Checking the local Docker installation'
command -v docker >/dev/null || fail 'Install Docker with the Compose plugin, then retry.'
docker compose version >/dev/null || fail 'The Docker Compose plugin is required.'
endpoint=${DOCKER_HOST:-}
if [[ -z $endpoint || -n ${DOCKER_CONTEXT:-} ]]; then
  endpoint=$(docker context inspect --format '{{.Endpoints.docker.Host}}') || fail 'Cannot read Docker context.'
fi
[[ $endpoint == unix://* ]] || fail 'Use a local Docker context with a Unix socket.'
version=$(docker version --format '{{.Server.Version}}') || fail 'Start Docker, then retry.'
if [[ $action == start ]]; then
  major=${version%%.*}
  [[ $major =~ ^[0-9]+$ && $major -ge 28 ]] || fail 'Update Docker Engine to 28+ for loopback isolation.'
  for dep in curl openssl; do command -v "$dep" >/dev/null || fail "Install $dep first."; done
fi

# Never source a dotenv file. Disable inherited overrides of this isolated project.
unset IC_ADMIN_PASSWORD IC_APP_PASSWORD IC_AUTH_SECRET IC_ORIGIN COMPOSE_PROFILES COMPOSE_ENV_FILES
dc() {
  docker compose -p "$project" --env-file "$settings" -f "$stack/compose.yaml" -f "$stack/$mode.yaml" "$@"
}
valid_domain() {
  local pattern='^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$'
  [[ ${#1} -le 253 && $1 =~ $pattern && $1 != *.local && $1 != *.localhost ]]
}

echo '2/5  Choosing an isolated instance'
[[ ! -L "$dir" && ! -L "$settings" ]] || fail 'Refusing a symlinked configuration.'
if [[ -e $settings ]]; then
  [[ -f $settings && -O $settings && -O $dir ]] || fail 'Check configuration ownership.'
  chmod 700 "$dir"
  chmod 600 "$settings"
  # This is a fixed-format, wizard-owned file, not arbitrary Compose input.
  awk -F= '
    NR==1 && $1=="IC_ADMIN_PASSWORD" && NF==2 && length($2)==64 && $2~/^[0-9a-f]+$/ {ok++}
    NR==2 && $1=="IC_APP_PASSWORD" && NF==2 && length($2)==64 && $2~/^[0-9a-f]+$/ {ok++}
    NR==3 && $1=="IC_AUTH_SECRET" && NF==2 && length($2)==64 && $2~/^[0-9a-f]+$/ {ok++}
    NR==4 && $1=="IC_ORIGIN" && NF==2 && $2~/^[a-z0-9.:\/-]+$/ {ok++}
    END {exit !(NR==4 && ok==4)}
  ' "$settings" || fail 'Invalid settings. Restore your original private file; do not rotate database credentials.'
  saved=$(sed -n 's/^IC_ORIGIN=//p' "$settings")
  if [[ $mode == public ]]; then
    domain=${saved#https://}
    [[ $saved == https://* ]] && valid_domain "$domain" || fail 'Invalid saved domain.'
    origin=$saved
  else
    [[ $saved == "$origin" ]] || fail 'Expected the localhost origin.'
  fi
elif [[ $action == stop ]]; then
  fail 'No settings for this instance. Check --public and your HOME.'
elif [[ $mode == public ]]; then
  read -r -p 'Your public DNS name (lowercase, no protocol or path): ' domain
  valid_domain "$domain" || fail 'Enter a public hostname such as social.example.org.'
  origin=https://$domain
fi
printf 'Project: %s  URL: %s\n' "$project" "$origin"
if [[ $action == stop ]]; then
  dc down
  echo 'Stopped. Data, certificates and private settings were retained.'
  if [[ $mode == public ]]; then echo 'Remove router forwards and firewall exceptions if no longer needed.'; fi
  exit 0
fi

echo 'This will build the core app and apply database migrations. Back up existing data first.'
echo 'No mail, uploads, payment provider, TURN, LiveKit or separate docs service is set up.'
if [[ $mode == public ]]; then
  forwarding
  echo 'WARNING: Public registration will be open. Docker publishes TCP 80/443 on all interfaces.'
  read -r -p 'Type the domain again to approve this public installation: ' answer
  [[ $answer == "$domain" ]] || fail 'Cancelled.'
else
  read -r -p 'Start on 127.0.0.1:8080 only? [y/N] ' answer
  [[ $answer == y || $answer == Y ]] || fail 'Cancelled.'
fi
if [[ ! -e $settings ]]; then
  mkdir -p "$dir"
  [[ -O $dir && ! -L $dir ]] || fail 'Expected a private settings directory.'
  chmod 700 "$dir"
  tmp=$(mktemp "$dir/.host.XXXXXXXX")
  trap 'rm -f -- "$tmp"' EXIT
  for key in IC_ADMIN_PASSWORD IC_APP_PASSWORD IC_AUTH_SECRET; do
    value=$(openssl rand -hex 32)
    [[ $value =~ ^[0-9a-f]{64}$ ]] || fail 'Secret generation failed.'
    printf '%s=%s\n' "$key" "$value" >>"$tmp"
  done
  unset value
  printf 'IC_ORIGIN=%s\n' "$origin" >>"$tmp"
  ln "$tmp" "$settings" || fail 'Could not create settings without overwriting existing credentials.'
fi
printf 'Keep this file private and back it up with your database: %s\n' "$settings"
dc config --quiet
echo '3/5  Building images and waiting for the private database'
dc build server edge
dc up -d --wait --wait-timeout 120 postgres wsproxy
echo '4/5  Migrating the local database, then starting the app'
dc run --rm --no-deps -T -w /app/packages/db server ./node_modules/.bin/prisma migrate deploy
dc up -d --wait --wait-timeout 150 server edge
echo '5/5  Checking the web page and database through Caddy'
if [[ $mode == public ]]; then
  address="$domain:443:127.0.0.1"
  echo 'Waiting for HTTPS. If issuance fails, check DNS and inbound TCP 80/443.'
else
  address=localhost:8080:127.0.0.1
fi
probe() { curl -q --noproxy '*' --resolve "$address" --fail --silent --max-time 5 "$origin$1"; }
for ((i=0; i<30; i++)); do
  if health=$(probe /health) && [[ $health == *'"db":"ok"'* ]] && probe / >/dev/null; then
    printf 'Ready: %s\n' "$origin"
    if [[ $mode == public ]]; then echo 'Now verify external reachability on a phone using mobile data.'; fi
    stop_flag=
    if [[ $mode == public ]]; then stop_flag="--public "; fi
    echo "Stop without deleting data: bash scripts/host-linux.sh ${stop_flag}--stop"
    exit 0
  fi
  sleep 2
done
dc ps
fail "Could not verify $origin/health. Containers may still be running. Check status and local logs privately."
