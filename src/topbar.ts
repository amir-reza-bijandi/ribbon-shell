import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Graphene from 'gi://Graphene';
import Meta from 'gi://Meta';
import St from 'gi://St';
import Pango from 'gi://Pango';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as panelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as popupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';

import { Settings, Utils, Tiling, Navigator, Scratch } from './imports.js';

import type Shell from 'gi://Shell';
import type { Extension } from 'resource:///org/gnome/shell/extensions/extension.js';

type TooltipProps = { parent?: Clutter.Actor; x_point?: number };
export type FocusIcon = InstanceType<typeof FocusIcon>;
export type FocusButton = InstanceType<typeof FocusButton>;
export type OpenPositionIcon = InstanceType<typeof OpenPositionIcon>;
export type OpenPositionButton = InstanceType<typeof OpenPositionButton>;
export type PopupMenuEntry = InstanceType<typeof PopupMenuEntry>;
export type WorkspaceMenu = InstanceType<typeof WorkspaceMenu>;

const workspaceManager = global.workspace_manager;

const display = global.display;

/*
  Functionality related to the top bar, often called the statusbar.
 */

// eslint-disable-next-line prefer-const -- exported binding stays `let`
export let panelBox = Main.layoutManager.panelBox;

export let menu: WorkspaceMenu, focusButton: FocusButton, openPositionButton: OpenPositionButton;
let openPrefs: () => void, screenSignals: number[], signals: Utils.Signals, gsettings: Gio.Settings;
let activeOpenWindowPositions: { mode: number; active: () => boolean }[];

export function enable(extension: Extension) {
  activeOpenWindowPositions = [
    {
      mode: Settings.OpenWindowPositions.RIGHT,
      active: () => Settings.prefs.open_window_position_option_right,
    },
    {
      mode: Settings.OpenWindowPositions.LEFT,
      active: () => Settings.prefs.open_window_position_option_left,
    },
    {
      mode: Settings.OpenWindowPositions.START,
      active: () => Settings.prefs.open_window_position_option_start,
    },
    {
      mode: Settings.OpenWindowPositions.END,
      active: () => Settings.prefs.open_window_position_option_end,
    },
    {
      mode: Settings.OpenWindowPositions.DOWN,
      active: () => Settings.prefs.open_window_position_option_down,
    },
    {
      mode: Settings.OpenWindowPositions.UP,
      active: () => Settings.prefs.open_window_position_option_up,
    },
  ];

  openPrefs = () => extension.openPreferences();
  gsettings = extension.getSettings();

  screenSignals = [];
  signals = new Utils.Signals();

  Main.panel.statusArea.activities!.hide();

  menu = new WorkspaceMenu();
  focusButton = new FocusButton();
  openPositionButton = new OpenPositionButton();

  Main.panel.addToStatusArea('WorkspaceMenu', menu, 1, 'left');
  Main.panel.addToStatusArea('FocusButton', focusButton, 2, 'left');
  Main.panel.addToStatusArea('OpenPositionButton', openPositionButton, 3, 'left');

  /* This causes a crash on GNOME 48
    Tiling.spaces.forEach(s => {
        s.workspaceLabel.clutter_text.set_font_description(menu.label.clutter_text.font_description);
    });*/

  fixWorkspaceIndicator();
  fixFocusModeIcon();
  fixOpenPositionIcon();
  fixStyle();

  screenSignals.push(
    workspaceManager.connect_after(
      'workspace-switched',
      (_workspaceManager: Meta.WorkspaceManager, _from: number, to: number) =>
        updateWorkspaceIndicator(to),
    ),
  );

  signals.connect(Main.overview, 'showing', fixTopBar);
  signals.connect(Main.overview, 'hidden', () => {
    fixTopBar();
  });

  signals.connect(
    gsettings,
    'changed::disable-topbar-styling',
    (_settings: Gio.Settings, _key: string) => {
      if (Settings.prefs.disable_topbar_styling) {
        removeStyles();
      } else {
        fixStyle();
      }
    },
  );

  signals.connect(
    gsettings,
    'changed::show-window-position-bar',
    (_settings: Gio.Settings, _key: string) => {
      const spaces = Tiling.spaces;
      spaces.forEach((s) => s.showPositionBarChanged());
      fixStyle();
    },
  );

  signals.connect(
    gsettings,
    'changed::show-workspace-indicator',
    (_settings: Gio.Settings, _key: string) => {
      fixWorkspaceIndicator();
    },
  );

  signals.connect(
    gsettings,
    'changed::show-focus-mode-icon',
    (_settings: Gio.Settings, _key: string) => {
      fixFocusModeIcon();
    },
  );

  signals.connect(
    gsettings,
    'changed::show-open-position-icon',
    (_settings: Gio.Settings, _key: string) => {
      fixOpenPositionIcon();
    },
  );

  signals.connect(panelBox, 'show', () => {
    fixTopBar();
  });
  // signals.connect(panelBox, 'hide', () => {
  //     fixTopBar();
  // });

  signals.connect(Main.panel, 'scroll-event', (_actor: Clutter.Actor, event: Clutter.Event) => {
    topBarScrollAction(event);
  });

  /**
   * Set clear-style when hiding overview.
   */
  signals.connect(Main.overview, 'hiding', () => {
    fixStyle();
  });
}

export function disable() {
  signals.destroy();
  signals = null!;
  focusButton.destroy();
  focusButton = null!;
  openPositionButton.destroy();
  openPositionButton = null!;
  activeOpenWindowPositions = null!;
  menu.destroy();
  menu = null!;
  Main.panel.statusArea.activities!.show();
  // remove PaperWM style classes names for Main.panel
  removeStyles();

  screenSignals.forEach((id) => workspaceManager.disconnect(id));
  screenSignals = [];
  openPrefs = null!;
  gsettings = null!;
}

/**
 * Action when mouse scrolling on topbar.
 */
export function topBarScrollAction(event: Clutter.Event) {
  if (!Settings.prefs.topbar_mouse_scroll_enable) {
    return Clutter.EVENT_PROPAGATE;
  }

  // if topbar workspaceMenu (indicator) has pointer, exit
  if (menu && menu.has_pointer) {
    return Clutter.EVENT_PROPAGATE;
  }

  // same check for gnome pill
  const pill = Main.panel?.statusArea?.activities;
  if (pill && pill.has_pointer) {
    return Clutter.EVENT_PROPAGATE;
  }

  const direction = event.get_scroll_direction();
  switch (direction) {
    case Clutter.ScrollDirection.DOWN:
      Tiling.spaces?.activeSpace.switchRight(false);
      break;
    case Clutter.ScrollDirection.UP:
      Tiling.spaces?.activeSpace.switchLeft(false);
      break;
  }
  const selected = Tiling.spaces?.activeSpace?.selectedWindow;
  if (selected) {
    let hasFocus = selected.has_focus();
    selected.foreach_transient((mw) => {
      hasFocus = mw.has_focus() || hasFocus;
    });
    if (hasFocus) {
      Tiling.focus_handler(selected);
    } else {
      Main.activateWindow(selected);
    }
  }

  return Clutter.EVENT_PROPAGATE;
}

export function showWorkspaceMenu(show = false) {
  if (show) {
    Main.panel.statusArea.activities!.hide();
    menu.show();
  } else {
    menu.hide();
    Main.panel.statusArea.activities!.show();
  }
}

export function createButton(icon_name: string, accessible_name: string) {
  return new St.Button({
    reactive: true,
    can_focus: true,
    track_hover: true,
    accessible_name,
    style_class: 'button workspace-icon-button',
    child: new St.Icon({ icon_name }),
  });
}

// registerClass, breaking our somewhat lame registerClass polyfill.
export const PopupMenuEntry = GObject.registerClass(
  class PopupMenuEntry extends popupMenu.PopupBaseMenuItem {
    declare label: St.Entry;
    declare prevIcon: St.Button;
    declare nextIcon: St.Button;

    _init(params?: object): void;
    _init(text?: string): void;
    _init(text?: string | object) {
      super._init({
        activate: false,
        reactive: true,
        hover: false,
        can_focus: false,
      });

      this.label = new St.Entry({
        text: text as string,
        // While not a search entry, this looks much better
        style_class: 'search-entry',
        name: 'workspace-name-entry',
        track_hover: true,
        reactive: true,
        can_focus: true,
      });

      this.label.set_style(`
              width: 232px;
            `);

      this.prevIcon = createButton('go-previous-symbolic', 'previous workspace setting');
      this.nextIcon = createButton('go-next-symbolic', 'next workspace setting');

      this.nextIcon.connect('clicked', () => {
        const space = Tiling.cycleWorkspaceSettings(-1);
        this.label.text = space.name;
        this.nextIcon.grab_key_focus();
      });
      this.prevIcon.connect('clicked', () => {
        const space = Tiling.cycleWorkspaceSettings(1);
        this.label.text = space.name;
        this.prevIcon.grab_key_focus();
      });

      this.actor.add_child(this.prevIcon);
      this.actor.add_child(this.label);
      this.actor.add_child(this.nextIcon);
      this.actor.label_actor = this.label;
      this.label.clutter_text.connect('activate', this.emit.bind(this, 'activate'));
    }

    activate(_event?: Clutter.Event) {
      this.label.grab_key_focus();
    }

    _onKeyFocusIn(_actor?: Clutter.Actor) {
      this.activate();
    }
  },
);

// class Color {
//     constructor(color, container) {
//         this.container = container;
//         this.color = color;
//         this.actor = new St.Button();
//         let icon = new St.Widget();
//         this.actor.add_child(icon);
//         icon.set_style(`background: ${color}`);
//         icon.set_size(20, 20);
//         icon.set_position(4, 4);
//         this.actor.set_size(24, 24);

//         this.actor.connect('clicked', this.clicked.bind(this));
//     }

//     clicked() {
//         this.container.entry.actor.text = this.color;
//         this.container.clicked();
//     }
// }

// class ColorEntry {
//     constructor(startColor) {
//         this.actor = new St.BoxLayout({ vertical: true });

//         let flowbox = new St.Widget();
//         let flowLayout = new Clutter.FlowLayout();
//         let flow = new St.Widget();
//         flowbox.add_child(flow);
//         flow.layout_manager = flowLayout;
//         flow.width = 24 * 16;
//         for (let c of colors) {
//             flow.add_child(new Color(c, this).actor);
//         }

//         this.entry = new PopupMenuEntry(startColor, 'Set color');
//         this.entry.actor.clutter_text.connect(
//             'text-changed', () => {
//                 let color = this.entry.actor.text;
//                 this.entry.actor.set_style(`color: ${color}; `);
//             });

//         this.entry.button.connect('clicked', this.clicked.bind(this));

//         this.actor.add_child(this.entry.actor);
//         this.actor.add_child(flowbox);
//     }

//     clicked() {
//         let space = Tiling.spaces.activeSpace;
//         let color = this.entry.actor.text;
//         space.settings.set_string('color', color);
//     }
// }

const BaseIcon = GObject.registerClass(
  class BaseIcon extends St.Icon {
    declare signals: Utils.Signals;
    declare tooltip_parent: Clutter.Actor;
    declare tooltip_x_point: number;
    declare tooltip: St.Label;
    declare mode: number | undefined;
    declare setMode: (mode?: number) => unknown;
    declare updateTooltipText: () => void;
    declare clickFunction?: () => void;

    _init(
      props: Partial<St.Icon.ConstructorProps> = {},
      tooltipProps: TooltipProps = {},
      init: () => void = () => {},
      setMode: (mode?: number) => unknown = (_mode) => {},
      updateTooltipText: () => void = () => {},
    ) {
      super._init(props);

      this.signals = new Utils.Signals();

      // allow custom x position for tooltip
      this.tooltip_parent = tooltipProps?.parent ?? this;
      this.tooltip_x_point = tooltipProps?.x_point ?? 0;

      // assign functions
      this.setMode = setMode;
      this.updateTooltipText = updateTooltipText;

      init();
      this.initToolTip();
      this.setMode();

      this.reactive = true;
      this.connect('button-press-event', () => {
        if (this.clickFunction) {
          this.clickFunction();
          this.updateTooltipText();
        }
      });
      this.connect('destroy', this._onDestroy.bind(this));
    }

    initToolTip() {
      const tt = new St.Label({ style_class: 'focus-button-tooltip' });
      tt.hide();
      // global.stage.add_child(tt);
      Utils.actor_add_child(global.stage, tt);
      this.signals.connect(this.tooltip_parent, 'enter-event', (_icon: Clutter.Actor) => {
        this._updateTooltipPosition(this.tooltip_x_point);
        this.updateTooltipText();
        tt.show();

        // alignment needs to be set after actor is shown
        tt.clutter_text.set_line_alignment(Pango.Alignment.CENTER);
      });
      this.signals.connect(
        this.tooltip_parent,
        'leave-event',
        (_icon: Clutter.Actor, _event: Clutter.Event) => {
          if (!this.has_pointer) {
            tt.hide();
          }
        },
      );
      this.tooltip = tt;
    }

    /**
     * Updates tooltip position relative to this button.
     */
    _updateTooltipPosition(xpoint = 0) {
      const point = this.apply_transform_to_point(new Graphene.Point3D({ x: xpoint, y: 0 }));
      this.tooltip.set_position(Math.max(0, point.x - 62), point.y + 34);
    }

    /**
     * Sets a function to be executed on click.
     */
    setClickFunction(clickFunction: () => void) {
      this.clickFunction = clickFunction;
      return this;
    }

    /**
     * Sets visibility of icon.
     * @param {boolean} visible
     */
    setVisible(visible = true) {
      this.visible = visible;
      return this;
    }

    /**
     * Returns a nicely formatted keybind string from Ribbon Shell
     * @param {String} key
     */
    getKeybindString(key: string) {
      // get first keybind
      try {
        const kb = gsettings
          .get_child('keybindings')
          .get_strv(key)[0]!
          .replace(/[<>]/g, ' ')
          .trim()
          .replace(/\s+/g, '+');

        // empty
        if (kb.length === 0) {
          return '';
        }
        return `\n<i>(${kb})</i>`;
      } catch {
        return '';
      }
    }

    _onDestroy() {
      this.signals.destroy();
      this.signals = null!;
      this.tooltip.destroy();
      this.tooltip = null!;
      this.tooltip_parent = null!;
    }
  },
);

export const FocusIcon = GObject.registerClass(
  class FocusIcon extends BaseIcon {
    declare gIconDefault: Gio.Icon;
    declare gIconCenter: Gio.Icon;
    declare gIconEdge: Gio.Icon;

    _init(props: Partial<St.Icon.ConstructorProps> = {}, tooltipProps: TooltipProps = {}) {
      super._init(
        props,
        tooltipProps,
        () => {
          const pather = (relativePath: string) =>
            GLib.uri_resolve_relative(import.meta.url, relativePath, GLib.UriFlags.NONE);
          this.gIconDefault = Gio.icon_new_for_string(
            pather('./resources/focus-mode-default-symbolic.svg'),
          );
          this.gIconCenter = Gio.icon_new_for_string(
            pather('./resources/focus-mode-center-symbolic.svg'),
          );
          this.gIconEdge = Gio.icon_new_for_string(
            pather('./resources/focus-mode-edge-symbolic.svg'),
          );
        },
        (mode) => {
          mode = mode ?? Tiling.FocusModes.DEFAULT;
          this.mode = mode;

          switch (mode) {
            case Tiling.FocusModes.CENTER:
              this.gicon = this.gIconCenter;
              break;
            case Tiling.FocusModes.EDGE:
              this.gicon = this.gIconEdge;
              break;
            default:
              this.gicon = this.gIconDefault;
              break;
          }

          return this;
        },
        () => {
          const markup = (color: string, mode: string) => {
            const ct = this.tooltip.clutter_text;
            ct.set_markup(`<i>Window focus mode</i>
Current mode: <span foreground="${color}"><b>${mode}</b></span>\
${this.getKeybindString('switch-focus-mode')}`);
          };
          switch (this.mode) {
            case Tiling.FocusModes.DEFAULT:
              markup('#6be67b', 'DEFAULT');
              return;
            case Tiling.FocusModes.CENTER:
              markup('#6be6cb', 'CENTER');
              break;
            case Tiling.FocusModes.EDGE:
              markup('#abe67b', 'EDGE');
              break;
            default:
              markup('#6be67b', 'DEFAULT');
              this.tooltip.set_text('');
              break;
          }
        },
      );
    }
  },
);

export const FocusButton = GObject.registerClass(
  class FocusButton extends panelMenu.Button {
    declare _icon: FocusIcon;
    declare focusMode: number;

    _init() {
      super._init(0.0, 'FocusMode');

      this._icon = new FocusIcon(
        {
          style_class: 'system-status-icon focus-mode-button',
        },
        { parent: this, x_point: -10 },
      );

      this.setFocusMode();
      this.add_child(this._icon);
      this.connect('event', this._onClicked.bind(this));
    }

    /**
     * Sets the focus mode with this button.
     */
    setFocusMode(mode?: number) {
      mode = mode ?? Tiling.FocusModes.DEFAULT;
      this.focusMode = mode;
      this._icon.setMode(mode);
      return this;
    }

    _onClicked(_actor: Clutter.Actor, event: Clutter.Event) {
      if (Tiling.inPreview !== Tiling.PreviewMode.NONE || Main.overview.visible) {
        return Clutter.EVENT_PROPAGATE;
      }

      if (
        event.type() !== Clutter.EventType.TOUCH_BEGIN &&
        event.type() !== Clutter.EventType.BUTTON_PRESS
      ) {
        return Clutter.EVENT_PROPAGATE;
      }

      Tiling.switchToNextFocusMode();
      this._icon.updateTooltipText();
      return Clutter.EVENT_PROPAGATE;
    }
  },
);

export const OpenPositionIcon = GObject.registerClass(
  class OpenPositionIcon extends BaseIcon {
    declare gIconRight: Gio.Icon;
    declare gIconLeft: Gio.Icon;
    declare gIconStart: Gio.Icon;
    declare gIconEnd: Gio.Icon;
    declare gIconDown: Gio.Icon;
    declare gIconUp: Gio.Icon;

    _init(props: Partial<St.Icon.ConstructorProps> = {}, tooltipProps: TooltipProps = {}) {
      super._init(
        props,
        tooltipProps,
        () => {
          const pather = (relativePath: string) =>
            GLib.uri_resolve_relative(import.meta.url, relativePath, GLib.UriFlags.NONE);
          this.gIconRight = Gio.icon_new_for_string(
            pather('./resources/open-position-right-symbolic.svg'),
          );
          this.gIconLeft = Gio.icon_new_for_string(
            pather('./resources/open-position-left-symbolic.svg'),
          );
          this.gIconStart = Gio.icon_new_for_string(
            pather('./resources/open-position-start-symbolic.svg'),
          );
          this.gIconEnd = Gio.icon_new_for_string(
            pather('./resources/open-position-end-symbolic.svg'),
          );
          this.gIconDown = Gio.icon_new_for_string(
            pather('./resources/open-position-down-symbolic.svg'),
          );
          this.gIconUp = Gio.icon_new_for_string(
            pather('./resources/open-position-up-symbolic.svg'),
          );

          // connection to update based on gsetting
          signals.connect(
            gsettings,
            'changed::open-window-position',
            (_settings: Gio.Settings, _key: string) => {
              const mode = Settings.prefs.open_window_position;
              this.setMode(mode);
            },
          );
        },
        (mode) => {
          mode = mode ?? Settings.OpenWindowPositions.RIGHT;
          this.mode = mode;

          switch (mode) {
            case Settings.OpenWindowPositions.LEFT:
              this.gicon = this.gIconLeft;
              break;
            case Settings.OpenWindowPositions.START:
              this.gicon = this.gIconStart;
              break;
            case Settings.OpenWindowPositions.END:
              this.gicon = this.gIconEnd;
              break;
            case Settings.OpenWindowPositions.DOWN:
              this.gicon = this.gIconDown;
              break;
            case Settings.OpenWindowPositions.UP:
              this.gicon = this.gIconUp;
              break;
            default:
              this.gicon = this.gIconRight;
              break;
          }

          this.updateTooltipText();
          return this;
        },
        () => {
          const markup = (mode: string) => {
            const ct = this.tooltip.clutter_text;
            ct.set_markup(`<i>Open Window Position</i>
Current position: <b>${mode}</b>\
${this.getKeybindString('switch-open-window-position')}
<span foreground="#a3a2a2" style="oblique" size="10pt">change available modes
in advanced settings</span>`);
          };
          switch (this.mode) {
            case Settings.OpenWindowPositions.LEFT:
              markup('LEFT');
              return;
            case Settings.OpenWindowPositions.START:
              markup('START');
              break;
            case Settings.OpenWindowPositions.END:
              markup('END');
              break;
            case Settings.OpenWindowPositions.DOWN:
              markup('DOWN');
              break;
            case Settings.OpenWindowPositions.UP:
              markup('UP');
              break;
            default:
              markup('RIGHT');
              break;
          }
        },
      );
    }
  },
);

/**
 * Switches to the next position for opening new windows.
 */
export function switchToNextOpenPositionMode() {
  const activeModes = activeOpenWindowPositions.filter((m) => m.active()).map((m) => m.mode);

  // if activeModes are empty, do nothing
  if (activeModes.length <= 0) {
    return;
  }

  const currIndex = activeModes.indexOf(Settings.prefs.open_window_position);
  // if current mode is -1, then set the mode to the first option
  let nextMode: number;
  if (currIndex < 0) {
    nextMode = activeModes[0]!;
  } else {
    nextMode = activeModes[(currIndex + 1) % activeModes.length]!;
  }

  // simply need to set gsettings and mode will be set and updated
  gsettings.set_int('open-window-position', nextMode);
}

/**
 * Switches to the next position for opening new windows.
 */
export function setOpenPositionMode(mode: number) {
  gsettings.set_int('open-window-position', mode);
}

export const OpenPositionButton = GObject.registerClass(
  class OpenPositionButton extends panelMenu.Button {
    declare _icon: OpenPositionIcon;
    declare positionMode: number;

    _init() {
      super._init(0.0, 'OpenPosition');

      this._icon = new OpenPositionIcon(
        {
          style_class: 'system-status-icon open-position-icon',
        },
        { parent: this, x_point: -10 },
      );

      this.setPositionMode(Settings.prefs.open_window_position);
      this.add_child(this._icon);
      this.connect('button-press-event', this._onClicked.bind(this));
    }

    /**
     * Sets the position mode with this button.
     */
    setPositionMode(mode?: number) {
      mode = mode ?? Settings.OpenWindowPositions.RIGHT;
      this.positionMode = mode;
      this._icon.setMode(mode);
      return this;
    }

    _onClicked(_actor: Clutter.Actor, _event: Clutter.Event) {
      switchToNextOpenPositionMode();
      return Clutter.EVENT_PROPAGATE;
    }
  },
);

export const WorkspaceMenu = GObject.registerClass(
  class WorkspaceMenu extends panelMenu.Button {
    declare menu: popupMenu.PopupMenu;
    declare label: St.Label;
    declare signals: Utils.Signals;
    declare entry: PopupMenuEntry;
    declare _prefItem: popupMenu.PopupImageMenuItem;
    declare state: string;
    declare selected?: unknown;
    declare _enterbox?: Clutter.Actor;
    declare _navigator?: unknown;

    _init() {
      super._init(0.5, 'Workspace', false);

      this.name = 'workspace-button';

      const scale = display.get_monitor_scale(Main.layoutManager.primaryIndex);
      this.label = new St.Label({
        y_align: Clutter.ActorAlign.CENTER,
        // Avoid moving the menu on short names
        // TODO: update on scale changes
        min_width: 60 * scale,
      });

      this.setName(Meta.prefs_get_workspace_name(workspaceManager.get_active_workspace_index()));

      this.add_child(this.label);

      this.signals = new Utils.Signals();

      this.signals.connect(
        global.window_manager,
        'switch-workspace',
        this.workspaceSwitched.bind(this),
      );

      this.menu.addMenuItem(new popupMenu.PopupSeparatorMenuItem('Workspace Settings'));

      this.entry = new PopupMenuEntry(this.label.text);
      this.menu.addMenuItem(this.entry);
      const changed = () => {
        const name = this.entry.label.text;
        const space = Tiling.spaces.activeSpace;
        space.settings.set_string('name', name);
        this.setName(name);
      };
      this.signals.connect(this.entry.label.clutter_text, 'text-changed', changed);

      // this._zenItem = new popupMenu.PopupSwitchMenuItem('Hide top bar', false);
      // this.menu.addMenuItem(this._zenItem);
      // this._zenItem.connect('toggled', item => {
      //     Tiling.spaces.selectedSpace.settings.set_boolean('show-top-bar', !item.state);
      // });

      this.menu.addMenuItem(new popupMenu.PopupSeparatorMenuItem());

      this._prefItem = new popupMenu.PopupImageMenuItem(
        'Workspace preference',
        'preferences-system-symbolic',
      );
      this.menu.addMenuItem(this._prefItem);

      // this.prefsIcon = createButton('preferences-system-symbolic', 'workspace preference');
      // this.prevIcon = createButton('go-previous-symbolic', 'previous workspace setting');
      // this.nextIcon = createButton('go-next-symbolic', 'next workspace setting');

      this._prefItem.connect('activate', () => {
        this.menu.close(true as unknown as number);
        const wi = workspaceManager.get_active_workspace_index();
        const temp_file = Gio.File.new_for_path(GLib.get_tmp_dir()).get_child('paperwm.workspace');
        temp_file.replace_contents(
          wi.toString(),
          null,
          false,
          Gio.FileCreateFlags.REPLACE_DESTINATION,
          null,
        );
        openPrefs();
      });

      // this.iconBox = new St.BoxLayout();
      // this.menu.box.add(this.iconBox);

      // this.iconBox.add(this.prefsIcon, { expand: true, x_fill: false });

      // this.entry.actor.width = this.colors.actor.width;
      // this.colors.entry.actor.width = this.colors.actor.width;
      this.state = 'NORMAL';
    }

    _finishWorkspaceSelect() {
      this.state = 'NORMAL';
      this._enterbox!.destroy();
      delete this.selected;
      delete this._enterbox;
      delete this._navigator;
    }

    _onEvent(_actor: unknown, event: Clutter.Event) {
      if (!this.menu) {
        console.warn('?? no menu ??');
        Utils.print_stacktrace();
        return Clutter.EVENT_PROPAGATE;
      }

      if (this.state === 'MENU' && !this.menu.isOpen) {
        this.state = 'NORMAL';
      }

      const type = event.type();

      if (type === Clutter.EventType.TOUCH_BEGIN || type === Clutter.EventType.BUTTON_RELEASE) {
        if (Navigator.navigating) {
          Navigator.getNavigator().finish();
        } else {
          if (this.menu.isOpen) {
            this.menu.toggle();
          } else if (event.get_button() === Clutter.BUTTON_SECONDARY) {
            this.menu.toggle();
          } else {
            Main.overview.toggle();
          }
          this.state = this.menu.isOpen ? 'MENU' : 'NORMAL';
        }
        return Clutter.EVENT_PROPAGATE;
      }

      if (Main.overview.visible) {
        return Clutter.EVENT_PROPAGATE;
      }

      if (['NORMAL', 'SCROLL'].includes(this.state) && type === Clutter.EventType.SCROLL) {
        const direction = event.get_scroll_direction();
        switch (direction) {
          case Clutter.ScrollDirection.DOWN:
            Tiling.spaces.selectSequenceSpace(Meta.MotionDirection.DOWN);
            Navigator.getNavigator().finish();
            break;
          case Clutter.ScrollDirection.UP:
            Tiling.spaces.selectSequenceSpace(Meta.MotionDirection.UP);
            Navigator.getNavigator().finish();
            break;
        }
      }

      return Clutter.EVENT_PROPAGATE;
    }

    vfunc_event(event: Clutter.Event): boolean {
      this._onEvent(null, event);
      return undefined as unknown as boolean;
    }

    // WorkspaceMenu.prototype._onOpenStateChanged = function
    _onOpenStateChanged(_menu: unknown, open: boolean) {
      if (!open) return;

      const space = Tiling.spaces.activeSpace;
      this.entry.label.text = space.name;
      GLib.idle_add(
        GLib.PRIORITY_DEFAULT,
        this.entry.activate.bind(this.entry) as unknown as GLib.SourceFunc,
      );

      // this._zenItem._switch.setToggleState(!space.showTopBar);
    }

    workspaceSwitched(_wm: Shell.WM, _fromIndex: number, toIndex: number) {
      updateWorkspaceIndicator(toIndex);
    }

    destroy() {
      this.signals.destroy();
      this.signals = null!;
      super.destroy();
    }

    setName(name: string) {
      this.label.text = name;
    }
  },
);

/**
 * Returns monitor where panel is currently on.
 * @returns Monitor
 */
export function panelMonitor() {
  return Main.layoutManager.primaryMonitor;
}

/**
 * Returns space where panel is currently on.
 * @returns Tiling.Space
 */
export function panelSpace() {
  return Tiling?.spaces?.monitors?.get(panelMonitor()!);
}

export function setNoBackgroundStyle() {
  if (Settings.prefs.disable_topbar_styling) {
    return;
  }

  removeStyles();
  Main.panel.add_style_class_name('background-clear');
}

export function setTransparentStyle() {
  if (Settings.prefs.disable_topbar_styling) {
    return;
  }

  removeStyles();
  Main.panel.add_style_class_name('topbar-transparent-background');
}

export function removeStyles() {
  ['background-clear', 'topbar-transparent-background'].forEach((s) => {
    Main.panel.remove_style_class_name(s);
  });
}

/**
 * Applies correct style based on whether we use the windowPositionBar or not.
 */
export function fixStyle() {
  const space = panelSpace();
  if (Settings.prefs.show_window_position_bar && (space?.showPositionBar ?? true)) {
    setNoBackgroundStyle();
  } else {
    setTransparentStyle();
  }
}

export function fixTopBar() {
  const space = panelSpace();
  if (!space) return;

  const normal = !Main.overview.visible && !Tiling.inPreview;
  // selected is current (tiled) selected window (can be different to focused window)
  const selected = space.selectedWindow;
  const focused = display.focus_window;
  const focusIsFloatOrScratch =
    focused && (space.isFloating(focused) || Scratch.isScratchWindow(focused));
  // check if is currently fullscreened (check focused-floating, focused-scratch, and selected/tiled window)
  const fullscreen = focusIsFloatOrScratch ? focused.fullscreen : selected && selected.fullscreen;

  if (normal && !space.showTopBar) {
    hideTopBar();
  } else if (normal && fullscreen) {
    hideTopBar();
  } else {
    showTopBar();
  }
}

export function showTopBar() {
  panelBox.show();
}

export function hideTopBar() {
  panelBox.hide();
}

export function fixWorkspaceIndicator() {
  const show = Settings.prefs.show_workspace_indicator;
  if (show) {
    Main.panel.statusArea.activities!.hide();
    menu.show();
  } else {
    menu.hide();
    Main.panel.statusArea.activities!.show();
  }
}

export function fixFocusModeIcon() {
  if (Settings.prefs.show_focus_mode_icon) focusButton.show();
  else focusButton.hide();
  Tiling.spaces.forEach((s) => s.showFocusModeIcon());
}

export function fixOpenPositionIcon() {
  if (Settings.prefs.show_open_position_icon) openPositionButton.show();
  else openPositionButton.hide();
}

/**
   Override the activities label with the workspace name.
   let workspaceIndex = 0
*/
export function updateWorkspaceIndicator(index: number) {
  const spaces = Tiling.spaces;
  const space = spaces?.spaceOf(workspaceManager.get_workspace_by_index(index)!);
  if (space && space.monitor === panelMonitor()) {
    setWorkspaceName(space.name);

    // also update focus mode
    focusButton.setFocusMode(space.focusMode);
  }
}

/**
 * Refreshes topbar workspace indicator.
 */
export function refreshWorkspaceIndicator() {
  const space = panelSpace();
  if (space) {
    updateWorkspaceIndicator(space.index);
  }
}

export function setWorkspaceName(name: string) {
  if (menu) menu.setName(name);
}
