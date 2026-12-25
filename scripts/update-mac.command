#!/usr/bin/env bash
set -euo pipefail

# 1-Click & Background Updater for Media Downloader Pro (macOS)
# Repository: https://github.com/Chanhpd/extension
# Usage:
#   Double-click update-mac.command (interactive)
#   ./update-mac.command --silent   (used by launchd background job)

REPO="Chanhpd/extension"
BRANCH="main"
SUBDIR="soundcloud-tiktok-downloader"
SILENT=0
if [[ "${1:-}" == "--silent" ]]; then
  SILENT=1
fi

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"

# Detect extension directory
if [[ -f "${REPO_ROOT}/${SUBDIR}/manifest.json" ]]; then
  EXT_DIR="${REPO_ROOT}/${SUBDIR}"
  IS_REPO_LAYOUT=1
elif [[ -f "${REPO_ROOT}/manifest.json" ]]; then
  EXT_DIR="${REPO_ROOT}"
  IS_REPO_LAYOUT=0
else
  [[ "${SILENT}" -eq 0 ]] && echo "Error: Could not locate ${SUBDIR}/manifest.json."
  exit 1
fi

log() {
  if [[ "${SILENT}" -eq 0 ]]; then
    echo "$1"
  fi
}

get_version() {
  local file="$1"
  if [[ ! -f "${file}" ]]; then
    echo "0.0.0"
    return
  fi
  python3 -c 'import json,sys; print(json.load(open(sys.argv[1])).get("version","0.0.0"))' "${file}" 2>/dev/null || echo "0.0.0"
}

is_newer() {
  python3 - "$1" "$2" <<'PY'
import sys
def parse(v):
    v = str(v).strip().lstrip("vV").split("-")[0]
    out = []
    for p in v.split("."):
        try:
            out.append(int(p))
        except ValueError:
            out.append(0)
    while len(out) < 3:
        out.append(0)
    return tuple(out)
sys.exit(0 if parse(sys.argv[1]) > parse(sys.argv[2]) else 1)
PY
}

LOCAL_VER="$(get_version "${EXT_DIR}/manifest.json")"
log "Media Downloader Pro Updater (current: v${LOCAL_VER})"

# Mode 1: Git checkout -> fast-forward pull when no local tracked modifications block it
if [[ -d "${REPO_ROOT}/.git" ]] && command -v git >/dev/null 2>&1; then
  log "Checking Git repository updates..."
  if git -C "${REPO_ROOT}" fetch --quiet origin "${BRANCH}" 2>/dev/null; then
    if [[ "$(git -C "${REPO_ROOT}" rev-parse HEAD)" == "$(git -C "${REPO_ROOT}" rev-parse "origin/${BRANCH}")" ]]; then
      log "Already up to date (v${LOCAL_VER})."
      exit 0
    fi
    if [[ "${SILENT}" -eq 1 ]]; then
      git -C "${REPO_ROOT}" pull --ff-only --quiet origin "${BRANCH}" 2>/dev/null || exit 0
    else
      if git -C "${REPO_ROOT}" pull --ff-only origin "${BRANCH}"; then
        NEW_VER="$(get_version "${EXT_DIR}/manifest.json")"
        log "Updated via git to v${NEW_VER}! Extension will auto-reload within ~5 minutes (or click Reload in Settings)."
      else
        log "Could not fast-forward git pull (local uncommitted changes detected)."
        exit 1
      fi
    fi
    exit 0
  fi
fi

# Mode 2: Standalone unpacked folder -> fetch latest GitHub Release .zip (or main.zip fallback)
TMP_DIR="$(mktemp -d)"
trap 'rm -rf "${TMP_DIR}"' EXIT

RELEASE_JSON="${TMP_DIR}/release.json"
DOWNLOAD_URL=""
REMOTE_VER=""
IS_BRANCH_ZIP=0

if curl -fsSL -H "Accept: application/vnd.github+json" \
  "https://api.github.com/repos/${REPO}/releases/latest" -o "${RELEASE_JSON}" 2>/dev/null; then
  PARSED="$(python3 - "${RELEASE_JSON}" <<'PY'
import json, sys
d = json.load(open(sys.argv[1]))
tag = str(d.get("tag_name") or "").strip().lstrip("vV")
assets = d.get("assets") or []
zip_url = ""
for a in assets:
    if str(a.get("name") or "").lower().endswith(".zip") and a.get("browser_download_url"):
        zip_url = a["browser_download_url"]
        break
print(f"{tag}|{zip_url}")
PY
)"
  REMOTE_VER="${PARSED%%|*}"
  DOWNLOAD_URL="${PARSED#*|}"
fi

if [[ -z "${REMOTE_VER}" || -z "${DOWNLOAD_URL}" ]]; then
  RAW_MANIFEST="${TMP_DIR}/remote-manifest.json"
  if curl -fsSL "https://raw.githubusercontent.com/${REPO}/${BRANCH}/${SUBDIR}/manifest.json" -o "${RAW_MANIFEST}" 2>/dev/null; then
    REMOTE_VER="$(get_version "${RAW_MANIFEST}")"
    DOWNLOAD_URL="https://github.com/${REPO}/archive/refs/heads/${BRANCH}.zip"
    IS_BRANCH_ZIP=1
  else
    log "Offline or unable to reach GitHub."
    exit 0
  fi
fi

if ! is_newer "${REMOTE_VER}" "${LOCAL_VER}"; then
  log "Already on latest version (v${LOCAL_VER})."
  exit 0
fi

log "Downloading v${REMOTE_VER}..."
ZIP_FILE="${TMP_DIR}/update.zip"
if ! curl -fsSL "${DOWNLOAD_URL}" -o "${ZIP_FILE}"; then
  log "Failed to download update package."
  exit 1
fi

EXTRACT_DIR="${TMP_DIR}/extracted"
mkdir -p "${EXTRACT_DIR}"
unzip -q -o "${ZIP_FILE}" -d "${EXTRACT_DIR}"

SRC_EXT_DIR="${EXTRACT_DIR}"
if [[ "${IS_BRANCH_ZIP}" -eq 1 ]]; then
  CANDIDATE="$(find "${EXTRACT_DIR}" -maxdepth 3 -type f -path "*/${SUBDIR}/manifest.json" | head -n 1 || true)"
  if [[ -n "${CANDIDATE}" ]]; then
    SRC_EXT_DIR="$(dirname "${CANDIDATE}")"
  fi
else
  if [[ ! -f "${SRC_EXT_DIR}/manifest.json" ]]; then
    CANDIDATE="$(find "${EXTRACT_DIR}" -maxdepth 3 -type f -name "manifest.json" | head -n 1 || true)"
    if [[ -n "${CANDIDATE}" ]]; then
      SRC_EXT_DIR="$(dirname "${CANDIDATE}")"
    fi
  fi
fi

if [[ ! -f "${SRC_EXT_DIR}/manifest.json" ]]; then
  log "Error: Downloaded archive did not contain manifest.json."
  exit 1
fi

# Copy updated files over the extension directory, keeping Chrome's _metadata intact
if command -v rsync >/dev/null 2>&1; then
  rsync -a --delete --exclude "_metadata/" --exclude ".DS_Store" "${SRC_EXT_DIR}/" "${EXT_DIR}/"
else
  cp -R "${SRC_EXT_DIR}/." "${EXT_DIR}/"
fi

log "Updated to v${REMOTE_VER}! Extension will auto-reload within ~5 minutes (or click Reload in Settings)."
if [[ "${SILENT}" -eq 0 ]]; then
  echo ""
  read -r -p "Press Enter to close..." _
fi
