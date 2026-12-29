// Pure data behind the Map. No gi:// imports, so Vitest runs it under Node.

export interface MapWindow {
  id: number;
  title: string;
  focused: boolean;
  /** Position of the window's column on the strip; -1 for floating windows. */
  column: number;
}

export interface MapRow {
  workspace: number;
  active: boolean;
  windows: MapWindow[];
}

export interface DragOrigin {
  workspace: number;
  column: number;
}

export type DropAction =
  | { kind: 'none' }
  | { kind: 'reorder'; from: number; to: number }
  | { kind: 'move'; workspace: number; column: number | null };

/**
 * What dropping a window does. `over` is the column under the pointer, or null
 * when the pointer is over the Row but not over a tiled window.
 */
export function dropAction(origin: DragOrigin, workspace: number, over: number | null): DropAction {
  if (origin.workspace !== workspace) {
    return { kind: 'move', workspace, column: over };
  }
  if (origin.column < 0 || over === null || over < 0 || over === origin.column) {
    return { kind: 'none' };
  }
  return { kind: 'reorder', from: origin.column, to: over };
}

/** Moves one column of a strip in place. Returns false when nothing changed. */
export function moveColumn<T>(columns: T[], from: number, to: number): boolean {
  const target = Math.min(to, columns.length - 1);
  if (from < 0 || from >= columns.length || target < 0 || target === from) {
    return false;
  }
  const [column] = columns.splice(from, 1);
  columns.splice(target, 0, column as T);
  return true;
}

/** Cells of one Row: the windows, then placeholders that complete the last line. */
export function gridSize(windows: number, columns: number, withAddButton: boolean): number {
  const used = windows + (withAddButton ? 1 : 0);
  return Math.max(1, Math.ceil(used / columns)) * columns;
}

export function rowsEqual(a: readonly MapRow[], b: readonly MapRow[]): boolean {
  return (
    a.length === b.length &&
    a.every((row, i) => {
      const other = b[i] as MapRow;
      return (
        row.workspace === other.workspace &&
        row.active === other.active &&
        row.windows.length === other.windows.length &&
        row.windows.every((window, j) => {
          const match = other.windows[j] as MapWindow;
          return (
            window.id === match.id &&
            window.title === match.title &&
            window.focused === match.focused &&
            window.column === match.column
          );
        })
      );
    })
  );
}
