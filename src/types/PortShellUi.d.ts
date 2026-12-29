// Private GNOME Shell APIs missing from @girs. This is a script file (no
// top-level import/export) so these declarations merge with the ambient modules.

declare module 'resource:///org/gnome/shell/misc/params.js' {
  export function parse<T extends object>(
    params: object | undefined,
    defaults: T,
    allowExtras?: boolean,
  ): T;
}

declare module 'resource:///org/gnome/shell/misc/util.js' {
  export function lerp(start: number, end: number, progress: number): number;
}

declare module 'resource:///org/gnome/shell/ui/workspace.js' {
  export class LayoutStrategy {
    constructor(params: {
      monitor: { width: number; height: number };
      rowSpacing: number;
      columnSpacing: number;
    });
    _monitor: { width: number; height: number };
    _rowSpacing: number;
    _columnSpacing: number;
  }
}
