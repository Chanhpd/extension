#!/usr/bin/env bash
set -euo pipefail

# Monorepo-safe 1-Click & Background Updater for Chanhpd/extension (macOS)
# Filters GitHub Releases strictly by `<extension-folder>-v<version>` tag prefix.
# Usage:
#   Double-click update-mac.command               (interactive, updates all installed extensions)
#   ./update-mac.command --ext <folder>           (update one specific extension)
#   ./update-mac.command --silent                 (used by launchd background job)

REPO="Chanhpd/extension"
BRANCH="main"
SILENT=0
TARGET_EXT=""

while [[ $# -gt 0 ]]; do
  case "$1" in
    --silent)
      SILENT=1
      shift
      ;;
    --ext)
      TARGET_EXT="${2:-}"
      shift 2
      ;;
    *)
      shift
      ;;
  esac
done

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"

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

# Mode 1: Git checkout -> fast-forward pull when no local tracked modifications block it
if [[ -d "${REPO_ROOT}/.git" ]] && command -v git >/dev/null 2>&1; then
  log "Checking Git repository updates for ${REPO}..."
  if git -C "${REPO_ROOT}" fetch --quiet origin "${BRANCH}" 2>/dev/null; then
    if [[ "$(git -C "${REPO_ROOT}" rev-parse HEAD)" == "$(git -C "${REPO_ROOT}" rev-parse "origin/${BRANCH}")" ]]; then
      log "Already up to date."
      exit 0
    fi
    if [[ "${SILENT}" -eq 1 ]]; then
      git -C "${REPO_ROOT}" pull --ff-only --quiet origin "${BRANCH}" 2>/dev/null || exit 0
    else
      if git -C "${REPO_ROOT}" pull --ff-only origin "${BRANCH}"; then
        log "Updated via git! Extensions will auto-reload within ~5 minutes (or click Reload in Settings)."
      else
        log "Could not fast-forward git pull (local uncommitted changes detected)."
        exit 1
      fi
    fi
    exit 0
  fi
fi

# Collect target extension directories for standalone unpacked layout
EXT_DIRS=()
if [[ -n "${TARGET_EXT}" ]]; then
  if [[ -f "${REPO_ROOT}/${TARGET_EXT}/manifest.json" ]]; then
    EXT_DIRS+=("${REPO_ROOT}/${TARGET_EXT}")
  else
    log "Error: Extension folder '${TARGET_EXT}' not found or missing manifest.json."
    exit 1
  fi
elif [[ -f "${REPO_ROOT}/manifest.json" ]]; then
  EXT_DIRS+=("${REPO_ROOT}")
else
  for dir in "${REPO_ROOT}"/*/; do
    [[ -f "${dir}manifest.json" ]] || continue
    EXT_DIRS+=("${dir%/}")
  done
fi

if [[ "${#EXT_DIRS[@]}" -eq 0 ]]; then
  log "Error: No extension directories containing manifest.json found."
  exit 1
fi

TMP_DIR="$(mktemp -d)"
trap 'rm -rf "${TMP_DIR}"' EXIT

RELEASES_JSON="${TMP_DIR}/releases.json"
HAS_RELEASES=0
if curl -fsSL -H "Accept: application/vnd.github+json" \
  "https://api.github.com/repos/${REPO}/releases?per_page=30" -o "${RELEASES_JSON}" 2>/dev/null; then
  HAS_RELEASES=1
fi

resolve_ext_id() {
  local ext_dir="$1"
  if [[ -n "${TARGET_EXT}" ]]; then
    echo "${TARGET_EXT}"
    return
  fi
  local id_file="${ext_dir}/updater/.ext-id"
  if [[ -f "${id_file}" ]]; then
    local saved_id
    saved_id="$(tr -d '\r\n' < "${id_file}" | xargs)"
    if [[ -n "${saved_id}" ]]; then
      echo "${saved_id}"
      return
    fi
  fi
  # Fallback to folder name with any trailing "-vX.Y.Z" stripped (handles unzipping release zips)
  local base
  base="$(basename "${ext_dir}")"
  echo "${base}" | sed -E 's/-v[0-9]+(\.[0-9]+)*(-[^ ]+)?$//'
}

update_single_extension() {
  local ext_dir="$1"
  local ext_id
  ext_id="$(resolve_ext_id "${ext_dir}")"
  local local_ver
  local_ver="$(get_version "${ext_dir}/manifest.json")"
  log "[${ext_id}] Current: v${local_ver}"

  local remote_ver=""
  local download_url=""
  local is_branch_zip=0

  if [[ "${HAS_RELEASES}" -eq 1 ]]; then
    local parsed
    parsed="$(python3 - "${RELEASES_JSON}" "${ext_id}" <<'PY'
import json, re, sys

releases = json.load(open(sys.argv[1]))
ext_id = sys.argv[2]
prefix = f"{ext_id}-v"
pat = re.compile(r"^" + re.escape(prefix) + r"(\d+(?:\.\d+)*(?:-[^\s]+)?)$", re.IGNORECASE)

def parse_ver(v):
    parts = str(v).strip().lstrip("vV").split("-")[0].split(".")
    out = []
    for p in parts:
        try:
            out.append(int(p))
        except ValueError:
            out.append(0)
    while len(out) < 3:
        out.append(0)
    return tuple(out)

best = None
for rel in releases if isinstance(releases, list) else []:
    if not isinstance(rel, dict) or rel.get("draft") or rel.get("prerelease"):
        continue
    m = pat.match(str(rel.get("tag_name") or "").strip())
    if not m:
        continue
    ver = m.group(1)
    if best is None or parse_ver(ver) > parse_ver(best[0]):
        assets = rel.get("assets") or []
        exact = next(
            (a.get("browser_download_url") for a in assets
             if str(a.get("name") or "").lower().startswith(ext_id.lower())
             and str(a.get("name") or "").lower().endswith(".zip")
             and a.get("browser_download_url")),
            ""
        )
        any_zip = next(
            (a.get("browser_download_url") for a in assets
             if str(a.get("name") or "").lower().endswith(".zip")
             and a.get("browser_download_url")),
            ""
        )
        dl = exact or any_zip or ""
        if dl:
            best = (ver, dl)

if best:
    print(f"{best[0]}|{best[1]}")
PY
)"
    if [[ -n "${parsed}" ]]; then
      remote_ver="${parsed%%|*}"
      download_url="${parsed#*|}"
    fi
  fi

  # Fallback: raw manifest.json inside this extension's own directory on main branch
  if [[ -z "${remote_ver}" || -z "${download_url}" ]]; then
    local raw_manifest="${TMP_DIR}/${ext_id}-manifest.json"
    if curl -fsSL "https://raw.githubusercontent.com/${REPO}/${BRANCH}/${ext_id}/manifest.json" -o "${raw_manifest}" 2>/dev/null; then
      remote_ver="$(get_version "${raw_manifest}")"
      download_url="https://github.com/${REPO}/archive/refs/heads/${BRANCH}.zip"
      is_branch_zip=1
    else
      log "[${ext_id}] Offline or unable to reach GitHub."
      return 0
    fi
  fi

  if ! is_newer "${remote_ver}" "${local_ver}"; then
    log "[${ext_id}] Already on latest version (v${local_ver})."
    return 0
  fi

  log "[${ext_id}] Downloading v${remote_ver}..."
  local zip_file="${TMP_DIR}/${ext_id}.zip"
  if ! curl -fsSL "${download_url}" -o "${zip_file}"; then
    log "[${ext_id}] Failed to download update package."
    return 1
  fi

  local extract_dir="${TMP_DIR}/${ext_id}-extracted"
  mkdir -p "${extract_dir}"
  unzip -q -o "${zip_file}" -d "${extract_dir}"

  local src_ext_dir="${extract_dir}"
  if [[ "${is_branch_zip}" -eq 1 ]]; then
    local candidate
    candidate="$(find "${extract_dir}" -maxdepth 3 -type f -path "*/${ext_id}/manifest.json" | head -n 1 || true)"
    [[ -n "${candidate}" ]] && src_ext_dir="$(dirname "${candidate}")"
  elif [[ ! -f "${src_ext_dir}/manifest.json" ]]; then
    local candidate
    candidate="$(find "${extract_dir}" -maxdepth 3 -type f -name "manifest.json" | head -n 1 || true)"
    [[ -n "${candidate}" ]] && src_ext_dir="$(dirname "${candidate}")"
  fi

  if [[ ! -f "${src_ext_dir}/manifest.json" ]]; then
    log "[${ext_id}] Error: Downloaded archive did not contain manifest.json."
    return 1
  fi

  if command -v rsync >/dev/null 2>&1; then
    if [[ "${is_branch_zip}" -eq 1 ]]; then
      rsync -a --delete --exclude "_metadata/" --exclude "updater/" --exclude ".DS_Store" "${src_ext_dir}/" "${ext_dir}/"
    else
      rsync -a --delete --exclude "_metadata/" --exclude ".DS_Store" "${src_ext_dir}/" "${ext_dir}/"
    fi
  else
    cp -R "${src_ext_dir}/." "${ext_dir}/"
  fi

  log "[${ext_id}] Updated to v${remote_ver}! Auto-reloads within ~5 min (or click Reload in Settings)."
}

for dir in "${EXT_DIRS[@]}"; do
  update_single_extension "${dir}" || true
done

if [[ "${SILENT}" -eq 0 ]]; then
  echo ""
  read -r -p "Press Enter to close..." _
fi
