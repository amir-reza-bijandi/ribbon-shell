#!/usr/bin/env bash
# Copies your PaperWM settings and keybindings to RibbonWM. PaperWM is untouched.
set -euo pipefail

dconf dump /org/gnome/shell/extensions/paperwm/ |
  dconf load /org/gnome/shell/extensions/ribbonwm/

config=${XDG_CONFIG_HOME:-$HOME/.config}
if [[ -f $config/paperwm/user.css && ! -e $config/ribbonwm/user.css ]]; then
  mkdir -p "$config/ribbonwm"
  sed 's/paperwm-/ribbonwm-/g' "$config/paperwm/user.css" > "$config/ribbonwm/user.css"
fi
echo "Imported PaperWM settings into RibbonWM."
