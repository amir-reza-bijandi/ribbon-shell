import Meta from 'gi://Meta';
import Mtk from 'gi://Mtk';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';
import * as WindowMenu from 'resource:///org/gnome/shell/ui/windowMenu.js';

import { Settings, Utils, Tiling, Topbar } from './imports.js';
import { Easer } from './utils.js';
import type { floatKey, scratchFrameKey } from './types/PortBehaviors.js';

type BuildMenu = (this: PopupMenu.PopupMenu, window: Meta.Window) => void;
// _buildMenu is private
const windowMenuProto = () =>
  WindowMenu.WindowMenu.prototype as unknown as { _buildMenu: BuildMenu };

let originalBuildMenu: BuildMenu;
let float: typeof floatKey, scratchFrame: typeof scratchFrameKey; // symbols used for expando properties on metawindow
export function enable() {
  originalBuildMenu = windowMenuProto()._buildMenu;
  float = Symbol() as typeof floatKey;
  scratchFrame = Symbol() as typeof scratchFrameKey;
  windowMenuProto()._buildMenu = function (window) {
    const item = this.addAction(_('Scratch'), () => {
      toggle(window);
    });
    if (isScratchWindow(window)) item.setOrnament(PopupMenu.Ornament.CHECK);

    originalBuildMenu.call(this, window);
  };
}

export function disable() {
  windowMenuProto()._buildMenu = originalBuildMenu;
  originalBuildMenu = null!;
  float = null!;
  scratchFrame = null!;
}

/**
   Tween window to "frame-coordinate" (targetX, targetY).
   The frame is moved once the tween is done.

   The actual window actor (not clone) is tweened to ensure it's on top of the
   other windows/clones (clones if the space animates)
 */
export function easeScratch(
  metaWindow: Meta.Window,
  targetX: number,
  targetY: number,
  params: { onComplete?: () => void } = {},
) {
  const complete = params?.onComplete ?? function () {};
  const f = metaWindow.get_frame_rect();
  const b = metaWindow.get_buffer_rect();
  const dx = f.x - b.x;
  const dy = f.y - b.y;

  Easer.addEase(metaWindow.get_compositor_private() as Meta.WindowActor, {
    x: targetX - dx,
    y: targetY - dy,
    time: Settings.prefs.animation_time,
    onComplete: () => {
      metaWindow.move_frame(true, targetX, targetY);
      complete();
    },
  });
}

export function makeScratch(metaWindow: Meta.Window) {
  const fromNonScratch = !metaWindow[float];
  let fromTiling = false;
  // Relevant when called while navigating. Use the position the user actually sees.
  let windowPositionSeen: [number, number] | undefined;

  if (fromNonScratch) {
    // Figure out some stuff before the window is removed from the tiling
    const space = Tiling.spaces.spaceOfWindow(metaWindow);
    fromTiling = space.indexOf(metaWindow) > -1;
    if (fromTiling) {
      windowPositionSeen = metaWindow.clone.get_transformed_position().map(Math.round) as [
        number,
        number,
      ];
    }
  }

  metaWindow[float] = true;
  metaWindow.make_above();
  metaWindow.stick(); // NB! Removes the window from the tiling (synchronously)

  if (!metaWindow.minimized) Tiling.showWindow(metaWindow);

  if (fromTiling) {
    const f = metaWindow.get_frame_rect();
    let targetFrame: Mtk.Rectangle | null = null;

    if (metaWindow[scratchFrame]) {
      const sf = metaWindow[scratchFrame]!;
      if (Utils.monitorOfPoint(sf.x, sf.y) === Tiling.focusMonitor()) {
        targetFrame = sf;
      }
    }

    if (!targetFrame) {
      // Default to moving the window slightly down and reducing the height
      const vDisplacement = 30;
      const [x, y] = windowPositionSeen!; // The window could be non-placable so can't use frame

      targetFrame = new Mtk.Rectangle({
        x,
        y: y + vDisplacement,
        width: f.width,
        height: Math.min(f.height - vDisplacement, Math.floor(f.height * 0.9)),
      });
    }

    if (!metaWindow.minimized) {
      metaWindow.move_resize_frame(true, f.x, f.y, targetFrame.width, targetFrame.height);
      easeScratch(metaWindow, targetFrame.x, targetFrame.y, {
        onComplete: () => {
          delete metaWindow[scratchFrame];
          Main.activateWindow(metaWindow);
        },
      });
    } else {
      // Can't restore the scratch geometry immediately since it distort the minimize animation
      // ASSUMPTION: minimize animation is not disabled and not already done
      const actor = metaWindow.get_compositor_private() as Meta.WindowActor;
      const signal = actor.connect('effects-completed', () => {
        metaWindow.move_resize_frame(
          true,
          targetFrame.x,
          targetFrame.y,
          targetFrame.width,
          targetFrame.height,
        );
        actor.disconnect(signal);
      });
    }
  }

  Tiling.focusMonitor()?.clickOverlay?.hide();
}

export function unmakeScratch(metaWindow: Meta.Window) {
  if (!metaWindow[scratchFrame]) metaWindow[scratchFrame] = metaWindow.get_frame_rect();
  metaWindow[float] = false;
  metaWindow.unmake_above();
  metaWindow.unstick();
}

export function toggle(metaWindow: Meta.Window) {
  if (isScratchWindow(metaWindow)) {
    unmakeScratch(metaWindow);
  } else {
    makeScratch(metaWindow);

    // has_focus is a method, so this is always true
    if (metaWindow.has_focus !== undefined) {
      const space = Tiling.spaces.activeSpace;
      space.setSelectionInactive();
    }
  }
}

export function isScratchWindow(metaWindow: Meta.Window | null | undefined) {
  return metaWindow && metaWindow[float];
}

/** Return scratch windows in MRU order */
export function getScratchWindows() {
  return global.display.get_tab_list(Meta.TabList.NORMAL, null).filter(isScratchWindow);
}

export function isScratchActive() {
  return getScratchWindows().some((metaWindow) => !metaWindow.minimized);
}

export function toggleScratch() {
  if (isScratchActive()) hide();
  else show();
}

export function toggleScratchWindow() {
  const focus = global.display.focus_window;
  if (isScratchWindow(focus)) hide();
  else show(true);
}

export function show(top?: boolean) {
  let windows = getScratchWindows();
  if (windows.length === 0) {
    return;
  }
  if (top) windows = windows.slice(0, 1);

  Topbar.fixTopBar();

  windows
    .slice()
    .reverse()
    .map(function (meta_window) {
      meta_window.unminimize();
      meta_window.make_above();
      (meta_window.get_compositor_private() as Meta.WindowActor).show();
    });
  windows[0]!.activate(global.get_current_time());

  const monitor = Tiling.focusMonitor();
  monitor.clickOverlay?.hide();
}

export function hide() {
  const windows = getScratchWindows();
  windows.map(function (meta_window) {
    meta_window.minimize();
  });
}

export function animateWindows() {
  let ws = getScratchWindows().filter((w) => !w.minimized);
  ws = global.display.sort_windows_by_stacking(ws);
  for (const w of ws) {
    // let parent = w.clone.get_parent();
    // parent && parent.remove_child(w.clone);
    Utils.actor_remove_parent(w.clone);

    Main.uiGroup.insert_child_above(w.clone, global.window_group);
    const f = w.get_frame_rect();
    w.clone.set_position(f.x, f.y);
    Tiling.animateWindow(w);
  }
}

export function showWindows() {
  const ws = getScratchWindows().filter((w) => !w.minimized);
  ws.forEach(Tiling.showWindow);
}
