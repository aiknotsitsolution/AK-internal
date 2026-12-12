import { describe, it, expect } from 'vitest';
import {
  RUNNING_CARD_PAGE_SIZE,
  getAutoGridDimensions,
  paginateItems,
} from '../../src/shared/utils/gridLayout.js';

describe('Running Sessions auto-grid & pagination helpers', () => {
  it('computes responsive grid dimensions dynamically for 1..8 running cards', () => {
    expect(getAutoGridDimensions(1)).toEqual({ cols: 1, rows: 1 });
    expect(getAutoGridDimensions(2)).toEqual({ cols: 2, rows: 1 });
    expect(getAutoGridDimensions(3)).toEqual({ cols: 3, rows: 1 });
    expect(getAutoGridDimensions(4)).toEqual({ cols: 2, rows: 2 });
    expect(getAutoGridDimensions(5)).toEqual({ cols: 3, rows: 2 });
    expect(getAutoGridDimensions(6)).toEqual({ cols: 3, rows: 2 });
    expect(getAutoGridDimensions(7)).toEqual({ cols: 4, rows: 2 });
    expect(getAutoGridDimensions(8)).toEqual({ cols: 4, rows: 2 });
  });

  it('paginates sessions by 8 per page and clamps out-of-range page numbers cleanly', () => {
    const ten = Array.from({ length: 10 }, (_, i) => `b${i + 1}`);
    const p1 = paginateItems(ten, 1);
    expect(p1.items).toHaveLength(8);
    expect(p1.totalPages).toBe(2);
    expect(p1.rangeStart).toBe(1);
    expect(p1.rangeEnd).toBe(8);

    const p2 = paginateItems(ten, 2);
    expect(p2.items).toEqual(['b9', 'b10']);
    expect(p2.rangeStart).toBe(9);
    expect(p2.rangeEnd).toBe(10);

    const clamped = paginateItems(ten, 99);
    expect(clamped.safePage).toBe(2);
    expect(clamped.items).toEqual(['b9', 'b10']);

    const empty = paginateItems([], 1);
    expect(empty.items).toEqual([]);
    expect(empty.totalPages).toBe(1);
    expect(empty.rangeStart).toBe(0);
    expect(empty.rangeEnd).toBe(0);

    const eight = Array.from({ length: 8 }, (_, i) => `r${i + 1}`);
    const runP1 = paginateItems(eight, 1, RUNNING_CARD_PAGE_SIZE);
    expect(RUNNING_CARD_PAGE_SIZE).toBe(6);
    expect(runP1.items).toHaveLength(6);
    expect(runP1.totalPages).toBe(2);
    expect(runP1.rangeStart).toBe(1);
    expect(runP1.rangeEnd).toBe(6);

    const runP2 = paginateItems(eight, 2, RUNNING_CARD_PAGE_SIZE);
    expect(runP2.items).toEqual(['r7', 'r8']);
    expect(runP2.rangeStart).toBe(7);
    expect(runP2.rangeEnd).toBe(8);
  });
});
