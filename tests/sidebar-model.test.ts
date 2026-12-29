import { describe, expect, it } from 'vitest';
import { dropAction, gridSize, moveColumn, rowsEqual, type MapRow } from '../src/sidebar/model.js';

describe('dropAction', () => {
  const origin = { workspace: 0, column: 1 };

  it('reorders columns within a Row', () => {
    expect(dropAction(origin, 0, 3)).toEqual({ kind: 'reorder', from: 1, to: 3 });
  });

  it('ignores drops on itself, on empty space and on floating windows', () => {
    for (const over of [1, null, -1]) {
      expect(dropAction(origin, 0, over)).toEqual({ kind: 'none' });
    }
    expect(dropAction({ workspace: 0, column: -1 }, 0, 2)).toEqual({ kind: 'none' });
  });

  it('moves to another workspace, keeping the slot under the pointer', () => {
    expect(dropAction(origin, 2, 0)).toEqual({ kind: 'move', workspace: 2, column: 0 });
    expect(dropAction(origin, 2, null)).toEqual({ kind: 'move', workspace: 2, column: null });
  });
});

describe('moveColumn', () => {
  it('moves in both directions and clamps past the end', () => {
    const columns = ['a', 'b', 'c'];
    expect(moveColumn(columns, 0, 2)).toBe(true);
    expect(columns).toEqual(['b', 'c', 'a']);
    expect(moveColumn(columns, 2, 0)).toBe(true);
    expect(columns).toEqual(['a', 'b', 'c']);
    expect(moveColumn(columns, 0, 9)).toBe(true);
    expect(columns).toEqual(['b', 'c', 'a']);
  });

  it('leaves the strip alone for a stale source or a no-op', () => {
    const columns = ['a', 'b'];
    expect(moveColumn(columns, 5, 0)).toBe(false);
    expect(moveColumn(columns, -1, 0)).toBe(false);
    expect(moveColumn(columns, 1, 4)).toBe(false);
    expect(columns).toEqual(['a', 'b']);
  });
});

describe('gridSize', () => {
  it('fills whole lines, counting the add button', () => {
    expect(gridSize(0, 3, true)).toBe(3);
    expect(gridSize(3, 3, false)).toBe(3);
    expect(gridSize(3, 3, true)).toBe(6);
    expect(gridSize(0, 1, false)).toBe(1);
  });
});

describe('rowsEqual', () => {
  const rows: MapRow[] = [
    { workspace: 0, active: true, windows: [{ id: 1, title: 't', focused: true, column: 0 }] },
  ];

  it('detects focus and order changes', () => {
    expect(rowsEqual(rows, structuredClone(rows))).toBe(true);
    const unfocused = structuredClone(rows);
    unfocused[0]!.windows[0]!.focused = false;
    expect(rowsEqual(rows, unfocused)).toBe(false);
    expect(rowsEqual(rows, [])).toBe(false);
  });
});
