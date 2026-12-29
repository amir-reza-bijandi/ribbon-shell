import GLib from 'gi://GLib';
import type Meta from 'gi://Meta';
import Shell from 'gi://Shell';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import { Patches, Tiling } from './imports.js';
import type { Space } from './tiling.js';

// lives in GioUnix (or Gio before GLib 2.80), neither of which is typed for it
let DesktopAppInfo: {
  prototype: NonNullable<Shell.App['app_info']>;
  'new'(desktopId: string): Shell.App['app_info'] | null;
};
try {
  ({ DesktopAppInfo } = (await import('gi://GioUnix' as string)).default);
} catch {
  // GioUnix was split out of Gio in GLib 2.80 (GNOME 46).
  ({ DesktopAppInfo } = (await import('gi://Gio' as string)).default);
}

/*
  Application functionality, like global new window actions etc.
 */

const Tracker = Shell.WindowTracker.get_default();
const CouldNotLaunch = Symbol();

export type CustomHandler = (metaWindow: Meta.Window, app: Shell.App, space: Space) => unknown;
export type CustomSpawnHandler = (app: Shell.App, space: Space) => void;

// Lookup table for custom handlers, keys being the app id
export let customHandlers: Record<string, CustomHandler>,
  customSpawnHandlers: Record<string, CustomSpawnHandler>;
export function enable() {
  customHandlers = { 'org.gnome.Terminal.desktop': newGnomeTerminal };
  customSpawnHandlers = {
    'com.gexperts.Tilix.desktop': mkCommandLineSpawner('tilix --working-directory %d'),
  };

  function spawnWithFallback(fallback: () => unknown, ...args: Parameters<typeof trySpawnWindow>) {
    try {
      return trySpawnWindow(...args);
    } catch {
      return fallback();
    }
  }

  const overrideWithFallback = Patches.overrideWithFallback;

  overrideWithFallback(Shell.App, 'open_new_window', (fallback, app, workspaceId: number) => {
    return spawnWithFallback(
      fallback,
      app,
      global.workspace_manager.get_workspace_by_index(workspaceId),
    );
  });

  overrideWithFallback(Shell.App, 'launch_action', (fallback, app, name: string) => {
    if (name === 'new-window') return spawnWithFallback(fallback, app);
    else {
      return fallback();
    }
  });

  overrideWithFallback(DesktopAppInfo, 'launch', (fallback, appInfo) => {
    return spawnWithFallback(fallback, appInfo.get_id()!);
  });

  overrideWithFallback(DesktopAppInfo, 'launch_action', (fallback, appInfo, name: string) => {
    if (name === 'new-window') return spawnWithFallback(fallback, appInfo.get_id()!);
    else {
      return fallback();
    }
  });
}

export function disable() {
  customHandlers = null!;
  customSpawnHandlers = null!;
}

export function launchFromWorkspaceDir(
  app: Shell.App | string,
  workspace: Meta.Workspace | null = null,
) {
  if (typeof app === 'string') {
    app = new Shell.App({ app_info: DesktopAppInfo.new(app)! });
  }
  const dir = getWorkspaceDirectory(workspace);
  let cmd = app.app_info.get_commandline();
  if (!cmd || dir == '') {
    throw CouldNotLaunch;
  }

  /* Note: One would think working directory could be specified in the AppLaunchContext
       The dbus spec https://specifications.freedesktop.org/desktop-entry-spec/1.1/ar01s07.html
       indicates otherwise (for dbus activated actions). Can affect arbitrary environment
       variables of exec activated actions, but no environment variable determine working
       directory of new processes. */
  // TODO: substitute correct values according to https://specifications.freedesktop.org/desktop-entry-spec/desktop-entry-spec-latest.html#exec-variables
  cmd = cmd.replace(/%./g, '');
  const [success, cmdArgs] = GLib.shell_parse_argv(cmd);
  if (!success) {
    console.error('launchFromWorkspaceDir:', 'Could not parse command line', cmd);
    throw CouldNotLaunch;
  }
  GLib.spawn_async(dir, cmdArgs!, GLib.get_environ(), GLib.SpawnFlags.SEARCH_PATH, null);
}

export function newGnomeTerminal(_metaWindow: Meta.Window, app: Shell.App) {
  /* Note: this action activation is _not_ bound to the window - instead it
       relies on the window being active when called.

       If the new window doesn't start in the same directory it's probably
       because 'vte.sh' haven't been sourced by the shell in this terminal */
  app.action_group!.activate_action(
    'win.new-terminal',
    new GLib.Variant('(ss)', ['window', 'current']),
  );
}

export function duplicateWindow(metaWindow?: Meta.Window | null) {
  metaWindow = metaWindow || global.display.focus_window;
  const app = Tracker.get_window_app(metaWindow!);

  const handler = customHandlers[app.id];
  if (handler) {
    const space = Tiling.spaces.spaceOfWindow(metaWindow!);
    return handler(metaWindow!, app, space);
  }

  const workspaceId = metaWindow!.get_workspace().workspace_index;

  const original = Patches.getSavedProp<Shell.App['open_new_window']>(
    Shell.App.prototype,
    'open_new_window',
  )!;
  original.call(app, workspaceId);
  return true;
}

export function trySpawnWindow(app: Shell.App | string, workspace?: Meta.Workspace | null) {
  if (typeof app === 'string') {
    app = new Shell.App({ app_info: DesktopAppInfo.new(app)! });
  }
  const handler = customSpawnHandlers[app.id];
  if (handler) {
    const space = Tiling.spaces.selectedSpace;
    return handler(app, space);
  } else {
    launchFromWorkspaceDir(app, workspace);
  }
}

export function spawnWindow(app: Shell.App | string, workspace?: Meta.Workspace | null) {
  if (typeof app === 'string') {
    app = new Shell.App({ app_info: DesktopAppInfo.new(app)! });
  }
  try {
    return trySpawnWindow(app, workspace);
  } catch {
    // Let the overide take care any fallback
    return app.open_new_window(-1);
  }
}

export function getWorkspaceDirectory(workspace: Meta.Workspace | null = null) {
  const space = workspace ? Tiling.spaces.get(workspace)! : Tiling.spaces.selectedSpace;

  let dir = space.settings.get_string('directory');
  if (dir[0] === '~') {
    dir = GLib.getenv('HOME')! + dir.slice(1);
  }
  return dir;
}

export function expandCommandline(commandline: string, workspace: Meta.Workspace) {
  const dir = getWorkspaceDirectory(workspace);

  commandline = commandline.replace(/%d/g, () => GLib.shell_quote(dir));

  return commandline;
}

export function mkCommandLineSpawner(
  commandlineTemplate: string,
  spawnInWorkspaceDir = false,
): CustomSpawnHandler {
  return (app, space) => {
    const workspace = space.workspace;
    const commandline = expandCommandline(commandlineTemplate, workspace);
    const workingDir = spawnInWorkspaceDir ? getWorkspaceDirectory(workspace) : null;
    // eslint-disable-next-line prefer-const
    let [success, cmdArgs] = GLib.shell_parse_argv(commandline);
    if (success) {
      // GJS returns an `[ok, pid]` array here
      success = GLib.spawn_async(
        workingDir,
        cmdArgs!,
        GLib.get_environ(),
        GLib.SpawnFlags.SEARCH_PATH,
        null,
      ) as unknown as boolean;
    }
    if (!success) {
      Main.notifyError(
        `Failed to run custom spawn handler for ${app.id}`,
        `Attempted to run '${commandline}'`,
      );
    }
  };
}
