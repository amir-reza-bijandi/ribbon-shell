// Properties the tiling code adds to foreign (Mutter / Clutter / GNOME Shell) objects.
import type Clutter from 'gi://Clutter';
import type Meta from 'gi://Meta';
import type Mtk from 'gi://Mtk';
import type St from 'gi://St';
import type { ClickOverlay } from '../stackoverlay.js';
import type { Space } from '../tiling.js';

declare global {
  /** Stand-in actor for a window, created by `registerWindow`. */
  interface WindowClone extends Clutter.Actor {
    targetX: number;
    targetY: number;
    meta_window: Meta.Window;
    cloneActor: Clutter.Clone;
    shade: St.Widget;
  }

  /** Frame geometry saved for restoring after fullscreen. */
  interface FullscreenFrame {
    x: number;
    y: number;
    width: number;
    height: number;
    tiledWidth?: number;
  }

  interface PreferredWidth {
    value: number;
    unit: string;
  }
}

declare module '@girs/meta-18/meta-18' {
  export namespace Meta {
    interface Window {
      /** Set by `registerWindow`; nulled only during teardown. */
      clone: WindowClone;
      preferredWidth?: PreferredWidth;
      unmaximizedRect?: Mtk.Rectangle | null;
      lastFrame?: Mtk.Rectangle;
      unmapped?: boolean;
      redirected?: boolean;
      focusOnOpen?: boolean;
      overwriteSpace?: number;
      _targetWidth?: number | null;
      _targetHeight?: number | null;
      _resizeHandlerAdded?: boolean;
      _positionHandlerAdded?: boolean;
      _pos_mismatch_count?: number;
      _tiled_on_minimize?: boolean;
      _fullscreen_frame?: FullscreenFrame;
      _fullscreen_lock?: boolean;
      _fullscreen_above?: boolean | null;
      _last_layout_frame?: Mtk.Rectangle;
      _ribbonShellUnmanaging?: boolean;

      // a callback returning nothing is accepted too
      foreach_transient(func: (window: Window) => void): void;
    }
  }
}

declare module '@girs/clutter-18/clutter-18' {
  export namespace Clutter {
    interface Actor {
      /** Set on a space's clip and clone container. */
      space?: Space;
    }
  }
}

declare module '@girs/gnome-shell/ui/layout' {
  interface Monitor {
    clickOverlay?: ClickOverlay;
  }
}
