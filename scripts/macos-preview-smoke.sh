#!/usr/bin/env bash
set -euo pipefail
archive="$1"
work="$(mktemp -d)"
bundle="$work/Shumora.app"
bin="$bundle/Contents/MacOS/shumora-tauri"
cleanup() {
  for pid in $(pgrep -f 'shumora-tauri$' || true); do
    if [[ "$(ps -p "$pid" -o command=)" == "$bin" ]]; then kill "$pid" || true; fi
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
  for candidate in $(pgrep -f 'shumora-tauri$' || true); do
    if [[ "$(ps -p "$candidate" -o command=)" == "$bin" ]]; then pid="$candidate"; break; fi
  done
  [[ -n "$pid" ]] && break
  sleep 1
done
[[ -n "$pid" ]]
sleep 2
kill -0 "$pid"
echo "Packaged Shumora application launched through Launch Services on $(uname -m)."
