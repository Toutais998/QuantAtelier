// QuantAtelier — shared in-memory Stage 4 paper position store (page lifetime).
// No localStorage: positions live only for the current page session.

const positions = [];
const listeners = new Set();
let positionSeq = 0;

function notifyPaper() {
  const snapshot = getPaperPositions();
  for (const fn of listeners) {
    try {
      fn(snapshot);
    } catch {
      /* listener failures must not break the paper store */
    }
  }
}

/** Return a shallow snapshot array of current paper positions. */
export function getPaperPositions() {
  return positions.slice();
}

/** Sum of open paper position notionals (used as locked margin/capital占用). */
export function getMarginLocked() {
  let total = 0;
  for (const p of positions) {
    total += Number(p?.notional) || 0;
  }
  return total;
}

export function nextPaperPositionId() {
  positionSeq += 1;
  return positionSeq;
}

/** Add a paper position; assigns an id when missing and notifies listeners. */
export function addPaperPosition(pos) {
  if (!pos || typeof pos !== 'object') return null;
  const entry = { ...pos };
  if (entry.id === null || entry.id === undefined || entry.id === '') {
    entry.id = nextPaperPositionId();
  } else {
    const n = Number(entry.id);
    if (Number.isFinite(n) && n > positionSeq) positionSeq = Math.trunc(n);
  }
  positions.push(entry);
  notifyPaper();
  return entry;
}

/** Remove a paper position by id; returns the removed entry or null. */
export function removePaperPosition(id) {
  if (id === null || id === undefined) return null;
  const idx = positions.findIndex((p) => p && (p.id === id || String(p.id) === String(id)));
  if (idx < 0) return null;
  const [removed] = positions.splice(idx, 1);
  notifyPaper();
  return removed;
}

/** Subscribe to add/remove changes; returns an unsubscribe function. */
export function subscribePaper(fn) {
  if (typeof fn !== 'function') return () => {};
  listeners.add(fn);
  return () => listeners.delete(fn);
}
