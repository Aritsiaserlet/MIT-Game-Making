import * as THREE from 'three';

/**
 * Procedural low-poly model factory.
 *
 * Every function returns a plain THREE.Group (plus named handles for animation).
 * To swap in real `.glb` art later, keep the same return shapes and replace a
 * function body with a GLTFLoader clone — gameplay code only depends on the
 * handles (e.g. `wingL`, `nozzle`), not on how the meshes are built.
 * All models face +Z and stand on y = 0.
 */

// ---------------------------------------------------------------------------
// Shared caches (geometries/materials are reused across instances and restarts)
// ---------------------------------------------------------------------------
const matCache = new Map<string, THREE.MeshStandardMaterial>();

export function mat(color: number, opts: { rough?: number; emissive?: number; side?: THREE.Side } = {}): THREE.MeshStandardMaterial {
  const key = `${color}|${opts.rough ?? 0.85}|${opts.emissive ?? 0}|${opts.side ?? 0}`;
  let m = matCache.get(key);
  if (!m) {
    m = new THREE.MeshStandardMaterial({
      color,
      roughness: opts.rough ?? 0.85,
      metalness: 0,
      flatShading: true,
      emissive: opts.emissive ?? 0x000000,
      side: opts.side ?? THREE.FrontSide,
    });
    matCache.set(key, m);
  }
  return m;
}

/** A fresh (uncached) material, for meshes that need per-instance tinting/flashing. */
function ownMat(color: number): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ color, roughness: 0.8, metalness: 0, flatShading: true });
}

const geoCache = new Map<string, THREE.BufferGeometry>();
function cached<T extends THREE.BufferGeometry>(key: string, make: () => T): T {
  let g = geoCache.get(key);
  if (!g) {
    g = make();
    geoCache.set(key, g);
  }
  return g as T;
}

const ico = (r: number, d = 0) => cached(`ico${r}|${d}`, () => new THREE.IcosahedronGeometry(r, d));
const box = (w: number, h: number, dp: number) => cached(`box${w}|${h}|${dp}`, () => new THREE.BoxGeometry(w, h, dp));
const cyl = (rt: number, rb: number, h: number, s = 6) =>
  cached(`cyl${rt}|${rb}|${h}|${s}`, () => new THREE.CylinderGeometry(rt, rb, h, s));
const cone = (r: number, h: number, s = 5) => cached(`cone${r}|${h}|${s}`, () => new THREE.ConeGeometry(r, h, s));

function mesh(geo: THREE.BufferGeometry, material: THREE.Material, x = 0, y = 0, z = 0): THREE.Mesh {
  const m = new THREE.Mesh(geo, material);
  m.position.set(x, y, z);
  return m;
}

export function enableShadows(obj: THREE.Object3D, cast = true, receive = false): void {
  obj.traverse((o) => {
    if ((o as THREE.Mesh).isMesh) {
      o.castShadow = cast;
      o.receiveShadow = receive;
    }
  });
}

// Palette -------------------------------------------------------------------
export const PALETTE = {
  grass: 0x8cc63f,
  grassDark: 0x6fa83a,
  dirt: 0x9a6a3f,
  dirtDark: 0x7d5232,
  path: 0xc9a46a,
  cabbageOuter: 0x5fa83a,
  cabbageInner: 0xa8dc6a,
  cabbageCore: 0xd4f09a,
  wood: 0xa0703f,
  woodDark: 0x7a5230,
  cream: 0xfff4dc,
  white: 0xfafafa,
  red: 0xe0473a,
  orange: 0xf29a2e,
  yellow: 0xf6d04d,
  straw: 0xe8c66a,
  denim: 0x4a74b8,
  skin: 0xf2c29b,
  black: 0x222222,
  catGreen: 0x7fd34e,
  catLight: 0xb6ec74,
  pink: 0xf59ab0,
};

// ---------------------------------------------------------------------------
// Caterpillar
// ---------------------------------------------------------------------------
export interface CaterpillarModel {
  root: THREE.Group;
  /** Index 0 is the head; following entries are body segments going backwards. */
  segments: THREE.Object3D[];
  antennae: THREE.Object3D[];
  /** Own materials so the caterpillar can flash on hit. */
  materials: THREE.MeshStandardMaterial[];
}

export function createCaterpillar(): CaterpillarModel {
  const root = new THREE.Group();
  const bodyA = ownMat(PALETTE.catGreen);
  const bodyB = ownMat(PALETTE.catLight);
  const headMat = ownMat(0x8fe05a);
  const feetMat = ownMat(0x4f9a33);
  const segments: THREE.Object3D[] = [];

  // Head
  const head = new THREE.Group();
  head.add(mesh(ico(0.22, 1), headMat));
  const eyeW = mat(PALETTE.white, { rough: 0.4 });
  const eyeB = mat(PALETTE.black, { rough: 0.3 });
  for (const s of [-1, 1]) {
    head.add(mesh(ico(0.07, 1), eyeW, 0.09 * s, 0.06, 0.17));
    head.add(mesh(ico(0.038, 0), eyeB, 0.1 * s, 0.065, 0.225));
    head.add(mesh(ico(0.035, 0), mat(PALETTE.pink), 0.15 * s, -0.04, 0.14));
  }
  const antennae: THREE.Object3D[] = [];
  for (const s of [-1, 1]) {
    const a = new THREE.Group();
    a.position.set(0.08 * s, 0.17, 0.05);
    const stalk = mesh(cyl(0.012, 0.016, 0.22, 4), mat(0x3c6b2a), 0, 0.11, 0);
    a.add(stalk);
    a.add(mesh(ico(0.035, 0), mat(PALETTE.yellow), 0, 0.23, 0));
    a.rotation.z = -0.35 * s;
    a.rotation.x = -0.25;
    head.add(a);
    antennae.push(a);
  }
  head.position.set(0, 0.24, 0);
  root.add(head);
  segments.push(head);

  const count = 6;
  for (let i = 0; i < count; i++) {
    const r = 0.18 - i * 0.012;
    const seg = new THREE.Group();
    seg.add(mesh(ico(r, 1), i % 2 === 0 ? bodyA : bodyB));
    seg.add(mesh(ico(0.035, 0), feetMat, 0.09, -r + 0.02, 0));
    seg.add(mesh(ico(0.035, 0), feetMat, -0.09, -r + 0.02, 0));
    // tiny back spots
    if (i % 2 === 1) seg.add(mesh(ico(0.03, 0), mat(PALETTE.yellow), 0, r * 0.9, 0));
    seg.position.set(0, r, -0.2 - i * 0.19);
    root.add(seg);
    segments.push(seg);
  }
  enableShadows(root);
  return { root, segments, antennae, materials: [bodyA, bodyB, headMat, feetMat] };
}

// ---------------------------------------------------------------------------
// Cabbage
// ---------------------------------------------------------------------------
export interface CabbageModel {
  root: THREE.Group;
  /** Scaled down as the cabbage is eaten. */
  body: THREE.Group;
  stump: THREE.Group;
}

export function createCabbage(seed: number): CabbageModel {
  const root = new THREE.Group();
  const body = new THREE.Group();
  const core = mesh(ico(0.42, 1), mat(PALETTE.cabbageInner), 0, 0.42, 0);
  core.scale.set(1, 0.88, 1);
  body.add(core);
  body.add(mesh(ico(0.25, 0), mat(PALETTE.cabbageCore), 0, 0.74, 0));
  const leaves = 7;
  for (let i = 0; i < leaves; i++) {
    const a = (i / leaves) * Math.PI * 2 + seed;
    const leaf = mesh(ico(0.36, 0), mat(i % 2 ? PALETTE.cabbageOuter : 0x6cb845));
    leaf.scale.set(1, 0.45, 0.75);
    leaf.position.set(Math.sin(a) * 0.38, 0.26, Math.cos(a) * 0.38);
    leaf.rotation.y = a;
    leaf.rotation.x = 0.5;
    body.add(leaf);
  }
  root.add(body);

  const stump = new THREE.Group();
  stump.add(mesh(cyl(0.12, 0.16, 0.12, 6), mat(PALETTE.cabbageCore), 0, 0.06, 0));
  const crumb = mat(PALETTE.dirtDark);
  for (let i = 0; i < 4; i++) {
    const a = i * 1.7 + seed;
    stump.add(mesh(ico(0.06, 0), crumb, Math.sin(a) * 0.3, 0.02, Math.cos(a) * 0.3));
  }
  stump.visible = false;
  root.add(stump);
  enableShadows(root);
  return { root, body, stump };
}

// ---------------------------------------------------------------------------
// Chicken
// ---------------------------------------------------------------------------
export interface ChickenModel {
  root: THREE.Group;
  bodyPivot: THREE.Group;
  head: THREE.Group;
  wingL: THREE.Group;
  wingR: THREE.Group;
  legL: THREE.Group;
  legR: THREE.Group;
  /** Where a grabbed caterpillar is held. */
  beak: THREE.Object3D;
  /** Mind-control glow (hidden once cured). */
  aura: THREE.Group;
  /** Per-instance eye material (glows red while mind-controlled). */
  eyeMat: THREE.MeshStandardMaterial;
}

export function createChicken(): ChickenModel {
  const root = new THREE.Group();
  const bodyPivot = new THREE.Group();
  root.add(bodyPivot);
  const white = mat(PALETTE.white);
  const red = mat(PALETTE.red);
  const orange = mat(PALETTE.orange);

  const body = mesh(ico(0.48, 1), white, 0, 0.78, 0);
  body.scale.set(0.95, 0.85, 1.15);
  bodyPivot.add(body);
  const tail = mesh(cone(0.25, 0.5, 5), white, 0, 1.05, -0.5);
  tail.rotation.x = -0.9;
  bodyPivot.add(tail);

  const mkWing = (s: number) => {
    const w = new THREE.Group();
    w.position.set(0.44 * s, 0.85, -0.02);
    const m = mesh(ico(0.3, 0), mat(0xeeeeee), 0.05 * s, -0.08, -0.05);
    m.scale.set(0.35, 0.75, 1.1);
    w.add(m);
    bodyPivot.add(w);
    return w;
  };
  const wingL = mkWing(1);
  const wingR = mkWing(-1);

  const head = new THREE.Group();
  head.position.set(0, 1.22, 0.4);
  head.add(mesh(ico(0.24, 1), white));
  for (let i = 0; i < 3; i++) head.add(mesh(cone(0.07, 0.16, 4), red, 0, 0.24, 0.08 - i * 0.09));
  const beak = mesh(cone(0.08, 0.2, 4), orange, 0, -0.02, 0.29);
  beak.rotation.x = Math.PI / 2;
  head.add(beak);
  const wattle = mesh(ico(0.06, 0), red, 0, -0.14, 0.2);
  wattle.scale.set(0.8, 1.4, 0.8);
  head.add(wattle);
  const eyeMat = ownMat(PALETTE.black);
  for (const s of [-1, 1]) {
    head.add(mesh(ico(0.045, 0), eyeMat, 0.15 * s, 0.06, 0.16));
  }
  const beakHold = new THREE.Object3D();
  beakHold.position.set(0, -0.1, 0.42);
  head.add(beakHold);
  bodyPivot.add(head);

  const mkLeg = (s: number) => {
    const l = new THREE.Group();
    l.position.set(0.17 * s, 0.42, 0);
    l.add(mesh(cyl(0.035, 0.035, 0.42, 4), orange, 0, -0.21, 0));
    const foot = mesh(box(0.16, 0.04, 0.22), orange, 0, -0.42, 0.05);
    l.add(foot);
    root.add(l);
    return l;
  };
  const legL = mkLeg(1);
  const legR = mkLeg(-1);

  enableShadows(root);

  // Mind-control aura: translucent purple shell + spinning ground ring (no shadows).
  const aura = new THREE.Group();
  const glow = new THREE.MeshBasicMaterial({
    color: 0xb04cff,
    transparent: true,
    opacity: 0.22,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const shell = mesh(ico(0.75, 1), glow, 0, 0.85, 0);
  shell.scale.set(1, 1.05, 1.15);
  aura.add(shell);
  const ringMat = new THREE.MeshBasicMaterial({
    color: 0xff3df0,
    transparent: true,
    opacity: 0.55,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const ring = new THREE.Mesh(cached('auraRing', () => new THREE.RingGeometry(0.62, 0.78, 6)), ringMat);
  ring.rotation.x = -Math.PI / 2;
  ring.position.y = 0.06;
  aura.add(ring);
  root.add(aura);
  return { root, bodyPivot, head, wingL, wingR, legL, legR, beak: beakHold, aura, eyeMat };
}

// ---------------------------------------------------------------------------
// Farmer
// ---------------------------------------------------------------------------
export interface FarmerModel {
  root: THREE.Group;
  torso: THREE.Group;
  head: THREE.Group;
  legL: THREE.Group;
  legR: THREE.Group;
  armL: THREE.Group;
  armR: THREE.Group;
  /** Spray origin at the tip of the sprayer wand. */
  nozzle: THREE.Object3D;
  /** Glowing red AI visor (Boss Mode only). */
  visor: THREE.Mesh;
}

export function createFarmer(): FarmerModel {
  const root = new THREE.Group();
  const denim = mat(PALETTE.denim);
  const shirt = mat(0xd8573f);
  const skin = mat(PALETTE.skin);
  const boot = mat(0x5a3a22);

  const mkLeg = (s: number) => {
    const l = new THREE.Group();
    l.position.set(0.22 * s, 1.25, 0);
    l.add(mesh(box(0.3, 1.0, 0.32), denim, 0, -0.5, 0));
    l.add(mesh(box(0.34, 0.25, 0.48), boot, 0, -1.12, 0.06));
    root.add(l);
    return l;
  };
  const legL = mkLeg(1);
  const legR = mkLeg(-1);

  const torso = new THREE.Group();
  torso.position.set(0, 1.25, 0);
  root.add(torso);
  torso.add(mesh(box(0.85, 0.95, 0.5), shirt, 0, 0.5, 0));
  torso.add(mesh(box(0.7, 0.6, 0.52), denim, 0, 0.3, 0.01)); // overall bib
  for (const s of [-1, 1]) torso.add(mesh(box(0.1, 0.5, 0.54), denim, 0.25 * s, 0.75, 0));
  // Sprayer tank on the back
  const tank = mesh(cyl(0.26, 0.26, 0.8, 7), mat(0xe8d24a), 0, 0.55, -0.45);
  torso.add(tank);
  torso.add(mesh(cyl(0.12, 0.12, 0.1, 6), mat(0x444444), 0, 1.0, -0.45));

  const head = new THREE.Group();
  head.position.set(0, 1.3, 0);
  torso.add(head);
  head.add(mesh(box(0.5, 0.5, 0.48), skin, 0, 0, 0));
  head.add(mesh(box(0.52, 0.18, 0.5), mat(0x8a5a35), 0, -0.2, 0.02)); // beard
  head.add(mesh(ico(0.07, 0), mat(0xe9a57e), 0, 0.0, 0.27)); // nose
  for (const s of [-1, 1]) head.add(mesh(box(0.07, 0.07, 0.04), mat(PALETTE.black), 0.12 * s, 0.08, 0.25));
  head.add(mesh(cyl(0.62, 0.62, 0.06, 10), mat(PALETTE.straw), 0, 0.27, 0));
  head.add(mesh(cyl(0.3, 0.34, 0.3, 8), mat(PALETTE.straw), 0, 0.42, 0));
  head.add(mesh(cyl(0.345, 0.345, 0.08, 8), mat(PALETTE.red), 0, 0.32, 0));
  const visor = mesh(
    box(0.56, 0.12, 0.1),
    new THREE.MeshStandardMaterial({ color: 0xff2020, emissive: 0xff1010, emissiveIntensity: 2.2, flatShading: true }),
    0,
    0.08,
    0.26,
  );
  visor.visible = false;
  head.add(visor);

  const mkArm = (s: number) => {
    const a = new THREE.Group();
    a.position.set(0.55 * s, 0.9, 0);
    a.add(mesh(box(0.22, 0.75, 0.24), shirt, 0, -0.35, 0));
    a.add(mesh(box(0.2, 0.18, 0.2), skin, 0, -0.8, 0));
    torso.add(a);
    return a;
  };
  const armL = mkArm(1);
  const armR = mkArm(-1);
  armR.rotation.x = -1.1; // holding wand forward

  const wand = new THREE.Group();
  wand.position.set(0, -0.82, 0);
  wand.add(mesh(cyl(0.035, 0.035, 0.9, 4), mat(0x555555), 0, -0.1, 0.35));
  wand.children[0].rotation.x = Math.PI / 2 - 0.25;
  wand.add(mesh(cone(0.07, 0.14, 5), mat(0x333333), 0, -0.02, 0.82));
  wand.children[1].rotation.x = Math.PI / 2;
  const nozzle = new THREE.Object3D();
  nozzle.position.set(0, -0.02, 0.92);
  wand.add(nozzle);
  armR.add(wand);

  enableShadows(root);
  return { root, torso, head, legL, legR, armL, armR, nozzle, visor };
}

// ---------------------------------------------------------------------------
// Egg, chrysalis, butterfly
// ---------------------------------------------------------------------------
export function createEgg(): THREE.Group {
  const g = new THREE.Group();
  const shell = mesh(ico(0.3, 1), mat(PALETTE.cream), 0, 0.36, 0);
  shell.scale.set(1, 1.3, 1);
  g.add(shell);
  const spot = mat(0x9fd47a);
  for (let i = 0; i < 6; i++) {
    const a = i * 1.1;
    const y = 0.2 + (i % 3) * 0.17;
    g.add(mesh(ico(0.06, 0), spot, Math.sin(a) * 0.27, y, Math.cos(a) * 0.27));
  }
  enableShadows(g);
  return g;
}

export function createChrysalis(): THREE.Group {
  const g = new THREE.Group();
  const c = mesh(ico(0.28, 1), mat(0x9ccf5a, { emissive: 0x223300 }), 0, 0.45, 0);
  c.scale.set(0.8, 1.6, 0.8);
  g.add(c);
  g.add(mesh(ico(0.06, 0), mat(PALETTE.yellow, { emissive: 0x554400 }), 0, 0.75, 0.18));
  enableShadows(g);
  return g;
}

export interface ButterflyModel {
  root: THREE.Group;
  wingL: THREE.Group;
  wingR: THREE.Group;
}

function wingGeometry(): THREE.BufferGeometry {
  return cached('wingGeo', () => {
    const s = new THREE.Shape();
    s.moveTo(0, 0);
    s.lineTo(0.55, 0.45);
    s.lineTo(0.75, 0.15);
    s.lineTo(0.5, -0.05);
    s.lineTo(0.6, -0.35);
    s.lineTo(0.3, -0.45);
    s.lineTo(0, -0.1);
    const g = new THREE.ShapeGeometry(s);
    g.rotateX(-Math.PI / 2); // lie flat in XZ, pointing +X
    return g;
  });
}

export function createButterfly(): ButterflyModel {
  const root = new THREE.Group();
  const body = mesh(cyl(0.04, 0.05, 0.55, 5), mat(0x3a2b4a), 0, 0, 0);
  body.rotation.x = Math.PI / 2;
  root.add(body);
  root.add(mesh(ico(0.07, 0), mat(0x3a2b4a), 0, 0, 0.3));
  const wingMat = mat(0xf7a440, { side: THREE.DoubleSide, emissive: 0x3a1800 });
  const spotMat = mat(0xffe680, { side: THREE.DoubleSide, emissive: 0x332200 });
  const mkWing = (s: number) => {
    const w = new THREE.Group();
    const m = new THREE.Mesh(wingGeometry(), wingMat);
    m.scale.set(s, 1, 1);
    w.add(m);
    const spot = new THREE.Mesh(wingGeometry(), spotMat);
    spot.scale.set(0.45 * s, 1, 0.45);
    spot.position.set(0.25 * s, 0.01, 0.05);
    w.add(spot);
    root.add(w);
    return w;
  };
  const wingL = mkWing(1);
  const wingR = mkWing(-1);
  for (const s of [-1, 1]) {
    const a = mesh(cyl(0.008, 0.008, 0.3, 3), mat(0x3a2b4a), 0.06 * s, 0.1, 0.42);
    a.rotation.x = 1.0;
    root.add(a);
  }
  enableShadows(root);
  return { root, wingL, wingR };
}

// ---------------------------------------------------------------------------
// Phase 2 weapon: purifying wand
// ---------------------------------------------------------------------------
export interface WandModel {
  root: THREE.Group;
  /** Glowing crystal at the tip (pulsed by gameplay). */
  gem: THREE.Mesh;
  gemMat: THREE.MeshStandardMaterial;
}

export function createWand(): WandModel {
  const root = new THREE.Group();
  const stick = mesh(cyl(0.025, 0.035, 0.5, 5), mat(0x8a5a35), 0, 0.25, 0);
  root.add(stick);
  root.add(mesh(cyl(0.05, 0.05, 0.05, 6), mat(PALETTE.yellow, { emissive: 0x554400 }), 0, 0.5, 0));
  const gemMat = new THREE.MeshStandardMaterial({ color: 0x9ff7ff, emissive: 0x40e0ff, emissiveIntensity: 1.6, flatShading: true });
  const gem = mesh(cached('wandGem', () => new THREE.OctahedronGeometry(0.11, 0)), gemMat, 0, 0.64, 0);
  root.add(gem);
  return { root, gem, gemMat };
}

// ---------------------------------------------------------------------------
// Phase 3: human scientist (lab coat)
// ---------------------------------------------------------------------------
export interface HumanModel {
  root: THREE.Group;
  torso: THREE.Group;
  head: THREE.Group;
  legL: THREE.Group;
  legR: THREE.Group;
  armL: THREE.Group;
  armR: THREE.Group;
}

export function createHuman(): HumanModel {
  const root = new THREE.Group();
  const coat = mat(0xf4f6fa);
  const pants = mat(0x3b4456);
  const shoe = mat(0x2a2a2a);
  const skin = mat(0xe8b48c);
  const hair = mat(0x4a2f1f);

  const mkLeg = (s: number) => {
    const l = new THREE.Group();
    l.position.set(0.15 * s, 0.85, 0);
    l.add(mesh(box(0.22, 0.72, 0.24), pants, 0, -0.38, 0));
    l.add(mesh(box(0.24, 0.14, 0.34), shoe, 0, -0.8, 0.05));
    root.add(l);
    return l;
  };
  const legL = mkLeg(1);
  const legR = mkLeg(-1);

  const torso = new THREE.Group();
  torso.position.set(0, 0.85, 0);
  root.add(torso);
  torso.add(mesh(box(0.6, 0.72, 0.36), coat, 0, 0.36, 0));
  // coat tails + shirt/tie
  torso.add(mesh(box(0.62, 0.3, 0.38), coat, 0, -0.08, 0));
  torso.add(mesh(box(0.2, 0.5, 0.02), mat(0x7fc8f0), 0, 0.42, 0.185));
  torso.add(mesh(box(0.07, 0.36, 0.02), mat(PALETTE.red), 0, 0.42, 0.2));
  // pocket + pen
  torso.add(mesh(box(0.14, 0.1, 0.02), mat(0xdfe3ea), 0.17, 0.5, 0.185));
  torso.add(mesh(box(0.025, 0.12, 0.025), mat(0x3a6fd8), 0.15, 0.58, 0.195));

  const head = new THREE.Group();
  head.position.set(0, 0.98, 0);
  torso.add(head);
  head.add(mesh(box(0.38, 0.4, 0.36), skin, 0, 0, 0));
  head.add(mesh(box(0.42, 0.14, 0.4), hair, 0, 0.22, -0.01));
  head.add(mesh(box(0.42, 0.26, 0.1), hair, 0, 0.08, -0.17));
  // glasses
  const lens = mat(0x222222, { rough: 0.3 });
  for (const s of [-1, 1]) {
    head.add(mesh(box(0.12, 0.09, 0.02), mat(0xbfefff, { rough: 0.1, emissive: 0x113344 }), 0.09 * s, 0.04, 0.19));
    head.add(mesh(box(0.04, 0.04, 0.02), lens, 0.09 * s, 0.04, 0.2));
  }
  head.add(mesh(box(0.08, 0.02, 0.02), lens, 0, 0.06, 0.19));

  const mkArm = (s: number) => {
    const a = new THREE.Group();
    a.position.set(0.4 * s, 0.66, 0);
    a.add(mesh(box(0.17, 0.6, 0.19), coat, 0, -0.28, 0));
    a.add(mesh(box(0.17, 0.16, 0.17), skin, 0, -0.64, 0)); // fist
    torso.add(a);
    return a;
  };
  const armL = mkArm(1);
  const armR = mkArm(-1);
  enableShadows(root);
  return { root, torso, head, legL, legR, armL, armR };
}

// ---------------------------------------------------------------------------
// Scenery
// ---------------------------------------------------------------------------
export function createFenceSegment(length: number): THREE.Group {
  const g = new THREE.Group();
  const wood = mat(PALETTE.wood);
  const dark = mat(PALETTE.woodDark);
  const posts = Math.max(2, Math.round(length / 2) + 1);
  for (let i = 0; i < posts; i++) {
    const x = -length / 2 + (i / (posts - 1)) * length;
    g.add(mesh(box(0.18, 1.1, 0.18), dark, x, 0.55, 0));
    g.add(mesh(cone(0.13, 0.15, 4), dark, x, 1.17, 0));
  }
  g.add(mesh(box(length, 0.12, 0.08), wood, 0, 0.75, 0.06));
  g.add(mesh(box(length, 0.12, 0.08), wood, 0, 0.4, 0.06));
  enableShadows(g, true, true);
  return g;
}

export function createScarecrow(): THREE.Group {
  const g = new THREE.Group();
  const wood = mat(PALETTE.woodDark);
  g.add(mesh(box(0.14, 2.6, 0.14), wood, 0, 1.3, 0));
  g.add(mesh(box(1.8, 0.12, 0.12), wood, 0, 1.9, 0));
  g.add(mesh(box(0.8, 0.9, 0.4), mat(0x6c8fc7), 0, 1.75, 0)); // shirt
  for (const s of [-1, 1]) g.add(mesh(box(0.55, 0.28, 0.3), mat(0x6c8fc7), 0.6 * s, 1.88, 0));
  for (const s of [-1, 1]) {
    const tuft = mesh(cone(0.1, 0.3, 4), mat(PALETTE.straw), 0.95 * s, 1.88, 0);
    tuft.rotation.z = -s * (Math.PI / 2);
    g.add(tuft);
  }
  g.add(mesh(ico(0.3, 1), mat(0xd9b77e), 0, 2.5, 0)); // burlap head
  g.add(mesh(cyl(0.55, 0.55, 0.05, 8), mat(PALETTE.straw), 0, 2.75, 0));
  g.add(mesh(cone(0.3, 0.45, 8), mat(PALETTE.straw), 0, 2.98, 0));
  for (const s of [-1, 1]) g.add(mesh(box(0.06, 0.06, 0.04), mat(PALETTE.black), 0.1 * s, 2.55, 0.28));
  g.add(mesh(box(0.2, 0.04, 0.04), mat(PALETTE.black), 0, 2.4, 0.29));
  enableShadows(g);
  return g;
}

export interface WindmillModel {
  root: THREE.Group;
  blades: THREE.Group;
}

export function createWindmill(): WindmillModel {
  const root = new THREE.Group();
  root.add(mesh(cyl(1.0, 1.8, 6, 6), mat(0xf3e6cf), 0, 3, 0));
  root.add(mesh(cone(1.35, 1.6, 6), mat(0xc0483a), 0, 6.8, 0));
  root.add(mesh(box(0.8, 1.3, 0.1), mat(PALETTE.woodDark), 0, 0.65, 1.62));
  root.add(mesh(box(0.5, 0.5, 0.1), mat(0x8fd3ff, { rough: 0.3 }), 0, 3.8, 1.25));
  const blades = new THREE.Group();
  blades.position.set(0, 5.6, 1.35);
  blades.add(mesh(cyl(0.25, 0.25, 0.4, 6), mat(PALETTE.woodDark), 0, 0, 0));
  blades.children[0].rotation.x = Math.PI / 2;
  for (let i = 0; i < 4; i++) {
    const arm = new THREE.Group();
    arm.rotation.z = (i * Math.PI) / 2;
    arm.add(mesh(box(0.15, 3.6, 0.08), mat(PALETTE.wood), 0, 1.9, 0.1));
    arm.add(mesh(box(0.8, 2.8, 0.04), mat(0xfff8ea), 0.45, 2.1, 0.12));
    blades.add(arm);
  }
  root.add(blades);
  enableShadows(root);
  return { root, blades };
}

export function createLeafSign(): THREE.Group {
  const g = new THREE.Group();
  g.add(mesh(box(0.16, 1.4, 0.16), mat(PALETTE.woodDark), 0, 0.7, 0));
  const board = mesh(box(1.6, 0.8, 0.1), mat(PALETTE.wood), 0, 1.35, 0.05);
  g.add(board);
  const leaf = mesh(ico(0.28, 0), mat(0x6cbf45), -0.45, 1.36, 0.13);
  leaf.scale.set(1, 0.6, 0.15);
  leaf.rotation.z = 0.5;
  g.add(leaf);
  // "text" planks
  g.add(mesh(box(0.7, 0.07, 0.02), mat(PALETTE.woodDark), 0.25, 1.48, 0.11));
  g.add(mesh(box(0.55, 0.07, 0.02), mat(PALETTE.woodDark), 0.18, 1.33, 0.11));
  g.add(mesh(box(0.65, 0.07, 0.02), mat(PALETTE.woodDark), 0.22, 1.18, 0.11));
  enableShadows(g);
  return g;
}

export function createTree(seed: number): THREE.Group {
  const g = new THREE.Group();
  g.add(mesh(cyl(0.2, 0.3, 1.6, 5), mat(PALETTE.woodDark), 0, 0.8, 0));
  const greens = [0x5fae3e, 0x74c04a, 0x4f9a35];
  const c = greens[seed % greens.length];
  const a = mesh(ico(1.2, 0), mat(c), 0, 2.2, 0);
  a.rotation.y = seed;
  g.add(a);
  g.add(mesh(ico(0.85, 0), mat(c), 0.4, 3.0, 0.2));
  enableShadows(g);
  return g;
}

export function createBarn(): THREE.Group {
  const g = new THREE.Group();
  const red = mat(0xc8453a);
  g.add(mesh(box(5, 3.2, 4), red, 0, 1.6, 0));
  const roof = new THREE.Mesh(
    cached('barnRoof', () => {
      const s = new THREE.Shape();
      s.moveTo(-2.8, 0);
      s.lineTo(0, 1.9);
      s.lineTo(2.8, 0);
      s.lineTo(-2.8, 0);
      return new THREE.ExtrudeGeometry(s, { depth: 4.4, bevelEnabled: false }).translate(0, 0, -2.2);
    }),
    mat(0x6b4a3a),
  );
  roof.position.y = 3.2;
  g.add(roof);
  g.add(mesh(box(2, 2.2, 0.1), mat(PALETTE.white), 0, 1.1, 2.01));
  g.add(mesh(box(1.8, 2.0, 0.12), red, 0, 1.1, 2.02));
  g.add(mesh(box(0.12, 2.6, 0.14), mat(PALETTE.white), 0, 1.1, 2.04)).rotation.z = 0.74;
  g.add(mesh(box(0.12, 2.6, 0.14), mat(PALETTE.white), 0, 1.1, 2.04)).rotation.z = -0.74;
  enableShadows(g, true, true);
  return g;
}

export function createCloud(seed: number): THREE.Group {
  const g = new THREE.Group();
  const m = mat(0xffffff, { rough: 1, emissive: 0x666666 });
  const n = 4 + (seed % 3);
  for (let i = 0; i < n; i++) {
    const r = 1.2 + ((seed * 7 + i * 3) % 5) * 0.25;
    const p = mesh(ico(r, 0), m, i * 1.4 - n * 0.7, ((i * 13) % 3) * 0.3, ((i * 5) % 3) * 0.4);
    p.rotation.set(i, seed, 0);
    g.add(p);
  }
  return g;
}

export function createRock(seed: number): THREE.Mesh {
  const r = mesh(ico(0.35 + (seed % 3) * 0.12, 0), mat(0xa9a39a));
  r.scale.set(1, 0.6, 0.9);
  r.rotation.y = seed;
  r.castShadow = true;
  return r;
}

export function createFlower(seed: number): THREE.Group {
  const g = new THREE.Group();
  g.add(mesh(cyl(0.015, 0.015, 0.35, 3), mat(0x4f9a35), 0, 0.17, 0));
  const colors = [0xffffff, 0xf6d04d, 0xf59ab0, 0xb58cf0];
  g.add(mesh(ico(0.08, 0), mat(colors[seed % colors.length]), 0, 0.36, 0));
  return g;
}

export function createGrassTuft(): THREE.Group {
  const g = new THREE.Group();
  for (let i = 0; i < 3; i++) {
    const b = mesh(cone(0.06, 0.35, 3), mat(PALETTE.grassDark), (i - 1) * 0.07, 0.17, 0);
    b.rotation.z = (i - 1) * 0.3;
    g.add(b);
  }
  return g;
}
