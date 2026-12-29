import { describe, expect, it } from 'vitest';
import {
  arrayEqual,
  eq,
  findNext,
  findPrev,
  in_bounds,
  indent,
  sum,
  swap,
  zip,
} from '../src/lib.js';

describe('findNext', () => {
  const steps = [10, 20, 30];

  it('returns the first larger value and cycles past the end', () => {
    expect(findNext(10, steps)).toBe(20);
    expect(findNext(30, steps)).toBe(10);
  });

  it('skips values within slack of the current one', () => {
    expect(findNext(19, steps, 5)).toBe(30);
    expect(findNext(15, steps, 5)).toBe(20);
    expect(findNext(29, steps, 5)).toBe(10);
  });
});

describe('findPrev', () => {
  const steps = [10, 20, 30];

  it('returns the last smaller value and cycles past the start', () => {
    expect(findPrev(30, steps)).toBe(20);
    expect(findPrev(10, steps)).toBe(30);
    expect(findPrev(100, steps)).toBe(30);
  });

  it('skips values within slack of the current one', () => {
    expect(findPrev(21, steps, 5)).toBe(10);
    expect(findPrev(25, steps, 5)).toBe(10);
    expect(findPrev(26, steps, 5)).toBe(20);
  });
});

describe('array helpers', () => {
  it('compares arrays element-wise', () => {
    expect(arrayEqual([1, 2], [1, 2])).toBe(true);
    expect(arrayEqual([1, 2], [2, 1])).toBe(false);
    expect(arrayEqual([1], [1, 2])).toBe(false);
    expect(arrayEqual(null, [1])).toBe(false);
  });

  it('swaps in place', () => {
    const array = ['a', 'b', 'c'];
    swap(array, 0, 2);
    expect(array).toEqual(['c', 'b', 'a']);
  });

  it('checks bounds', () => {
    expect([-1, 0, 1, 2].map((i) => in_bounds([1, 2], i))).toEqual([false, true, true, false]);
  });

  it('sums', () => {
    expect(sum([])).toBe(0);
    expect(sum([1, 2, 3])).toBe(6);
  });

  it('zips up to the shortest input', () => {
    expect(zip([1, 2, 3], ['a', 'b'])).toEqual([
      [1, 'a'],
      [2, 'b'],
    ]);
  });
});

describe('eq', () => {
  it('tolerates floating point error only', () => {
    expect(eq(0.1 + 0.2, 0.3)).toBe(true);
    expect(eq(0.3, 0.31)).toBe(false);
    expect(eq(0.3, 0.31, 0.1)).toBe(true);
  });
});

describe('indent', () => {
  it('prefixes two spaces per level', () => {
    expect(indent(0, 'x')).toBe('x');
    expect(indent(2, 'x')).toBe('    x');
  });
});
