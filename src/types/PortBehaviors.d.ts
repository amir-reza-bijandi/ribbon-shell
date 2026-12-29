import type Meta from 'gi://Meta';
import type Mtk from 'gi://Mtk';

/** Types of the symbol keys scratch.ts uses for expando properties on MetaWindow. */
export declare const floatKey: unique symbol;
export declare const scratchFrameKey: unique symbol;

declare module '@girs/meta-18/meta-18' {
  export namespace Meta {
    interface Window {
      [floatKey]?: boolean;
      [scratchFrameKey]?: Mtk.Rectangle;
    }

    // pre GNOME 50 cursor / grab APIs
    const Cursor: {
      DEFAULT: number;
      GRABBING: number;
      MOVE_OR_RESIZE_WINDOW: number;
    };

    interface Display {
      set_cursor(cursor: number): void;
      end_grab_op?(time: number): void;
    }

    interface Background {
      // newer mutter API missing from @girs
      set_texture(texture: unknown, style: number, colorState: unknown): void;
      set_blend_textures(
        texture1: unknown,
        texture2: unknown,
        blendFactor: number,
        style: number,
        colorState: unknown,
      ): void;
    }
  }
}

declare module '@girs/clutter-18/clutter-18' {
  export namespace Clutter {
    interface Actor {
      /** opacity saved by grab.ts while a clone is dragged */
      __oldOpacity?: number;
    }
  }
}

export type { Meta };
