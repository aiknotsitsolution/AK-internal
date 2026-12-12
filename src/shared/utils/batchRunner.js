/**
 * Execute an array of tasks sequentially with an optional cooldown gap between
 * consecutive items so CPU/RAM spikes (e.g., launching multiple Chromium sessions)
 * are smoothed out cleanly and can be cancelled at any step.
 *
 * @template T
 * @param {object} params
 * @param {T[]} params.items
 * @param {(item: T, index: number) => Promise<{ ok?: boolean, error?: string } | void>} params.task
 * @param {number} [params.delayMs=300]
 * @param {(progress: { current: number, total: number, completed: number, item: T }) => void} [params.onProgress]
 * @param {() => boolean} [params.isCancelled]
 * @param {(item: T, result: any) => string} [params.formatFailure]
 */
export async function runSequentialBatch({
  items,
  task,
  delayMs = 300,
  onProgress,
  isCancelled,
  formatFailure,
}) {
  const list = Array.isArray(items) ? items : [];
  const total = list.length;
  let processed = 0;
  let succeeded = 0;
  let cancelled = false;
  const failures = [];

  for (let i = 0; i < total; i += 1) {
    if (isCancelled?.()) {
      cancelled = true;
      break;
    }

    const item = list[i];
    onProgress?.({
      current: i + 1,
      total,
      completed: processed,
      item,
    });

    try {
      const result = await task(item, i);
      processed += 1;
      if (result && result.ok === false) {
        const message = formatFailure
          ? formatFailure(item, result)
          : result.error || 'Operation failed';
        failures.push(message);
      } else {
        succeeded += 1;
      }
    } catch (err) {
      processed += 1;
      const errResult = { ok: false, error: (err && err.message) || String(err) };
      const message = formatFailure ? formatFailure(item, errResult) : errResult.error;
      failures.push(message);
    }

    if (i < total - 1 && delayMs > 0) {
      if (isCancelled?.()) {
        cancelled = true;
        break;
      }
      await interruptibleWait(delayMs, isCancelled);
      if (isCancelled?.()) {
        cancelled = true;
        break;
      }
    }
  }

  return {
    total,
    processed,
    succeeded,
    failures,
    cancelled,
  };
}

async function interruptibleWait(totalMs, isCancelled) {
  const stepMs = 50;
  let elapsed = 0;
  while (elapsed < totalMs) {
    if (isCancelled?.()) return;
    const slice = Math.min(stepMs, totalMs - elapsed);
    await new Promise((resolve) => globalThis.setTimeout(resolve, slice));
    elapsed += slice;
  }
}
