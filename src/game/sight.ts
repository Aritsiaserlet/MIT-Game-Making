import { dist2D, segmentIntersectsCircle, type P2 } from './collision';
import { CONFIG } from './config';

/** Anything round that can block a line of sight (cabbages, rocks, crates, hay bales…). `radius <= 0` = gone. */
export interface Occluder {
  readonly pos: P2;
  readonly radius: number;
}

/** Static in-field props that block sight in addition to the cabbages (registered once by the Game). */
let staticOccluders: readonly Occluder[] = [];

export function setStaticOccluders(list: readonly Occluder[]): void {
  staticOccluders = list;
}

function blocks(o: Occluder, from: P2, to: P2, tightRange: number | undefined): boolean {
  const r = o.radius;
  if (r <= 0) return false;
  if (dist2D(from, o.pos) < r) return false; // viewer standing in/over it
  if (tightRange !== undefined && dist2D(to, o.pos) - r > tightRange) return false;
  return segmentIntersectsCircle(from, to, o.pos, r * CONFIG.sight.occluderScale);
}

/**
 * Line-of-sight test: true if any intact occluder (cabbage or static prop) crosses the segment
 * from `from` (viewer) to `to` (target).
 * With `tightRange`, only occluders the target is pressed up against count —
 * this models an elevated viewer (the farmer in Phase 2) who can see over distant cabbages.
 */
export function lineBlocked(from: P2, to: P2, occluders: readonly Occluder[], tightRange?: number): boolean {
  for (const o of occluders) if (blocks(o, from, to, tightRange)) return true;
  for (const o of staticOccluders) if (blocks(o, from, to, tightRange)) return true;
  return false;
}
