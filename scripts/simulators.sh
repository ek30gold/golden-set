#!/usr/bin/env bash
# Installs a simulator build on one iPhone and one iPad, checks that it stays
# running, and saves a screenshot of each to shots/.
set -euo pipefail
app="$1"
id=$(/usr/libexec/PlistBuddy -c 'Print CFBundleIdentifier' "$app/Info.plist")
mkdir -p shots

run() {
  local kind="$1" device
  device=$(xcrun simctl list devices available | grep "$kind" | head -1 | grep -oE '[0-9A-F-]{36}')
  xcrun simctl bootstatus "$device" -b >/dev/null
  xcrun simctl install "$device" "$app"
  xcrun simctl launch "$device" "$id"
  sleep 40
  xcrun simctl io "$device" screenshot "shots/$kind.png"
  xcrun simctl spawn "$device" launchctl list | grep -q "$id" || { echo "::error::$kind: the app is no longer running"; return 1; }
  echo "$kind: still running after 40 seconds"
  xcrun simctl shutdown "$device"
}

run iPhone
run iPad
