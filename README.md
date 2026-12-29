# Ribbon Shell

Scrollable tiling for GNOME Shell 50 (Wayland), with GNOME's panel turned into a vertical sidebar that maps every workspace.

Ribbon Shell is a fork of [PaperWM](https://github.com/paperwm/PaperWM), rewritten in TypeScript. The sidebar is inspired by the [Pond](https://github.com/bflycomputer/pond-interface) desktop.

## Features

- **Scrollable tiling**: windows sit side by side on an endless strip per workspace; nothing gets squeezed when a new one opens.
- **Sidebar**: the GNOME panel on the left edge of the primary monitor. Indicators from other extensions, quick settings and the calendar keep working, and their menus open to the right.
- **Map**: one row per workspace and one icon per window, in strip order.
  - Click an icon to focus its window, or a row to switch workspaces.
  - Drag an icon to reorder it, or drop it on another row to move the window there.
  - The `+` on an empty row switches to that workspace and opens the app grid.
- **Cards**: clock, now playing (MPRIS) and notification count.
- **Collapsible**: the button at the bottom shrinks the sidebar to an icon rail.

## Requirements

- GNOME Shell 50 (Wayland)
- To build: Node.js, `pnpm` and GLib tools (`glib-compile-schemas`)

## Installation

```bash
git clone https://github.com/amir-reza-bijandi/ribbon-shell.git
cd ribbon-shell
pnpm install
pnpm run install-ext
```

Log out and back in so GNOME Shell discovers the extension, then disable PaperWM and any other panel extension before enabling Ribbon Shell:

```bash
gnome-extensions disable paperwm@paperwm.github.com
gnome-extensions disable dash-to-panel@jderose9.github.com
gnome-extensions enable ribbon-shell@arb
```

### Coming from PaperWM

`bash scripts/import-paperwm-settings.sh` copies your PaperWM settings, keybindings and `user.css` to Ribbon Shell. PaperWM's own settings are left untouched.

## Keybindings

The defaults match PaperWM. All of them can be changed in `gnome-extensions prefs ribbon-shell@arb`.

| Keys                                                                 | Action                                      |
| -------------------------------------------------------------------- | ------------------------------------------- |
| <kbd>Super</kbd>+<kbd>Return</kbd>                                   | New window of the focused app               |
| <kbd>Super</kbd>+<kbd>←</kbd> <kbd>→</kbd> <kbd>↑</kbd> <kbd>↓</kbd> | Focus a neighboring window                  |
| <kbd>Super</kbd>+<kbd>Ctrl</kbd>+<kbd>←</kbd> <kbd>→</kbd>           | Move the window along the strip             |
| <kbd>Super</kbd>+<kbd>PageUp</kbd> <kbd>PageDown</kbd>               | Switch workspace                            |
| <kbd>Super</kbd>+<kbd>R</kbd>                                        | Cycle window width                          |
| <kbd>Super</kbd>+<kbd>F</kbd>                                        | Maximize width                              |
| <kbd>Super</kbd>+<kbd>C</kbd>                                        | Center the window                           |
| <kbd>Super</kbd>+<kbd>I</kbd> / <kbd>O</kbd>                         | Pull a window into the column / push it out |
| <kbd>Super</kbd>+<kbd>T</kbd>                                        | Take a window and drop it elsewhere         |
| <kbd>Super</kbd>+<kbd>Backspace</kbd>                                | Close the window                            |

## Configuration

User overrides live in `~/.config/ribbon-shell/`: `user.css` for styling and `user.js` for scripting. Window rules, gestures, the scratch layer and focus modes behave as described in the [PaperWM README](https://github.com/paperwm/PaperWM#usage).

## Limitations

- The sidebar is shown on the primary monitor only.
- The window position bar is off by default.

## Development

`pnpm run dev:session` opens a nested GNOME Shell with the extension enabled and throwaway settings. On Fedora, install `mutter-devkit` first.

```bash
pnpm run typecheck
pnpm run lint
pnpm run format:check
pnpm run test
pnpm run build
pnpm run schemas
```

## License

[GPL-3.0-or-later](LICENSE), as PaperWM.
