import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import { AcceleratorParse } from './acceleratorparse.js';

/**
    Settings utility shared between the running extension and the preference UI.
    settings.js shouldn't depend on other modules (e.g with `imports` for other modules
    at the top).
 */

const KEYBINDINGS_KEY = 'org.gnome.shell.extensions.ribbon-shell.keybindings';
const RESTORE_KEYBINDS_KEY = 'restore-keybinds';

// This is the value mutter uses for the keyvalue of above_tab
const META_KEY_ABOVE_TAB = 0x2f7259c9;

// position to open window at (e.g. to the right of current window)
export const OpenWindowPositions = { RIGHT: 0, LEFT: 1, START: 2, END: 3, DOWN: 4, UP: 5 };

// Animation used when ensuring viewport on a window
export const EnsureViewportAnimation = { NONE: 0, TRANSLATE: 1, FADE: 2 };

/**
 * The values of `org.gnome.shell.extensions.ribbon-shell`, keyed by gschema key with
 * `-` replaced by `_`.
 */
export interface Prefs {
  last_used_display_server: string;
  restore_keybinds: string;
  restore_attach_modal_dialogs: string;
  restore_workspaces_only_on_primary: string;
  restore_edge_tiling: string;
  horizontal_margin: number;
  vertical_margin: number;
  vertical_margin_bottom: number;
  window_gap: number;
  selection_border_size: number;
  selection_border_radius_top: number;
  selection_border_radius_bottom: number;
  minimap_scale: number;
  minimap_shade_opacity: number;
  edge_preview_enable: boolean;
  edge_preview_scale: number;
  edge_preview_click_enable: boolean;
  edge_preview_timeout_enable: boolean;
  edge_preview_timeout: number;
  edge_preview_timeout_continual: boolean;
  window_switcher_preview_scale: number;
  only_scratch_in_overview: boolean;
  disable_scratch_in_overview: boolean;
  swipe_sensitivity: [x: number, y: number];
  swipe_friction: [x: number, y: number];
  cycle_width_steps: number[];
  cycle_height_steps: number[];
  maximize_width_percent: number;
  maximize_within_tiling: boolean;
  workspace_colors: string[];
  default_background: string;
  use_default_background: boolean;
  default_show_top_bar: boolean;
  default_focus_mode: number;
  open_window_position: number;
  open_window_position_option_right: boolean;
  open_window_position_option_left: boolean;
  open_window_position_option_down: boolean;
  open_window_position_option_up: boolean;
  open_window_position_option_start: boolean;
  open_window_position_option_end: boolean;
  disable_topbar_styling: boolean;
  show_workspace_indicator: boolean;
  show_window_position_bar: boolean;
  show_focus_mode_icon: boolean;
  show_open_position_icon: boolean;
  topbar_mouse_scroll_enable: boolean;
  animation_time: number;
  drift_speed: number;
  drag_drift_speed: number;
  overview_max_window_scale: number;
  overview_min_windows_per_row: number;
  overview_ensure_viewport_animation: number;
  winprops: string[];
  gesture_enabled: boolean;
  gesture_horizontal_fingers: number;
  gesture_workspace_fingers: number;
  /** Derived from `horizontal_margin`, not a gschema key. */
  readonly minimum_margin: number;
}

export let prefs: Prefs;
let gsettings: Gio.Settings, keybindSettings: Gio.Settings, _overriddingConflicts: boolean;
let acceleratorParse: AcceleratorParse;
export function enable(extension: { getSettings(schema?: string): Gio.Settings }) {
  gsettings = extension.getSettings();
  keybindSettings = extension.getSettings(KEYBINDINGS_KEY);

  acceleratorParse = new AcceleratorParse();
  _overriddingConflicts = false;
  prefs = {} as Prefs;
  [
    'window-gap',
    'vertical-margin',
    'vertical-margin-bottom',
    'horizontal-margin',
    'workspace-colors',
    'default-background',
    'animation-time',
    'drift-speed',
    'drag-drift-speed',
    'default-show-top-bar',
    'swipe-sensitivity',
    'swipe-friction',
    'cycle-width-steps',
    'cycle-height-steps',
    'maximize-width-percent',
    'maximize-within-tiling',
    'minimap-scale',
    'edge-preview-enable',
    'edge-preview-scale',
    'edge-preview-click-enable',
    'edge-preview-timeout-enable',
    'edge-preview-timeout',
    'edge-preview-timeout-continual',
    'window-switcher-preview-scale',
    'winprops',
    'show-workspace-indicator',
    'show-window-position-bar',
    'show-focus-mode-icon',
    'show-open-position-icon',
    'topbar-mouse-scroll-enable',
    'disable-topbar-styling',
    'default-focus-mode',
    'gesture-enabled',
    'gesture-horizontal-fingers',
    'gesture-workspace-fingers',
    'open-window-position',
    'overview-ensure-viewport-animation',
    'overview-min-windows-per-row',
    'overview-max-window-scale',
    'minimap-shade-opacity',
    'selection-border-size',
    'selection-border-radius-top',
    'selection-border-radius-bottom',
    'open-window-position-option-right',
    'open-window-position-option-left',
    'open-window-position-option-start',
    'open-window-position-option-end',
    'open-window-position-option-down',
    'open-window-position-option-up',
  ].forEach((k) => setState(null, k));
  (
    prefs as Prefs & { __defineGetter__(name: string, getter: () => unknown): void }
  ).__defineGetter__('minimum_margin', () => {
    return Math.min(15, prefs.horizontal_margin);
  });
  gsettings.connect('changed', setState);

  // connect to settings and update winprops array when it's updated
  gsettings.connect('changed::winprops', () => reloadWinpropsFromGSettings());

  // A intermediate window is created before the prefs dialog is created.
  // Prevent it from being inserted into the tiling causing flickering and general disorder
  defwinprop({
    wm_class: 'Gnome-shell-extension-prefs',
    scratch_layer: true,
    focus: true,
  });
  defwinprop({
    wm_class: /gnome-screenshot/i,
    scratch_layer: true,
    focus: true,
  });

  addWinpropsFromGSettings();
}

export function disable() {
  gsettings = null!;
  acceleratorParse = null!;
  _overriddingConflicts = null!;
  prefs = null!;
  conflictSettings = null!;
}

export function setState($: unknown, key: string) {
  const value = gsettings.get_value(key);
  const name = key.replace(/-/g, '_');
  (prefs as unknown as Record<string, unknown>)[name] = value.deep_unpack();
}

export let conflictSettings: Gio.Settings[]; // exported
export function getConflictSettings() {
  if (!conflictSettings) {
    // Schemas that may contain conflicting keybindings
    conflictSettings = [];
    addSchemaToConflictSettings('org.gnome.mutter.keybindings');
    addSchemaToConflictSettings('org.gnome.mutter.wayland.keybindings');
    addSchemaToConflictSettings('org.gnome.desktop.wm.keybindings');
    addSchemaToConflictSettings('org.gnome.shell.keybindings');

    // below schemas are checked but may not exist in all distributions
    addSchemaToConflictSettings('org.gnome.settings-daemon.plugins.media-keys', false);
    // ubuntu tiling-assistant (enabled by default on Ubuntu 23.10)
    addSchemaToConflictSettings('org.gnome.shell.extensions.tiling-assistant', false);
  }

  return conflictSettings;
}

/**
 * Adds a Gio.Settings object to conflictSettings.  Fails gracefully.
 * @param {string} schemaId
 */
export function addSchemaToConflictSettings(schemaId: string, warn = true) {
  try {
    conflictSettings.push(new Gio.Settings({ schema_id: schemaId }));
  } catch {
    if (warn) {
      console.warn(`Invalid schema_id '${schemaId}': could not add to keybind conflict checks`);
    }
  }
}

// / Keybindings

export function accelerator_parse(keystr: string) {
  return acceleratorParse.accelerator_parse(keystr);
}

/**
 * Two keystrings can represent the same key combination
 */
export function keystrToKeycombo(keystr: string) {
  // Above_Tab is a fake keysymbol provided by mutter
  let aboveTab = false;
  if (keystr.match(/Above_Tab/) || keystr.match(/grave/)) {
    keystr = keystr.replace('Above_Tab', 'a');
    aboveTab = true;
  }

  // eslint-disable-next-line prefer-const -- only `key` is reassigned
  let [, key, mask] = accelerator_parse(keystr);
  if (aboveTab) key = META_KEY_ABOVE_TAB;
  return `${key}|${mask}`; // Since js doesn't have a mapable tuple type
}

/** keycombo (`${keyval}|${mask}`) -> names of the keys bound to it */
export type KeycomboMap = Record<string, string[]>;

export function generateKeycomboMap(settings: Gio.Settings) {
  const map: KeycomboMap = {};
  for (const name of settings.list_keys()) {
    const value = settings.get_value(name);
    if (value.get_type_string() !== 'as') continue;

    for (const combo of value.deep_unpack<string[]>().map(keystrToKeycombo)) {
      if (combo === '0|0') continue;
      if (map[combo]) {
        map[combo].push(name);
      } else {
        map[combo] = [name];
      }
    }
  }
  return map;
}

export interface KeybindConflict {
  name: string;
  conflicts: string[];
  settings: Gio.Settings;
  combo: string;
}

export function findConflicts(schemas?: Gio.Settings[]) {
  schemas = schemas || getConflictSettings();
  const conflicts: KeybindConflict[] = [];
  const paperMap = generateKeycomboMap(keybindSettings);

  for (const settings of schemas) {
    const against = generateKeycomboMap(settings);
    for (const combo in paperMap) {
      if (against[combo]) {
        conflicts.push({
          name: paperMap[combo]![0]!,
          conflicts: against[combo],
          settings,
          combo,
        });
      }
    }
  }
  return conflicts;
}

export interface SavedOverride {
  /** JSON encoded array of keystrings */
  bind: string;
  schema_id: string;
}

/**
 * Returns / reconstitutes saved overrides list.
 */
export function getSavedOverrides(): Map<string, SavedOverride> {
  const saveListJson = gsettings.get_string(RESTORE_KEYBINDS_KEY);
  let saveList;
  try {
    saveList = new Map<string, SavedOverride>(Object.entries(JSON.parse(saveListJson)));
  } catch {
    saveList = new Map();
  }
  return saveList;
}

/**
 * Saves an overrides list.
 */
export function saveOverrides(overrides: Map<string, SavedOverride>) {
  gsettings.set_string(RESTORE_KEYBINDS_KEY, JSON.stringify(Object.fromEntries(overrides)));
}

export function conflictKeyChanged(settings: Gio.Settings, key: string) {
  if (_overriddingConflicts) {
    return;
  }

  const newKeybind = settings.get_value(key).deep_unpack();
  if (Array.isArray(newKeybind) && newKeybind.length === 0) {
    return;
  }

  const saveList = getSavedOverrides();
  saveList.delete(key);
  saveOverrides(saveList);

  // check for new conflicts
  return overrideConflicts(key);
}

/**
 * Override conflicts and save original values for restore.
 */
export function overrideConflicts(checkKey: string | null = null) {
  if (_overriddingConflicts) {
    return;
  }

  _overriddingConflicts = true;
  const saveList = getSavedOverrides();

  // restore orignal keybinds prior to conflict overriding
  restoreConflicts();

  const disableAll: (() => unknown)[] = [];
  const foundConflicts = findConflicts();
  for (const conflict of foundConflicts) {
    // save conflicts (list of names of conflicting keybinds)
    const { conflicts, settings } = conflict;

    conflicts.forEach((c) => {
      // get current value
      const keybind = settings.get_value(c);
      saveList.set(c, {
        bind: JSON.stringify(keybind.deep_unpack()),
        schema_id: settings.schema_id!,
      });

      // now disable conflict
      disableAll.push(() => settings.set_value(c, new GLib.Variant('as', [])));
    });
  }

  // save override list
  saveOverrides(saveList);

  // now disable all conflicts
  disableAll.forEach((d) => d());
  _overriddingConflicts = false;

  return checkKey ? saveList.has(checkKey) : false;
}

/**
 * Update overrides to their current keybinds.
 */
export function updateOverrides() {
  const saveList = getSavedOverrides();
  saveList.forEach((saved, key) => {
    const settings = getConflictSettings().find((s) => s.schema_id === saved.schema_id);
    if (settings) {
      const newKeybind = settings.get_value(key).deep_unpack();
      if (Array.isArray(newKeybind) && newKeybind.length === 0) {
        return;
      }

      saveList.set(key, {
        bind: JSON.stringify(newKeybind),
        schema_id: settings.schema_id!,
      });
    }
  });

  // save override list
  saveOverrides(saveList);
}

/**
 * Restores previously overridden conflicts.
 */
export function restoreConflicts() {
  const saveList = getSavedOverrides();
  const toRemove: { key: string; remove: () => unknown }[] = [];
  saveList.forEach((saved, key) => {
    const settings = getConflictSettings().find((s) => s.schema_id === saved.schema_id);
    if (settings) {
      const keybind = JSON.parse(saved.bind);
      toRemove.push({
        key,
        remove: () => settings.set_value(key, new GLib.Variant('as', keybind)),
      });
    }
  });

  // now remove retored keybinds from list
  toRemove.forEach((r) => {
    r.remove();
    saveList.delete(r.key);
  });
  saveOverrides(saveList);
}

// / Winprops

/**
   Modelled after notion/ion3's system

   Examples:

   defwinprop({
     wm_class: "Riot",
     scratch_layer: true
   })
*/
export interface PreferredWidth {
  /** a `Number` object at runtime, only use it in arithmetic/comparisons */
  value: number;
  /** `'%'`, `'px'`, other letters as written, or `'NO_UNIT'` */
  unit: string;
}

interface WinpropBase {
  scratch_layer?: boolean;
  focus?: boolean;
  oneshot?: boolean;
  spaceIndex?: number;
  /** set on winprops that come from gsettings */
  gsetting?: boolean;
}

/** A winprop as held in the `winprops` array. */
export interface Winprop extends WinpropBase {
  wm_class?: string | RegExp;
  title?: string | RegExp;
  preferredWidth?: PreferredWidth;
}

/** A winprop as passed to `defwinprop`, e.g. `preferredWidth: '50%'`. */
export interface WinpropSpec extends WinpropBase {
  wm_class?: string | RegExp;
  title?: string | RegExp;
  preferredWidth?: string;
}

/** A winprop as stored (JSON encoded) in the `winprops` gsettings key. */
export interface StoredWinprop extends WinpropSpec {
  wm_class?: string;
  title?: string;
}

/** The window properties winprops are matched against. */
export interface WinpropWindow {
  wm_class: string | null;
  title: string | null;
}

export let winprops: Winprop[] = [];
export function winprop_match_p(meta_window: WinpropWindow, prop: Winprop) {
  const wm_class = meta_window.wm_class || '';
  const title = meta_window.title;
  if (prop.wm_class) {
    if (prop.wm_class instanceof RegExp) {
      if (!wm_class.match(prop.wm_class)) return false;
    } else if (prop.wm_class !== wm_class) {
      return false;
    }
  }
  if (prop.title) {
    if (prop.title instanceof RegExp) {
      if (!title!.match(prop.title)) return false;
    } else if (prop.title !== title) return false;
  }

  return true;
}

export function find_winprop(meta_window: WinpropWindow): Winprop | null {
  // sort by title first (prioritise title over wm_class)
  const props = winprops.filter(winprop_match_p.bind(null, meta_window));

  // if matching props found, return first one
  if (props.length > 0) {
    return props[0]!;
  }

  // fall back, if star (catch-all) winprop exists, return the first one
  const starProps = winprops.filter((w) => w.wm_class === '*' || w.title === '*');
  if (starProps.length > 0) {
    return starProps[0]!;
  }

  return null;
}

export function defwinprop(spec: WinpropSpec) {
  // process preferredWidth - expects inputs like 50% or 400px
  // the spec is converted in place into a `Winprop`
  const prop = spec as unknown as Winprop;
  if (spec.preferredWidth) {
    prop.preferredWidth = {
      // value is first contiguous block of digits

      value: new Number((spec.preferredWidth.match(/\d+/) ?? ['0'])[0]) as unknown as number,
      // unit is first contiguous block of apha chars or % char
      unit: (spec.preferredWidth.match(/[a-zA-Z%]+/) ?? ['NO_UNIT'])[0],
    };
  }

  /**
   * we order specs with gsettings rirst ==> gsetting winprops take precedence
   * over winprops defined in user.js.  This was done since gsetting winprops
   * are easier to add/remove (and can be added/removed/edited instantly without
   * restarting shell).
   */
  // add winprop
  winprops.push(prop);

  // now order winprops with gsettings first, then title over wm_class
  winprops.sort((a, b) => {
    let firstresult = 0;
    if (a.gsetting && !b.gsetting) {
      firstresult = -1;
    } else if (!a.gsetting && b.gsetting) {
      firstresult = 1;
    }

    // second compare, prioritise title
    let secondresult = 0;
    if (a.title && !b.title) {
      secondresult = -1;
    } else if (!a.title && b.title) {
      secondresult = 1;
    }

    return firstresult || secondresult;
  });
}

/**
 * Adds user-defined winprops from gsettings (as defined in
 * org.gnome.shell.extensions.ribbon-shell.winprops) to the winprops array.
 */
export function addWinpropsFromGSettings() {
  // add gsetting (user config) winprops
  gsettings
    .get_value('winprops')
    .deep_unpack<string[]>()
    .map((value) => JSON.parse(value) as StoredWinprop)
    .forEach((stored) => {
      const prop: WinpropSpec = stored;
      // test if wm_class or title is a regex expression
      if (/^\/.+\/[igmsuy]*$/.test(stored.wm_class!)) {
        // extract inner regex and flags from wm_class
        const matches = stored.wm_class!.match(/^\/(.+)\/([igmsuy]*)$/)!;
        const inner = matches[1]!;
        const flags = matches[2];
        prop.wm_class = new RegExp(inner, flags);
      }
      if (/^\/.+\/[igmsuy]*$/.test(stored.title!)) {
        // extract inner regex and flags from title
        const matches = stored.title!.match(/^\/(.+)\/([igmsuy]*)$/)!;
        const inner = matches[1]!;
        const flags = matches[2];
        prop.title = new RegExp(inner, flags);
      }
      prop.gsetting = true; // set property that is from user gsettings
      defwinprop(prop);
    });
}

/**
 * Removes winprops with the `gsetting:true` property from the winprops array.
 */
export function removeGSettingWinpropsFromArray() {
  winprops = winprops.filter((prop) => !prop.gsetting);
}

/**
 * Effectively reloads winprops from gsettings.
 * This is a convenience function which removes gsetting winprops from winprops
 * array and then adds the currently defined
 * org.gnome.shell.extensions.ribbon-shell.winprops winprops.
 */
export function reloadWinpropsFromGSettings() {
  removeGSettingWinpropsFromArray();
  addWinpropsFromGSettings();
}
