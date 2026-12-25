#!/usr/bin/env bash
set -euo pipefail

# Build a clean Release .zip package for GitHub Releases
# Usage: ./scripts/build-release.sh

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
EXT_DIR="${REPO_ROOT}/soundcloud-tiktok-downloader"
DIST_DIR="${REPO_ROOT}/dist"

if [[ ! -f "${EXT_DIR}/manifest.json" ]]; then
  echo "Error: manifest.json not found at ${EXT_DIR}" >&2
  exit 1
fi

VERSION="$(node -p "require('${EXT_DIR}/manifest.json').version")"
if [[ -z "${VERSION}" ]]; then
  echo "Error: could not read version from manifest.json" >&2
  exit 1
fi

mkdir -p "${DIST_DIR}"
OUT_ZIP="${DIST_DIR}/media-downloader-pro-v${VERSION}.zip"
rm -f "${OUT_ZIP}"

(
  cd "${EXT_DIR}"
  zip -r -q -X "${OUT_ZIP}" . \
    -x "*.DS_Store" \
    -x "*/.DS_Store" \
    -x "_metadata/*" \
    -x "_metadata" \
    -x "*.pem" \
    -x "*.crx"
)

SIZE="$(du -h "${OUT_ZIP}" | awk '{print $1}')"
echo "Built: ${OUT_ZIP} (${SIZE})"
echo ""
echo "Publish to GitHub Releases with:"
echo "  gh release create \"v${VERSION}\" \"${OUT_ZIP}\" --title \"v${VERSION}\" --generate-notes"
