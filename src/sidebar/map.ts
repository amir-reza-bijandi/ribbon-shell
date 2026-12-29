import Clutter from 'gi://Clutter';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';
import St from 'gi://St';
import * as DND from 'resource:///org/gnome/shell/ui/dnd.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import { InjectionManager } from 'resource:///org/gnome/shell/extensions/extension.js';

import * as Tiling from '../tiling.js';
import {
  dropAction,
  gridSize,
  moveColumn,
  rowsEqual,
  type DragOrigin,
  type MapRow,
  type MapWindow,
} from './model.js';

const EXPANDED_COLUMNS = 3;
const ICON_SIZE = 16;

interface DragSource extends DragOrigin {
  metaWindow: Meta.Window;
  getDragActor(): Clutter.Actor;
  getDragActorSource(): Clutter.Actor;
}

function isDragSource(source: unknown): source is DragSource {
  return typeof source === 'object' && source !== null && 'metaWindow' in source;
}

/**
 * The Map: one Row per workspace, one icon per window in strip order. Click to
 * focus, drag to reorder or move between workspaces.
 */
export class WorkspaceMap {
  readonly actor: St.ScrollView;
  private readonly list: St.BoxLayout;
  private readonly injections = new InjectionManager();
  private rows: MapRow[] = [];
  private windows = new Map<number, Meta.Window>();
  private rowActors: St.Widget[] = [];
  private collapsed = false;
  private laterId = 0;

  constructor() {
    this.list = new St.BoxLayout({
      orientation: Clutter.Orientation.VERTICAL,
      style_class: 'ribbon-shell-map-list',
      x_expand: true,
    });
    this.actor = new St.ScrollView({
      style_class: 'ribbon-shell-card ribbon-shell-map',
      hscrollbar_policy: St.PolicyType.NEVER,
      vscrollbar_policy: St.PolicyType.EXTERNAL,
      child: this.list,
    });

    const queue = () => this.queueRefresh();
    // Every change of the strip (order, floating, size) ends in a layout.
    this.injections.overrideMethod(Tiling.Space.prototype, 'layout', (original) => {
      return function (this: Tiling.Space, ...args: Parameters<Tiling.Space['layout']>) {
        const result = original.apply(this, args);
        queue();
        return result;
      };
    });
    global.display.connectObject(
      'window-created',
      queue,
      'notify::focus-window',
      queue,
      'restacked',
      queue,
      this,
    );
    global.workspace_manager.connectObject(
      'active-workspace-changed',
      queue,
      'notify::n-workspaces',
      queue,
      'workspaces-reordered',
      queue,
      this,
    );
    this.queueRefresh();
  }

  setCollapsed(collapsed: boolean) {
    this.collapsed = collapsed;
    this.rows = [];
    this.queueRefresh();
  }

  destroy() {
    if (this.laterId) {
      global.compositor.get_laters().remove(this.laterId);
      this.laterId = 0;
    }
    this.injections.clear();
    global.display.disconnectObject(this);
    global.workspace_manager.disconnectObject(this);
    this.actor.destroy();
  }

  private queueRefresh() {
    if (this.laterId) return;
    this.laterId = global.compositor.get_laters().add(Meta.LaterType.BEFORE_REDRAW, () => {
      this.laterId = 0;
      this.refresh();
      return false;
    });
  }

  private readRows(): MapRow[] {
    const manager = global.workspace_manager;
    const focus = global.display.focus_window;
    this.windows.clear();

    return Array.from({ length: manager.n_workspaces }, (_, index) => {
      const workspace = manager.get_workspace_by_index(index) as Meta.Workspace;
      const space = Tiling.spaces?.spaceOf(workspace);
      const tiled: Meta.Window[] = space?.getWindows() ?? [];
      // Floating and scratch windows are not part of the strip; list them last.
      const floating = workspace
        .list_windows()
        .filter(
          (window) =>
            !window.skip_taskbar && !window.is_on_all_workspaces() && !tiled.includes(window),
        )
        .sort((a, b) => a.get_stable_sequence() - b.get_stable_sequence());

      const toEntry = (metaWindow: Meta.Window, column: number): MapWindow => {
        const id = metaWindow.get_stable_sequence();
        this.windows.set(id, metaWindow);
        return { id, title: metaWindow.title ?? '', focused: metaWindow === focus, column };
      };

      return {
        workspace: index,
        active: index === manager.get_active_workspace_index(),
        windows: [
          ...tiled.map((window) => toEntry(window, space?.indexOf(window) ?? -1)),
          ...floating.map((window) => toEntry(window, -1)),
        ],
      };
    });
  }

  private refresh() {
    const rows = this.readRows();
    if (rowsEqual(rows, this.rows)) return;
    this.rows = rows;

    this.list.destroy_all_children();
    this.rowActors = rows.map((row) => this.buildRow(row));
    for (const actor of this.rowActors) this.list.add_child(actor);
  }

  private buildRow(row: MapRow): St.Widget {
    const columns = this.collapsed ? 1 : EXPANDED_COLUMNS;
    const layout = new Clutter.GridLayout({ column_homogeneous: true });
    const actor = new St.Widget({
      style_class: 'ribbon-shell-map-row',
      layout_manager: layout,
      reactive: true,
      track_hover: true,
      x_expand: true,
    });
    if (row.active) actor.add_style_pseudo_class('active');

    const empty = row.windows.length === 0;
    const cells = row.windows.map((window) => this.buildWindow(row, window));
    if (empty) cells.push(this.buildAddButton(row.workspace));
    const size = gridSize(row.windows.length, columns, empty);
    while (cells.length < size) {
      cells.push(new St.Widget({ style_class: 'ribbon-shell-map-dot', ...centered() }));
    }
    cells.forEach((cell, i) => {
      layout.attach(cell, i % columns, Math.floor(i / columns), 1, 1);
    });

    const click = new Clutter.ClickGesture();
    click.connect('recognize', () => this.activateWorkspace(row.workspace));
    actor.add_action(click);

    this.makeDropTarget(actor, row.workspace, null);
    return actor;
  }

  private buildWindow(row: MapRow, window: MapWindow): St.Widget {
    const metaWindow = this.windows.get(window.id) as Meta.Window;
    const app = Shell.WindowTracker.get_default().get_window_app(metaWindow);
    const button = new St.Button({
      style_class: 'ribbon-shell-map-window',
      can_focus: true,
      accessible_name: window.title,
      child:
        app?.create_icon_texture(ICON_SIZE) ??
        new St.Icon({ icon_name: 'application-x-executable', icon_size: ICON_SIZE }),
      ...centered(),
    });
    if (window.focused) button.add_style_pseudo_class('focus');
    if (window.column < 0) button.add_style_class_name('floating');
    button.connect('clicked', () => Main.activateWindow(metaWindow));

    const source: DragSource = {
      metaWindow,
      workspace: row.workspace,
      column: window.column,
      getDragActor: () =>
        app?.create_icon_texture(ICON_SIZE * 2) ??
        new St.Icon({ icon_name: 'application-x-executable', icon_size: ICON_SIZE * 2 }),
      getDragActorSource: () => button,
    };
    Object.assign(button, { _delegate: source });
    DND.makeDraggable(button, {});
    this.makeDropTarget(button, row.workspace, window.column);
    return button;
  }

  private buildAddButton(workspace: number): St.Widget {
    const button = new St.Button({
      style_class: 'ribbon-shell-map-window ribbon-shell-map-add',
      can_focus: true,
      accessible_name: 'Open an app on this workspace',
      child: new St.Icon({ icon_name: 'list-add-symbolic', icon_size: ICON_SIZE }),
      ...centered(),
    });
    button.connect('clicked', () => {
      this.activateWorkspace(workspace);
      Main.overview.showApps();
    });
    return button;
  }

  /** `column` is the strip position of the window under the pointer, if any. */
  private makeDropTarget(actor: St.Widget, workspace: number, column: number | null) {
    const delegate = (actor as St.Widget & { _delegate?: object })._delegate ?? {};
    Object.assign(actor, {
      _delegate: Object.assign(delegate, {
        handleDragOver: (source: unknown) =>
          isDragSource(source) ? DND.DragMotionResult.MOVE_DROP : DND.DragMotionResult.CONTINUE,
        acceptDrop: (source: unknown) => {
          if (!isDragSource(source)) return false;
          this.drop(source, workspace, column);
          return true;
        },
      }),
    });
  }

  private drop(source: DragSource, workspace: number, column: number | null) {
    const action = dropAction(source, workspace, column);
    if (action.kind === 'none') return;

    // The drag machinery still holds the source actor; rebuild on the next frame.
    this.rows = [];
    if (action.kind === 'move') {
      source.metaWindow.change_workspace_by_index(action.workspace, false);
    }
    const target = global.workspace_manager.get_workspace_by_index(workspace);
    const space = target ? Tiling.spaces?.spaceOf(target) : undefined;
    if (space) {
      const from = action.kind === 'reorder' ? action.from : space.indexOf(source.metaWindow);
      const to = action.kind === 'reorder' ? action.to : (action.column ?? -1);
      if (moveColumn(space, from, to)) space.layout();
    }
    this.queueRefresh();
  }

  private activateWorkspace(index: number) {
    global.workspace_manager.get_workspace_by_index(index)?.activate(global.get_current_time());
  }
}

function centered() {
  return {
    x_align: Clutter.ActorAlign.CENTER,
    y_align: Clutter.ActorAlign.CENTER,
    x_expand: true,
  };
}
