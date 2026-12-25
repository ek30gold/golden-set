#!/usr/bin/env bash
# Installs a simulator build on one iPhone and one iPad, checks that it stays
# running and keeps drawing, and saves screenshots to shots/. Every step has a time limit, because
# simctl can wait forever on a busy machine.
set -uo pipefail
app="$1"
id=$(/usr/libexec/PlistBuddy -c 'Print CFBundleIdentifier' "$app/Info.plist")
mkdir -p shots

say() { echo "[$(date +%T)] $*"; }

# limit <seconds> <command...>: macOS has no `timeout`; the alarm survives exec.
limit() { perl -e 'alarm shift; exec @ARGV or die "cannot run: $!"' "$@"; }

check() {
  local kind="$1" device pid
  device=$(xcrun simctl list devices available | grep "$kind" | head -1 | grep -oE '[0-9A-F]{8}-[0-9A-F-]{27}')
  [ -n "$device" ] || { say "$kind: no such simulator"; return 1; }
  say "$kind: starting $device"
  limit 420 xcrun simctl bootstatus "$device" -b | tail -3 || { say "$kind: did not start"; return 1; }
  say "$kind: installing"
  limit 120 xcrun simctl install "$device" "$app" || { say "$kind: did not install"; return 1; }
  say "$kind: launching"
  pid=$(limit 120 xcrun simctl launch "$device" "$id" | awk '{print $NF}')
  [ -n "$pid" ] || { say "$kind: did not launch"; return 1; }
  sleep 40
  for shot in 1 2; do
    limit 60 xcrun simctl io "$device" screenshot "shots/$kind-$shot.png" 2>/dev/null || { say "$kind: screenshot failed"; return 1; }
    say "$kind: screenshot $shot is $(wc -c <"shots/$kind-$shot.png" | tr -d ' ') bytes"
    sleep 5
  done
  # Simulator apps are ordinary processes on the Mac.
  kill -0 "$pid" 2>/dev/null || { say "$kind: the app quit"; return 1; }
  say "$kind: still running"
  # The status bar is hidden, so any difference was drawn by the game.
  if cmp -s "shots/$kind-1.png" "shots/$kind-2.png"; then say "$kind: the picture is frozen"; return 1; fi
  say "$kind: the picture is moving"
  limit 60 xcrun simctl shutdown "$device"
  return 0
}

failed=()
for kind in iPhone iPad; do check "$kind" || failed+=("$kind"); done
if [ ${#failed[@]} -gt 0 ]; then
  echo "::error::Simulator check failed on: ${failed[*]}"
  exit 1
fi
