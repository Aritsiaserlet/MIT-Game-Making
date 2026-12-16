import type { Cabbage } from '../entities/cabbage';
import { dist2D, segmentIntersectsCircle, type P2 } from './collision';

/**
 * True if an intact cabbage blocks the line from `from` (viewer) to `to` (target).
 * With `tightRange`, only cabbages the target is pressed up against count —
 * this models an elevated viewer (the farmer) who can see over distant cabbages.
 */
export function lineBlocked(from: P2, to: P2, cabbages: readonly Cabbage[], tightRange?: number): boolean {
  for (const c of cabbages) {
    const r = c.radius;
    if (r <= 0) continue;
    if (dist2D(from, c.pos) < r) continue; // viewer standing in/over it
    if (tightRange !== undefined && dist2D(to, c.pos) - r > tightRange) continue;
    if (segmentIntersectsCircle(from, to, c.pos, r * 0.92)) return true;
  }
  return false;
}
