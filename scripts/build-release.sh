#!/usr/bin/env bash
set -euo pipefail

# Build clean Monorepo Release .zip package(s) for GitHub Releases
# Bundles 1-click & optional 6h background auto-updater scripts inside updater/.
# Tag convention: <extension-folder>-v<version> (e.g. soundcloud-tiktok-downloader-v1.4.1)
# Usage:
#   ./scripts/build-release.sh                               # builds soundcloud-tiktok-downloader
#   ./scripts/build-release.sh <extension-folder>            # builds one specific extension
#   ./scripts/build-release.sh --all                         # builds all extensions in repo

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SCRIPTS_DIR="${REPO_ROOT}/scripts"
DIST_DIR="${REPO_ROOT}/dist"
DEFAULT_EXT="soundcloud-tiktok-downloader"

build_one() {
  local ext_name="$1"
  local ext_dir="${REPO_ROOT}/${ext_name}"

  if [[ ! -f "${ext_dir}/manifest.json" ]]; then
    echo "Error: manifest.json not found at ${ext_dir}" >&2
    return 1
  fi

  local version
  version="$(node -p "require(process.argv[1]).version" "${ext_dir}/manifest.json")"
  local display_name
  display_name="$(node -p "require(process.argv[1]).short_name || require(process.argv[1]).name || process.argv[2]" "${ext_dir}/manifest.json" "${ext_name}")"
  if [[ -z "${version}" ]]; then
    echo "Error: could not read version from ${ext_dir}/manifest.json" >&2
    return 1
  fi

  local staging_dir
  staging_dir="$(mktemp -d)"
  trap 'rm -rf "${staging_dir}"' RETURN

  # Copy clean extension files into staging directory
  if command -v rsync >/dev/null 2>&1; then
    rsync -a \
      --exclude ".DS_Store" \
      --exclude "_metadata/" \
      --exclude "_metadata" \
      --exclude "*.pem" \
      --exclude "*.crx" \
      "${ext_dir}/" "${staging_dir}/"
  else
    cp -R "${ext_dir}/." "${staging_dir}/"
    rm -rf "${staging_dir}/_metadata"
    find "${staging_dir}" \( -name ".DS_Store" -o -name "*.pem" -o -name "*.crx" \) -delete
  fi

  # Bundle self-contained 1-click & optional background auto-updater scripts inside updater/
  mkdir -p "${staging_dir}/updater"
  for script_name in update-mac.command enable-auto-update-mac.command update-win.bat enable-auto-update-win.bat; do
    if [[ -f "${SCRIPTS_DIR}/${script_name}" ]]; then
      cp "${SCRIPTS_DIR}/${script_name}" "${staging_dir}/updater/${script_name}"
    fi
  done
  chmod +x "${staging_dir}/updater/"*.command 2>/dev/null || true
  printf '%s\n' "${ext_name}" > "${staging_dir}/updater/.ext-id"

  mkdir -p "${DIST_DIR}"
  local out_zip="${DIST_DIR}/${ext_name}-v${version}.zip"
  local tag="${ext_name}-v${version}"
  rm -f "${out_zip}"

  (
    cd "${staging_dir}"
    zip -r -q -X "${out_zip}" . -x "*.DS_Store" -x "*/.DS_Store"
  )

  local size
  size="$(du -h "${out_zip}" | awk '{print $1}')"
  echo "Built: ${out_zip} (${size})"
  echo "Publish to GitHub Releases with:"
  echo "  gh release create \"${tag}\" \"${out_zip}\" --title \"${display_name} v${version}\" --generate-notes"
  echo ""
}

TARGET="${1:-${DEFAULT_EXT}}"

if [[ "${TARGET}" == "--all" ]]; then
  FOUND=0
  for dir in "${REPO_ROOT}"/*/; do
    [[ -f "${dir}manifest.json" ]] || continue
    ext="$(basename "${dir}")"
    FOUND=1
    build_one "${ext}"
  done
  if [[ "${FOUND}" -eq 0 ]]; then
    echo "Error: no extension directories containing manifest.json found." >&2
    exit 1
  fi
else
  build_one "${TARGET%/}"
fi
