import Clutter from 'gi://Clutter';
import type Gio from 'gi://Gio';
import St from 'gi://St';
import type { Extension } from 'resource:///org/gnome/shell/extensions/extension.js';

import * as Tiling from '../tiling.js';
import { MediaCard, NotificationCard } from './cards.js';
import { SidebarFrame } from './frame.js';
import { WorkspaceMap } from './map.js';

interface Sidebar {
  settings: Gio.Settings;
  frame: SidebarFrame;
  map: WorkspaceMap;
  media: MediaCard;
  notifications: NotificationCard;
  collapse: St.Button;
}

let sidebar: Sidebar | null = null;

export function enable(extension: Extension) {
  const settings = extension.getSettings();
  const frame = new SidebarFrame();
  const map = new WorkspaceMap();
  const media = new MediaCard();
  const notifications = new NotificationCard();

  const collapse = new St.Button({
    style_class: 'ribbon-shell-icon-button',
    can_focus: true,
    child: new St.Icon({ icon_size: 16 }),
  });
  collapse.connect('clicked', () => {
    settings.set_boolean('sidebar-collapsed', !settings.get_boolean('sidebar-collapsed'));
  });

  // The spacer keeps the collapse button at the bottom.
  const spacer = new St.Widget({ y_expand: true });
  frame.enable([media.actor, map.actor, notifications.actor, spacer, collapse]);

  sidebar = { settings, frame, map, media, notifications, collapse };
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
  const { settings, frame, map, media, notifications, collapse } = sidebar;
  const collapsed = settings.get_boolean('sidebar-collapsed');
  map.setCollapsed(collapsed);
  media.setCollapsed(collapsed);
  notifications.setCollapsed(collapsed);
  (collapse.child as St.Icon).icon_name = collapsed ? 'sidebar-show-symbolic' : 'go-first-symbolic';
  collapse.accessible_name = collapsed ? 'Expand sidebar' : 'Collapse sidebar';
  collapse.x_align = collapsed ? Clutter.ActorAlign.CENTER : Clutter.ActorAlign.END;
  frame.setCollapsed(collapsed);
}

export function disable() {
  if (!sidebar) return;
  const { settings, frame, map, media, notifications } = sidebar;
  settings.disconnectObject(sidebar);
  global.display.disconnectObject(sidebar);
  map.destroy();
  media.destroy();
  notifications.destroy();
  frame.disable();
  sidebar = null;
}
