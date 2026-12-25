#!/usr/bin/env bash
set -euo pipefail

# Optional background auto-updater toggle for macOS (uses launchd, 0 RAM when idle).
# Runs scripts/update-mac.command --silent every 6 hours and at login.

LABEL="com.chanhpd.mediadownloader.updater"
PLIST_PATH="${HOME}/Library/LaunchAgents/${LABEL}.plist"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
UPDATER_SCRIPT="${SCRIPT_DIR}/update-mac.command"

if [[ ! -f "${UPDATER_SCRIPT}" ]]; then
  echo "Error: ${UPDATER_SCRIPT} not found."
  exit 1
fi
chmod +x "${UPDATER_SCRIPT}"

if [[ -f "${PLIST_PATH}" ]]; then
  echo "Background auto-updater is currently ENABLED (${LABEL})."
  read -r -p "Do you want to DISABLE & remove it? [y/N]: " REPLY
  if [[ "${REPLY}" =~ ^[Yy]$ ]]; then
    launchctl unload "${PLIST_PATH}" 2>/dev/null || true
    rm -f "${PLIST_PATH}"
    echo "Disabled background auto-updater. (In-app update notifications remain active.)"
  else
    echo "Keeping background auto-updater enabled."
  fi
  read -r -p "Press Enter to close..." _
  exit 0
fi

mkdir -p "${HOME}/Library/LaunchAgents"
cat > "${PLIST_PATH}" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${LABEL}</string>
  <key>ProgramArguments</key>
  <array>
    <string>/bin/bash</string>
    <string>${UPDATER_SCRIPT}</string>
    <string>--silent</string>
  </array>
  <key>RunAtLoad</key>
  <true/>
  <key>StartInterval</key>
  <integer>21600</integer>
  <key>StandardOutPath</key>
  <string>/tmp/mdpro-updater.log</string>
  <key>StandardErrorPath</key>
  <string>/tmp/mdpro-updater.err</string>
</dict>
</plist>
EOF

launchctl unload "${PLIST_PATH}" 2>/dev/null || true
launchctl load "${PLIST_PATH}"

echo "Enabled! Media Downloader Pro will auto-check & update every 6 hours (0 RAM when idle)."
echo "Run this script again anytime to disable it."
echo ""
read -r -p "Press Enter to close..." _
