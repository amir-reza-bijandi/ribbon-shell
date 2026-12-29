import Clutter from 'gi://Clutter';
import Cogl from 'gi://Cogl';
import GdkPixbuf from 'gi://GdkPixbuf';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as Ripples from 'resource:///org/gnome/shell/ui/ripples.js';
import * as Config from 'resource:///org/gnome/shell/misc/config.js';

import { Lib } from './imports.js';

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** GNOME Shell layout monitor; `connector` is added by `DisplayConfig`. */
export type Monitor = (typeof Main.layoutManager.monitors)[number] & { connector?: string };

export type PointerCoords = [x: number, y: number, mods?: Clutter.ModifierType];

const Display = global.display;
// eslint-disable-next-line prefer-const -- exported binding
export let version = Config.PACKAGE_VERSION.split('.').map(Number) as [number, ...number[]];

let warpRipple: Ripples.Ripples;

let signals: Signals;
let touchCoords: PointerCoords;
let inTouch = false;

export function enable() {
  warpRipple = new Ripples.Ripples(0.5, 0.5, 'ripple-pointer-location');
  warpRipple.addTo(Main.uiGroup as unknown as Clutter.Stage);

  signals = new Signals();
  signals.connect(global.stage, 'touch-event', (_actor: Clutter.Actor, event: Clutter.Event) => {
    switch (event.type()) {
      case Clutter.EventType.TOUCH_BEGIN:
      case Clutter.EventType.TOUCH_UPDATE:
        inTouch = true;
        break;
      case Clutter.EventType.TOUCH_END:
      case Clutter.EventType.TOUCH_CANCEL:
        inTouch = false;
        break;
      default:
        return Clutter.EVENT_PROPAGATE;
    }

    // was one of our touch events
    touchCoords = event.get_coords();
    return Clutter.EVENT_PROPAGATE;
  });
}

export function disable() {
  warpRipple?.destroy();
  warpRipple = null!;
  markNewClonesSignalId = null;

  signals.destroy();
  signals = null!;
}

export function assert(condition: unknown, message: string, ...dump: unknown[]) {
  if (!condition) {
    throw new Error(`${message}\n`, dump as ErrorOptions);
  }
}

export function print_stacktrace(error?: Error | null) {
  let trace: string[];
  if (!error) {
    trace = new Error().stack!.split('\n');
    // Remove _this_ frame
    trace.splice(0, 1);
  } else {
    trace = error.stack!.split('\n');
  }
  console.error(`JS ERROR: ${error}\n ${trace.join('\n')}`);
}

/**
 * Pretty prints args using JSON.stringify.
 * @param  {...any} arugs
 */
export function prettyPrintToLog(...args: unknown[]) {
  // the stray `2` is passed to map as `thisArg` and is ignored
  console.log(args.map((v) => JSON.stringify(v, null), 2));
}

export function framestr(rect: Rect) {
  return `[ x:${rect.x}, y:${rect.y} w:${rect.width} h:${rect.height} ]`;
}

export function isPointInsideActor(actor: Rect, x: number, y: number) {
  return actor.x <= x && x <= actor.x + actor.width && actor.y <= y && y <= actor.y + actor.height;
}

export function setBackgroundImage(actor: Clutter.Actor, resource_path: string) {
  // resource://{resource_path}
  // Clutter.Image no longer exists in the typed Clutter API
  const { Image } = Clutter as unknown as {
    Image: new () => Clutter.Content & {
      set_data(
        data: Uint8Array,
        format: Cogl.PixelFormat,
        width: number,
        height: number,
        rowstride: number,
      ): boolean;
    };
  };
  const image = new Image();

  const pixbuf = GdkPixbuf.Pixbuf.new_from_resource(resource_path);

  image.set_data(
    pixbuf.get_pixels(),
    pixbuf.get_has_alpha() ? Cogl.PixelFormat.RGBA_8888 : Cogl.PixelFormat.RGB_888,
    pixbuf.get_width(),
    pixbuf.get_height(),
    pixbuf.get_rowstride(),
  );
  actor.set_content(image);
  actor.content_repeat = Clutter.ContentRepeat.BOTH;
}

/**
 * Internal mode tracking for ActionDispatcher.
 * Tracks whether the dispatcher was requested for keyboard, pointer, or both.
 * Replaces the removed Clutter.GrabState enum (GNOME 50+).
 */
export const DispatcherMode = { NONE: 0, POINTER: 1, KEYBOARD: 2 };

export function is_wayland_compositor() {
  const meta = Meta as unknown as { is_wayland_compositor?: () => boolean };
  if (typeof meta.is_wayland_compositor === 'function') return meta.is_wayland_compositor();

  return true; // GNOME 50+ is always a Wayland compositor
}

/**
 * Backwards compatible function.  Attempts to use Cogl.Color with a fallback
 * to Clutter.Color.
 * @param {String} colorString
 */
export function color_from_string(colorString: string): [boolean, Cogl.Color] {
  try {
    // Gnome 47+ merged Clutter.Color into Cogl.Color
    return Cogl.Color.from_string(colorString);
  } catch {
    // fallback for Gnome 45, 46
    const clutter = Clutter as unknown as {
      Color: { from_string(str: string): [boolean, Cogl.Color] };
    };
    return clutter.Color.from_string(colorString);
  }
}

// // Debug and development utils

/**
 * Visualize the frame and buffer bounding boxes of a meta window
 */
export function toggleWindowBoxes(target?: Meta.Window | null) {
  const metaWindow = target || Display.focus_window!;

  if (metaWindow._paperDebugBoxes) {
    metaWindow._paperDebugBoxes.forEach((box) => {
      box.destroy();
    });
    delete metaWindow._paperDebugBoxes;
    return [];
  }

  const frame = metaWindow.get_frame_rect();
  const inputFrame = metaWindow.get_buffer_rect();
  const actor = metaWindow.get_compositor_private<Clutter.Actor>();

  const makeFrameBox = ({ x, y, width, height }: Rect, color: string) => {
    const frameBox = new St.Widget();
    frameBox.set_position(x, y);
    frameBox.set_size(width, height);
    frameBox.set_style(`border: 2px${color} solid`);
    return frameBox;
  };

  const boxes = [];
  boxes.push(makeFrameBox(frame, 'red'));
  boxes.push(makeFrameBox(inputFrame, 'blue'));

  if (
    inputFrame.x !== actor.x ||
    inputFrame.y !== actor.y ||
    inputFrame.width !== actor.width ||
    inputFrame.height !== actor.height
  ) {
    boxes.push(makeFrameBox(actor, 'yellow'));
  }

  boxes.forEach((box) => global.stage.add_child(box));
  metaWindow._paperDebugBoxes = boxes;
  return boxes;
}

let markNewClonesSignalId: number | null = null;
export function toggleCloneMarks() {
  // NB: doesn't clean up signal on disable

  function markCloneOf(metaWindow: Meta.Window) {
    if (metaWindow.clone) {
      metaWindow.clone.opacity = 190;
      metaWindow.clone.__oldOpacity = 190;
      metaWindow.clone.background_color = color_from_string('red')[1];
    }
  }
  function unmarkCloneOf(metaWindow: Meta.Window) {
    if (metaWindow.clone) {
      metaWindow.clone.opacity = 255;
      metaWindow.clone.__oldOpacity = 255;
      metaWindow.clone.background_color = null!;
    }
  }

  const windows = Display.get_tab_list(Meta.TabList.NORMAL_ALL, null);

  if (markNewClonesSignalId) {
    Display.disconnect(markNewClonesSignalId);
    markNewClonesSignalId = null;
    windows.forEach(unmarkCloneOf);
  } else {
    markNewClonesSignalId = Display.connect_after('window-created', (_, mw) => markCloneOf(mw));

    windows.forEach(markCloneOf);
  }
}

export function isInRect(x: number, y: number, r: Rect) {
  return r.x <= x && x < r.x + r.width && r.y <= y && y < r.y + r.height;
}

/**
 * Retrieves global pointer coordinates taking into account touch screen events.
 * May not work for continuous tracking, see #766.
 */
export function getPointerCoords(): PointerCoords {
  if (inTouch) {
    return touchCoords;
  } else {
    return global.get_pointer();
  }
}

/**
 * Returns monitor a pointer co-ordinates.
 */
export function monitorAtPoint(gx: number, gy: number): Monitor | null {
  for (const monitor of Main.layoutManager.monitors) {
    if (isInRect(gx, gy, monitor)) return monitor;
  }
  return null;
}

/**
 * Returns the monitor current pointer coordinates.
 */
export function monitorAtCurrentPoint() {
  const [gx, gy] = getPointerCoords();
  return monitorAtPoint(gx, gy);
}

/**
 * Warps pointer to the center of a monitor.
 */
export function warpPointerToMonitor(
  monitor: Monitor,
  params: { center?: boolean; ripple?: boolean } = { center: false, ripple: true },
) {
  const center = params?.center ?? false;
  const ripple = params?.ripple ?? true;

  // no need to warp if already on this monitor
  const currMonitor = monitorAtCurrentPoint();
  if (currMonitor === monitor) {
    return;
  }

  let [x, y] = global.get_pointer();
  if (center) {
    x -= monitor.x;
    y -= monitor.y;
    warpPointer(
      monitor.x + Math.floor(monitor.width / 2),
      monitor.y + Math.floor(monitor.height / 2),
      ripple,
    );
    return;
  }

  const proportionalX = (x - currMonitor!.x) / currMonitor!.width;
  const proportionalY = (y - currMonitor!.y) / currMonitor!.height;
  warpPointer(
    monitor.x + Math.floor(proportionalX * monitor.width),
    monitor.y + Math.floor(proportionalY * monitor.height),
    ripple,
  );
}

/**
 * Warps pointer to x, y coordinates.
 * Optionally shows a ripple effect after warp.
 */
export function warpPointer(x: number, y: number, ripple = true) {
  const seat = (
    global.stage.get_context?.().get_backend() ?? Clutter.get_default_backend()
  ).get_default_seat();
  seat.warp_pointer(x, y);
  if (ripple) {
    warpRipple.playAnimation(x, y);
  }
}

/**
 * Return current modifiers state (or'ed Clutter.ModifierType.*)
 */
export function getModiferState() {
  const [, , mods] = global.get_pointer();
  return mods;
}

export function monitorOfPoint(x: number, y: number): Monitor | null {
  // get_monitor_index_for_rect "helpfully" returns the primary monitor index for out of bounds rects..
  for (const monitor of Main.layoutManager.monitors) {
    if (
      monitor.x <= x &&
      x <= monitor.x + monitor.width &&
      monitor.y <= y &&
      y <= monitor.y + monitor.height
    ) {
      return monitor;
    }
  }

  return null;
}

type ActorFormatter = (actor: Clutter.Actor, prefix?: string) => string;

export function mkFmt({ nameOnly }: { nameOnly?: boolean } = { nameOnly: false }): ActorFormatter {
  function defaultFmt(
    actor: Clutter.Actor & { meta_window?: Meta.Window; metaWindow?: Meta.Window },
    prefix = '',
  ) {
    const fmtNum = (num: number) => num.toFixed(0);
    const extra = [`${actor.get_position().map(fmtNum)}`, `${actor.get_size().map(fmtNum)}`];
    const metaWindow = actor.meta_window || actor.metaWindow;
    if (metaWindow) {
      extra.push(`(mw: ${metaWindow.title})`);
    }
    const extraStr = extra.join(' | ');
    let actorId = '';
    if (nameOnly) {
      actorId = actor.name ? actor.name : prefix.length == 0 ? '' : '#';
    } else {
      actorId = actor.toString();
    }
    actorId = prefix + actorId;
    const spacing = actorId.length > 0 ? ' ' : '';
    return `*${spacing}${actorId} ${extraStr}`;
  }
  return defaultFmt;
}

export function printActorTree(
  node: Clutter.Actor,
  fmt: ActorFormatter = mkFmt(),
  options: { limit?: number; collapseChains?: boolean } = {},
  parentState: { level: number; actorPrefix: string } | null = null,
) {
  const state = Object.assign({}, parentState || { level: 0, actorPrefix: '' });
  const defaultOptions = {
    limit: 9999,
    collapseChains: true,
  };
  const resolved = Object.assign(defaultOptions, options);

  if (state.level > resolved.limit) {
    return;
  }
  let collapse = false;
  if (resolved.collapseChains) {
    /*
          a
            b
              s
              t
            c 30,10
              u
          ->
          a.b.s
          a.b.t
          a.b.c ...
            u
        */
    if (node.get_children().length > 0) {
      if (node.x === 0 && node.y === 0) {
        state.actorPrefix += `${node.name ? node.name : '#'}.`;
        collapse = true;
      } else {
        collapse = false;
      }
    } else {
      collapse = false;
    }
  }
  if (!collapse) {
    console.debug(Lib.indent(state.level, fmt(node, state.actorPrefix)));
    state.actorPrefix = '';
    state.level += 1;
  }

  for (const child of node.get_children()) {
    printActorTree(child, fmt, resolved, state);
  }
}

export function isMetaWindow(
  obj: { window_type?: unknown; get_compositor_private?: unknown } | null | undefined,
) {
  return obj && obj.window_type && obj.get_compositor_private;
}

export function actor_raise(actor: Clutter.Actor, above?: Clutter.Actor | null) {
  const parent = actor.get_parent();
  if (!parent) {
    return;
  }
  // needs to be null (not undefined) for valid second argument
  above = above ?? null;
  parent.set_child_above_sibling(actor, above);
}

export function actor_reparent(actor: Clutter.Actor, newParent: Clutter.Actor) {
  actor_remove_parent(actor);
  newParent.add_child(actor);
}

/**
 * Removes a child from a parent actor.  Checks child
 * exists in parent first.
 * @param {Clutter.Actor} parent
 * @param {Clutter.Actor} child
 */
export function actor_remove_child(parent: Clutter.Actor, child: Clutter.Actor) {
  if (parent.get_children().includes(child)) {
    parent.remove_child(child);
  }
}

/**
 * Removes the parent from this actor (if it has one).
 * @param {Clutter.Actor} actor
 */
export function actor_remove_parent(actor: Clutter.Actor) {
  const parent = actor.get_parent();
  if (parent) {
    parent.remove_child(actor);
  }
}

/**
 * Adds a child from a parent actor.  Checks child if is already
 * attached.
 * @param {Clutter.Actor} parent
 * @param {Clutter.Actor} child
 */
export function actor_add_child(parent: Clutter.Actor, child: Clutter.Actor) {
  // check if already a child of this parent
  if (parent.get_children().includes(child)) {
    return;
  }

  actor_remove_parent(child);
  parent.add_child(child);
}

/**
 * Backwards compatible later_add function.
 */
export function later_add(laterType: Meta.LaterType, func: () => unknown) {
  global.compositor.get_laters().add(laterType, func as GLib.SourceFunc);
}

/**
 * Backwards compatible Display.grab_accelerator function.
 */
export function grab_accelerator(
  keystr: string,
  keyBindingFlags = Meta.KeyBindingFlags.NONE,
): number {
  if (Display.grab_accelerator.length > 1) {
    return Display.grab_accelerator(keystr, keyBindingFlags);
  } else {
    return (
      Display as unknown as { grab_accelerator(accelerator: string): number }
    ).grab_accelerator(keystr);
  }
}

/**
 * Convenience method for removing timeout source(s) from Mainloop.
 */
export function timeout_remove(...timeouts: (number | null | undefined)[]) {
  timeouts.forEach((t) => {
    if (t) {
      GLib.source_remove(t);
    }
  });
}

export interface PeriodicTimeoutOptions {
  period_ms?: number;
  count?: number;
  init?: () => void;
  /** returning `false` stops the timeout early */
  callback?: () => unknown;
  onContinue?: (called: number) => void;
  onComplete?: () => void;
}

/**
 * Calls a period timeout (GLib.timeout_add) that calls a callback function.
 * Also contains parameters for init (call for initialisation), onContinue (callback when continuing),
 * onComplete (callback when completed last callback).
 * @param {Object} options
 * @param {Number} options.period_ms
 * @param {Number} options.count
 * @param {Function} options.init
 * @param {Function} options.callback
 * @param {Function} options.onContinue
 * @param {Function} options.onComplete
 * @returns GLib timeout id
 */
export function periodic_timeout(options: PeriodicTimeoutOptions = {}) {
  const operiod = options?.period_ms ?? 1000;
  const ocount = options?.count ?? 1;
  const oinit = options?.init ?? function () {};
  const ocallback = options?.callback ?? function () {};
  const ocontinue: (called: number) => void = options?.onContinue ?? function () {};
  const ocomplete = options?.onComplete ?? function () {};

  oinit();
  let called = 0;
  return GLib.timeout_add(GLib.PRIORITY_DEFAULT, operiod, () => {
    // check for early exit (if callback returns false)
    if (ocallback() === false) {
      ocomplete();
      return false;
    }

    if (called < ocount) {
      called++;
      ocontinue(called);
      return true;
    }

    ocomplete();
    return false; // on return false destroys timeout
  });
}

/** Anything with GObject-style signal connection (GObjects and Shell EventEmitters). */
export interface Connectable {
  // `never[]` so that every `connect`/`disconnect` signature is assignable
  connect(...args: never[]): unknown;
  disconnect(...args: never[]): unknown;
}

interface SignalSource {
  connect(signal: string, handler: (...args: never[]) => unknown): number;
  disconnect(id: number): void;
}

export class Signals extends Map<Connectable, number[]> {
  static get [Symbol.species]() {
    return Map;
  }

  _getOrCreateSignals(object: Connectable) {
    let signals = this.get(object);
    if (!signals) {
      signals = [];
      this.set(object, signals);
    }
    return signals;
  }

  connectOneShot<A extends unknown[]>(
    object: Connectable,
    signal: string,
    handler: (...args: A) => unknown,
  ) {
    const id: number = this.connect(object, signal, (...args: A) => {
      this.disconnect(object, id);
      return handler(...args);
    });
  }

  connect<A extends unknown[]>(
    object: Connectable,
    signal: string,
    handler: (...args: A) => unknown,
  ) {
    const id = (object as unknown as SignalSource).connect(signal, handler);
    const signals = this._getOrCreateSignals(object);
    signals.push(id);
    return id;
  }

  disconnect(object: Connectable, id: number | null = null) {
    let ids = this.get(object);
    if (ids) {
      if (id === null) {
        ids.forEach((id) => this._disconnect(object, id));
        ids = [];
      } else {
        this._disconnect(object, id);
        const i = ids.indexOf(id);
        if (i > -1) {
          ids.splice(i, 1);
        }
      }
      if (ids.length === 0) this.delete(object);
    }
  }

  // Objects can be disposed from the C side (GJS logs "has been already
  // disposed" and "../gobject/gsignal.c: no handler with id"); disconnecting
  // from such an object must not throw.
  _disconnect(object: Connectable, id: number) {
    try {
      (object as unknown as SignalSource).disconnect(id);
    } catch (e) {
      console.warn(`Signals: failed to disconnect ${id} from ${object}: ${e}`);
    }
  }

  destroy() {
    for (const [object, signals] of this) {
      signals.forEach((id) => this._disconnect(object, id));
      this.delete(object);
    }
  }
}

export interface EaseParams {
  /** seconds; converted to `duration` by `Easer.addEase` */
  time?: number;
  instant?: boolean;
  /** milliseconds */
  duration?: number;
  /** milliseconds */
  delay?: number;
  mode?: Clutter.AnimationMode;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  opacity?: number;
  scale_x?: number;
  scale_y?: number;
  onComplete?: () => void;
  onStopped?: (isFinished?: boolean) => void;
}

/**
 * Note the name 'Tweener' used previously was just a legacy name, we're actually using
 * Widget.ease here.  This was renamed to avoid confusion with the deprecated `Tweener`
 * module.
 */
// eslint-disable-next-line prefer-const -- exported binding
export let Easer = {
  /**
   * Safer time setting to essentiall disable easer animation.
   * Setting to values lower than this can have some side-effects
   * like "jumpy" three-finger left/right swiping etc.
   */
  ANIMATION_SAFE_TIME: 0.03,

  /**
   * Can set animation to instant time.  Used for to override animation
   * time to effectively "disable" an animation.  Setting to 0 can have
   * some side-effects and cause race aconditions
   */
  ANIMATION_INSTANT_TIME: 0.0001,

  addEase(actor: Clutter.Actor, params: EaseParams) {
    if (params.time) {
      params.duration = this._safeDuration(params.time, params.instant);
      delete params.time;
    }

    if (!params.mode) {
      params.mode = Clutter.AnimationMode.EASE_IN_OUT_QUAD;
    }

    (actor as unknown as { ease(params: EaseParams): void }).ease(params);
  },

  /**
   * Returns a safe animation time to avoid timing
   * race conditions etc.
   */
  _safeDuration(time: number, instant?: boolean) {
    let duration = Math.max(time, this.ANIMATION_SAFE_TIME);
    if (instant === true) {
      duration = this.ANIMATION_INSTANT_TIME;
    }

    return duration * 1000;
  },

  removeEase(actor: Clutter.Actor) {
    actor.remove_all_transitions();
  },

  isEasing(actor: Clutter.Actor) {
    return (
      actor.get_transition('x') ||
      actor.get_transition('y') ||
      actor.get_transition('scale-x') ||
      actor.get_transition('scale-x')
    );
  },
};

/** [[connector, vendor, product, serial], modes, properties] */
type DBusMonitor = [[string, string, string, string], unknown[], Record<string, unknown>];

interface DisplayConfigProxy {
  GetCurrentStateRemote(
    callback: (
      state: [number, DBusMonitor[], unknown[], Record<string, unknown>],
      error: Error | null,
    ) => void,
  ): void;
}

type DisplayConfigProxyWrapper = new (
  bus: Gio.DBusConnection,
  name: string,
  objectPath: string,
  asyncCallback: (proxy: DisplayConfigProxy, error: Error | null) => void,
) => DisplayConfigProxy;

export class DisplayConfig {
  declare proxy: DisplayConfigProxy;

  static get proxyWrapper(): DisplayConfigProxyWrapper {
    // GJS override, missing from the Gio typings
    const dbusProxy = Gio.DBusProxy as unknown as {
      makeProxyWrapper(interfaceXml: string): DisplayConfigProxyWrapper;
    };
    return dbusProxy.makeProxyWrapper(
      '<node>\
        <interface name="org.gnome.Mutter.DisplayConfig">\
            <method name="GetCurrentState">\
            <arg name="serial" direction="out" type="u" />\
            <arg name="monitors" direction="out" type="a((ssss)a(siiddada{sv})a{sv})" />\
            <arg name="logical_monitors" direction="out" type="a(iiduba(ssss)a{sv})" />\
            <arg name="properties" direction="out" type="a{sv}" />\
            </method>\
            <signal name="MonitorsChanged" />\
        </interface>\
    </node>',
    );
  }

  constructor() {
    this.proxy = new DisplayConfig.proxyWrapper(
      Gio.DBus.session,
      'org.gnome.Mutter.DisplayConfig',
      '/org/gnome/Mutter/DisplayConfig',
      (proxy, error) => {
        if (error) {
          console.error(error);
          return;
        }
        this.upgradeGnomeMonitors();
      },
    );
  }

  /**
   * Upgrades Main.layoutManager.monitors by adding a dbus monitor connector
   * (e.g. "eDP-1" or "DP-1", etc.).  Used for stable restoring for monitor
   * layouts.
   */
  upgradeGnomeMonitors(callback = () => {}) {
    this.proxy.GetCurrentStateRemote((state, error) => {
      if (error) {
        console.error(error);
        return;
      }

      const [, monitors] = state;
      for (const monitor of monitors) {
        const [specs] = monitor;
        const [connector] = specs;

        // upgrade gnome monitor object to add connector
        const gnomeIndex = this.monitorManager.get_monitor_for_connector(connector);
        const gnomeMonitor = this.gnomeMonitors.find((m) => m.index === gnomeIndex);
        if (gnomeMonitor) {
          gnomeMonitor.connector = connector;
        }
      }

      callback();
    });
  }

  /**
   * Downgrades Main.layoutManager.monitors to default gnome state (without "connector"
   * information).
   */
  downgradeGnomeMonitors() {
    this.gnomeMonitors.forEach((m) => {
      delete m.connector;
    });
  }

  get monitorManager() {
    return global.backend.get_monitor_manager();
  }

  get gnomeMonitors(): Monitor[] {
    return Main.layoutManager.monitors;
  }
}
