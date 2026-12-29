// `@types/node` (pulled in by vitest) declares `var global: typeof globalThis`,
// which shadows GNOME Shell's `global: Shell.Global`. Re-expose the members of
// Shell.Global that the extension uses.
import type Shell from 'gi://Shell';
import type St from 'gi://St';

declare global {
  var backend: Shell.Global['backend'];
  var compositor: Shell.Global['compositor'];
  var display: Shell.Global['display'];
  var get_current_time: Shell.Global['get_current_time'];
  var get_pointer: Shell.Global['get_pointer'];
  var get_window_actors: Shell.Global['get_window_actors'];
  var screen_height: Shell.Global['screen_height'];
  var screen_width: Shell.Global['screen_width'];
  var stage: Shell.Global['stage'];
  var window_group: Shell.Global['window_group'];
  var window_manager: Shell.Global['window_manager'];
  var workspaceManager: Shell.Global['workspace_manager'];
  var workspace_manager: Shell.Global['workspace_manager'];
}

declare module '@girs/meta-18/meta-18' {
  export namespace Meta {
    interface Window {
      /** frame outlines added by `utils.toggleWindowBoxes` */
      _paperDebugBoxes?: St.Widget[];
    }
  }
}

declare module '@girs/gnome-shell/ui/layout' {
  interface Monitor {
    /** DBus connector (e.g. "eDP-1"), added by `utils.DisplayConfig` */
    connector?: string;
  }
}
