/** Small deterministic 2D (XZ-plane) geometry helpers. */

export interface P2 {
  x: number;
  z: number;
}

export const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));
export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
export const damp = (a: number, b: number, rate: number, dt: number): number =>
  lerp(a, b, 1 - Math.exp(-rate * dt));

export function dist2D(a: P2, b: P2): number {
  return Math.hypot(a.x - b.x, a.z - b.z);
}

/** Wrap angle to [-PI, PI]. */
export function wrapAngle(a: number): number {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

/** Yaw convention: forward = (sin(yaw), cos(yaw)) — matches Object3D.rotation.y with models facing +Z. */
export function yawTo(from: P2, to: P2): number {
  return Math.atan2(to.x - from.x, to.z - from.z);
}

export function dampAngle(a: number, target: number, rate: number, dt: number): number {
  return a + wrapAngle(target - a) * (1 - Math.exp(-rate * dt));
}

export function turnToward(a: number, target: number, maxStep: number): number {
  const d = wrapAngle(target - a);
  return a + clamp(d, -maxStep, maxStep);
}

/** Is `t` inside a sector (cone on the ground) from `o` facing `yaw`? */
export function inSector(o: P2, yaw: number, range: number, halfAngle: number, t: P2): boolean {
  const dx = t.x - o.x;
  const dz = t.z - o.z;
  const d = Math.hypot(dx, dz);
  if (d > range) return false;
  if (d < 1e-4) return true;
  return Math.abs(wrapAngle(Math.atan2(dx, dz) - yaw)) <= halfAngle;
}

export function segmentIntersectsCircle(a: P2, b: P2, c: P2, r: number): boolean {
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const len2 = dx * dx + dz * dz;
  let t = len2 > 0 ? ((c.x - a.x) * dx + (c.z - a.z) * dz) / len2 : 0;
  t = clamp(t, 0, 1);
  const px = a.x + dx * t - c.x;
  const pz = a.z + dz * t - c.z;
  return px * px + pz * pz < r * r;
}

/** Push point `p` (radius pr) out of circle c (radius cr). Mutates p. */
export function pushOutOfCircle(p: P2, pr: number, c: P2, cr: number): boolean {
  const dx = p.x - c.x;
  const dz = p.z - c.z;
  const d = Math.hypot(dx, dz);
  const min = pr + cr;
  if (d >= min) return false;
  if (d < 1e-5) {
    p.x = c.x + min;
    return true;
  }
  p.x = c.x + (dx / d) * min;
  p.z = c.z + (dz / d) * min;
  return true;
}
