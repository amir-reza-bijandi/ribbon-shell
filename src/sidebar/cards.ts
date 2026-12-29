import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GnomeDesktop from 'gi://GnomeDesktop';
import Pango from 'gi://Pango';
import type Shell from 'gi://Shell';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import type * as MessageTray from 'resource:///org/gnome/shell/ui/messageTray.js';
import * as Mpris from 'resource:///org/gnome/shell/ui/mpris.js';

function label(styleClass: string) {
  const actor = new St.Label({ style_class: styleClass, y_align: Clutter.ActorAlign.CENTER });
  actor.clutter_text.ellipsize = Pango.EllipsizeMode.END;
  return actor;
}

function iconButton(icon: string, name: string, onClick: () => void) {
  const button = new St.Button({
    style_class: 'ribbon-shell-icon-button',
    can_focus: true,
    accessible_name: name,
    child: new St.Icon({ icon_name: icon, icon_size: 16 }),
  });
  button.connect('clicked', onClick);
  return button;
}

interface PlayerApp {
  app?: Shell.App | null;
}

/** Clock face for the date menu button: time and date, stacked when collapsed. */
export class Clock {
  readonly actor: St.BoxLayout;
  private readonly time = label('ribbon-shell-clock-time');
  private readonly date = label('ribbon-shell-clock-date');
  private readonly wallClock = new GnomeDesktop.WallClock();
  private readonly settings = new Gio.Settings({ schema_id: 'org.gnome.desktop.interface' });
  private collapsed = false;

  constructor() {
    this.actor = new St.BoxLayout({ style_class: 'ribbon-shell-clock', x_expand: true });
    this.actor.add_child(this.time);
    this.actor.add_child(this.date);
    this.wallClock.connectObject('notify::clock', () => this.update(), this);
    this.settings.connectObject('changed::clock-format', () => this.update(), this);
  }

  setCollapsed(collapsed: boolean) {
    this.collapsed = collapsed;
    this.actor.orientation = collapsed
      ? Clutter.Orientation.VERTICAL
      : Clutter.Orientation.HORIZONTAL;
    this.date.x_expand = !collapsed;
    this.date.x_align = collapsed ? Clutter.ActorAlign.CENTER : Clutter.ActorAlign.END;
    this.time.x_align = collapsed ? Clutter.ActorAlign.CENTER : Clutter.ActorAlign.START;
    this.update();
  }

  destroy() {
    this.wallClock.disconnectObject(this);
    this.settings.disconnectObject(this);
    this.actor.destroy();
  }

  private update() {
    const now = GLib.DateTime.new_now_local();
    const twelveHour = this.settings.get_string('clock-format') === '12h';
    const hours = twelveHour ? '%I' : '%H';
    this.time.text = now.format(this.collapsed ? `${hours}\n%M` : `${hours}:%M`) ?? '';
    this.date.text = now.format(this.collapsed ? '%a\n%-d' : '%a %-d') ?? '';
  }
}

/** The playing track, shown only while an MPRIS player can play. */
export class MediaCard {
  readonly actor: St.BoxLayout;
  private readonly source = new Mpris.MprisSource();
  private readonly cover = new St.Icon({ style_class: 'ribbon-shell-media-cover', icon_size: 32 });
  private readonly title = label('ribbon-shell-card-title');
  private readonly artist = label('ribbon-shell-card-subtitle');
  private readonly details: St.BoxLayout;
  private readonly controls: St.BoxLayout;
  private readonly playIcon: St.Icon;

  constructor() {
    this.details = new St.BoxLayout({
      orientation: Clutter.Orientation.VERTICAL,
      x_expand: true,
      y_align: Clutter.ActorAlign.CENTER,
    });
    this.details.add_child(this.title);
    this.details.add_child(this.artist);

    const header = new St.BoxLayout({ style_class: 'ribbon-shell-media-header' });
    header.add_child(this.cover);
    header.add_child(this.details);

    const play = iconButton('media-playback-start-symbolic', 'Play or pause', () =>
      this.player?.playPause(),
    );
    this.playIcon = play.child as St.Icon;
    this.controls = new St.BoxLayout({
      style_class: 'ribbon-shell-media-controls',
      x_align: Clutter.ActorAlign.CENTER,
    });
    this.controls.add_child(
      iconButton('media-skip-backward-symbolic', 'Previous track', () => this.player?.previous()),
    );
    this.controls.add_child(play);
    this.controls.add_child(
      iconButton('media-skip-forward-symbolic', 'Next track', () => this.player?.next()),
    );

    this.actor = new St.BoxLayout({
      style_class: 'ribbon-shell-card ribbon-shell-media',
      orientation: Clutter.Orientation.VERTICAL,
      visible: false,
    });
    this.actor.add_child(header);
    this.actor.add_child(this.controls);

    this.source.connectObject(
      'player-added',
      (_source: unknown, player: Mpris.MprisPlayer) => {
        player.connectObject('changed', () => this.update(), this);
        this.update();
      },
      'player-removed',
      (_source: unknown, player: Mpris.MprisPlayer) => {
        player.disconnectObject(this);
        this.update();
      },
      this,
    );
  }

  setCollapsed(collapsed: boolean) {
    this.details.visible = !collapsed;
    this.controls.visible = !collapsed;
    this.cover.reactive = collapsed;
  }

  destroy() {
    for (const player of this.source.players) player.disconnectObject(this);
    this.source.disconnectObject(this);
    this.actor.destroy();
  }

  private get player(): Mpris.MprisPlayer | undefined {
    const players = this.source.players;
    return players.find((player) => player.status === 'Playing') ?? players[0];
  }

  private update() {
    const player = this.player;
    this.actor.visible = player !== undefined;
    if (!player) return;

    this.title.text = player.trackTitle;
    this.artist.text = [player.trackArtists].flat().join(', ');
    this.playIcon.icon_name =
      player.status === 'Playing'
        ? 'media-playback-pause-symbolic'
        : 'media-playback-start-symbolic';
    this.cover.gicon = player.trackCoverUrl
      ? new Gio.FileIcon({ file: Gio.File.new_for_uri(player.trackCoverUrl) })
      : ((player as Mpris.MprisPlayer & PlayerApp).app?.get_icon() ??
        new Gio.ThemedIcon({ name: 'audio-x-generic-symbolic' }));
  }
}

/** Notification count; opens the date menu, shown only when there is any. */
export class NotificationCard {
  readonly actor: St.Button;
  private readonly text = label('ribbon-shell-card-title');
  private readonly count = label('ribbon-shell-card-title');
  private readonly box = new St.BoxLayout({ style_class: 'ribbon-shell-notifications-box' });
  private collapsed = false;

  constructor() {
    this.box.add_child(
      new St.Icon({ icon_name: 'preferences-system-notifications-symbolic', icon_size: 16 }),
    );
    this.box.add_child(this.text);
    this.box.add_child(this.count);
    this.actor = new St.Button({
      style_class: 'ribbon-shell-card ribbon-shell-notifications',
      can_focus: true,
      child: this.box,
      visible: false,
    });
    this.actor.connect('clicked', () => Main.panel.statusArea.dateMenu!.menu.open());

    Main.messageTray.connectObject(
      'source-added',
      (_tray: unknown, source: MessageTray.Source) => {
        this.watch(source);
        this.update();
      },
      'source-removed',
      () => this.update(),
      this,
    );
    for (const source of Main.messageTray.getSources()) this.watch(source);
    this.update();
  }

  setCollapsed(collapsed: boolean) {
    this.collapsed = collapsed;
    this.box.orientation = collapsed
      ? Clutter.Orientation.VERTICAL
      : Clutter.Orientation.HORIZONTAL;
    this.count.x_align = collapsed ? Clutter.ActorAlign.CENTER : Clutter.ActorAlign.FILL;
    this.update();
  }

  destroy() {
    for (const source of Main.messageTray.getSources()) source.disconnectObject(this);
    Main.messageTray.disconnectObject(this);
    this.actor.destroy();
  }

  private watch(source: MessageTray.Source) {
    source.connectObject(
      'notification-added',
      () => this.update(),
      'notification-removed',
      () => this.update(),
      this,
    );
  }

  private update() {
    const total = Main.messageTray
      .getSources()
      .reduce((sum, source) => sum + source.notifications.length, 0);
    this.actor.visible = total > 0;
    this.text.visible = !this.collapsed;
    this.text.text = total === 1 ? 'Notification' : 'Notifications';
    this.text.x_expand = true;
    this.count.text = `${total}`;
    this.actor.accessible_name = `${total} ${this.text.text}`;
  }
}
