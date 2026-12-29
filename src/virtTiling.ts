import St from 'gi://St';

import { Utils, Tiling } from './imports.js';
import type { Space } from './tiling.js';

export interface VirtWindow {
  width: number;
  height: number;
  x?: number;
  y?: number;
}

/** Window of a column being grabbed */
export interface GrabWindow extends VirtWindow {
  rect: { height: number };
  title: string;
  globalRect(): { y: number; width: number; height: number };
}

export type Allocator = (
  column: VirtWindow[],
  availableHeight: number,
  selected?: VirtWindow | null,
) => number[];

export interface LayoutPrefs {
  window_gap: number;
  minimum_margin: number;
}

export interface LayoutOptions {
  inGrab?: boolean;
  selectedWindow?: VirtWindow;
  customAllocators?: Record<number, Allocator>;
}

// `repl` is debug code referring to names that are expected to exist globally
declare const space: Space;
declare const columns: VirtWindow[][];

const fitProportionally = Tiling.fitProportionally;
const prefs: LayoutPrefs = {
  window_gap: 5,
  minimum_margin: 3,
};

let virtStage: St.Widget | null = null;

export function repl() {
  if (virtStage) {
    virtStage.destroy();
  }

  const realMonitor = space.monitor;
  const scale = 0.1;
  const padding = 10;
  const monitorWidth = realMonitor.width * scale;
  const monitorHeight = realMonitor.height * scale;
  const stageStyle = 'background-color: white;';
  virtStage = new St.Widget({
    name: 'stage',
    style: stageStyle,
    height: monitorHeight + padding * 2,
    width: monitorWidth * 3,
  });

  const monitorStyle = `background-color: blue;`;
  const monitor = new St.Widget({
    name: 'monitor0',
    style: monitorStyle,
    x: virtStage.width / 2 - monitorWidth / 2,
    y: padding,
    width: monitorWidth,
    height: virtStage.height - padding * 2,
  });

  const panel = new St.Widget({
    name: 'panel',
    style: `background-color: gray`,
    x: 0,
    y: 0,
    width: monitor.width,
    height: 10,
  });
  const workArea = {
    x: monitor.x,
    y: panel.height,
    width: monitor.width,
    height: monitor.height - panel.height,
  };

  const tilingStyle = `background-color: rgba(190, 190, 0, 0.3);`;
  const tilingContainer = new St.Widget({ name: 'tiling', style: tilingStyle });

  global.stage.add_child(virtStage);
  virtStage.x = 3000;
  virtStage.y = 300;

  virtStage.add_child(monitor);
  monitor.add_child(panel);
  monitor.add_child(tilingContainer);

  function sync(space_ = space) {
    const columns = layout(fromSpace(space_, scale), workArea, prefs);
    renderAndView(tilingContainer, columns);
    tilingContainer.x = space_.targetX * scale;
  }

  sync();

  Utils.printActorTree(virtStage, Utils.mkFmt({ nameOnly: true }));

  movecolumntoviewportposition(tilingContainer, monitor, columns[1]![0]!, 30);

  virtStage.hide();
  virtStage.show();
  virtStage.y = 400;
}

/** tiling position given:
    m_s: monitor position
    w_m: window position (relative to monitor)
    w_t: window position (relative to tiling)
 */
export function t_s(m_s: number, w_m: number, w_t: number) {
  return w_m - w_t + m_s;
}

/**
   Calculates the tiling position such that column `k` is positioned at `x`
   relative to the viewport (or workArea?)
 */
export function movecolumntoviewportposition(
  tilingActor: { x: number },
  viewport: { x: number },
  window: VirtWindow,
  x: number,
) {
  tilingActor.x = t_s(viewport.x, x, window.x!);
}

export function renderAndView(container: St.Widget, columns: VirtWindow[][]) {
  for (const child of container.get_children()) {
    child.destroy();
  }

  render(columns, container);
}

export function fromSpace(space: Space, scale = 1): VirtWindow[][] {
  return space.map((col) =>
    col.map((metaWindow) => {
      const f = metaWindow.get_frame_rect();
      return {
        width: f.width * scale,
        height: f.height * scale,
      };
    }),
  );
}

/** Render a dummy view of the windows */
export function render(columns: VirtWindow[][], tiling: St.Widget) {
  const windowStyle = `border: black solid 1px; background-color: red`;

  function createWindowActor(window: VirtWindow) {
    return new St.Widget({
      style: windowStyle,
      width: window.width,
      height: window.height,
      x: window.x,
      y: window.y,
    });
  }

  for (const col of columns) {
    for (const window of col) {
      const windowActor = createWindowActor(window);
      tiling.add_child(windowActor);
    }
  }
}

export function allocateDefault(
  column: VirtWindow[],
  availableHeight: number,
  preAllocatedWindow?: VirtWindow | null,
) {
  if (column.length === 1) {
    return [availableHeight];
  } else {
    // Distribute available height amongst non-selected windows in proportion to their existing height
    const gap = prefs.window_gap;
    const minHeight = 15;

    const heightOf = (window: VirtWindow) => {
      return window.height;
    };

    const k = preAllocatedWindow && column.indexOf(preAllocatedWindow);
    const selectedHeight = preAllocatedWindow && heightOf(preAllocatedWindow);

    const nonSelected = column.slice();
    if (preAllocatedWindow) {
      nonSelected.splice(k!, 1);
    }

    const nonSelectedHeights = nonSelected.map(heightOf);
    const availableForNonSelected = Math.max(
      0,
      availableHeight - (column.length - 1) * gap - (preAllocatedWindow ? selectedHeight! : 0),
    );

    const deficit = Math.max(0, nonSelected.length * minHeight - availableForNonSelected);

    const heights = fitProportionally(nonSelectedHeights, availableForNonSelected + deficit);

    if (preAllocatedWindow) {
      heights.splice(k!, 0, selectedHeight! - deficit);
    }

    return heights;
  }
}

export function allocateEqualHeight(column: VirtWindow[], available: number) {
  available -= (column.length - 1) * prefs.window_gap;
  return column.map((_) => Math.floor(available / column.length));
}

export function layoutGrabColumn(
  this: { monitor: { y: number } },
  column: GrabWindow[],
  x: number,
  y0: number,
  targetWidth: number,
  availableHeight: number,
  grabWindow: GrabWindow,
) {
  function mosh(windows: GrabWindow[], height: number, y0: number): number {
    const targetHeights = fitProportionally(
      windows.map((mw) => mw.rect.height),
      height,
    );
    const [_w, y] = layoutColumnSimple(windows, x, y0, targetWidth, targetHeights) as unknown as [
      number,
      number,
    ];
    return y;
  }

  const k = column.indexOf(grabWindow);
  if (k < 0) {
    throw new Error(`Anchor doesn't exist in column ${grabWindow.title}`);
  }

  const gap = prefs.window_gap;
  const f = grabWindow.globalRect();
  const yGrabRel = f.y - this.monitor.y;
  targetWidth = f.width;

  const H1 = yGrabRel - y0 - gap - (k - 1) * gap;
  const H2 = availableHeight - (yGrabRel + f.height - y0) - gap - (column.length - k - 2) * gap;
  if (k > 0) mosh(column.slice(0, k), H1, y0);
  const y = mosh(column.slice(k, k + 1), f.height, yGrabRel);
  if (k + 1 < column.length) mosh(column.slice(k + 1), H2, y);

  return targetWidth;
}

export function layoutColumnSimple(
  windows: VirtWindow[],
  x: number,
  y0: number,
  targetWidth: number,
  targetHeights: number[],
  _time?: number,
) {
  let y = y0;

  for (let i = 0; i < windows.length; i++) {
    const virtWindow = windows[i]!;
    const targetHeight = targetHeights[i]!;

    virtWindow.x = x;
    virtWindow.y = y;
    virtWindow.width = targetWidth;
    virtWindow.height = targetHeight;

    y += targetHeight + prefs.window_gap;
  }
  return y;
}

/**
   Mutates columns
 */
export function layout(
  columns: VirtWindow[][],
  workArea: { y: number; width: number; height: number },
  prefs: LayoutPrefs,
  options: LayoutOptions = {},
) {
  const gap = prefs.window_gap;
  const availableHeight = workArea.height;

  const { inGrab, selectedWindow } = options;
  let selectedIndex = -1;

  if (selectedWindow) {
    selectedIndex = columns.findIndex((col) => col.includes(selectedWindow));
  }

  const y0 = workArea.y;
  let x = 0;

  for (let i = 0; i < columns.length; i++) {
    const column = columns[i]!;

    const selectedInColumn = i === selectedIndex ? selectedWindow : null;

    let targetWidth: number;
    if (i === selectedIndex) {
      targetWidth = selectedInColumn!.width;
    } else {
      targetWidth = Math.max(...column.map((w) => w.width));
    }
    targetWidth = Math.min(targetWidth, workArea.width - 2 * prefs.minimum_margin);

    if (inGrab && i === selectedIndex) {
      (layoutGrabColumn as OmitThisParameter<typeof layoutGrabColumn>)(
        column as GrabWindow[],
        x,
        y0,
        targetWidth,
        availableHeight,
        selectedInColumn as GrabWindow,
      );
    } else {
      let allocator = options.customAllocators && options.customAllocators[i];
      allocator = allocator || allocateDefault;

      const targetHeights = allocator(column, availableHeight, selectedInColumn);
      layoutColumnSimple(column, x, y0, targetWidth, targetHeights);
    }

    x += targetWidth + gap;
  }

  return columns;
}
