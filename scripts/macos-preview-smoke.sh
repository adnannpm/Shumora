#!/usr/bin/env bash
set -euo pipefail
archive="$1"
work="$(mktemp -d)"
# Launch Services may report the physical /private/var path rather than /var.
work="$(cd "$work" && pwd -P)"
bundle="$work/Shumora.app"
bin="$bundle/Contents/MacOS/shumora-tauri"
cleanup() {
  local candidate
  for candidate in $(pgrep -x shumora-tauri || true); do
    if [[ "$(ps -ww -p "$candidate" -o comm=)" == "$bin" ]]; then kill "$candidate" || true; fi
  done
  rm -rf -- "$work"
}
trap cleanup EXIT
ditto -x -k "$archive" "$work"
codesign --verify --strict "$bundle"

# Launch Services is the same application launch path Finder uses.
open -n -g "$bundle"
pid=""
for _ in $(seq 1 40); do
  for candidate in $(pgrep -x shumora-tauri || true); do
    if [[ "$(ps -ww -p "$candidate" -o comm=)" == "$bin" ]]; then pid="$candidate"; break; fi
  done
  [[ -n "$pid" ]] && break
  sleep 1
done
if [[ -z "$pid" ]]; then
  echo "Launch Services did not start $bin within 40 seconds." >&2
  ps -ww -axo pid,comm | grep '[s]humora-tauri' >&2 || true
  exit 1
fi
sleep 2
kill -0 "$pid"
echo "Packaged Shumora application launched through Launch Services on $(uname -m)."
