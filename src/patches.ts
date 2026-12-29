import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as Workspace from 'resource:///org/gnome/shell/ui/workspace.js';
import * as WorkspaceThumbnail from 'resource:///org/gnome/shell/ui/workspaceThumbnail.js';
import * as WorkspaceAnimation from 'resource:///org/gnome/shell/ui/workspaceAnimation.js';
import * as AltTab from 'resource:///org/gnome/shell/ui/altTab.js';
import * as WindowManager from 'resource:///org/gnome/shell/ui/windowManager.js';
import * as WindowPreview from 'resource:///org/gnome/shell/ui/windowPreview.js';
import * as Screenshot from 'resource:///org/gnome/shell/ui/screenshot.js';

import { Utils, Tiling, Scratch, Settings, OverviewLayout } from './imports.js';
import type { Extension } from 'resource:///org/gnome/shell/extensions/extension.js';

/** A method saved before being overridden */
export type SavedMethod = (...args: unknown[]) => unknown;

export interface SwipeTracker {
  enabled: boolean;
}

interface SavedProp {
  saved: unknown;
  override: unknown;
}

// private GNOME Shell classes and members missing from @girs
const PrivateWindowManager = WindowManager as unknown as {
  TouchpadWorkspaceSwitchAction?: { prototype: object };
  AppSwitchAction?: object;
};
const PrivateAltTab = AltTab as unknown as { WindowIcon: { prototype: object } };

interface ShellMain {
  overview?: {
    _swipeTracker?: SwipeTracker;
    _overview?: {
      _controls?: {
        _appDisplay?: { _swipeTracker?: SwipeTracker };
        _workspacesDisplay?: { _swipeTracker?: SwipeTracker };
      };
    };
  };
  wm?: {
    _swipeTracker?: SwipeTracker;
    _workspaceAnimation?: { _swipeTracker?: SwipeTracker };
  };
}

interface WorkspaceTracker {
  _checkWorkspacesId: number;
  _pauseWorkspaceCheck?: boolean;
  _workspaces: (Meta.Workspace & {
    _lastRemovedWindow?: Meta.Window | null;
    _keepAliveId?: number;
  })[];
}

interface WorkspaceLayoutPrivate {
  _adjustSpacingAndPadding(
    rowSpacing: number,
    columnSpacing: number,
    containerBox: null,
  ): [number, number];
  _spacing: number;
  _monitorIndex: number;
  _sortedWindows: unknown[];
  _layoutStrategy: {
    computeLayout(windows: unknown[], params: { numRows: number }): unknown;
    computeScaleAndSpace(layout: unknown, area: unknown): [number, number];
  };
  _isBetterScaleAndSpace(oldScale: number, oldSpace: number, scale: number, space: number): boolean;
}

interface WindowPreviewPrivate {
  window_container: { layout_manager: { get_windows(): Meta.Window[] } };
  _closeRequested: boolean;
}

interface ThumbnailsBoxPrivate {
  _shouldShow: boolean;
  notify(property: string): void;
}

interface WindowIconPrivate {
  window: Meta.Window;
  app: Shell.App | null;
  monitor: { height: number };
  _icon: St.Widget;
  _createAppIcon(app: Shell.App | null, size: number): Clutter.Actor;
}

/**
  Some of Gnome Shell's default behavior is really sub-optimal when using
  Ribbon Shell. Other features are simply not possible to implement without monkey
  patching. This is a collection of monkey patches and preferences which works
  around these problems and facilitates new features.
 */

let savedProps: Map<object, Record<string, SavedProp>>, signals: InstanceType<typeof Utils.Signals>;
let gsettings: Gio.Settings, mutterSettings: Gio.Settings;
let pillSwipeTimer: number | null;
export function enable(extension: Extension) {
  savedProps = new Map();
  gsettings = extension.getSettings();

  // save the last display server used
  gsettings.set_string(
    'last-used-display-server',
    Utils.is_wayland_compositor() ? 'Wayland' : 'Xorg',
  );

  mutterSettings = new Gio.Settings({ schema_id: 'org.gnome.mutter' });
  signals = new Utils.Signals();
  setupSwipeTrackers();
  setupOverrides();
  enableOverrides();
  setupRuntimeDisables();
  setupActions();
}

export function disable() {
  disableOverrides();
  restoreRuntimeDisables();
  actions.forEach((a) => global.stage.add_action(a));
  actions = null!;

  signals.destroy();
  signals = null!;

  savedProps = null!;
  swipeTrackers = null!;
  gsettings = null!;
  mutterSettings = null!;
  Utils.timeout_remove(pillSwipeTimer);
  pillSwipeTimer = null;
  actions = null!;
}

export function registerOverrideProp(
  obj: object | null | undefined,
  name: string,
  override: unknown,
  warn = true,
) {
  if (!obj) return;

  // check if prop exists
  const exists = (obj as Record<string, unknown>)?.[name];
  if (!exists && warn) {
    console.warn(
      `#Ribbon Shell: attempt to override prop for '${name}' failed: is null or undefined`,
    );
  }

  const saved = getSavedProp(obj, name) ?? (obj as Record<string, unknown>)[name];
  let props = savedProps.get(obj);
  if (!props) {
    props = {};
    savedProps.set(obj, props);
  }
  props[name] = {
    saved,
    override,
  };
}

export function registerOverridePrototype(
  obj: { prototype: unknown } | null | undefined,
  name: string,
  override: unknown,
) {
  if (!obj) return;

  // check if method for prototype exists
  const exists = (obj?.prototype as Record<string, unknown> | undefined)?.[name];
  if (!exists) {
    console.warn(
      `#Ribbon Shell: attempt to override prototype for '${name}' failed: is null or undefined`,
    );
  }

  registerOverrideProp(obj.prototype as object, name, override);
}

export function makeFallback(
  obj: { prototype: unknown },
  method: string,
  ...args: [thisArg: unknown, ...rest: unknown[]]
) {
  const fallback = getSavedPrototype(obj, method)!;
  return fallback.bind(...args);
}

export function overrideWithFallback<T, A extends unknown[]>(
  obj: { prototype: T },
  method: string,
  body: (fallback: () => unknown, self: T, ...args: A) => unknown,
) {
  registerOverridePrototype(obj, method, function (this: T, ...args: A) {
    const fallback = makeFallback(obj, method, this, ...args);
    body(fallback, this, ...args);
  });
}

export function getSavedProp<T = unknown>(obj: object, name: string): T | undefined {
  const props = savedProps.get(obj);
  if (!props) return undefined;
  const prop = props[name];
  if (!prop) return undefined;
  return prop.saved as T;
}

export function getSavedPrototype<T = SavedMethod>(obj: { prototype: unknown }, name: string) {
  return getSavedProp<T>(obj.prototype as object, name);
}

export function disableOverride(obj: object, name: string) {
  (obj as Record<string, unknown>)[name] = getSavedProp(obj, name);
}

export function enableOverride(obj: object, name: string) {
  const props = savedProps.get(obj)!;
  const override = props[name]!.override;
  if (override !== undefined) {
    (obj as Record<string, unknown>)[name] = override;
  }
}

/**
 * Sets up Ribbon Shell overrides (needed for operations).  These overrides are registered and restored
 * on Ribbon Shell disable.
 */
export function setupOverrides(this: void) {
  registerOverridePrototype(
    WorkspaceAnimation.WorkspaceAnimationController,
    'animateSwitch',
    // WorkspaceAnimation.WorkspaceAnimationController.animateSwitch
    // Disable the workspace switching animation in Gnome 40+
    function (
      this: unknown,
      _from: number,
      _to: number,
      _direction: number,
      onComplete: () => void,
    ) {
      // ensure swipeTrackers are disabled after this
      const reset = () => {
        // gnome windows switch animation time = 250, do that plus a little more
        pillSwipeTimer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 300, () => {
          swipeTrackers.forEach((t) => {
            t.enabled = false;
          });
          pillSwipeTimer = null;
          return false; // on return false destroys timeout
        });
      };

      if (Tiling.inPreview) {
        onComplete();
        reset();
        return;
      }

      // if using Ribbon Shell workspace switch animation, just do complete here
      if (!Tiling.spaces.space_defaultAnimation) {
        onComplete();
        reset();
        return;
      }

      // if switching to a Ribbon Shell space that is already shown on a monitor
      // from / to are workspace indices
      const toSpace = Tiling.spaces.spaceOfIndex(_to);

      const spaces = Array.from(Tiling.spaces.monitors.values());
      const toOnMonitor = spaces.some((space) => space === toSpace);
      if (toOnMonitor) {
        onComplete();
        reset();
        return;
      }

      // standard gnome switch animation
      const saved = getSavedPrototype(
        WorkspaceAnimation.WorkspaceAnimationController,
        'animateSwitch',
      )!;
      saved.call(this, _from, _to, _direction, onComplete);
      reset();
    },
  );

  registerOverridePrototype(
    WorkspaceAnimation.WorkspaceAnimationController,
    '_prepareWorkspaceSwitch',
    function (this: unknown, workspaceIndices: number[]) {
      const saved = getSavedPrototype(
        WorkspaceAnimation.WorkspaceAnimationController,
        '_prepareWorkspaceSwitch',
      )!;
      // hide selection during workspace switch
      Tiling.spaces.forEach((s) => s.hideSelection());
      saved.call(this, workspaceIndices);
    },
  );

  registerOverridePrototype(
    WorkspaceAnimation.WorkspaceAnimationController,
    '_finishWorkspaceSwitch',
    function (this: unknown, switchData: unknown) {
      const saved = getSavedPrototype(
        WorkspaceAnimation.WorkspaceAnimationController,
        '_finishWorkspaceSwitch',
      )!;
      // ensure selection is shown after workspaces swtching
      Tiling.spaces.forEach((s) => s.showSelection());
      saved.call(this, switchData);
    },
  );

  registerOverrideProp(
    (Main.wm as unknown as { _workspaceTracker: WorkspaceTracker })._workspaceTracker,
    '_checkWorkspaces',
    _checkWorkspaces,
  );

  if (PrivateWindowManager.TouchpadWorkspaceSwitchAction)
    // disable 4-finger swipe
    registerOverridePrototype(
      PrivateWindowManager.TouchpadWorkspaceSwitchAction,
      '_checkActivated',
      () => false,
    );

  // disable swipe gesture trackers
  swipeTrackers.forEach((t) => {
    registerOverrideProp(t, 'enabled', false, false);
  });

  /**
   * Used on overview layout.  UnalignedLayoutStrategy is not exported in Gnome 45, and hence
   * we need to override this function and call Ribbon Shell customised UnalignedLayoutStrategy found
   * in overlayout.js.
   */
  registerOverridePrototype(
    Workspace.WorkspaceLayout,
    '_createBestLayout',
    function (this: WorkspaceLayoutPrivate, area: unknown) {
      const [rowSpacing, columnSpacing] = this._adjustSpacingAndPadding(
        this._spacing,
        this._spacing,
        null,
      );

      // We look for the largest scale that allows us to fit the
      // largest row/tallest column on the workspace.
      this._layoutStrategy = new OverviewLayout.UnalignedLayoutStrategy({
        monitor: Main.layoutManager.monitors[this._monitorIndex]!,
        rowSpacing,
        columnSpacing,
      }) as unknown as WorkspaceLayoutPrivate['_layoutStrategy'];

      let lastLayout = null;
      let lastNumColumns = -1;
      let lastScale = 0;
      let lastSpace = 0;

      for (let numRows = 1; ; numRows++) {
        const numColumns = Math.ceil(this._sortedWindows.length / numRows);

        // If adding a new row does not change column count just stop
        // (for instance: 9 windows, with 3 rows -> 3 columns, 4 rows ->
        // 3 columns as well => just use 3 rows then)
        if (numColumns === lastNumColumns) break;

        const layout = this._layoutStrategy.computeLayout(this._sortedWindows, {
          numRows,
        });

        const [scale, space] = this._layoutStrategy.computeScaleAndSpace(layout, area);

        if (lastLayout && !this._isBetterScaleAndSpace(lastScale, lastSpace, scale, space)) break;

        lastLayout = layout;
        lastNumColumns = numColumns;
        lastScale = scale;
        lastSpace = space;
      }

      return lastLayout;
    },
  );

  registerOverridePrototype(
    Workspace.Workspace,
    '_isOverviewWindow',
    (win: Meta.Window & { meta_window?: Meta.Window }) => {
      win = win.meta_window ?? win; // should be metawindow, but get if not
      // upstream (gnome value result - whta it would have done)
      const saved = getSavedPrototype(Workspace.Workspace, '_isOverviewWindow');
      const upstreamValue = (saved?.call(this, win) as boolean | undefined) ?? !win.skip_taskbar;

      if (Scratch.isScratchWindow(win)) {
        if (gsettings.get_boolean('only-scratch-in-overview')) {
          return upstreamValue;
        }

        if (gsettings.get_boolean('disable-scratch-in-overview')) {
          return false;
        }
      }

      // if here then not scratch
      if (gsettings.get_boolean('only-scratch-in-overview')) {
        return false;
      }

      return upstreamValue;
    },
  );

  const checkScratch = (metaWindow: Meta.Window, metaWorkspace: Meta.Workspace) => {
    if (Scratch.isScratchWindow(metaWindow)) {
      // check workspace match
      return metaWorkspace === metaWindow?.get_workspace();
    }

    return false;
  };
  registerOverridePrototype(
    Workspace.Workspace,
    '_isMyWindow',
    function (this: { metaWorkspace: Meta.Workspace; _monitor: unknown }, window: Meta.Window) {
      if (checkScratch(window, this.metaWorkspace)) {
        return true;
      }

      const space = Tiling.spaces.spaceOf(this.metaWorkspace);
      if (!space) return false;
      const onSpace = space.indexOf(window) >= 0;
      const onMonitor = this._monitor === space.monitor;
      return onSpace && onMonitor;
    },
  );
  registerOverridePrototype(
    WorkspaceThumbnail.WorkspaceThumbnail,
    '_isMyWindow',
    function (
      this: { metaWorkspace: Meta.Workspace; monitorIndex: number },
      actor: Meta.WindowActor,
    ) {
      const window = actor.meta_window!;
      if (checkScratch(window, this.metaWorkspace)) {
        return true;
      }

      const space = Tiling.spaces.spaceOf(this.metaWorkspace);
      if (!space) return false;
      const onSpace = space.indexOf(window) >= 0;
      const onMonitor = this.monitorIndex === space.monitor?.index;
      return onSpace && onMonitor;
    },
  );

  /**
   * Resolve issue where window that is set to minimise-on-close should be removed
   * from tiling (stick) before closing.  See https://github.com/paperwm/PaperWM/issues/608.
   */
  registerOverridePrototype(
    WindowPreview.WindowPreview,
    '_deleteAll',
    function (this: WindowPreviewPrivate) {
      const windows = this.window_container.layout_manager.get_windows();

      // Delete all windows, starting from the bottom-most (most-modal) one
      for (const window of windows.reverse()) {
        window.stick();
        window.delete(global.get_current_time());
      }

      this._closeRequested = true;
    },
  );

  /**
   * Always show workspace thumbnails in overview if more than one workspace.
   * See original function at:
   * https://gitlab.gnome.org/GNOME/gnome-shell/-/blob/gnome-44/js/ui/workspaceThumbnail.js#L690
   */
  registerOverridePrototype(
    WorkspaceThumbnail.ThumbnailsBox,
    '_updateShouldShow',
    function (this: ThumbnailsBoxPrivate) {
      const { nWorkspaces } = global.workspace_manager;
      const shouldShow = nWorkspaces > 1;

      if (this._shouldShow === shouldShow) return;

      this._shouldShow = shouldShow;
      this.notify('should-show');
    },
  );

  /**
   * Provides ability to set AltTab window preview sizes (which is a little harder in 45+).
   * https://gitlab.gnome.org/GNOME/gnome-shell/-/blob/main/js/ui/altTab.js#L1002
   */
  registerOverridePrototype(
    PrivateAltTab.WindowIcon,
    '_init',
    function (this: WindowIconPrivate, window: Meta.Window, mode: number) {
      const saved = getSavedPrototype(PrivateAltTab.WindowIcon, '_init')!;
      saved.call(this, window, mode);

      const WINDOW_PREVIEW_SIZE = 128;
      const AppIconMode = {
        THUMBNAIL_ONLY: 1,
        APP_ICON_ONLY: 2,
        BOTH: 3,
      };
      const APP_ICON_SIZE = 96;
      const APP_ICON_SIZE_SMALL = 48;

      const mutterWindow = this.window.get_compositor_private() as Meta.WindowActor;

      this._icon.destroy_all_children();

      this.monitor = Tiling.spaces.selectedSpace.monitor;
      const _createWindowClone = (window: Meta.WindowActor, size: number) => {
        const [width, height] = window.get_size();
        const scale = Math.min(1.0, size / width, size / height);
        return new Clutter.Clone({
          source: window,
          width: width * scale,
          height: height * scale,
          x_align: Clutter.ActorAlign.CENTER,
          y_align: Clutter.ActorAlign.CENTER,
          // usual hack for the usual bug in ClutterBinLayout...
          x_expand: true,
          y_expand: true,
        });
      };

      let size: number;
      const scaleFactor = St.ThemeContext.get_for_stage(global.stage).scale_factor;
      const scale = Settings.prefs.window_switcher_preview_scale;
      // scale size based on Ribbon Shell's minimap-scale
      if (scale > 0) {
        size = Math.round(this.monitor.height * scale);
      } else {
        size = WINDOW_PREVIEW_SIZE;
      }
      switch (mode) {
        case AppIconMode.THUMBNAIL_ONLY:
          this._icon.add_child(_createWindowClone(mutterWindow, size * scaleFactor));
          break;

        case AppIconMode.BOTH:
          this._icon.add_child(_createWindowClone(mutterWindow, size * scaleFactor));

          if (this.app) {
            this._icon.add_child(this._createAppIcon(this.app, APP_ICON_SIZE_SMALL));
          }
          break;

        case AppIconMode.APP_ICON_ONLY:
          size = APP_ICON_SIZE;
          this._icon.add_child(this._createAppIcon(this.app, size));
      }

      this._icon.set_size(size * scaleFactor, size * scaleFactor);
    },
  );

  registerOverridePrototype(
    Screenshot.ScreenshotUI,
    'open',
    async function (this: unknown, mode: unknown) {
      const saved = getSavedPrototype(Screenshot.ScreenshotUI, 'open')!;

      if (!Main.overview.visible) {
        Tiling?.spaces.forEach((s) => {
          s.visible.forEach((w) => {
            (w.get_compositor_private() as Meta.WindowActor | null)?.remove_clip();
          });
        });
      }

      await saved.call(this, mode);
    },
  );

  registerOverridePrototype(
    Screenshot.ScreenshotUI,
    'close',
    function (this: unknown, instantly: boolean) {
      const saved = getSavedPrototype(Screenshot.ScreenshotUI, 'close')!;

      if (!Main.overview.visible) {
        Tiling?.spaces.forEach((s) => {
          s.visible.forEach((w) => {
            s.applyClipToClone(w);
          });
        });
      }

      saved.call(this, instantly);
    },
  );
}

/**
 * Enables any registered overrides.
 */
export function enableOverrides() {
  for (const [obj, props] of savedProps) {
    for (const name in props) {
      enableOverride(obj, name);
    }
  }
}

export function disableOverrides() {
  for (const [obj, props] of savedProps) {
    for (const name in props) {
      (obj as Record<string, unknown>)[name] = props[name]!.saved;
    }
  }
}

/**
 * Saves the original setting value (boolean) to restore on disable.
 * We save a backup of the user's setting to Ribbon Shell settings (schema)
 * for safety (in case gnome terminates etc.).  This ensures original
 * user settings will be restored on next Ribbon Shell disable.
 * @param key
 */
const runtimeDisables: (() => void)[] = [];
export function saveRuntimeDisable(
  schemaSettings: Gio.Settings,
  key: string,
  disableValue: boolean,
) {
  try {
    const origValue = schemaSettings.get_boolean(key);
    schemaSettings.set_boolean(key, disableValue);

    // save a backup copy to Ribbon Shell settings (for restore)
    const pkey = `restore-${key}`;

    /**
     * Now if Ribbon Shell settings has restore values, it means
     * that they weren't previously restore properly (since on
     * successful restore we clear the values).
     */
    if (gsettings.get_string(pkey) === '') {
      gsettings.set_string(pkey, origValue.toString());
    }

    // we want to restore from Ribbon Shell back settings (safer)
    const restore = () => {
      const value = gsettings.get_string(pkey);
      // if value is empty, do nothing
      if (value === '') {
        return;
      }

      const bvalue = value === 'true';
      schemaSettings.set_boolean(key, bvalue);

      // after restore, empty papermw saved value
      gsettings.set_string(pkey, '');
    };

    runtimeDisables.push(restore);
  } catch (e) {
    console.error(e);
  }
}

/**
 * Ribbon Shell disables certain behaviours during runtime.
 * The user original settings are saved to Ribbon Shell's settings (schema) for restoring
 * purposes (we save to Ribbon Shell's setting just in gnome terminates before Ribbon Shell can
 * restore the original user settings).  These settings are then restored on disable().
 */
export function setupRuntimeDisables() {
  saveRuntimeDisable(mutterSettings, 'attach-modal-dialogs', false);
  saveRuntimeDisable(mutterSettings, 'workspaces-only-on-primary', false);
  saveRuntimeDisable(mutterSettings, 'edge-tiling', false);
}

/**
 * Restores the runtime settings that were disabled when
 * Ribbon Shell was enabled.
 */
export function restoreRuntimeDisables() {
  if (Main.sessionMode.isLocked) {
    return;
  }
  runtimeDisables.forEach((restore) => {
    try {
      restore();
    } catch (e) {
      console.error(e);
    }
  });
}

/**
 * Swipetrackers that should be disabled.  Locations of swipetrackers may
 * move from gnome version to gnome version.  Next to the swipe tracker locations
 * below are the gnome versions when they were first (or last) seen.
 */
export let swipeTrackers: SwipeTracker[]; // exported
export function setupSwipeTrackers() {
  const main = Main as unknown as ShellMain;
  swipeTrackers = [
    main?.overview?._overview?._controls?._appDisplay?._swipeTracker, // gnome 49+
    main?.overview?._swipeTracker, // gnome 40+
    main?.overview?._overview?._controls?._workspacesDisplay?._swipeTracker, // gnome 40+
    main?.wm?._workspaceAnimation?._swipeTracker, // gnome 40+
    main?.wm?._swipeTracker, // gnome 38 (and below)
  ].filter((t) => typeof t !== 'undefined');
}

let actions: Clutter.Action[];
export function setupActions() {
  /*
   * Some actions work rather poorly.
   * In particular the 3-finger hold + tap can randomly activate a minimized
   * window when tapping after a 3-finger swipe
   */

  actions = global.stage.get_actions().filter((a) => {
    switch (a.constructor as object) {
      case PrivateWindowManager.AppSwitchAction:
        return true;
    }
  });
  actions.forEach((a) => global.stage.remove_action(a));
}

export function _checkWorkspaces(this: WorkspaceTracker) {
  const workspaceManager = global.workspace_manager;
  let i;
  const emptyWorkspaces: boolean[] = [];
  const minimum = Meta.prefs_get_dynamic_workspaces()
    ? Main.layoutManager.monitors.length + 1
    : Main.layoutManager.monitors.length;

  if (!Meta.prefs_get_dynamic_workspaces()) {
    // if less spaces than minimum, create!
    let created = 0;
    while (workspaceManager.nWorkspaces < minimum) {
      workspaceManager.append_new_workspace(false, global.get_current_time());
      created++;
    }

    if (created > 0) {
      Main.notify(
        `Ribbon Shell (created ${created} workspaces)`,
        `Ribbon Shell requires a minimum of ${minimum} workspaces for you monitor configuration.`,
      );
    }

    this._checkWorkspacesId = 0;
    return false;
  }

  // Update workspaces only if Dynamic Workspace Management has not been paused by some other function
  if (this._pauseWorkspaceCheck || Tiling.inPreview) return true;

  for (i = 0; i < this._workspaces.length; i++) {
    const lastRemoved = this._workspaces[i]!._lastRemovedWindow;
    if (
      (lastRemoved &&
        (lastRemoved.get_window_type() === Meta.WindowType.SPLASHSCREEN ||
          lastRemoved.get_window_type() === Meta.WindowType.DIALOG ||
          lastRemoved.get_window_type() === Meta.WindowType.MODAL_DIALOG)) ||
      this._workspaces[i]!._keepAliveId
    )
      emptyWorkspaces[i] = false;
    else emptyWorkspaces[i] = true;
  }

  const sequences = Shell.WindowTracker.get_default().get_startup_sequences();
  for (i = 0; i < sequences.length; i++) {
    const index = sequences[i]!.get_workspace();
    if (index >= 0 && index <= workspaceManager.n_workspaces) emptyWorkspaces[index] = false;
  }

  const windows = global.get_window_actors();
  for (i = 0; i < windows.length; i++) {
    const actor = windows[i]!;
    const win = actor.get_meta_window()!;

    if (win.is_on_all_workspaces()) continue;

    const workspaceIndex = win.get_workspace().index();
    emptyWorkspaces[workspaceIndex] = false;
  }

  // If dynamic workspaces are enabled, keep an extra spare workspace.
  // Otherwise, require only one workspace per monitor.
  for (i = 0; i < minimum; i++) {
    if (i >= emptyWorkspaces.length) {
      workspaceManager.append_new_workspace(false, global.get_current_time());
      emptyWorkspaces.push(true);
    }
  }

  // If we don't have an empty workspace at the end, add one
  if (!emptyWorkspaces[emptyWorkspaces.length - 1]) {
    workspaceManager.append_new_workspace(false, global.get_current_time());
    emptyWorkspaces.push(true);
  }

  const lastIndex = emptyWorkspaces.length - 1;
  const lastEmptyIndex = emptyWorkspaces.lastIndexOf(false) + 1;
  const activeWorkspaceIndex = workspaceManager.get_active_workspace_index();

  // Keep the active workspace
  emptyWorkspaces[activeWorkspaceIndex] = false;

  // Keep a minimum number of spaces
  for (i = 0; i < Math.max(Main.layoutManager.monitors.length, minimum); i++) {
    emptyWorkspaces[i] = false;
  }

  // Keep visible spaces
  if (Tiling?.spaces?.monitors) {
    for (const [, space] of Tiling.spaces.monitors) {
      emptyWorkspaces[space.workspace.index()] = false;
    }
  }

  // Delete empty workspaces except for the last one; do it from the end
  // to avoid index changes
  for (i = lastIndex; i >= 0; i--) {
    if (emptyWorkspaces[i] && i != lastEmptyIndex) {
      workspaceManager.remove_workspace(this._workspaces[i]!, global.get_current_time());
    }
  }

  this._checkWorkspacesId = 0;
  return false;
}
