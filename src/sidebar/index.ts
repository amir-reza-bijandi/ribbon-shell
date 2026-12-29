import Clutter from 'gi://Clutter';
import type Gio from 'gi://Gio';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import type { Extension } from 'resource:///org/gnome/shell/extensions/extension.js';

import * as Tiling from '../tiling.js';
import { Clock, MediaCard, NotificationCard } from './cards.js';
import { WorkspaceMap } from './map.js';
import { VerticalPanel } from './panel.js';

interface Sidebar {
  settings: Gio.Settings;
  panel: VerticalPanel;
  clock: Clock;
  map: WorkspaceMap;
  media: MediaCard;
  notifications: NotificationCard;
  collapse: St.Button;
  dateContent: Clutter.Actor;
}

let sidebar: Sidebar | null = null;

export function enable(extension: Extension) {
  const settings = extension.getSettings();
  const panel = new VerticalPanel();
  const clock = new Clock();
  const map = new WorkspaceMap();
  const media = new MediaCard();
  const notifications = new NotificationCard();

  const collapse = new St.Button({
    style_class: 'ribbon-shell-icon-button ribbon-shell-collapse',
    can_focus: true,
    child: new St.Icon({ icon_size: 16 }),
  });
  collapse.connect('clicked', () => {
    settings.set_boolean('sidebar-collapsed', !settings.get_boolean('sidebar-collapsed'));
  });

  // The date menu keeps its popup; only its face becomes the clock card.
  const dateMenu = Main.panel.statusArea.dateMenu!;
  const dateContent = dateMenu.get_first_child() as Clutter.Actor;
  dateMenu.remove_child(dateContent);
  dateMenu.add_child(clock.actor);
  dateMenu.add_style_class_name('ribbon-shell-card');

  panel.enable({
    top: media.actor,
    flexible: map.actor,
    below: [notifications.actor],
    bottom: collapse,
  });

  sidebar = { settings, panel, clock, map, media, notifications, collapse, dateContent };
  settings.connectObject('changed::sidebar-collapsed', () => update(), sidebar);
  // Tiled windows follow the Sidebar's width once mutter applies the new strut.
  global.display.connectObject(
    'workareas-changed',
    () => Tiling.spaces.forEach((space) => space.layout()),
    sidebar,
  );
  update();
}

function update() {
  if (!sidebar) return;
  const { settings, panel, clock, map, media, notifications, collapse } = sidebar;
  const collapsed = settings.get_boolean('sidebar-collapsed');
  clock.setCollapsed(collapsed);
  map.setCollapsed(collapsed);
  media.setCollapsed(collapsed);
  notifications.setCollapsed(collapsed);
  (collapse.child as St.Icon).icon_name = collapsed ? 'sidebar-show-symbolic' : 'go-first-symbolic';
  collapse.accessible_name = collapsed ? 'Expand sidebar' : 'Collapse sidebar';
  collapse.x_align = collapsed ? Clutter.ActorAlign.CENTER : Clutter.ActorAlign.END;
  panel.setCollapsed(collapsed);
}

export function disable() {
  if (!sidebar) return;
  const { settings, panel, clock, map, media, notifications, collapse, dateContent } = sidebar;
  settings.disconnectObject(sidebar);
  global.display.disconnectObject(sidebar);
  panel.disable();

  const dateMenu = Main.panel.statusArea.dateMenu!;
  dateMenu.remove_child(clock.actor);
  dateMenu.add_child(dateContent);
  dateMenu.remove_style_class_name('ribbon-shell-card');

  clock.destroy();
  map.destroy();
  media.destroy();
  notifications.destroy();
  collapse.destroy();
  sidebar = null;
}
