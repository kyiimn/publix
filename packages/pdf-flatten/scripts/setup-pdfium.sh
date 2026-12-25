#!/usr/bin/env bash
# Download and extract the prebuilt pdfium binaries (BSD-3-Clause) into vendor/pdfium/.
# See: https://github.com/bblanchon/pdfium-binaries
#
# Usage: bash scripts/setup-pdfium.sh
set -euo pipefail

PDFIUM_VERSION="chromium/8230" # PDFium 162.0.8230.0
ARCH="x64"
DEST_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)/vendor"
TARBALL="pdfium-linux-${ARCH}.tgz"
URL="https://github.com/bblanchon/pdfium-binaries/releases/download/${PDFIUM_VERSION}/${TARBALL}"

if [[ -f "${DEST_DIR}/lib/libpdfium.so" && -f "${DEST_DIR}/include/fpdfview.h" ]]; then
  echo "pdfium already present at ${DEST_DIR}"
  exit 0
fi

mkdir -p "${DEST_DIR}"
TMP="$(mktemp -d)"
trap 'rm -rf "${TMP}"' EXIT

echo "Downloading ${URL}"
curl -sSL --fail -o "${TMP}/${TARBALL}" "${URL}"

echo "Extracting to ${DEST_DIR}"
tar -xzf "${TMP}/${TARBALL}" -C "${DEST_DIR}"

echo "pdfium ready: $(cat "${DEST_DIR}/VERSION")"
