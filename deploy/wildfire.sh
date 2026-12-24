#!/usr/bin/env bash
# Everything a hosted Wildfire Watch needs, one word at a time:
#
#   sudo ./deploy/wildfire.sh setup            install, ask three questions, start
#   sudo ./deploy/wildfire.sh check            test the site through its real address
#   sudo ./deploy/wildfire.sh update           get the newest version and switch to it
#   sudo ./deploy/wildfire.sh rollback         go back to the version before
#   sudo ./deploy/wildfire.sh people           who has a login
#   sudo ./deploy/wildfire.sh invite NAME...   links for new people (--admin: may invite)
#   sudo ./deploy/wildfire.sh remove NAME...   end somebody's login
#   sudo ./deploy/wildfire.sh backup           save the logins and the daily fire tables
#   sudo ./deploy/wildfire.sh restore FILE     put them back
#   sudo ./deploy/wildfire.sh status | logs | stop | start
#
# Written for Ubuntu 24.04, where `setup` installs Docker from Ubuntu's own
# packages when it is missing. On another system install Docker with its compose
# plugin first. The settings are kept in deploy/.env.
set -euo pipefail

HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
REPO=$(dirname "$HERE")
SETTINGS=$HERE/.env
IMAGE=wildfire-watch

say() { printf '\n%s\n' "$*"; }
stop_with() {
  printf '\nStopped: %s\n' "$*" >&2
  exit 1
}
compose() { docker compose --project-directory "$HERE" -f "$HERE/compose.yaml" "$@"; }
in_app() { compose exec -T app node "$@"; }

setting() { sed -n "s/^$1=//p" "$SETTINGS" 2>/dev/null | tail -n 1; }
set_setting() {
  local rest
  rest=$(grep -v "^$1=" "$SETTINGS" 2>/dev/null || true)
  (umask 077 && printf '%s\n%s=%s\n' "$rest" "$1" "$2" | sed '/^$/d' >"$SETTINGS.new")
  mv "$SETTINGS.new" "$SETTINGS"
}
need_settings() { [ -n "$(setting DOMAIN)" ] || stop_with "run '$0 setup' first."; }

ask() { # ask VARIABLE "question" "answer when empty"
  local answer=${!1:-}
  if [ -z "$answer" ] && [ -t 0 ]; then
    read -r -p "$2${3:+ [$3]}: " answer
  fi
  printf -v "$1" '%s' "${answer:-$3}"
}

install_docker() {
  if docker compose version >/dev/null 2>&1; then return; fi
  local yourself='install Docker with its compose plugin (https://docs.docker.com/engine/install/), then run this again.'
  command -v apt-get >/dev/null || stop_with "$yourself"
  say 'Installing Docker...'
  # In its first minutes a new server installs its own updates, and nothing else
  # can be installed meanwhile.
  local tries=0
  until apt-get update -q; do
    tries=$((tries + 1))
    [ "$tries" -lt 60 ] || stop_with "$yourself"
    echo 'Not yet: this server may still be installing its own updates. Trying again in 10 seconds...'
    sleep 10
  done
  DEBIAN_FRONTEND=noninteractive apt-get -o DPkg::Lock::Timeout=600 install -y -q \
    docker.io docker-compose-v2 docker-buildx || stop_with "$yourself"
  systemctl enable --now docker
}

# Building needs about 2 GB; a small server gets a swap file to do it in.
enough_memory() {
  local kb
  kb=$(awk '/^(MemTotal|SwapTotal):/ {sum += $2} END {print sum}' /proc/meminfo)
  if [ "$kb" -ge 3800000 ] || [ -e /swapfile ]; then return; fi
  say 'This server has little memory: adding a 4 GB swap file (/swapfile)...'
  fallocate -l 4G /swapfile
  chmod 600 /swapfile
  mkswap /swapfile >/dev/null
  swapon /swapfile
  echo '/swapfile none swap sw 0 0' >>/etc/fstab
}

this_version() { git -c safe.directory="$REPO" -C "$REPO" rev-parse --short=10 HEAD 2>/dev/null || date -u +%Y%m%d%H%M%S; }

build() { # build VERSION
  say "Building version $1 (a few minutes)..."
  docker build -f "$HERE/Dockerfile" -t "$IMAGE:$1" "$REPO"
}

# Start VERSION on the side, with nothing in it and out of reach, so that one
# that cannot start never takes the place of the one that runs.
try_out() {
  local id state
  id=$(docker run -d --read-only --tmpfs /tmp --cap-drop ALL \
    -e WILDFIRE_ORIGIN="https://$(setting DOMAIN)" "$IMAGE:$1")
  for _ in $(seq 90); do
    state=$(docker inspect -f '{{.State.Status}} {{.State.Health.Status}}' "$id")
    case $state in
      'running healthy')
        docker rm -fv "$id" >/dev/null
        return
        ;;
      exited*) break ;;
    esac
    sleep 1
  done
  docker logs --tail 30 "$id" >&2
  docker rm -fv "$id" >/dev/null
  return 1
}

healthy() {
  local id state
  for _ in $(seq 60); do
    id=$(compose ps -q app)
    state=$(docker inspect -f '{{.State.Health.Status}}' "$id" 2>/dev/null || true)
    [ "$state" = healthy ] && return
    sleep 2
  done
  return 1
}

# Start VERSION; if it does not come up, go back to what ran before.
switch_to() {
  local before
  before=$(setting WILDFIRE_VERSION)
  try_out "$1" || stop_with "version $1 does not start.${before:+ Version $before is still running.}"
  set_setting WILDFIRE_VERSION "$1"
  # The app first. Caddy holds every visitor until the app answers again, so
  # replacing Caddy too, on the rare day it changes, must wait until then.
  compose up -d --no-deps app
  if healthy; then
    compose up -d --remove-orphans
    if [ -n "$before" ] && [ "$before" != "$1" ]; then
      set_setting WILDFIRE_PREVIOUS "$before"
    fi
    return
  fi
  compose logs --tail 30 app >&2
  if [ -n "$before" ] && [ "$before" != "$1" ]; then
    set_setting WILDFIRE_VERSION "$before"
    compose up -d
    stop_with "version $1 did not start. Version $before is running again."
  fi
  stop_with "version $1 did not start; see above."
}

# Keep the version that runs and the one before it.
tidy() {
  local tag
  docker images --format '{{.Tag}}' "$IMAGE" | while read -r tag; do
    case $tag in
      "$(setting WILDFIRE_VERSION)" | "$(setting WILDFIRE_PREVIOUS)") ;;
      *) docker image rm "$IMAGE:$tag" >/dev/null 2>&1 || true ;;
    esac
  done
  # What builds leave behind, 1 to 2 GB each time, would fill a small disk in months.
  docker builder prune -f --filter until=24h >/dev/null 2>&1 || true
}

setup() {
  [ "$(id -u)" = 0 ] || stop_with "run it with sudo: sudo $0 setup"
  touch "$SETTINGS"
  chmod 600 "$SETTINGS"
  DOMAIN=${DOMAIN:-$(setting DOMAIN)}
  WILDFIRE_CONTACT=${WILDFIRE_CONTACT:-$(setting WILDFIRE_CONTACT)}
  WILDFIRE_ADMIN=${WILDFIRE_ADMIN:-$(setting WILDFIRE_ADMIN)}
  local address
  # Only an address the internet can reach: many clouds show a private one here.
  address=$(hostname -I 2>/dev/null | tr ' ' '\n' | grep -E '^[0-9.]+$' |
    grep -vE '^(10|127|192\.168|169\.254|172\.(1[6-9]|2[0-9]|3[01])|100\.(6[4-9]|[7-9][0-9]|1[01][0-9]|12[0-7]))\.' | head -n 1 || true)
  say 'The address people will type, such as fires.example.org. It must already lead to this server.'
  if [ -n "$address" ]; then
    echo 'No domain yet? Press Enter for a free address to try things out with.'
  else
    echo 'No domain yet? Use the public IP address of this server with dashes, and .sslip.io'
    echo 'after it: for 203.0.113.7 that is 203-0-113-7.sslip.io'
  fi
  ask DOMAIN 'Address' "${address:+${address//./-}.sslip.io}"
  DOMAIN=$(printf '%s' "$DOMAIN" | sed -E 's#^https?://##; s#/.*$##' | tr '[:upper:]' '[:lower:]')
  [[ $DOMAIN =~ ^[a-z0-9]([a-z0-9.-]*[a-z0-9])$ ]] || stop_with "'$DOMAIN' is not an address."
  getent hosts "$DOMAIN" >/dev/null || say "Note: $DOMAIN leads nowhere yet. Until it does, there is no certificate and no site."
  echo 'An email address where people can ask for help. Everybody who is invited sees it, and'
  echo 'it is given to the certificate authority (Let’s Encrypt).'
  ask WILDFIRE_CONTACT 'Email' ''
  [[ $WILDFIRE_CONTACT =~ ^[^[:space:]@]+@[^[:space:]@]+$ ]] || stop_with 'an email address is needed.'
  ask WILDFIRE_ADMIN 'Your login name' admin
  set_setting DOMAIN "$DOMAIN"
  set_setting ACME_EMAIL "${ACME_EMAIL:-$WILDFIRE_CONTACT}"
  set_setting WILDFIRE_CONTACT "$WILDFIRE_CONTACT"
  set_setting WILDFIRE_ADMIN "$WILDFIRE_ADMIN"

  install_docker
  enough_memory
  local version
  version=$(this_version)
  build "$version"
  switch_to "$version"
  tidy
  say "Running at https://$DOMAIN"
  if [ "$(in_app deploy/people.mjs list | grep -cE 'may invite +last here')" = 0 ]; then
    echo 'Open this link to choose your password. It works once, for 7 days:'
    in_app deploy/people.mjs invite "$WILDFIRE_ADMIN" --admin | sed -n 1p
  fi
  echo "Then test it: sudo $0 check"
}

update() {
  need_settings
  say 'Fetching the newest version...'
  git -c safe.directory="$REPO" -C "$REPO" pull --ff-only
  local version
  version=$(this_version)
  build "$version"
  switch_to "$version"
  tidy
  say "Version $version is running. To go back: sudo $0 rollback"
}

rollback() {
  need_settings
  local previous
  previous=$(setting WILDFIRE_PREVIOUS)
  [ -n "$previous" ] || stop_with 'there is no earlier version.'
  docker image inspect "$IMAGE:$previous" >/dev/null 2>&1 || stop_with "version $previous is no longer here."
  switch_to "$previous"
  say "Version $previous is running again."
}

# Not `grep -q`: it would leave early, and a long list would then count as a
# failure (pipefail).
holds_logins() { tar -tzf "$1" | grep '^accounts/people.json$' >/dev/null; }

backup() {
  need_settings
  local file
  file=$HERE/backups/wildfire-$(date -u +%Y-%m-%d-%H%M%S).tar.gz
  mkdir -p "$HERE/backups"
  chmod 700 "$HERE/backups"
  (umask 077 && compose exec -T app tar -C /data -cz accounts archive >"$file")
  holds_logins "$file" || stop_with 'the backup has no logins in it.'
  # Each one holds everything, so a few are enough here.
  local old
  printf '%s\n' "$HERE"/backups/wildfire-*.tar.gz | sort -r | tail -n +6 |
    while read -r old; do rm -f -- "$old"; done
  say "Saved to $file. Keep a copy somewhere else (here, the last five stay)."
}

restore() {
  need_settings
  [ -f "${1:-}" ] || stop_with "name the file: sudo $0 restore deploy/backups/wildfire-....tar.gz"
  holds_logins "$1" || stop_with 'that file is not a backup of this site.'
  compose exec -T app tar -C /data -xz <"$1"
  say 'The logins are back as they were then, and so are the daily fire tables.'
}

command=${1:-}
[ $# -gt 0 ] && shift
case $command in
  setup | update | rollback | backup) "$command" ;;
  restore) restore "$@" ;;
  check) need_settings && in_app deploy/smoke.mjs ;;
  people) need_settings && in_app deploy/people.mjs list ;;
  invite | remove) need_settings && in_app deploy/people.mjs "$command" "$@" ;;
  status) need_settings && compose ps && compose stats --no-stream ;;
  logs) need_settings && compose logs --tail 200 -f ;;
  stop) need_settings && compose stop ;;
  start) need_settings && compose up -d ;;
  *)
    sed -n '2,/^set -/{/^set -/d;s/^# \{0,1\}//;p;}' "$0"
    [ -z "$command" ] || [ "$command" = help ] || exit 2
    ;;
esac
