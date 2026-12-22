#!/usr/bin/env bash
# Test, build, preview and activate the checked-out commit, rolling back if the
# new binary is unhealthy. The deployment webhook runs this right after it
# fast-forwards main, in a sandbox where /home is hidden, so Go caches live here.
set -euo pipefail

unit=code-forest-canary.service
live_url=http://127.0.0.1:8089
preview_port=18189
preview_url=http://127.0.0.1:$preview_port

cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.."
binary=code-forest-backend
candidate=build/code-forest
next=build/code-forest.next
previous=build/code-forest.previous

export GOMODCACHE="$PWD/build/.cache/mod" GOCACHE="$PWD/build/.cache/build" GOMAXPROCS=4
mkdir -p -- "$GOMODCACHE" "$GOCACHE"

exec 9>build/.deploy.lock
flock -n 9 || { echo "Another deployment is already running." >&2; exit 75; }

if [[ -n "$(git status --porcelain --untracked-files=no)" ]]; then
    echo "Refusing to deploy modified tracked files." >&2
    exit 65
fi
revision=$(git rev-parse HEAD)

built_from_head() {
    local info
    info=$(go version -m "$1" 2>/dev/null) || return 1
    [[ "$info" == *"vcs.revision=$revision"* && "$info" == *"vcs.modified=false"* ]]
}
healthy() {
    [[ "$(curl -fsS --max-time 3 "$1/health" 2>/dev/null)" == '{"status":"ok"}' ]]
}
serves_head() {
    healthy "$1" && curl -fsS --max-time 3 "$1/" 2>/dev/null | cmp -s - public/index.html
}
wait_until() {
    for _ in {1..30}; do
        "$@" && return 0
        sleep 0.5
    done
    return 1
}
install_binary() {
    # Rename into place: a running executable must never be truncated.
    cp -p -- "$1" "$next"
    mv -f -- "$next" "$binary"
}
restart_service() {
    # polkit authorizes the webhook worker; an administrator falls back to sudo.
    systemctl --no-ask-password restart -- "$unit" || sudo -n systemctl restart -- "$unit"
}

if built_from_head "$binary" && serves_head "$live_url"; then
    echo "Commit $revision is already live."
    exit 0
fi

go vet ./...
go test -count=1 ./...
make build BINARY="$candidate"
built_from_head "$candidate" || { echo "The build does not match $revision." >&2; exit 1; }

if curl -s --max-time 2 -o /dev/null "$preview_url/health"; then
    echo "Preview port $preview_port is already in use." >&2
    exit 1
fi
PORT=$preview_port "$candidate" 9>&- &
preview_pid=$!
trap 'kill "$preview_pid" 2>/dev/null || true' EXIT
wait_until serves_head "$preview_url" || { echo "The preview is unhealthy; nothing was changed." >&2; exit 1; }
kill "$preview_pid"
wait "$preview_pid" || true
trap - EXIT

cp -p -- "$binary" "$previous"
install_binary "$candidate"
if restart_service && wait_until serves_head "$live_url"; then
    echo "Commit $revision is live."
    exit 0
fi

echo "The new release is unhealthy; restoring the previous binary." >&2
install_binary "$previous"
restart_service
wait_until healthy "$live_url" || echo "The restored binary is unhealthy too." >&2
exit 1
