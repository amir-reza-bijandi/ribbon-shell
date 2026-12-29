import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import * as Lib from './lib.js';

/**
 * Workspace related utility functions used by other modules.
 */
const WORKSPACE_LIST_KEY = 'org.gnome.shell.extensions.ribbon-shell.workspacelist';
const WORKSPACE_KEY = 'org.gnome.shell.extensions.ribbon-shell.workspace';

export class WorkspaceSettings {
  declare workspaceSettingsCache: Record<string, Gio.Settings>;
  declare schemaSource: Gio.SettingsSchemaSource;
  declare workspaceList: Gio.Settings;

  constructor(extension: { path: string }) {
    this.workspaceSettingsCache = {};
    this.schemaSource = Gio.SettingsSchemaSource.new_from_directory(
      GLib.build_filenamev([extension.path, 'schemas']),
      Gio.SettingsSchemaSource.get_default(),
      false,
    );

    this.workspaceList = new Gio.Settings({
      settings_schema: this.getSchemaSource().lookup(WORKSPACE_LIST_KEY, true)!,
    });
  }

  getSchemaSource() {
    return this.schemaSource;
  }

  getWorkspaceName(settings: Gio.Settings, index: number) {
    let name = settings.get_string('name') ?? `Workspace ${index + 1}`;
    if (!name || name === '') {
      name = `Workspace ${index + 1}`;
    }
    return name;
  }

  getWorkspaceList() {
    return this.workspaceList;
  }

  /**
   * Returns list of ordered workspace UUIDs.
   */
  getListUUID() {
    return this.getWorkspaceList().get_strv('list');
  }

  getWorkspaceSettings(index: number): [uuid: string, settings: Gio.Settings] {
    const list = this.getListUUID();
    for (const uuid of list) {
      const settings = this.getWorkspaceSettingsByUUID(uuid);
      if (settings.get_int('index') === index) {
        return [uuid, settings];
      }
    }
    return this.getNewWorkspaceSettings(index);
  }

  getNewWorkspaceSettings(index: number): [uuid: string, settings: Gio.Settings] {
    const uuid = GLib.uuid_string_random();
    const settings = this.getWorkspaceSettingsByUUID(uuid);
    const list = this.getListUUID();
    list.push(uuid);
    this.getWorkspaceList().set_strv('list', list);
    settings.set_int('index', index);
    return [uuid, settings];
  }

  getWorkspaceSettingsByUUID(uuid: string): Gio.Settings {
    if (!this.workspaceSettingsCache[uuid]) {
      const settings = new Gio.Settings({
        settings_schema: this.getSchemaSource().lookup(WORKSPACE_KEY, true)!,
        path: `/org/gnome/shell/extensions/ribbon-shell/workspaces/${uuid}/`,
      });
      this.workspaceSettingsCache[uuid] = settings;
    }
    return this.workspaceSettingsCache[uuid]!;
  }

  /** Returns [[uuid, settings, name], ...] (Only used for debugging/development atm.) */
  findWorkspaceSettingsByName(regex: string | RegExp) {
    const list = this.getListUUID();
    const settings = list.map(this.getWorkspaceSettingsByUUID);
    return Lib.zip(
      list,
      settings,
      settings.map((s) => s.get_string('name')),
    ).filter(([_uuid, _s, name]) => name.match(regex));
  }

  /** Only used for debugging/development atm. */
  deleteWorkspaceSettingsByName(regex: string | RegExp, dryrun = true) {
    let out = '';
    function rprint(...args: unknown[]) {
      console.debug(...args);
      out += `${args.join(' ')}\n`;
    }
    const n = global.workspace_manager.get_n_workspaces();
    for (const [uuid, s, name] of this.findWorkspaceSettingsByName(regex)) {
      const index = s.get_int('index');
      if (index < n) {
        rprint('Skipping in-use settings', name, index);
        continue;
      }
      rprint(dryrun ? '[dry]' : '', `Delete settings for '${name}' (${uuid})`);
      if (!dryrun) {
        this.deleteWorkspaceSettings(uuid);
      }
    }
    return out;
  }

  /** Only used for debugging/development atm. */
  deleteWorkspaceSettings(uuid: string) {
    // NB! Does not check if the settings is currently in use. Does not reindex subsequent settings.
    const list = this.getListUUID();
    const i = list.indexOf(uuid);
    const settings = this.getWorkspaceSettingsByUUID(list[i]!);
    for (const key of settings.list_keys()) {
      // Hopefully resetting all keys will delete the relocatable settings from dconf?
      settings.reset(key);
    }

    list.splice(i, 1);
    this.getWorkspaceList().set_strv('list', list);
  }

  // Useful for debugging
  printWorkspaceSettings() {
    const list = this.getListUUID();
    const settings = list.map(this.getWorkspaceSettingsByUUID);
    const zipped = Lib.zip(list, settings);
    const key = (s: (typeof zipped)[number]) => s[1].get_int('index');
    zipped.sort((a, b) => key(a) - key(b));
    for (const [uuid, s] of zipped) {
      console.log('index:', s.get_int('index'), s.get_string('name'), s.get_string('color'), uuid);
    }
  }
}
