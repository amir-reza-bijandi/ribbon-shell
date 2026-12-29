# Ribbon Shell (`ribbon-shell@arb`)

GNOME Shell 50 (Wayland) scrollable tiling extension with a Sidebar (UUID `ribbon-shell@arb`, author `arb`, license `GPL-3.0-or-later`). A TypeScript fork of PaperWM; `upstream` is `paperwm/PaperWM`.

## Reference Docs

- **Domain language**: [GLOSSARY.md](GLOSSARY.md).
- **Upstream changes** land in PaperWM's JavaScript: port them by hand into the matching `src/*.ts` module rather than merging.

## Verification & Git Workflow

Run checks before committing (`lefthook.yml` enforces them on `pre-commit` and `commit-msg`):

- `pnpm run typecheck`, `pnpm run lint`, `pnpm run format:check`, `pnpm run test`, `pnpm run build`
- GSettings schema: `pnpm run schemas`
- Commits follow Conventional Commits (`commitlint.config.js`).
- **Atomic commits**: commit each logical change (fix, feature, or refactor) in its own separate commit once verified; keep unrelated changes from the same session in separate commits.

Verify Shell UI in an isolated session (`pnpm run dev:session`, or `gnome-shell --headless --virtual-monitor 1600x900` under `dbus-run-session` with temporary XDG directories), never by enabling the build on the live desktop.

## Architecture Boundaries

- **Modules stay separate**: `build.mjs` emits one ESM file per source file, because the tiling modules import each other cyclically and reassign exported bindings in `enable()`/`disable()`. Do not bundle them.
- **Shell vs. preferences**: `prefs.ts`, `prefsKeybinding.ts`, `winpropsPane.ts` and `settings.ts` (shared) load in the GTK4/Adwaita preferences process. Keep `Gtk`/`Adw` imports out of Shell modules and `St`/`Clutter`/`Meta` out of preferences.
- **Pure logic**: keep `src/sidebar/model.ts` and `src/lib.ts` free of `gi://*` and `resource://*` imports so Vitest runs them under Node.
- **The Sidebar is separate chrome** (`src/sidebar/frame.ts`) that reads the panel's color. Never move, restyle or add indicators to the top panel: users run other panel extensions.
- **Disable restores stock state**: every override, reparented actor and signal added in `enable()` is undone in `disable()`.

## GNOME Shell 50 Constraints

- `addChrome` rejects `affectsInputRegion`; unknown parameters throw at enable.
- `Clutter.Actor` has no `parent` property: detect reparenting through `style-changed` or `notify::mapped`.

## Agent skills

### Issue tracker

Issues and specs live in GitHub Issues (`amir-reza-bijandi/ribbon-shell`), managed with the `gh` CLI. Pass `-R amir-reza-bijandi/ribbon-shell`: `gh` may otherwise resolve the fork to upstream. See `docs/agents/issue-tracker.md`.

### Triage labels

Default vocabulary: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: `GLOSSARY.md` and `docs/adr/` at the repo root, created lazily. See `docs/agents/domain.md`.
