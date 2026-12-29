// The Sidebar's surface: a column below the top panel, painted in the panel's
// color, with rounded corners that make the screen's content look wrapped by both.
import Clutter from 'gi://Clutter';
import type Cogl from 'gi://Cogl';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

const EXPANDED_WIDTH = 172;
const COLLAPSED_WIDTH = 56;
const CORNER_RADIUS = 16;

type Corner = 'top' | 'bottom';

export class SidebarFrame {
  private readonly actor = new St.BoxLayout({
    style_class: 'ribbon-shell-sidebar',
    orientation: Clutter.Orientation.VERTICAL,
    reactive: true,
  });
  private readonly corners = {
    top: new St.DrawingArea(),
    bottom: new St.DrawingArea(),
  };
  private color: Cogl.Color | null = null;
  private panelParent: Clutter.Actor | null = null;
  private width = EXPANDED_WIDTH;

  enable(children: St.Widget[]) {
    for (const child of children) this.actor.add_child(child);
    Main.layoutManager.addChrome(this.actor, { affectsStruts: true, trackFullscreen: true });
    for (const [side, corner] of Object.entries(this.corners)) {
      corner.connect('repaint', () => this.paintCorner(side as Corner, corner));
      Main.layoutManager.addChrome(corner, { trackFullscreen: true });
    }

    // Moving the panel into another wrapper restyles and remaps it.
    const sync = () => this.syncPanel();
    Main.panel.connectObject('style-changed', sync, 'notify::mapped', sync, this);
    global.display.connectObject('workareas-changed', () => this.reposition(), this);
    St.ThemeContext.get_for_stage(global.stage).connectObject(
      'notify::scale-factor',
      () => this.reposition(),
      this,
    );
    this.syncPanel();
    this.reposition();
  }

  disable() {
    Main.panel.disconnectObject(this);
    this.panelParent?.disconnectObject(this);
    this.panelParent = null;
    global.display.disconnectObject(this);
    St.ThemeContext.get_for_stage(global.stage).disconnectObject(this);
    for (const actor of [this.actor, this.corners.top, this.corners.bottom]) {
      Main.layoutManager.removeChrome(actor);
      actor.destroy();
    }
  }

  setCollapsed(collapsed: boolean) {
    this.width = collapsed ? COLLAPSED_WIDTH : EXPANDED_WIDTH;
    if (collapsed) this.actor.add_style_class_name('ribbon-shell-collapsed');
    else this.actor.remove_style_class_name('ribbon-shell-collapsed');
    this.reposition();
  }

  private reposition() {
    const monitor = Main.layoutManager.primaryMonitor;
    if (!monitor) return;
    const scale = St.ThemeContext.get_for_stage(global.stage).scale_factor;
    const width = this.width * scale;
    const radius = CORNER_RADIUS * scale;
    // The work area's height already excludes the top panel, wherever it is.
    const { y, height } = Main.layoutManager.getWorkAreaForMonitor(monitor.index);

    this.actor.set_position(monitor.x, y);
    this.actor.set_size(width, height);
    for (const corner of Object.values(this.corners)) corner.set_size(radius, radius);
    this.corners.top.set_position(monitor.x + width, y);
    this.corners.bottom.set_position(monitor.x + width, y + height - radius);
  }

  /** Extensions such as Dash to Panel paint the panel's wrapper, not the panel. */
  private syncPanel() {
    const parent = Main.panel.get_parent();
    if (parent !== this.panelParent) {
      this.panelParent?.disconnectObject(this);
      this.panelParent = parent;
      parent?.connectObject(
        'style-changed',
        () => this.syncColor(),
        // A wrapper replaced by Dash to Panel is destroyed with our handlers.
        'destroy',
        () => (this.panelParent = null),
        this,
      );
    }
    this.syncColor();
  }

  private syncColor() {
    const layers = [Main.panel as unknown as Clutter.Actor, this.panelParent];
    const painted = layers
      .filter((layer) => layer instanceof St.Widget && layer.get_stage() !== null)
      .map((layer) => (layer as St.Widget).get_theme_node().get_background_color())
      .find((color) => color.alpha > 0);
    this.color = painted ?? null;
    const background = painted
      ? `rgba(${painted.red}, ${painted.green}, ${painted.blue}, ${painted.alpha / 255})`
      : 'transparent';
    this.actor.set_style(`background-color: ${background};`);
    for (const corner of Object.values(this.corners)) corner.queue_repaint();
  }

  /** Fills the square outside a quarter circle, turning the content's corner round. */
  private paintCorner(side: Corner, area: St.DrawingArea) {
    const context = area.get_context();
    if (this.color) {
      const [size] = area.get_surface_size();
      const { red, green, blue, alpha } = this.color;
      context.setSourceRGBA(red / 255, green / 255, blue / 255, alpha / 255);
      if (side === 'top') {
        context.moveTo(0, 0);
        context.lineTo(size, 0);
        context.arcNegative(size, size, size, -Math.PI / 2, Math.PI);
      } else {
        context.moveTo(0, size);
        context.lineTo(0, 0);
        context.arcNegative(size, 0, size, Math.PI, Math.PI / 2);
      }
      context.closePath();
      context.fill();
    }
    context.$dispose();
  }
}
