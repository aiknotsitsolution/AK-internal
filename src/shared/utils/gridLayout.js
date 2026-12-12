export const DEFAULT_CARD_PAGE_SIZE = 8;
export const RUNNING_CARD_PAGE_SIZE = 6;

/**
 * Compute responsive rows/columns for Running Sessions so 1..8 visible browser
 * cards automatically fill the entire workspace cleanly.
 * @param {number} visibleCount
 * @returns {{ cols: number, rows: number }}
 */
export function getAutoGridDimensions(visibleCount) {
  if (visibleCount <= 1) return { cols: 1, rows: 1 };
  if (visibleCount === 2) return { cols: 2, rows: 1 };
  if (visibleCount === 3) return { cols: 3, rows: 1 };
  if (visibleCount === 4) return { cols: 2, rows: 2 };
  if (visibleCount <= 6) return { cols: 3, rows: 2 };
  return { cols: 4, rows: 2 };
}

/**
 * Slice items cleanly by page size with safe page clamping.
 * @template T
 * @param {T[]} items
 * @param {number} page
 * @param {number} [pageSize]
 */
export function paginateItems(items, page, pageSize = DEFAULT_CARD_PAGE_SIZE) {
  const total = Array.isArray(items) ? items.length : 0;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const safePage = Math.min(Math.max(1, Number(page) || 1), totalPages);
  const startIdx = (safePage - 1) * pageSize;
  return {
    items: total > 0 ? items.slice(startIdx, startIdx + pageSize) : [],
    safePage,
    totalPages,
    rangeStart: total === 0 ? 0 : startIdx + 1,
    rangeEnd: Math.min(safePage * pageSize, total),
    pageNumbers: Array.from({ length: totalPages }, (_, idx) => idx + 1),
  };
}
