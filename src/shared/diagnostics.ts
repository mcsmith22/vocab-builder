export const COLD_READY_MARK = 'vocab-builder:cold-ready';

const listeners = new Set<() => void>();

export function getColdReadyMark(): number | null {
  if (typeof performance === 'undefined' || typeof performance.getEntriesByName !== 'function') {
    return null;
  }

  const entries = performance.getEntriesByName(COLD_READY_MARK, 'mark');
  const firstEntry = entries[0];
  return firstEntry ? firstEntry.startTime : null;
}

export function subscribeColdReadyMark(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function recordColdReadyMark(): number | null {
  if (typeof performance === 'undefined' || typeof performance.now !== 'function') {
    return null;
  }

  const existing = getColdReadyMark();
  if (existing !== null) {
    return existing;
  }

  const now = performance.now();
  let recorded = now;

  if (typeof performance.mark === 'function') {
    try {
      performance.mark(COLD_READY_MARK, { startTime: now });
      recorded = getColdReadyMark() ?? now;
    } catch {
      performance.mark(COLD_READY_MARK);
      recorded = getColdReadyMark() ?? now;
    }
  }

  for (const listener of listeners) {
    listener();
  }

  return recorded;
}
