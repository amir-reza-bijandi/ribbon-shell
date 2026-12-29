/**
 * This is a copy and modification of Gnome shell's background.js (keeping only the
 * relevant parts).
 *
 * This was done since `Background` class isn't exported in Gnome 47, and we use the
 * `Background` to add support for animated wallpapers in Ribbon Shell spaces
 * (we previously used Meta.Background but it doesn't support animated wallpapers).
 *
 * See https://gitlab.gnome.org/GNOME/gnome-shell/-/blob/449a7a13034d507cd8b6776c8e1a021264c8bf41/js/ui/background.js
 */
import Clutter from 'gi://Clutter';
import Cogl from 'gi://Cogl';
import GDesktopEnums from 'gi://GDesktopEnums';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import GnomeBG from 'gi://GnomeBG';
import GnomeDesktop from 'gi://GnomeDesktop';
import Meta from 'gi://Meta';
import * as Signals from 'resource:///org/gnome/shell/misc/signals.js';

import * as LoginManager from 'resource:///org/gnome/shell/misc/loginManager.js';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as Params from 'resource:///org/gnome/shell/misc/params.js';

import { Utils } from './imports.js';

// removed in newer mutter, hence missing from @girs
interface LegacyImageCache {
  purge(file: Gio.File): void;
  load(file: Gio.File): {
    is_loaded(): boolean;
    connect(signal: 'loaded', handler: () => void): number;
    disconnect(id: number): void;
  };
}

// Glycin has no @girs types
interface GlyFrame {
  get_width(): number;
  get_height(): number;
  get_stride(): number;
  get_buf_bytes(): GLib.Bytes;
  get_memory_format(): number;
  get_color_cicp(): {
    color_primaries: number;
    transfer_characteristics: number;
    matrix_coefficients: number;
    video_full_range_flag: number;
  } | null;
}

type GlyMemoryFormat =
  | 'B8G8R8A8_PREMULTIPLIED'
  | 'A8R8G8B8_PREMULTIPLIED'
  | 'R8G8B8A8_PREMULTIPLIED'
  | 'B8G8R8A8'
  | 'A8R8G8B8'
  | 'R8G8B8A8'
  | 'A8B8G8R8'
  | 'R8G8B8'
  | 'B8G8R8'
  | 'R16G16B16A16_PREMULTIPLIED'
  | 'R16G16B16A16'
  | 'R16G16B16A16_FLOAT'
  | 'R32G32B32A32_FLOAT_PREMULTIPLIED'
  | 'R32G32B32A32_FLOAT';

interface Gly {
  Loader: {
    new_for_stream(stream: Gio.InputStream): {
      set_accepted_memory_formats(formats: number): void;
      load(): { next_frame(): GlyFrame };
    };
  };
  MemoryFormat: Record<GlyMemoryFormat, number>;
  MemoryFormatSelection: Record<GlyMemoryFormat, number>;
  memory_format_has_alpha(format: number): boolean;
}

interface FrameData {
  width: number;
  height: number;
  stride: number;
  bytes: GLib.Bytes;
  format: number;
}

interface TextureEntry {
  texture: Cogl.Texture;
  colorState: Clutter.ColorState | null;
}

interface AnimationParams {
  file: Gio.File | null;
  settingsSchema: string | null;
  onLoaded: ((animation: AnimationInstance) => void) | null;
}

export interface BackgroundParams {
  monitorIndex?: number;
  layoutManager?: typeof Main.layoutManager;
  settings?: Gio.Settings | null;
  file?: Gio.File | null;
  style?: GDesktopEnums.BackgroundStyle | null;
}

const LegacyBackgroundImageCache = (
  Meta as unknown as {
    BackgroundImageCache?: { get_default(): LegacyImageCache };
  }
).BackgroundImageCache;
const Glycin: Gly = LegacyBackgroundImageCache
  ? null!
  : (await import('gi://Gly' as string)).default;

const PRIMARY_COLOR_KEY = 'primary-color';
const SECONDARY_COLOR_KEY = 'secondary-color';
const COLOR_SHADING_TYPE_KEY = 'color-shading-type';
const BACKGROUND_STYLE_KEY = 'picture-options';
const PICTURE_URI_KEY = 'picture-uri';
const PICTURE_URI_DARK_KEY = 'picture-uri-dark';

const INTERFACE_SCHEMA = 'org.gnome.desktop.interface';
const COLOR_SCHEME_KEY = 'color-scheme';

// These parameters affect how often we redraw.
// The first is how different (percent crossfaded) the slide show
// has to look before redrawing and the second is the minimum
// frequency (in seconds) we're willing to wake up
const ANIMATION_OPACITY_STEP_INCREMENT = 4.0;
const ANIMATION_MIN_WAKEUP_INTERVAL = 1.0;

let _backgroundCache: BackgroundCache | null = null;
let _backgroundTextureCache: BackgroundTextureCache | null = null;

function _fileEqual0(file1: Gio.File | null, file2: Gio.File | null) {
  if (file1 === file2) return true;

  if (!file1 || !file2) return false;

  return file1.equal(file2);
}

class BackgroundCache extends Signals.EventEmitter {
  _fileMonitors: Record<number, Gio.FileMonitor>;
  _backgroundSources: Record<string, BackgroundSource>;
  _animations: Record<string, AnimationInstance>;

  constructor() {
    super();

    this._fileMonitors = {};
    this._backgroundSources = {};
    this._animations = {};
  }

  monitorFile(file: Gio.File) {
    const key = file.hash();
    if (this._fileMonitors[key]) return;

    const monitor = file.monitor(Gio.FileMonitorFlags.NONE, null);
    monitor.connect('changed', (obj, theFile, otherFile, eventType) => {
      // Ignore CHANGED and CREATED events, since in both cases
      // we'll get a CHANGES_DONE_HINT event when done.
      if (eventType !== Gio.FileMonitorEvent.CHANGED && eventType !== Gio.FileMonitorEvent.CREATED)
        this.emit('file-changed', file);
    });

    this._fileMonitors[key] = monitor;
  }

  getAnimation(params: Partial<AnimationParams>) {
    params = Params.parse(params, {
      file: null,
      settingsSchema: null,
      onLoaded: null,
    }) as AnimationParams;

    let animation = this._animations[params.settingsSchema!];
    if (animation && _fileEqual0(animation.file, params.file!)) {
      if (params.onLoaded) {
        const id = GLib.idle_add(GLib.PRIORITY_DEFAULT, () => {
          params.onLoaded!(this._animations[params.settingsSchema!]!);
          return GLib.SOURCE_REMOVE;
        });
        GLib.Source.set_name_by_id(id, '[gnome-shell] params.onLoaded');
      }
      return;
    }

    animation = new Animation({ file: params.file! });

    animation.load_async(null, () => {
      this._animations[params.settingsSchema!] = animation!;

      if (params.onLoaded) {
        const id = GLib.idle_add(GLib.PRIORITY_DEFAULT, () => {
          params.onLoaded!(this._animations[params.settingsSchema!]!);
          return GLib.SOURCE_REMOVE;
        });
        GLib.Source.set_name_by_id(id, '[gnome-shell] params.onLoaded');
      }
    });
  }

  getBackgroundSource(layoutManager: typeof Main.layoutManager, settingsSchema: string) {
    // The layoutManager is always the same one; we pass in it since
    // Main.layoutManager may not be set yet

    if (!(settingsSchema in this._backgroundSources)) {
      this._backgroundSources[settingsSchema] = new BackgroundSource(layoutManager, settingsSchema);
      this._backgroundSources[settingsSchema]!._useCount = 1;
    } else {
      this._backgroundSources[settingsSchema]!._useCount++;
    }

    return this._backgroundSources[settingsSchema];
  }

  releaseBackgroundSource(settingsSchema: string) {
    if (settingsSchema in this._backgroundSources) {
      const source = this._backgroundSources[settingsSchema]!;
      source._useCount--;
      if (source._useCount === 0) {
        delete this._backgroundSources[settingsSchema];
        source.destroy();
      }
    }
  }
}

/**
 * @returns {BackgroundCache}
 */
function getBackgroundCache() {
  if (!_backgroundCache) _backgroundCache = new BackgroundCache();
  return _backgroundCache;
}

class BackgroundTextureCache {
  _textures: Map<string, TextureEntry>;

  constructor() {
    this._textures = new Map();
  }

  async load(file: Gio.File, cancellable: Gio.Cancellable): Promise<TextureEntry> {
    const uri = file.get_uri();
    if (this._textures.has(uri)) return this._textures.get(uri)!;

    const [frameData, colorState] = await this._loadGlycinFrame(file, cancellable);
    const texture = this._createTexture(frameData);
    const entry = { texture, colorState };
    this._textures.set(uri, entry);
    return entry;
  }

  async _loadGlycinFrame(
    file: Gio.File,
    cancellable: Gio.Cancellable,
  ): Promise<[FrameData, Clutter.ColorState | null]> {
    // promisified by the shell
    const stream = await (
      file.read_async as unknown as (
        this: Gio.File,
        priority: number,
        cancellable: Gio.Cancellable,
      ) => Promise<Gio.FileInputStream>
    ).call(file, GLib.PRIORITY_DEFAULT, cancellable);
    const loader = Glycin.Loader.new_for_stream(stream);

    loader.set_accepted_memory_formats(
      Glycin.MemoryFormatSelection.B8G8R8A8_PREMULTIPLIED |
        Glycin.MemoryFormatSelection.A8R8G8B8_PREMULTIPLIED |
        Glycin.MemoryFormatSelection.R8G8B8A8_PREMULTIPLIED |
        Glycin.MemoryFormatSelection.B8G8R8A8 |
        Glycin.MemoryFormatSelection.A8R8G8B8 |
        Glycin.MemoryFormatSelection.R8G8B8A8 |
        Glycin.MemoryFormatSelection.A8B8G8R8 |
        Glycin.MemoryFormatSelection.R8G8B8 |
        Glycin.MemoryFormatSelection.B8G8R8 |
        Glycin.MemoryFormatSelection.R16G16B16A16_PREMULTIPLIED |
        Glycin.MemoryFormatSelection.R16G16B16A16 |
        Glycin.MemoryFormatSelection.R16G16B16A16_FLOAT |
        Glycin.MemoryFormatSelection.R32G32B32A32_FLOAT_PREMULTIPLIED |
        Glycin.MemoryFormatSelection.R32G32B32A32_FLOAT,
    );

    const image = loader.load();
    const frame = image.next_frame();
    const frameData = {
      width: frame.get_width(),
      height: frame.get_height(),
      stride: frame.get_stride(),
      bytes: frame.get_buf_bytes(),
      format: frame.get_memory_format(),
    };

    let colorState: Clutter.ColorState | null = null;
    const cicp = frame.get_color_cicp();
    if (cicp) {
      const clutterCicp = new (
        Clutter.Cicp as unknown as new (params: Record<string, number>) => Clutter.Cicp
      )({
        primaries: cicp.color_primaries,
        transfer: cicp.transfer_characteristics,
        matrix_coefficients: cicp.matrix_coefficients,
        video_full_range_flag: cicp.video_full_range_flag,
      });

      try {
        colorState = Clutter.ColorStateParams.new_from_cicp(global.stage.context, clutterCicp);
      } catch (e) {
        logError(e as Error, 'Failed to create color state from CICP');
      }
    }

    return [frameData, colorState];
  }

  _glyMemoryFormatToCogl(format: number) {
    switch (format) {
      case Glycin.MemoryFormat.B8G8R8A8_PREMULTIPLIED:
        return Cogl.PixelFormat.BGRA_8888_PRE;
      case Glycin.MemoryFormat.A8R8G8B8_PREMULTIPLIED:
        return Cogl.PixelFormat.ARGB_8888_PRE;
      case Glycin.MemoryFormat.R8G8B8A8_PREMULTIPLIED:
        return Cogl.PixelFormat.RGBA_8888_PRE;
      case Glycin.MemoryFormat.B8G8R8A8:
        return Cogl.PixelFormat.BGRA_8888;
      case Glycin.MemoryFormat.A8R8G8B8:
        return Cogl.PixelFormat.ARGB_8888;
      case Glycin.MemoryFormat.R8G8B8A8:
        return Cogl.PixelFormat.RGBA_8888;
      case Glycin.MemoryFormat.A8B8G8R8:
        return Cogl.PixelFormat.ABGR_8888;
      case Glycin.MemoryFormat.R8G8B8:
        return Cogl.PixelFormat.RGB_888;
      case Glycin.MemoryFormat.B8G8R8:
        return Cogl.PixelFormat.BGR_888;
      case Glycin.MemoryFormat.R16G16B16A16_PREMULTIPLIED:
        return Cogl.PixelFormat.RGBA_16161616_PRE;
      case Glycin.MemoryFormat.R16G16B16A16:
        return Cogl.PixelFormat.RGBA_16161616;
      case Glycin.MemoryFormat.R16G16B16A16_FLOAT:
        return Cogl.PixelFormat.RGBA_FP_16161616;
      case Glycin.MemoryFormat.R32G32B32A32_FLOAT_PREMULTIPLIED:
        return Cogl.PixelFormat.RGBA_FP_32323232_PRE;
      case Glycin.MemoryFormat.R32G32B32A32_FLOAT:
        return Cogl.PixelFormat.RGBA_FP_32323232;
      default:
        throw new Error(`Unsupported glycin memory format: ${format}`);
    }
  }

  _createTexture(frameData: FrameData): Cogl.Texture {
    const { width, height, stride, bytes, format } = frameData;
    const coglFormat = this._glyMemoryFormatToCogl(format);
    const data = bytes.get_data();
    const ctx = global.stage.context.get_backend().get_cogl_context();
    const components = Glycin.memory_format_has_alpha(format)
      ? Cogl.TextureComponents.RGBA
      : Cogl.TextureComponents.RGB;

    let texture: Cogl.Texture = Cogl.Texture2D.new_with_size(ctx, width, height);
    texture.set_components(components);
    try {
      texture.allocate();
    } catch {
      texture = Cogl.Texture2DSliced.new_with_size(ctx, width, height, Cogl.TEXTURE_MAX_WASTE);
      texture.set_components(components);
    }

    if (!texture.set_data(coglFormat, stride, data!, 0))
      throw new Error('Failed to set texture data');

    return texture;
  }

  purge(file: Gio.File) {
    this._textures.delete(file.get_uri());
  }
}

function getBackgroundTextureCache() {
  if (!_backgroundTextureCache) _backgroundTextureCache = new BackgroundTextureCache();
  return _backgroundTextureCache;
}

export const Background = GObject.registerClass(
  {
    Signals: { loaded: {}, 'bg-changed': {} },
  },
  class Background extends (Meta.Background as unknown as typeof Meta.Background &
    (new (params: BackgroundParams) => Meta.Background)) {
    declare _settings: Gio.Settings;
    declare _file: Gio.File | null;
    declare _style: GDesktopEnums.BackgroundStyle;
    declare _monitorIndex: number;
    declare _layoutManager: typeof Main.layoutManager;
    declare _fileWatches: Record<number, number>;
    declare _cancellable: Gio.Cancellable;
    declare isLoaded: boolean;
    declare _interfaceSettings: Gio.Settings;
    declare _clock: GnomeDesktop.WallClock;
    declare _animation: AnimationInstance | null;
    declare _cache: BackgroundCache;
    declare _changedIdleId: number;
    declare _updateAnimationTimeoutId: number;

    _init(params: BackgroundParams) {
      params = Params.parse(params, {
        monitorIndex: 0,
        layoutManager: Main.layoutManager,
        settings: null,
        file: null,
        style: null,
      });

      super._init({ meta_display: global.display });

      this._settings = params.settings!;
      this._file = params.file!;
      this._style = params.style!;
      this._monitorIndex = params.monitorIndex!;
      this._layoutManager = params.layoutManager!;
      this._fileWatches = {};
      this._cancellable = new Gio.Cancellable();
      this.isLoaded = false;

      this._interfaceSettings = new Gio.Settings({ schema_id: INTERFACE_SCHEMA });

      this._clock = new GnomeDesktop.WallClock();
      this._clock.connectObject(
        'notify::timezone',
        () => {
          if (this._animation) this._loadAnimation(this._animation.file);
        },
        this,
      );

      const loginManager = LoginManager.getLoginManager();
      loginManager.connectObject(
        'prepare-for-sleep',
        (_lm: unknown, aboutToSuspend: boolean) => {
          if (aboutToSuspend) return;
          this._refreshAnimation();
        },
        this,
      );

      this._settings.connectObject('changed', this._emitChangedSignal.bind(this), this);

      this._interfaceSettings.connectObject(
        `changed::${COLOR_SCHEME_KEY}`,
        this._emitChangedSignal.bind(this),
        this,
      );

      this._load();
    }

    destroy() {
      this._cancellable.cancel();
      this._removeAnimationTimeout();

      let i;
      const keys = Object.keys(this._fileWatches);
      for (i = 0; i < keys.length; i++)
        this._cache.disconnect(this._fileWatches[keys[i] as unknown as number]!);

      this._fileWatches = null!;

      this._clock.disconnectObject(this);
      this._clock = null!;

      LoginManager.getLoginManager().disconnectObject(this);
      this._settings.disconnectObject(this);
      this._interfaceSettings.disconnectObject(this);

      if (this._changedIdleId) {
        GLib.source_remove(this._changedIdleId);
        this._changedIdleId = 0;
      }
    }

    _emitChangedSignal() {
      if (this._changedIdleId) return;

      this._changedIdleId = GLib.idle_add(GLib.PRIORITY_DEFAULT, () => {
        this._changedIdleId = 0;
        this.emit('bg-changed');
        return GLib.SOURCE_REMOVE;
      });
      GLib.Source.set_name_by_id(
        this._changedIdleId,
        '[gnome-shell] Background._emitChangedSignal',
      );
    }

    updateResolution() {
      if (this._animation) this._refreshAnimation();
    }

    _refreshAnimation() {
      if (!this._animation) return;

      this._removeAnimationTimeout();
      this._updateAnimation();
    }

    _setLoaded() {
      if (this.isLoaded) return;

      this.isLoaded = true;
      if (this._cancellable?.is_cancelled()) return;

      const id = GLib.idle_add(GLib.PRIORITY_DEFAULT, () => {
        this.emit('loaded');
        return GLib.SOURCE_REMOVE;
      });
      GLib.Source.set_name_by_id(id, '[gnome-shell] Background._setLoaded Idle');
    }

    _loadPattern() {
      let colorString = this._settings.get_string(PRIMARY_COLOR_KEY);
      const [, color] = Utils.color_from_string(colorString);
      colorString = this._settings.get_string(SECONDARY_COLOR_KEY);
      const [, secondColor] = Utils.color_from_string(colorString);

      const shadingType = this._settings.get_enum(COLOR_SHADING_TYPE_KEY);

      if (shadingType === GDesktopEnums.BackgroundShading.SOLID) this.set_color(color);
      else this.set_gradient(shadingType, color, secondColor);
    }

    _watchFile(file: Gio.File) {
      const key = file.hash();
      if (this._fileWatches[key]) return;

      this._cache.monitorFile(file);
      const signalId = this._cache.connect(
        'file-changed',
        (_cache: unknown, changedFile: Gio.File) => {
          if (changedFile.equal(file)) {
            const imageCache = LegacyBackgroundImageCache
              ? LegacyBackgroundImageCache.get_default()
              : getBackgroundTextureCache();
            imageCache.purge(changedFile);
            this._emitChangedSignal();
          }
        },
      );
      this._fileWatches[key] = signalId;
    }

    _removeAnimationTimeout() {
      if (this._updateAnimationTimeoutId) {
        GLib.source_remove(this._updateAnimationTimeoutId);
        this._updateAnimationTimeoutId = 0;
      }
    }

    _updateAnimation() {
      if (!LegacyBackgroundImageCache) {
        this._updateAnimationWithTextures();
        return;
      }

      this._updateAnimationTimeoutId = 0;

      this._animation!.update(this._layoutManager.monitors[this._monitorIndex]!);
      const files = this._animation!.keyFrameFiles;

      const finish = () => {
        this._setLoaded();
        if (files.length > 1) {
          this.set_blend(files[0]!, files[1]!, this._animation!.transitionProgress, this._style);
        } else if (files.length > 0) {
          this.set_file(files[0]!, this._style);
        } else {
          this.set_file(null, this._style);
        }
        this._queueUpdateAnimation();
      };

      const cache = LegacyBackgroundImageCache.get_default();
      let numPendingImages = files.length;
      for (let i = 0; i < files.length; i++) {
        this._watchFile(files[i]!);
        const image = cache.load(files[i]!);
        if (image.is_loaded()) {
          numPendingImages--;
          if (numPendingImages === 0) finish();
        } else {
          const id = image.connect('loaded', () => {
            image.disconnect(id);
            numPendingImages--;
            if (numPendingImages === 0) finish();
          });
        }
      }
    }

    async _updateAnimationWithTextures() {
      this._updateAnimationTimeoutId = 0;
      this._animation!.update(this._layoutManager.monitors[this._monitorIndex]!);
      const files = this._animation!.keyFrameFiles;

      if (files.length === 0) {
        this.set_texture(null, this._style, null);
        this._setLoaded();
        this._queueUpdateAnimation();
        return;
      }

      try {
        const entries = await Promise.all(
          files.map((file) => {
            this._watchFile(file);
            return getBackgroundTextureCache().load(file, this._cancellable);
          }),
        );
        const textures = entries.map((entry) => entry.texture);
        const colorState = entries[0]?.colorState ?? null;

        if (textures.length > 1) {
          this.set_blend_textures(
            textures[0],
            textures[1],
            this._animation!.transitionProgress,
            this._style,
            colorState,
          );
        } else {
          this.set_texture(textures[0], this._style, colorState);
        }

        this._setLoaded();
        this._queueUpdateAnimation();
      } catch (e) {
        if (!(e as GLib.Error).matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED))
          logError(e as Error, 'Failed to load animation');
        this._setLoaded();
      }
    }

    _queueUpdateAnimation() {
      if (this._updateAnimationTimeoutId !== 0) return;

      if (!this._cancellable || this._cancellable.is_cancelled()) return;

      if (!this._animation!.transitionDuration) return;

      const nSteps = 255 / ANIMATION_OPACITY_STEP_INCREMENT;
      const timePerStep = (this._animation!.transitionDuration * 1000) / nSteps;

      const interval = Math.max(ANIMATION_MIN_WAKEUP_INTERVAL * 1000, timePerStep);

      if (interval > GLib.MAXUINT32) return;

      this._updateAnimationTimeoutId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, interval, () => {
        this._updateAnimationTimeoutId = 0;
        this._updateAnimation();
        return GLib.SOURCE_REMOVE;
      });
      GLib.Source.set_name_by_id(
        this._updateAnimationTimeoutId,
        '[gnome-shell] this._updateAnimation',
      );
    }

    _loadAnimation(file: Gio.File) {
      this._cache.getAnimation({
        file,
        settingsSchema: this._settings.schema_id,
        onLoaded: (animation) => {
          this._animation = animation;

          if (!this._animation || this._cancellable.is_cancelled()) {
            this._setLoaded();
            return;
          }

          this._updateAnimation();
          this._watchFile(file);
        },
      });
    }

    _loadImage(file: Gio.File) {
      if (!LegacyBackgroundImageCache) {
        this._loadImageTexture(file);
        return;
      }

      this.set_file(file, this._style);
      this._watchFile(file);

      const cache = LegacyBackgroundImageCache.get_default();
      const image = cache.load(file);
      if (image.is_loaded()) {
        this._setLoaded();
      } else {
        const id = image.connect('loaded', () => {
          this._setLoaded();
          image.disconnect(id);
        });
      }
    }

    async _loadImageTexture(file: Gio.File) {
      this._watchFile(file);

      try {
        const { texture, colorState } = await getBackgroundTextureCache().load(
          file,
          this._cancellable,
        );
        this.set_texture(texture, this._style, colorState);
        this._setLoaded();
      } catch (e) {
        if (!(e as GLib.Error).matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED))
          logError(e as Error, 'Failed to load background');
        this._setLoaded();
      }
    }

    async _loadFile(file: Gio.File) {
      let info: Gio.FileInfo;
      try {
        // promisified by the shell
        info = await (
          file.query_info_async as unknown as (
            this: Gio.File,
            attributes: string,
            flags: Gio.FileQueryInfoFlags,
            priority: number,
            cancellable: Gio.Cancellable,
          ) => Promise<Gio.FileInfo>
        ).call(
          file,
          Gio.FILE_ATTRIBUTE_STANDARD_CONTENT_TYPE,
          Gio.FileQueryInfoFlags.NONE,
          0,
          this._cancellable,
        );
      } catch {
        this._setLoaded();
        return;
      }

      const contentType = info.get_content_type();
      if (contentType === 'application/xml') this._loadAnimation(file);
      else this._loadImage(file);
    }

    _load() {
      this._cache = getBackgroundCache();

      this._loadPattern();

      if (!this._file) {
        this._setLoaded();
        return;
      }

      this._loadFile(this._file);
    }
  },
);

class BackgroundSource {
  _layoutManager: typeof Main.layoutManager;
  _overrideImage: string | null;
  _settings: Gio.Settings;
  _backgrounds: Record<string, BackgroundInstance>;
  _monitorsChangedId: number;
  _interfaceSettings: Gio.Settings;
  declare _useCount: number;

  constructor(layoutManager: typeof Main.layoutManager, settingsSchema: string) {
    // Allow override the background image setting for performance testing
    this._layoutManager = layoutManager;
    this._overrideImage = GLib.getenv('SHELL_BACKGROUND_IMAGE');
    this._settings = new Gio.Settings({ schema_id: settingsSchema });
    this._backgrounds = [] as unknown as Record<string, BackgroundInstance>;

    const monitorManager = global.backend.get_monitor_manager();
    this._monitorsChangedId = monitorManager.connect(
      'monitors-changed',
      this._onMonitorsChanged.bind(this),
    );

    this._interfaceSettings = new Gio.Settings({ schema_id: INTERFACE_SCHEMA });
  }

  _onMonitorsChanged() {
    for (const monitorIndex in this._backgrounds) {
      const background = this._backgrounds[monitorIndex]!;

      if ((monitorIndex as unknown as number) < this._layoutManager.monitors.length) {
        background.updateResolution();
      } else {
        background.disconnect(background._changedId);
        background.destroy();
        delete this._backgrounds[monitorIndex];
      }
    }
  }

  getBackground(monitorIndex: number) {
    let file: Gio.File | null = null;
    let style: GDesktopEnums.BackgroundStyle;

    // We don't watch changes to settings here,
    // instead we rely on Background to watch those
    // and emit 'bg-changed' at the right time

    if (this._overrideImage != null) {
      file = Gio.File.new_for_path(this._overrideImage);
      style = GDesktopEnums.BackgroundStyle.ZOOM; // Hardcode
    } else {
      style = this._settings.get_enum(BACKGROUND_STYLE_KEY);
      if (style !== GDesktopEnums.BackgroundStyle.NONE) {
        const colorScheme = this._interfaceSettings.get_enum('color-scheme');
        const uri = this._settings.get_string(
          colorScheme === GDesktopEnums.ColorScheme.PREFER_DARK
            ? PICTURE_URI_DARK_KEY
            : PICTURE_URI_KEY,
        );

        file = Gio.File.new_for_commandline_arg(uri);
      }
    }

    // Animated backgrounds are (potentially) per-monitor, since
    // they can have variants that depend on the aspect ratio and
    // size of the monitor; for other backgrounds we can use the
    // same background object for all monitors.
    if (file == null || !file.get_basename()!.endsWith('.xml')) monitorIndex = 0;

    if (!(monitorIndex in this._backgrounds)) {
      const background = new Background({
        monitorIndex,
        layoutManager: this._layoutManager,
        settings: this._settings,
        file,
        style,
      }) as BackgroundInstance;

      background._changedId = background.connect('bg-changed', () => {
        background.disconnect(background._changedId);
        background.destroy();
        delete this._backgrounds[monitorIndex];
      });

      this._backgrounds[monitorIndex] = background;
    }

    return this._backgrounds[monitorIndex];
  }

  destroy() {
    const monitorManager = global.backend.get_monitor_manager();
    monitorManager.disconnect(this._monitorsChangedId);

    for (const monitorIndex in this._backgrounds) {
      const background = this._backgrounds[monitorIndex]!;
      background.disconnect(background._changedId);
      background.destroy();
    }

    this._backgrounds = null!;
  }
}

type BackgroundInstance = InstanceType<typeof Background> & { _changedId: number };
type AnimationInstance = InstanceType<typeof Animation>;

const Animation = GObject.registerClass(
  class Animation extends GnomeBG.BGSlideShow {
    declare keyFrameFiles: Gio.File[];
    declare transitionProgress: number;
    declare transitionDuration: number;
    declare loaded: boolean;

    _init(params: Partial<GnomeBG.BGSlideShow.ConstructorProps>) {
      super._init(params);

      this.keyFrameFiles = [];
      this.transitionProgress = 0.0;
      this.transitionDuration = 0.0;
      this.loaded = false;
    }

    load_async(cancellable: Gio.Cancellable | null): Promise<boolean>;
    load_async(
      cancellable: Gio.Cancellable | null,
      callback: Gio.AsyncReadyCallback<this> | null,
    ): void;
    load_async(
      cancellable: Gio.Cancellable | null,
      callback?: Gio.AsyncReadyCallback<this> | null,
    ): Promise<boolean> | void;
    // callers here pass a callback without arguments
    load_async(cancellable: Gio.Cancellable | null, callback?: unknown): Promise<boolean> | void {
      super.load_async(cancellable, () => {
        this.loaded = true;

        (callback as (() => void) | undefined)?.();
      });
    }

    update(monitor: { width: number; height: number }) {
      this.keyFrameFiles = [];

      if (this.get_num_slides() < 1) return;

      const [progress, duration, _isFixed, filename1, filename2] = this.get_current_slide(
        monitor.width,
        monitor.height,
      );

      this.transitionDuration = duration;
      this.transitionProgress = progress;

      if (filename1) this.keyFrameFiles.push(Gio.File.new_for_path(filename1));

      if (filename2) this.keyFrameFiles.push(Gio.File.new_for_path(filename2));
    }
  },
);
