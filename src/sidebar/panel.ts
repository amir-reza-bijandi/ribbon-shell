// Turns GNOME's own top panel into a vertical one on the left edge, so every
// indicator, menu and third-party extension keeps working inside the Sidebar.
import Clutter from 'gi://Clutter';
import GObject from 'gi://GObject';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import { InjectionManager } from 'resource:///org/gnome/shell/extensions/extension.js';

export const EXPANDED_WIDTH = 172;
export const COLLAPSED_WIDTH = 56;
const GAP = 6;
const HOT_CORNER_SIZE = 32;
const TRAY_LINE_HEIGHT = 28;
/** The tray's width less the padding of a panel button. */
const INDICATOR_ROW_WIDTH = 128;

interface BoxPointer {
  _userArrowSide: St.Side;
  updateArrowSide(side: St.Side): void;
}

interface Indicator extends St.Widget {
  menu?: { _boxPointer?: BoxPointer } | null;
}

interface PanelInternals {
  _leftBox: St.BoxLayout;
  _centerBox: St.BoxLayout;
  _rightBox: St.BoxLayout;
  _clickGesture: Clutter.ClickGesture;
}

interface LayoutInternals {
  _updateBoxes(): void;
  _updatePanelBarrier(): void;
  _destroyPanelBarrier(): void;
  hotCorners: ({ setBarrierSize(size: number): void } | null)[];
}

export interface Cards {
  top: St.Widget;
  /** Takes the height left over between the cards above and below it. */
  flexible: St.Widget;
  below: St.Widget[];
  bottom: St.Widget;
}

/**
 * Wraps indicators into centered lines. It subclasses BoxLayout because
 * St.BoxLayout accepts no other layout manager.
 */
const TrayLayout = GObject.registerClass(
  class RibbonShellTrayLayout extends Clutter.BoxLayout {
    /** Shortest a line may be, in logical pixels. */
    declare lineHeight: number;
    /**
     * Widest a line may be, in logical pixels; 0 takes the allocated width.
     * Panel buttons are measured without a width, so rows inside them need it.
     */
    declare maxWidth: number;

    override vfunc_get_preferred_width(
      container: Clutter.Actor,
      forHeight: number,
    ): [number, number] {
      if (!this.maxWidth) return super.vfunc_get_preferred_width(container, forHeight);
      const { lines } = this.wrap(container as St.Widget, -1);
      const width = Math.max(0, ...lines.map((line) => line.width));
      return [width, width];
    }

    override vfunc_get_preferred_height(
      container: Clutter.Actor,
      forWidth: number,
    ): [number, number] {
      const { height } = this.wrap(container as St.Widget, forWidth);
      return [height, height];
    }

    override vfunc_allocate(container: Clutter.Actor, box: Clutter.ActorBox) {
      const width = box.x2 - box.x1;
      let y = box.y1;
      const { lines, gap } = this.wrap(container as St.Widget, width);
      for (const line of lines) {
        let x = box.x1 + Math.floor((width - line.width) / 2);
        for (const [child, childWidth] of line.children) {
          child.allocate(
            new Clutter.ActorBox({ x1: x, y1: y, x2: x + childWidth, y2: y + line.height }),
          );
          x += childWidth + gap;
        }
        y += line.height + gap;
      }
    }

    private wrap(container: St.Widget, forWidth: number) {
      const gap = container.get_theme_node().get_length('spacing');
      // Buttons report their icon's height; a pill that short renders as a stripe.
      const scale = St.ThemeContext.get_for_stage(global.stage).scale_factor;
      const minHeight = this.lineHeight * scale;
      const allocated = forWidth < 0 ? Infinity : forWidth;
      const limit = this.maxWidth ? Math.min(allocated, this.maxWidth * scale) : allocated;
      const lines: { width: number; height: number; children: [Clutter.Actor, number][] }[] = [];
      for (const child of container.get_children()) {
        if (!child.visible) continue;
        const natural = child.get_preferred_width(-1)[1];
        if (natural === 0) continue;
        const width = Math.min(natural, limit);
        const height = Math.max(minHeight, child.get_preferred_height(width)[1]);
        const line = lines.at(-1);
        if (line && line.width + gap + width <= limit) {
          line.width += gap + width;
          line.height = Math.max(line.height, height);
          line.children.push([child, width]);
        } else {
          lines.push({ width, height, children: [[child, width]] });
        }
      }
      const height = lines.reduce((sum, line) => sum + line.height + gap, lines.length ? -gap : 0);
      return { lines, gap, height };
    }
  },
);

export class VerticalPanel {
  private readonly panel = Main.panel as unknown as St.Widget & PanelInternals;
  private readonly layout = Main.layoutManager as unknown as LayoutInternals;
  private readonly injections = new InjectionManager();
  private readonly orientations = new Map<St.BoxLayout, Clutter.Orientation>();
  private readonly wrapped = new Map<St.BoxLayout, Clutter.LayoutManager>();
  private cards: Cards | null = null;
  private width = EXPANDED_WIDTH;
  private collapsed = false;

  constructor() {}

  enable(cards: Cards) {
    this.cards = cards;
    for (const card of this.cardList()) this.panel.add_child(card);

    const sidebarWidth = () => this.scaledWidth();
    const allocate = (actor: St.Widget, box: Clutter.ActorBox) => this.allocate(actor, box);
    const prototype = Object.getPrototypeOf(this.panel) as St.Widget;
    this.injections.overrideMethod(prototype, 'vfunc_allocate', () => {
      return function (this: St.Widget, box: Clutter.ActorBox) {
        allocate(this, box);
      };
    });
    this.injections.overrideMethod(prototype, 'vfunc_get_preferred_width', () => {
      return () => [sidebarWidth(), sidebarWidth()] as [number, number];
    });

    this.panel.add_style_class_name('ribbon-shell-sidebar');
    // Dragging a maximized window off the panel is meaningless on a side panel.
    this.panel._clickGesture.set_enabled(false);

    const resize = () => this.resize();
    this.injections.overrideMethod(this.layout, '_updateBoxes', (original) => {
      return function (this: LayoutInternals) {
        original.call(this);
        resize();
      };
    });
    // The stock barrier spans the panel's height on the right edge, which for a
    // full-height panel would wall off the monitor to the right.
    this.injections.overrideMethod(this.layout, '_updatePanelBarrier', () => {
      return function (this: LayoutInternals) {
        this._destroyPanelBarrier();
      };
    });
    Main.layoutManager.connectObject('hot-corners-changed', () => this.fixHotCorners(), this);
    Main.layoutManager.panelBox.connectObject(
      'notify::allocation',
      () => this.fixHotCorners(),
      this,
    );
    St.ThemeContext.get_for_stage(global.stage).connectObject('notify::scale-factor', resize, this);

    for (const box of this.boxes()) {
      this.remember(box);
      box.orientation = Clutter.Orientation.VERTICAL;
      box.connectObject('child-added', () => this.adoptIndicators(), this);
    }
    this.layout._updatePanelBarrier();
    this.adoptIndicators();
    this.resize();
  }

  disable() {
    Main.layoutManager.disconnectObject(this);
    Main.layoutManager.panelBox.disconnectObject(this);
    St.ThemeContext.get_for_stage(global.stage).disconnectObject(this);
    this.injections.clear();
    for (const box of this.boxes()) box.disconnectObject(this);
    this.forEachIndicator((indicator) => {
      indicator.disconnectObject(this);
      this.setMenuSide(indicator, St.Side.TOP);
    });

    this.unwrapAll();
    this.restoreOrientations();
    for (const card of this.cardList()) this.panel.remove_child(card);
    this.cards = null;

    this.panel.remove_style_class_name('ribbon-shell-sidebar');
    this.panel.remove_style_class_name('ribbon-shell-collapsed');
    this.panel._clickGesture.set_enabled(true);
    this.panel.set_height(-1);

    this.layout._updateBoxes();
    this.layout._updatePanelBarrier();
    Main.layoutManager.panelBox.set_height(-1);
  }

  setCollapsed(collapsed: boolean) {
    this.collapsed = collapsed;
    this.width = collapsed ? COLLAPSED_WIDTH : EXPANDED_WIDTH;
    if (collapsed) this.panel.add_style_class_name('ribbon-shell-collapsed');
    else this.panel.remove_style_class_name('ribbon-shell-collapsed');

    // Expanded: indicators wrap like a tray. Collapsed: one column.
    // Orientations are restored while the stock layouts are still in place.
    this.unwrapAll();
    this.restoreOrientations(this.boxes());
    if (!collapsed) {
      this.wrap(this.panel._leftBox, TRAY_LINE_HEIGHT, 0);
      this.wrap(this.panel._rightBox, TRAY_LINE_HEIGHT, 0);
    }
    this.adoptIndicators();
    this.resize();
  }

  private wrap(box: St.BoxLayout, lineHeight: number, maxWidth: number) {
    if (this.wrapped.has(box)) return;
    this.wrapped.set(box, box.layout_manager as Clutter.LayoutManager);
    box.connectObject('destroy', () => this.wrapped.delete(box), this.wrapped);
    const tray = new TrayLayout();
    tray.lineHeight = lineHeight;
    tray.maxWidth = maxWidth;
    box.layout_manager = tray;
  }

  private unwrapAll() {
    for (const [box, layout] of this.wrapped) {
      box.disconnectObject(this.wrapped);
      box.layout_manager = layout as Clutter.BoxLayout;
    }
    this.wrapped.clear();
  }

  private boxes() {
    return [this.panel._leftBox, this.panel._centerBox, this.panel._rightBox];
  }

  private cardList(): St.Widget[] {
    const cards = this.cards;
    return cards ? [cards.top, cards.flexible, ...cards.below, cards.bottom] : [];
  }

  private scaledWidth() {
    return this.width * St.ThemeContext.get_for_stage(global.stage).scale_factor;
  }

  private resize() {
    const monitor = Main.layoutManager.primaryMonitor;
    if (!monitor) return;
    const width = this.scaledWidth();
    this.panel.set_height(monitor.height);
    Main.layoutManager.panelBox.set_position(monitor.x, monitor.y);
    Main.layoutManager.panelBox.set_size(width, monitor.height);
    this.panel.queue_relayout();
  }

  private fixHotCorners() {
    const size = HOT_CORNER_SIZE * St.ThemeContext.get_for_stage(global.stage).scale_factor;
    for (const corner of this.layout.hotCorners) corner?.setBarrierSize(size);
  }

  /** Stacks the clock, Map and cards from the top and the tray from the bottom. */
  private allocate(actor: St.Widget, box: Clutter.ActorBox) {
    actor.set_allocation(box);
    const cards = this.cards;
    if (!cards) return;

    const scale = St.ThemeContext.get_for_stage(global.stage).scale_factor;
    const gap = GAP * scale;
    const width = box.x2 - box.x1 - 2 * gap;
    const height = box.y2 - box.y1;
    const measure = (child: St.Widget) =>
      child.visible ? child.get_preferred_height(width)[1] : 0;
    const place = (child: St.Widget, y: number, childHeight: number) => {
      child.allocate(
        new Clutter.ActorBox({ x1: gap, y1: y, x2: gap + width, y2: y + childHeight }),
      );
    };

    const { _leftBox, _centerBox, _rightBox } = this.panel;
    let bottom = height - gap;
    for (const child of [cards.bottom, _rightBox, _leftBox]) {
      const childHeight = Math.min(measure(child), Math.max(0, bottom));
      place(child, bottom - childHeight, childHeight);
      if (childHeight > 0) bottom -= childHeight + gap;
    }

    let top = gap;
    for (const child of [_centerBox, cards.top]) {
      const childHeight = measure(child);
      place(child, top, childHeight);
      if (childHeight > 0) top += childHeight + gap;
    }

    const below = cards.below.map((child) => [child, measure(child)] as const);
    const reserved = below.reduce((sum, [, h]) => sum + (h > 0 ? h + gap : 0), 0);
    const flexible = Math.max(0, Math.min(measure(cards.flexible), bottom - top - reserved));
    place(cards.flexible, top, flexible);
    top += flexible + gap;

    for (const [child, childHeight] of below) {
      place(child, top, childHeight);
      if (childHeight > 0) top += childHeight + gap;
    }
  }

  private forEachIndicator(callback: (indicator: Indicator) => void) {
    for (const box of this.boxes()) {
      for (const container of box.get_children()) {
        const indicator = container.get_first_child() as Indicator | null;
        if (indicator) callback(indicator);
      }
    }
  }

  private setMenuSide(indicator: Indicator, side: St.Side) {
    const pointer = indicator.menu?._boxPointer;
    if (!pointer) return;
    pointer._userArrowSide = side;
    pointer.updateArrowSide(side);
  }

  /** Points menus to the right of the Sidebar and stacks icons when collapsed. */
  private adoptIndicators() {
    this.restoreOrientations(this.boxes());
    this.forEachIndicator((indicator) => {
      indicator.disconnectObject(this);
      indicator.connectObject(
        'menu-set',
        () => this.setMenuSide(indicator, St.Side.LEFT),
        'child-added',
        () => this.adoptIndicators(),
        this,
      );
      this.setMenuSide(indicator, St.Side.LEFT);
      if (this.collapsed) this.stack(indicator);
      else this.wrapContents(indicator);
    });
  }

  /** Wraps rows such as the quick settings icons, which are wider than the Sidebar. */
  private wrapContents(indicator: Indicator) {
    for (const child of indicator.get_children()) {
      if (
        child instanceof St.BoxLayout &&
        child.orientation === Clutter.Orientation.HORIZONTAL &&
        !child.has_style_class_name('ribbon-shell-clock')
      ) {
        this.wrap(child, 0, INDICATOR_ROW_WIDTH);
      }
    }
  }

  private stack(actor: Clutter.Actor) {
    if (actor instanceof St.BoxLayout) {
      // The clock card orients itself.
      if (actor.has_style_class_name('ribbon-shell-clock')) return;

      this.remember(actor);
      actor.orientation = Clutter.Orientation.VERTICAL;
    }
    for (const child of actor.get_children()) this.stack(child);
  }

  private remember(box: St.BoxLayout) {
    if (this.orientations.has(box)) return;
    this.orientations.set(box, box.orientation);
    box.connectObject('destroy', () => this.orientations.delete(box), this.orientations);
  }

  private restoreOrientations(keep: St.BoxLayout[] = []) {
    for (const [box, orientation] of this.orientations) {
      if (keep.includes(box)) continue;
      box.orientation = orientation;
      box.disconnectObject(this.orientations);
      this.orientations.delete(box);
    }
  }
}
