import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as Util from 'resource:///org/gnome/shell/misc/util.js';

import {
  Utils,
  Settings,
  Gestures,
  Keybindings,
  LiveAltTab,
  Navigator,
  Stackoverlay,
  Scratch,
  Workspace,
  Tiling,
  Topbar,
  Sidebar,
  Patches,
  App,
  Grab,
} from './imports.js';

import { Extension } from 'resource:///org/gnome/shell/extensions/extension.js';

/**
   The currently used modules
     - tiling is the main module, responsible for tiling and workspaces

     - navigator is used to initiate a discrete navigation.
       Focus is only switched when the navigation is done.

     - keybindings is a utility wrapper around mutters keybinding facilities.

     - scratch is used to manage floating windows, or scratch windows.

     - liveAltTab is a simple altTab implementiation with live previews.

     - stackoverlay is somewhat kludgy. It makes clicking on the left or right
       edge of the screen always activate the partially (or sometimes wholly)
       concealed window at the edges.

     - app creates new windows based on the current application. It's possible
       to create custom new window handlers.

     - Patches is used for monkey patching gnome shell behavior which simply
       doesn't fit Ribbon Shell.

     - topbar adds the workspace name and layout buttons to the panel.

     - sidebar adds the Map and cards along the left edge, below the panel.

     - gestures is responsible for 3-finger swiping (only works in wayland).

     Notes of ordering:
        - several modules import settings, so settings should be before them;
          - settings.js should not depend on other Ribbon Shell modules;
        - Settings should be before Patches (for reverse order disable);
 */

interface ExtensionModule {
  enable?(extension: RibbonShell): void;
  disable?(): void;
  /** workspace.ts has no enable/disable, only this class */
  WorkspaceSettings?: unknown;
}

export default class RibbonShell extends Extension {
  modules: ExtensionModule[] = [
    Utils,
    Settings,
    Patches,
    Gestures,
    Keybindings,
    LiveAltTab,
    Navigator,
    Stackoverlay,
    Scratch,
    Workspace,
    Tiling,
    Topbar,
    Sidebar,
    App,
    Grab,
  ];

  #userStylesheet: Gio.File | null = null;

  enable() {
    console.log(`#Ribbon Shell enabled`);
    this.enableUserConfig();
    this.enableUserStylesheet();

    // run enable method (with extension argument on all modules)
    this.modules.forEach((m) => {
      if (m['enable']) {
        m.enable(this);
      }
    });
  }

  disable() {
    console.log('#Ribbon Shell disabled');
    this.prepareForDisable();
    [...this.modules].reverse().forEach((m) => {
      if (m['disable']) {
        m.disable();
      }
    });

    this.disableUserStylesheet();
  }

  /**
   * Prepares Ribbon Shell for disable across modules.
   */
  prepareForDisable() {
    /**
     * Finish any navigation (e.g. workspace switch view).
     * Can put Ribbon Shell in a breakable state of lock/disable
     * while navigating.
     */
    Navigator.finishNavigation();
  }

  getConfigDir() {
    return Gio.file_new_for_path(`${GLib.get_user_config_dir()}/ribbon-shell`);
  }

  configDirExists() {
    return this.getConfigDir().query_exists(null);
  }

  hasUserConfigFile() {
    return this.getConfigDir().get_child('user.js').query_exists(null);
  }

  hasUserStyleFile() {
    return this.getConfigDir().get_child('user.css').query_exists(null);
  }

  /**
   * Update the metadata.json in user config dir to always keep it up to date.
   * We copy metadata.json to the config directory so gnome-shell-mode
   * knows which extension the files belong to (ideally we'd symlink, but
   * that trips up the importer: Extension.imports.<complete> in
   * gnome-shell-mode crashes gnome-shell..)
   */
  updateUserConfigFiles() {
    if (!this.configDirExists()) {
      return;
    }
    const configDir = this.getConfigDir();

    try {
      const metadata = this.dir.get_child('metadata.json');
      metadata.copy(configDir.get_child('metadata.json'), Gio.FileCopyFlags.OVERWRITE, null, null);
    } catch (error) {
      console.error('Ribbon Shell', `could not update user config metadata.json: ${error}`);
    }

    if (!this.hasUserStyleFile()) {
      try {
        const user = this.dir.get_child('config/user.css');
        user.copy(configDir.get_child('user.css'), Gio.FileCopyFlags.NONE, null, null);
      } catch (error) {
        console.error('Ribbon Shell', `could not update user config metadata.json: ${error}`);
      }
    }
  }

  installConfig() {
    const configDir = this.getConfigDir();
    // if user config folder doesn't exist, create it
    if (!this.configDirExists()) {
      configDir.make_directory_with_parents(null);
    }
  }

  enableUserConfig() {
    if (!this.configDirExists()) {
      try {
        this.installConfig();

        const configDir = this.getConfigDir().get_path();
        Main.notify('Ribbon Shell', `Created user configuration folder: ${configDir}`);
      } catch (e) {
        Main.notifyError(
          'Ribbon Shell',
          `Failed create user configuration folder: ${(e as Error).message}`,
        );
      }
    }

    this.updateUserConfigFiles();

    /* TODO: figure out something here
        fmuellner:
        > you can't
        > as I said, it's part of gjs legacy imports
        > you'll have to do something like const userMod = await import(${this.getConfigDir()}/user.js)
        */
    /*
        // add to searchpath if user has config file and action user.js
        if (this.hasUserConfigFile()) {
            let SearchPath = Extension.imports.searchPath;
            let path = this.getConfigDir().get_path();
            if (!SearchPath.includes(path)) {
                SearchPath.push(path);
            }
        }
        */
  }

  /**
   * Reloads user.css styles (if user.css present in ~/.config/ribbon-shell).
   */
  enableUserStylesheet() {
    this.#userStylesheet = this.getConfigDir().get_child('user.css');
    if (this.#userStylesheet.query_exists(null)) {
      const themeContext = St.ThemeContext.get_for_stage(global.stage);
      themeContext.get_theme().load_stylesheet(this.#userStylesheet);
    }
  }

  /**
   * Unloads user.css styles (if user.css present in ~/.config/ribbon-shell).
   */
  disableUserStylesheet() {
    const themeContext = St.ThemeContext.get_for_stage(global.stage);
    themeContext.get_theme().unload_stylesheet(this.#userStylesheet!);
    this.#userStylesheet = null;
  }

  spawnPager(content: string) {
    const quoted = GLib.shell_quote(content);
    (Util as unknown as { spawn(argv: string[]): void }).spawn([
      'sh',
      '-c',
      `echo -En ${quoted} | gedit --new-window -`,
    ]);
  }
}
