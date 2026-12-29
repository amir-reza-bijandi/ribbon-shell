#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
EXT_UUID="ribbon-shell@arb"
DIST_DIR="${ROOT_DIR}/dist/${EXT_UUID}"
TARGET_BASE="${XDG_DATA_HOME:-${HOME}/.local/share}/gnome-shell/extensions"
TARGET_DIR="${TARGET_BASE}/${EXT_UUID}"

MODE="copy"

usage() {
  cat <<'USAGE'
Usage: scripts/install.sh [--link | --stage-only | --help]

Builds Ribbon Shell into dist/ribbon-shell@arb/ and installs it into
${XDG_DATA_HOME:-$HOME/.local/share}/gnome-shell/extensions/ribbon-shell@arb.

Options:
  --link        Symlink dist/ribbon-shell@arb/ into the GNOME Shell extensions directory
  --stage-only  Build and stage dist/ribbon-shell@arb/ without installing
  -h, --help    Show this help message
USAGE
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --link)
      MODE="link"
      shift
      ;;
    --stage-only)
      MODE="stage-only"
      shift
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      echo "Unknown option: $1" >&2
      usage >&2
      exit 1
      ;;
  esac
done

pnpm --dir "${ROOT_DIR}" run build

if [[ "${MODE}" == "stage-only" ]]; then
  echo "==> Staged extension at ${DIST_DIR}"
  exit 0
fi

echo "==> Installing to ${TARGET_DIR} (mode: ${MODE})..."
mkdir -p "${TARGET_BASE}"
rm -rf "${TARGET_DIR}"

if [[ "${MODE}" == "link" ]]; then
  ln -s "${DIST_DIR}" "${TARGET_DIR}"
else
  cp -a "${DIST_DIR}" "${TARGET_DIR}"
fi

echo "==> Installed ${EXT_UUID} to ${TARGET_DIR}"
echo "Disable PaperWM first: gnome-extensions disable paperwm@paperwm.github.com"
echo "Enable with: gnome-extensions enable ${EXT_UUID}"
echo "Note: On Wayland, log out and log back in if GNOME Shell has not yet discovered the extension."
