#!/usr/bin/env bash
# Copies your PaperWM settings and keybindings to Ribbon Shell. PaperWM is untouched.
set -euo pipefail

# restore-* holds PaperWM's live backup of your stock settings; importing it
# would make Ribbon Shell restore stale values later.
dconf dump /org/gnome/shell/extensions/paperwm/ |
  grep -vE '^(restore-|last-used-display-server=)' |
  dconf load /org/gnome/shell/extensions/ribbon-shell/

config=${XDG_CONFIG_HOME:-$HOME/.config}
if [[ -f $config/paperwm/user.css && ! -e $config/ribbon-shell/user.css ]]; then
  mkdir -p "$config/ribbon-shell"
  sed 's/paperwm-/ribbon-shell-/g' "$config/paperwm/user.css" > "$config/ribbon-shell/user.css"
fi
echo "Imported PaperWM settings into Ribbon Shell."
