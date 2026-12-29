#!/usr/bin/env bash
# Opens a nested GNOME Shell with Ribbon Shell enabled and throwaway settings.
set -euo pipefail

root=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)
if [[ -z ${WAYLAND_DISPLAY:-} ]]; then
  echo "Run this launcher from a terminal in your Wayland desktop." >&2
  exit 1
fi

bash "$root/scripts/install.sh" --stage-only
session_dir=$(mktemp -d)
trap 'rm -rf -- "$session_dir"' EXIT
mkdir -p "$session_dir/data/gnome-shell/extensions" "$session_dir/config"
ln -s "$root/dist/ribbon-shell@arb" "$session_dir/data/gnome-shell/extensions/ribbon-shell@arb"

env XDG_CONFIG_HOME="$session_dir/config" XDG_DATA_HOME="$session_dir/data" \
  dbus-run-session -- bash -eu -c '
    gsettings set org.gnome.desktop.interface color-scheme prefer-dark
    gsettings set org.gnome.shell enabled-extensions "$1"
    exec gnome-shell --devkit --wayland
  ' bash "['ribbon-shell@arb']"
