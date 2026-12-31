#!/usr/bin/env bash
# Build this site on a server and run it there as a Docker container.
#
#   bash deploy.sh user@host              replace the running container
#   PORT=8080 bash deploy.sh user@host    first deploy, or change the port
#
# A replaced container keeps its port, networks, labels and restart policy.
# The old one is kept, stopped, as "<name>-previous" until the next deploy, and
# comes straight back if the new one does not answer.
set -euo pipefail

host="${1:?Usage: bash deploy.sh user@host}"
name="${NAME:-profile-app}"
cd "$(dirname "$0")"

# Reuse one connection, so a password is asked for only once.
control="/tmp/deploy-$$.sock"
remote() { ssh -o ControlMaster=auto -o ControlPersist=60 -o "ControlPath=$control" "$host" "$@"; }
trap 'ssh -O exit -o "ControlPath=$control" "$host" 2>/dev/null || true' EXIT

echo "Copying the source to $host"
work="$(remote mktemp -d)"
COPYFILE_DISABLE=1 tar --exclude .DS_Store -czf - \
  Dockerfile .dockerignore nginx.conf package.json package-lock.json index.html \
  tailwind.config.js postcss.config.js vite.config.ts tsconfig.json tsconfig.node.json public src |
  remote "tar -xzf - -C '$work'"

remote bash -s -- "$work" "$name" "${PORT:-}" <<'REMOTE'
set -euo pipefail
work="$1" name="$2" port="${3:-}"
previous="$name-previous"
trap 'rm -rf "$work"' EXIT
fail() { echo "Stopped: $*" >&2; exit 1; }
field() { docker container inspect -f "$1" "$name"; }

docker info >/dev/null 2>&1 || fail "this user cannot run Docker here. Add it to the docker group and sign in again."

options=() networks=() policy="unless-stopped" exists=""
if docker container inspect "$name" >/dev/null 2>&1; then
  exists=yes
  project="$(field '{{index .Config.Labels "com.docker.compose.project"}}')"
  if [ -n "$project" ]; then
    fail "$name belongs to the Compose project '$project' in $(field '{{index .Config.Labels "com.docker.compose.project.working_dir"}}'). Deploy it from there. Nothing was changed."
  fi
  [ "$(field '{{len .Mounts}}')" = 0 ] || fail "$name has mounted volumes, which this script does not carry over. Nothing was changed."

  while read -r value; do [ -z "$value" ] || networks+=("$value"); done \
    < <(field '{{range $k, $v := .NetworkSettings.Networks}}{{println $k}}{{end}}')
  while read -r value; do [ -z "$value" ] || options+=(--label "$value"); done \
    < <(field '{{range $k, $v := .Config.Labels}}{{printf "%s=%s\n" $k $v}}{{end}}')
  if [ -z "$port" ]; then
    while read -r value; do [ -z "$value" ] || options+=(-p "$value"); done \
      < <(field '{{range $p, $all := .HostConfig.PortBindings}}{{range $all}}{{if .HostIp}}{{.HostIp}}:{{end}}{{.HostPort}}:{{$p}}{{println}}{{end}}{{end}}')
  fi
  kept="$(field '{{.HostConfig.RestartPolicy.Name}}')"
  case "$kept" in always | unless-stopped | on-failure) policy="$kept" ;; esac
elif [ -z "$port" ]; then
  echo "Containers on this server:" >&2
  docker ps -a --format '  {{.Names}}  {{.Image}}  {{.Ports}}' >&2
  fail "there is no container called $name yet. Choose a port and run: PORT=8080 bash deploy.sh ..."
fi
[ -z "$port" ] || options+=(-p "$port:80")
[ "${#networks[@]}" = 0 ] || options+=(--network "${networks[0]}")

image="$name:$(date +%Y%m%d-%H%M%S)"
echo "Building $image"
docker build -t "$image" "$work"

roll_back() {
  echo "The new container did not work. Its last log lines:" >&2
  docker logs --tail 20 "$name" >&2 2>/dev/null || true
  docker rm -f "$name" >/dev/null 2>&1 || true
  if [ -n "$exists" ]; then
    docker rename "$previous" "$name"
    docker update --restart "$policy" "$name" >/dev/null
    docker start "$name" >/dev/null
    fail "the previous version is running again."
  fi
  fail "the new container was removed."
}

if [ -n "$exists" ]; then
  docker rm -f "$previous" >/dev/null 2>&1 || true
  docker rename "$name" "$previous"
  docker update --restart no "$previous" >/dev/null
  docker stop "$previous" >/dev/null
fi

echo "Starting $name"
docker run -d --name "$name" --restart "$policy" "${options[@]}" "$image" >/dev/null || roll_back
for network in "${networks[@]:1}"; do docker network connect "$network" "$name" || roll_back; done

for _ in $(seq 20); do
  page="$(docker exec "$name" wget -qO- http://127.0.0.1/ 2>/dev/null || true)"
  if [[ "$page" == *'property="og:image"'* ]]; then
    echo "Done. $name is running $image"
    docker ps --filter "name=^/$name\$" --format '  {{.Status}}  {{.Ports}}'
    exit 0
  fi
  sleep 1
done
roll_back
REMOTE
