import * as THREE from 'three';
import { BoneDriver, findNode, hangDownDriver, hingeAxis, instantiate, ownMaterials, posIn, type AnimState, type GlbInstance } from './glbModels';

/**
 * Procedural low-poly model factory.
 *
 * Every function returns a plain THREE.Group (plus named handles for animation).
 * Characters with a `.glb` in `public/models/` (see MODEL_SPECS in `glbModels.ts`) use the
 * Tripo model instead: `createX()` tries `glbX()` first and falls back to `proceduralX()`.
 * Gameplay code only depends on the handles (e.g. `wingL`, `nozzle`): for GLB models these are
 * invisible proxy groups, and `rig.update(dt)` copies their rotations onto the real skeleton
 * (or plays embedded animation clips via an AnimationMixer when the file has any).
 * All models face +Z and stand on y = 0.
 */

/** Per-frame hook for GLB models (bone driving / AnimationMixer). Procedural models have none. */
export interface ModelRig {
  /** Report the gameplay state; plays (cross-fades to) a matching embedded clip if the file has one. */
  setAnim(state: AnimState, speed?: number): void;
  update(dt: number): void;
}

/**
 * Wraps a GLB's procedural bone driving with its embedded clips: while the current state has a clip the
 * AnimationMixer drives the skeleton, otherwise `procedural()` does. `always()` runs every frame either way
 * (wrapper-group bob / squash that must not fight the clip, since clips only touch the inner model).
 */
function makeRig(inst: GlbInstance, procedural: () => void, always?: () => void): ModelRig {
  return {
    setAnim(state, speed = 1) {
      if (!inst.clips) return;
      inst.clips.play(state);
      inst.clips.setSpeed(speed);
    },
    update(dt) {
      always?.();
      if (inst.clips) {
        inst.clips.update(dt);
        if (inst.clips.active) return;
      }
      procedural();
    },
  };
}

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
  dirt: 0x8c5b34,
  dirtDark: 0x6e4528,
  path: 0xc9a46a,
  cabbageOuter: 0x4fa52e,
  cabbageInner: 0x8fd14e,
  cabbageCore: 0xbde873,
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
  /** Inner wrapper for squash / stretch / lean / crouch (root stays free for position, yaw and scripted scale). */
  pose: THREE.Group;
  /** Present for GLB models: call once per frame after setting the handles. */
  rig?: ModelRig;
  /** Index 0 is the head; following entries are body segments going backwards. */
  segments: THREE.Object3D[];
  antennae: THREE.Object3D[];
  /** Own materials so the caterpillar can flash on hit. */
  materials: THREE.MeshStandardMaterial[];
}

export function createCaterpillar(): CaterpillarModel {
  return glbCaterpillar() ?? proceduralCaterpillar();
}

function proceduralCaterpillar(): CaterpillarModel {
  const root = new THREE.Group();
  const pose = new THREE.Group();
  root.add(pose);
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
  pose.add(head);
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
    pose.add(seg);
    segments.push(seg);
  }
  enableShadows(root);
  return { root, pose, segments, antennae, materials: [bodyA, bodyB, headMat, feetMat] };
}

// ---------------------------------------------------------------------------
// Cabbage
// ---------------------------------------------------------------------------
export interface CabbageModel {
  root: THREE.Group;
  /** Present for GLB models: call once per frame after setting the handles. */
  rig?: ModelRig;
  /** Scaled down as the cabbage is eaten. */
  body: THREE.Group;
  stump: THREE.Group;
}

export function createCabbage(seed: number): CabbageModel {
  return glbCabbage(seed) ?? proceduralCabbage(seed);
}

function proceduralCabbage(seed: number): CabbageModel {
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
  /** Present for GLB models: call once per frame after setting the handles. */
  rig?: ModelRig;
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
  return glbChicken() ?? proceduralChicken();
}

function proceduralChicken(): ChickenModel {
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

  const aura = createAura();
  root.add(aura);
  return { root, bodyPivot, head, wingL, wingR, legL, legR, beak: beakHold, aura, eyeMat };
}

/** Mind-control glow: translucent purple shell + spinning ground ring (no shadows). */
function createAura(): THREE.Group {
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
  return aura;
}

// ---------------------------------------------------------------------------
// Farmer
// ---------------------------------------------------------------------------
export interface FarmerModel {
  root: THREE.Group;
  /** Present for GLB models: call once per frame after setting the handles. */
  rig?: ModelRig;
  torso: THREE.Group;
  head: THREE.Group;
  legL: THREE.Group;
  legR: THREE.Group;
  armL: THREE.Group;
  armR: THREE.Group;
  /** GLB only: elbow bend proxies (rotation.x, + = forearm forward/up). */
  elbowL?: THREE.Group;
  elbowR?: THREE.Group;
  /** Spray origin at the tip of the sprayer wand. */
  nozzle: THREE.Object3D;
  /** Glowing red AI visor (Boss Mode only). */
  visor: THREE.Mesh;
}

export function createFarmer(): FarmerModel {
  return glbFarmer() ?? proceduralFarmer();
}

function proceduralFarmer(): FarmerModel {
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
  const visor = createVisor();
  visor.position.set(0, 0.08, 0.26);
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

  const { wand, nozzle } = createSprayWand();
  wand.position.set(0, -0.82, 0);
  armR.add(wand);

  enableShadows(root);
  return { root, torso, head, legL, legR, armL, armR, nozzle, visor };
}

/** Glowing red AI visor (hidden until Boss Mode). */
function createVisor(): THREE.Mesh {
  const visor = mesh(
    box(0.56, 0.12, 0.1),
    new THREE.MeshStandardMaterial({ color: 0xff2020, emissive: 0xff1010, emissiveIntensity: 2.2, flatShading: true }),
  );
  visor.visible = false;
  return visor;
}

/** Pesticide sprayer wand held in the right hand; `nozzle` marks the mist origin. */
function createSprayWand(): { wand: THREE.Group; nozzle: THREE.Object3D } {
  const wand = new THREE.Group();
  wand.add(mesh(cyl(0.035, 0.035, 0.9, 4), mat(0x555555), 0, -0.1, 0.35));
  wand.children[0].rotation.x = Math.PI / 2 - 0.25;
  wand.add(mesh(cone(0.07, 0.14, 5), mat(0x333333), 0, -0.02, 0.82));
  wand.children[1].rotation.x = Math.PI / 2;
  const nozzle = new THREE.Object3D();
  nozzle.position.set(0, -0.02, 0.92);
  wand.add(nozzle);
  return { wand, nozzle };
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
  /** Present for GLB models: call once per frame after setting the handles. */
  rig?: ModelRig;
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
  return glbButterfly() ?? proceduralButterfly();
}

function proceduralButterfly(): ButterflyModel {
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
// Phase 2 weapon: hand + spiked baseball bat (`butterfly bat.glb`)
// ---------------------------------------------------------------------------
/**
 * ▶ BAT PIVOT TUNING — where the wrist (pivot) and the barrel tip sit inside the GLB, as fractions
 * of its bounding box (x: 0 = min .. 1 = max, y: 0 = bottom .. 1 = top, z is always centred).
 * Measured from `butterfly bat.glb`: skin-coloured hand/wrist at the bottom, grey spiked barrel at the
 * top, leaning ~25° toward +X. The bat is re-centred so the wrist is the origin and the
 * wrist→tip line points straight along +Y (length 1). Change these if you swap the model.
 */
const BAT_GRIP = { x: 0.29, y: 0.02 };
const BAT_TIP = { x: 0.8, y: 0.88 };
/** ▶ Extra spin (radians) around the bat's own axis, e.g. to turn the knuckles toward the camera. */
const BAT_ROLL = 0;

export interface BatModel {
  /** Pivot at the wrist. Bat points along local +Y (rotation.x = +π/2 points it forward, +Z). */
  root: THREE.Group;
}

export function createBatWeapon(): BatModel {
  const root = new THREE.Group();
  root.name = 'batPivot';
  root.rotation.order = 'YXZ'; // pitch (swing) first, then yaw toward the centre line
  const roll = new THREE.Group();
  roll.rotation.y = BAT_ROLL;
  root.add(roll);
  roll.add(glbBat() ?? proceduralBat());
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    m.castShadow = true;
    m.receiveShadow = true;
    m.frustumCulled = false; // it pops in at scale 0 -> bounds would cull it on the first frames
  });
  return { root };
}

/** The GLB re-centred on the wrist and straightened along +Y, normalized to length 1. */
function glbBat(): THREE.Object3D | null {
  const inst = instantiate('bat');
  if (!inst) return null;
  const b = inst.box;
  const w = b.max.x - b.min.x;
  const h = b.max.y - b.min.y;
  const cz = (b.min.z + b.max.z) / 2;
  const grip = new THREE.Vector3(b.min.x + w * BAT_GRIP.x, b.min.y + h * BAT_GRIP.y, cz);
  const tip = new THREE.Vector3(b.min.x + w * BAT_TIP.x, b.min.y + h * BAT_TIP.y, cz);
  const axis = tip.clone().sub(grip);
  const len = axis.length() || 1;
  // offset (wrist -> origin) -> tilt (lean -> +Y) -> scale (length -> 1)
  inst.root.position.copy(grip).negate();
  const tilt = new THREE.Group();
  tilt.quaternion.setFromUnitVectors(axis.normalize(), new THREE.Vector3(0, 1, 0));
  tilt.add(inst.root);
  const norm = new THREE.Group();
  norm.scale.setScalar(1 / len);
  norm.add(tilt);
  return norm;
}

/** Fallback if the GLB is missing: chunky fist + wooden bat with nail spikes (length 1 along +Y). */
function proceduralBat(): THREE.Group {
  const g = new THREE.Group();
  const skin = mat(0xe8b48c);
  g.add(mesh(ico(0.09, 0), skin, 0, 0.1, 0));
  g.add(mesh(cyl(0.03, 0.025, 0.4, 6), mat(0x8a5a35), 0, 0.3, 0));
  g.add(mesh(cyl(0.085, 0.04, 0.5, 7), mat(0xa8743f), 0, 0.72, 0));
  const spike = mat(0x9aa0a8, { rough: 0.4 });
  for (let i = 0; i < 10; i++) {
    const a = i * 2.4;
    const y = 0.6 + (i % 5) * 0.08;
    const s = mesh(cone(0.02, 0.09, 4), spike, Math.cos(a) * 0.08, y, Math.sin(a) * 0.08);
    s.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(Math.cos(a), 0, Math.sin(a)));
    g.add(s);
  }
  return g;
}

// ---------------------------------------------------------------------------
// Phase 3: human scientist (lab coat)
// ---------------------------------------------------------------------------
export interface HumanModel {
  root: THREE.Group;
  /** Present for GLB models: call once per frame after setting the handles. */
  rig?: ModelRig;
  torso: THREE.Group;
  head: THREE.Group;
  legL: THREE.Group;
  legR: THREE.Group;
  armL: THREE.Group;
  armR: THREE.Group;
  /** GLB only: elbow bend proxies (rotation.x, + = forearm forward/up). */
  elbowL?: THREE.Group;
  elbowR?: THREE.Group;
}

export function createHuman(): HumanModel {
  return glbHuman() ?? proceduralHuman();
}

function proceduralHuman(): HumanModel {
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

/**
 * Farm scarecrow (faces +Z, base on y = 0): `public/models/scare.glb` (MODEL_SPECS.scarecrow),
 * falling back to the code-built one if the file is missing.
 * Returns the outer group (placed by the farm); `sway` is the inner group the wind gently rocks.
 */
export function createScarecrow(): { root: THREE.Group; sway: THREE.Group } {
  const root = new THREE.Group();
  root.name = 'scarecrow';
  const sway = new THREE.Group();
  root.add(sway);
  const inst = instantiate('scarecrow');
  if (inst) {
    inst.root.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) {
        o.castShadow = true;
        o.receiveShadow = true;
      }
    });
    sway.add(inst.root);
  } else sway.add(proceduralScarecrow());
  return { root, sway };
}

/** Old code-built scarecrow: straw hat, red shirt, arms spread on a crossbar (faces +Z). */
function proceduralScarecrow(): THREE.Group {
  const g = new THREE.Group();
  const wood = mat(PALETTE.woodDark);
  const shirt = mat(0xd9443a);
  const shirtDark = mat(0xa83229);
  const straw = mat(PALETTE.straw);
  const strawDark = mat(0xc9a24e);
  g.add(mesh(box(0.14, 2.7, 0.14), wood, 0, 1.35, 0));
  g.add(mesh(box(2.0, 0.12, 0.12), wood, 0, 1.95, 0));
  // overalls + red shirt
  g.add(mesh(box(0.7, 0.45, 0.38), mat(PALETTE.denim), 0, 1.38, 0));
  g.add(mesh(box(0.8, 0.62, 0.42), shirt, 0, 1.82, 0));
  g.add(mesh(box(0.26, 0.22, 0.02), mat(0xf2c14e), -0.18, 1.72, 0.22)); // patch
  for (const s of [-1, 1]) {
    g.add(mesh(box(0.08, 0.5, 0.02), mat(PALETTE.denim), 0.2 * s, 1.75, 0.215)); // straps
    const sleeve = mesh(box(0.62, 0.3, 0.32), shirt, 0.66 * s, 1.95, 0);
    g.add(sleeve);
    g.add(mesh(box(0.08, 0.32, 0.34), shirtDark, 0.99 * s, 1.95, 0)); // cuff
    const tuft = mesh(cone(0.12, 0.34, 5), straw, 1.15 * s, 1.95, 0);
    tuft.rotation.z = -s * (Math.PI / 2);
    g.add(tuft);
  }
  for (const s of [-1, 1]) {
    const t = mesh(cone(0.1, 0.3, 4), straw, 0.2 * s, 1.08, 0);
    t.rotation.x = Math.PI;
    g.add(t);
  }
  // burlap head with a big stitched smile
  const headY = 2.55;
  g.add(mesh(ico(0.34, 1), mat(0xe2c18c), 0, headY, 0));
  const black = mat(PALETTE.black);
  for (const s of [-1, 1]) g.add(mesh(box(0.08, 0.1, 0.05), black, 0.12 * s, headY + 0.08, 0.3));
  for (let i = 0; i < 7; i++) {
    const a = ((i - 3) / 3) * 0.9; // smile arc
    const st = mesh(box(0.05, 0.035, 0.04), black, Math.sin(a) * 0.17, headY - 0.06 - Math.cos(a) * 0.06, 0.29 + Math.cos(a) * 0.02);
    st.rotation.z = a * 0.8;
    g.add(st);
  }
  for (const s of [-1, 1]) g.add(mesh(ico(0.05, 0), mat(0xf29a8a), 0.2 * s, headY - 0.04, 0.26)); // rosy cheeks
  // straw hat: wide brim, crown, red band
  g.add(mesh(cyl(0.62, 0.66, 0.06, 10), straw, 0, headY + 0.3, 0));
  g.add(mesh(cyl(0.3, 0.36, 0.32, 8), straw, 0, headY + 0.48, 0));
  g.add(mesh(cyl(0.365, 0.365, 0.08, 8), mat(PALETTE.red), 0, headY + 0.37, 0));
  g.add(mesh(cyl(0.3, 0.3, 0.04, 8), strawDark, 0, headY + 0.65, 0));
  enableShadows(g);
  return g;
}

export interface WindmillModel {
  root: THREE.Group;
  blades: THREE.Group;
}

/** Cream windmill with an orange-red roof and four wooden lattice sails (blades spin about Z). */
export function createWindmill(): WindmillModel {
  const root = new THREE.Group();
  const cream = mat(0xf6ead3);
  const roofM = mat(0xe0623e);
  const wood = mat(PALETTE.wood);
  const dark = mat(PALETTE.woodDark);
  root.add(mesh(cyl(1.85, 1.95, 0.4, 8), mat(0xb9b2a6), 0, 0.2, 0)); // stone base
  root.add(mesh(cyl(1.05, 1.75, 6, 8), cream, 0, 3.4, 0));
  root.add(mesh(cyl(1.2, 1.2, 0.18, 8), dark, 0, 6.45, 0)); // cap ring
  root.add(mesh(cone(1.45, 1.8, 8), roofM, 0, 7.45, 0));
  root.add(mesh(cone(0.12, 0.5, 4), dark, 0, 8.55, 0));
  root.add(mesh(box(0.85, 1.35, 0.12), dark, 0, 1.05, 1.68)); // door
  root.add(mesh(box(1.05, 0.12, 0.2), roofM, 0, 1.78, 1.7)); // door awning
  for (const [y, z] of [
    [3.2, 1.45],
    [4.9, 1.2],
  ]) {
    root.add(mesh(box(0.55, 0.6, 0.1), mat(0x8fd3ff, { rough: 0.3 }), 0, y, z));
    root.add(mesh(box(0.7, 0.1, 0.14), roofM, 0, y - 0.36, z + 0.02));
  }
  const blades = new THREE.Group();
  blades.position.set(0, 5.8, 1.45);
  const hub = mesh(cyl(0.3, 0.3, 0.45, 8), dark, 0, 0, 0);
  hub.rotation.x = Math.PI / 2;
  blades.add(hub);
  for (let i = 0; i < 4; i++) {
    const arm = new THREE.Group();
    arm.rotation.z = (i * Math.PI) / 2;
    arm.add(mesh(box(0.18, 4.0, 0.12), dark, 0, 2.1, 0.12));
    // lattice sail: two rails + cross slats
    arm.add(mesh(box(0.08, 3.2, 0.06), wood, 0.95, 2.4, 0.14));
    for (let k = 0; k < 7; k++) arm.add(mesh(box(0.95, 0.09, 0.05), wood, 0.5, 0.95 + k * 0.48, 0.15));
    arm.add(mesh(box(0.78, 3.1, 0.02), mat(0xd9b98a), 0.5, 2.4, 0.1));
    blades.add(arm);
  }
  root.add(blades);
  enableShadows(root);
  return { root, blades };
}

let leafBannerTex: THREE.CanvasTexture | null = null;
function leafBannerTexture(): THREE.CanvasTexture {
  if (leafBannerTex) return leafBannerTex;
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 192;
  const x = c.getContext('2d')!;
  x.fillStyle = '#fff4dc';
  x.fillRect(0, 0, 256, 192);
  // stitched border
  x.strokeStyle = '#d9b98a';
  x.lineWidth = 6;
  x.setLineDash([12, 8]);
  x.strokeRect(12, 12, 232, 168);
  x.setLineDash([]);
  // big green leaf
  x.save();
  x.translate(128, 98);
  x.rotate(-0.5);
  x.fillStyle = '#6cc04a';
  x.beginPath();
  x.moveTo(-62, 0);
  x.quadraticCurveTo(0, -62, 62, 0);
  x.quadraticCurveTo(0, 62, -62, 0);
  x.fill();
  x.strokeStyle = '#3f7d2a';
  x.lineWidth = 5;
  x.beginPath();
  x.moveTo(-74, 0);
  x.lineTo(54, 0);
  for (let i = -2; i <= 2; i++) {
    x.moveTo(i * 18, 0);
    x.lineTo(i * 18 + 16, -22);
    x.moveTo(i * 18, 0);
    x.lineTo(i * 18 + 16, 22);
  }
  x.stroke();
  x.restore();
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  leafBannerTex = t;
  return t;
}

/** Wooden arch (two posts + beam) with a cream cloth banner showing a green leaf (faces +Z). */
export function createLeafBanner(): THREE.Group {
  const g = new THREE.Group();
  const dark = mat(PALETTE.woodDark);
  const wood = mat(PALETTE.wood);
  for (const s of [-1, 1]) {
    g.add(mesh(box(0.2, 2.9, 0.2), dark, 1.3 * s, 1.45, 0));
    g.add(mesh(cone(0.16, 0.22, 4), dark, 1.3 * s, 3.01, 0));
    g.add(mesh(box(0.42, 0.14, 0.42), wood, 1.3 * s, 0.07, 0)); // foot
  }
  g.add(mesh(box(3.0, 0.18, 0.2), wood, 0, 2.7, 0));
  // cloth: slightly wavy low-poly plane
  const cloth = cached('leafBannerCloth', () => {
    const p = new THREE.PlaneGeometry(2.1, 1.5, 6, 2);
    const a = p.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < a.count; i++) a.setZ(i, Math.sin(a.getX(i) * 3 + a.getY(i)) * 0.04);
    p.computeVertexNormals();
    return p;
  });
  const clothMat = new THREE.MeshStandardMaterial({
    map: leafBannerTexture(),
    roughness: 0.95,
    metalness: 0,
    flatShading: true,
    side: THREE.DoubleSide,
  });
  g.add(mesh(cloth, clothMat, 0, 1.82, 0.12));
  for (const s of [-1, 1]) g.add(mesh(box(0.06, 0.14, 0.06), mat(0xe8d5a8), 0.85 * s, 2.58, 0.12)); // ties
  enableShadows(g);
  return g;
}

/** Raised wooden planter with carrot tops poking out of the soil (long side along X). */
export function createCarrotBox(): THREE.Group {
  const g = new THREE.Group();
  const wood = mat(PALETTE.wood);
  const dark = mat(PALETTE.woodDark);
  const L = 2.4;
  const D = 1.1;
  g.add(mesh(box(L, 0.5, 0.12), wood, 0, 0.25, D / 2));
  g.add(mesh(box(L, 0.5, 0.12), wood, 0, 0.25, -D / 2));
  g.add(mesh(box(0.12, 0.5, D), wood, L / 2, 0.25, 0));
  g.add(mesh(box(0.12, 0.5, D), wood, -L / 2, 0.25, 0));
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) g.add(mesh(box(0.16, 0.6, 0.16), dark, (L / 2) * sx, 0.3, (D / 2) * sz));
  g.add(mesh(box(L - 0.1, 0.06, D - 0.1), mat(PALETTE.dirtDark, { rough: 1 }), 0, 0.44, 0));
  const orange = mat(PALETTE.orange);
  const leaf = mat(0x5fae3e);
  const leafLight = mat(0x7fc850);
  let k = 0;
  for (const z of [-0.25, 0.25]) {
    for (let i = 0; i < 5; i++) {
      const x = -0.92 + i * 0.46 + (z > 0 ? 0.12 : 0);
      const top = mesh(cyl(0.1, 0.07, 0.14, 6), orange, x, 0.5, z);
      g.add(top);
      for (let j = 0; j < 3; j++) {
        const l = mesh(cone(0.05, 0.38, 3), j === 1 ? leafLight : leaf, x, 0.74, z);
        l.rotation.set((j - 1) * 0.35, k * 0.7, (j - 1) * 0.25);
        g.add(l);
      }
      k++;
    }
  }
  // one pulled carrot lying on the rim
  const pulled = mesh(cone(0.09, 0.42, 6), orange, 0.7, 0.58, D / 2 + 0.02);
  pulled.rotation.z = Math.PI / 2;
  g.add(pulled);
  enableShadows(g);
  return g;
}

// Session 11: vivid light-to-deep greens so the tree line has depth instead of one flat tone
const TREE_GREENS = [0x55b03a, 0x74c943, 0x3f9a30, 0x8fd457, 0x2f8a34, 0xa3dc66];

/** Low-poly trees in three silhouettes (round, tall pine, bushy cluster) and several greens. */
export function createTree(seed: number): THREE.Group {
  const g = new THREE.Group();
  const trunk = mat(PALETTE.woodDark);
  const c = mat(TREE_GREENS[seed % TREE_GREENS.length]);
  const c2 = mat(TREE_GREENS[(seed + 2) % TREE_GREENS.length]);
  const kind = seed % 3;
  if (kind === 0) {
    g.add(mesh(cyl(0.2, 0.3, 1.6, 5), trunk, 0, 0.8, 0));
    const a = mesh(ico(1.2, 0), c, 0, 2.2, 0);
    a.rotation.y = seed;
    g.add(a);
    g.add(mesh(ico(0.85, 0), c, 0.4, 3.0, 0.2));
  } else if (kind === 1) {
    g.add(mesh(cyl(0.16, 0.24, 1.2, 5), trunk, 0, 0.6, 0));
    g.add(mesh(cone(1.3, 1.8, 6), c, 0, 1.9, 0));
    g.add(mesh(cone(1.0, 1.5, 6), c2, 0, 2.8, 0));
    g.add(mesh(cone(0.65, 1.2, 6), c, 0, 3.6, 0));
  } else {
    g.add(mesh(cyl(0.18, 0.28, 1.3, 5), trunk, 0, 0.65, 0));
    g.add(mesh(ico(0.95, 0), c, 0, 2.0, 0));
    g.add(mesh(ico(0.75, 0), c2, 0.7, 1.7, 0.1));
    g.add(mesh(ico(0.7, 0), c2, -0.6, 1.8, -0.2));
    g.add(mesh(ico(0.6, 0), c, 0.1, 2.7, 0.2));
  }
  g.rotation.y = seed * 1.7;
  enableShadows(g);
  return g;
}

/** Small faceted shrub (no trunk). */
export function createBush(seed: number): THREE.Group {
  const g = new THREE.Group();
  const c = mat(TREE_GREENS[(seed + 1) % TREE_GREENS.length]);
  const c2 = mat(TREE_GREENS[(seed + 3) % TREE_GREENS.length]);
  g.add(mesh(ico(0.55, 0), c, 0, 0.4, 0));
  g.add(mesh(ico(0.42, 0), c2, 0.45, 0.3, 0.1));
  if (seed % 2 === 0) g.add(mesh(ico(0.38, 0), c2, -0.4, 0.28, -0.1));
  g.rotation.y = seed;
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
  // door cross-brace (rotate the planks themselves — `g.add()` returns the group, which tilted the whole barn)
  for (const a of [0.74, -0.74]) {
    const plank = mesh(box(0.12, 2.6, 0.14), mat(PALETTE.white), 0, 1.1, 2.04);
    plank.rotation.z = a;
    g.add(plank);
  }
  enableShadows(g, true, true);
  return g;
}

let cloudMaterial: THREE.MeshStandardMaterial | null = null;
/** Clouds ignore fog (they're far away but should stay bright white against the blue). */
function cloudMat(): THREE.MeshStandardMaterial {
  cloudMaterial ??= new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xe4ecf4, emissiveIntensity: 0.6, roughness: 1, metalness: 0, flatShading: true, fog: false });
  return cloudMaterial;
}

/** Puffy low-poly cloud: faceted white blobs with a flatter underside. */
export function createCloud(seed: number): THREE.Group {
  const g = new THREE.Group();
  const m = cloudMat();
  const n = 4 + (seed % 3);
  for (let i = 0; i < n; i++) {
    const r = 1.2 + ((seed * 7 + i * 3) % 5) * 0.25;
    const mid = 1 - Math.abs(i - (n - 1) / 2) / n; // taller in the middle
    const p = mesh(cached(`cloud${r}`, () => new THREE.DodecahedronGeometry(r, 0)), m, i * 1.4 - n * 0.7, mid * 0.6, ((i * 5) % 3) * 0.4);
    p.scale.set(1, 0.72, 0.9);
    p.rotation.set(i, seed, 0);
    g.add(p);
  }
  return g;
}

const ROCK_GREYS = [0xc9c5bd, 0xb8b3aa, 0xd6d2ca];

export function createRock(seed: number): THREE.Mesh {
  const r = mesh(ico(0.35 + (seed % 3) * 0.12, 0), mat(ROCK_GREYS[seed % ROCK_GREYS.length]));
  r.scale.set(1, 0.6, 0.9);
  r.rotation.y = seed;
  r.castShadow = true;
  r.receiveShadow = true;
  return r;
}

/** A big rock with one or two pebbles beside it. */
export function createRockCluster(seed: number): THREE.Group {
  const g = new THREE.Group();
  g.add(createRock(seed));
  const p = createRock(seed + 1);
  p.scale.multiplyScalar(0.55);
  p.position.set(0.45, 0, 0.2);
  g.add(p);
  if (seed % 2 === 0) {
    const q = createRock(seed + 2);
    q.scale.multiplyScalar(0.4);
    q.position.set(-0.35, 0, 0.3);
    g.add(q);
  }
  return g;
}

export function createFlower(seed: number): THREE.Group {
  const g = new THREE.Group();
  g.add(mesh(cyl(0.015, 0.015, 0.35, 3), mat(0x4f9a35), 0, 0.17, 0));
  const colors = [0xffffff, 0xf6d04d, 0xf59ab0, 0xb58cf0];
  g.add(mesh(ico(0.08, 0), mat(colors[seed % colors.length]), 0, 0.36, 0));
  return g;
}

const TUFT_GREENS = [0x6fa83a, 0x86c24a, 0x5d9a33];

export function createGrassTuft(seed = 0): THREE.Group {
  const g = new THREE.Group();
  const m = mat(TUFT_GREENS[seed % TUFT_GREENS.length]);
  const n = 3 + (seed % 2);
  for (let i = 0; i < n; i++) {
    const b = mesh(cone(0.06, 0.32 + (i % 2) * 0.1, 3), m, (i - (n - 1) / 2) * 0.07, 0.17, (i % 2) * 0.04);
    b.rotation.z = (i - (n - 1) / 2) * 0.3;
    g.add(b);
  }
  return g;
}

// ===========================================================================
// GLB (Tripo) characters
// Each returns null when the file isn't loaded, so the procedural model is used instead.
// Sizes / facing are normalized in glbModels.ts → MODEL_SPECS.
// ===========================================================================

/** Invisible stand-in group for a gameplay handle (the real mesh is the skinned GLB). */
function proxy(parent: THREE.Object3D, x = 0, y = 0, z = 0): THREE.Group {
  const g = new THREE.Group();
  g.position.set(x, y, z);
  parent.add(g);
  return g;
}

function bone(inst: GlbInstance, suffix: string): THREE.Object3D | undefined {
  return findNode(inst.root, suffix);
}

/** Phase 1 player: GLB body, inchworm wiggle re-created by bending the Tripo spine/head bones. */
function glbCaterpillar(): CaterpillarModel | null {
  const inst = instantiate('caterpillar');
  if (!inst) return null;
  const root = new THREE.Group();
  const pose = new THREE.Group();
  root.add(pose);
  const body = new THREE.Group();
  body.add(inst.root);
  pose.add(body);
  const materials = ownMaterials(inst.root);

  // The wiggle code keeps animating these (hidden) handles; rig.update() reads them back.
  const hidden = new THREE.Group();
  hidden.visible = false;
  root.add(hidden);
  const segments = Array.from({ length: 7 }, () => proxy(hidden));
  const antennae = [proxy(hidden), proxy(hidden)];
  const base = (i: number) => (i === 0 ? 0.24 : 0.18 - (i - 1) * 0.012);

  const drive = (suffix: string) => {
    const b = bone(inst, suffix);
    return b ? new BoneDriver(b, inst.root) : null;
  };
  const head0 = drive('Head_0');
  const head1 = drive('Head_1');
  const spine0 = drive('Spine_0');
  const spine1 = drive('Spine_1');

  let h: number[] = [];
  const rig = makeRig(
    inst,
    () => {
      // travelling hump along the spine + chomp nod of the head
      const chomp = segments[0].rotation.x;
      const sway = (segments[1].position.x - segments[4].position.x) * 2.5;
      head0?.applyXYZ(chomp * 0.6 + (h[0] - h[2]) * 1.6, -sway + segments[0].rotation.y, segments[0].rotation.z);
      head1?.applyXYZ(chomp * 0.5, segments[0].rotation.y * 0.5, 0);
      spine0?.applyXYZ((h[2] - h[4]) * 2.2, sway, 0);
      spine1?.applyXYZ((h[4] - h[6]) * 2.2, sway, 0);
    },
    () => {
      h = segments.map((s, i) => s.position.y - base(i));
      const avg = h.reduce((a, b) => a + b, 0) / h.length;
      // whole-body bounce / stretch / sway / chomp lunge (on the wrapper, so clips can't fight it)
      const sq = segments[3].scale.y;
      body.position.set(segments[2].position.x * 0.8, Math.max(0, avg) * 0.8, segments[0].position.z);
      body.scale.set(1 / Math.sqrt(sq), sq, 1 / sq);
    },
  );
  return { root, pose, segments, antennae, materials, rig };
}

/** Phase 1-2 enemy: GLB body in `bodyPivot`, Mixamo leg/wing/head bones driven by proxies. */
function glbChicken(): ChickenModel | null {
  const inst = instantiate('chicken');
  if (!inst) return null;
  const root = new THREE.Group();
  const bodyPivot = new THREE.Group();
  bodyPivot.add(inst.root);
  root.add(bodyPivot);
  const bx = inst.box;

  const headBone = bone(inst, 'Head') ?? bone(inst, 'Neck');
  const hp = headBone ? posIn(inst.root, headBone) : new THREE.Vector3(0, bx.max.y * 0.8, bx.max.z * 0.6);
  // gameplay writes head.position.z = 0.4 ± bob, so the proxy sits at z 0.4 and a child re-offsets
  const head = proxy(bodyPivot, 0, hp.y, 0.4);
  const headFix = proxy(head, hp.x, 0, hp.z - 0.4);
  const beakHold = proxy(headFix, 0, -0.08, Math.max(0.15, bx.max.z - hp.z));

  const at = (suffix: string, parent: THREE.Object3D, fallback: THREE.Vector3) => {
    const b = bone(inst, suffix);
    const p = b ? posIn(inst.root, b) : fallback;
    return { g: proxy(parent, p.x, p.y, p.z), d: b ? new BoneDriver(b, inst.root) : null };
  };
  const wL = at('LeftArm', bodyPivot, new THREE.Vector3(0.44, 0.85, 0));
  const wR = at('RightArm', bodyPivot, new THREE.Vector3(-0.44, 0.85, 0));
  // ▶ Session 11: the Tripo chicken is rigged in an A/T-pose with its wings (mixamorig:LeftArm / RightArm)
  // sticking straight out. Re-base both wing drivers on a folded pose: the shoulder→hand chain is swung
  // CHICKEN_WING_FOLD of the way down to hang along the body, so wingL/R.rotation.z = 0 now means "tucked in"
  // and the existing flap values lift them out from there. Tweak the fold if the wings clip into the body.
  const CHICKEN_WING_FOLD = 0.8;
  const fold = (w: typeof wL, hand: string) => {
    const h = bone(inst, hand);
    if (w.d && h) w.d = hangDownDriver(inst.root, w.d.bone, h, CHICKEN_WING_FOLD);
  };
  fold(wL, 'LeftHand');
  fold(wR, 'RightHand');
  const lL = at('LeftUpLeg', root, new THREE.Vector3(0.17, 0.42, 0));
  const lR = at('RightUpLeg', root, new THREE.Vector3(-0.17, 0.42, 0));
  const headD = headBone ? new BoneDriver(headBone, inst.root) : null;

  const neckBone = bone(inst, 'Neck');
  const neckD = neckBone && neckBone !== headBone ? new BoneDriver(neckBone, inst.root) : null;
  const rig = makeRig(inst, () => {
    lL.d?.apply(lL.g.rotation);
    lR.d?.apply(lR.g.rotation);
    wL.d?.apply(wL.g.rotation, 0.6);
    wR.d?.apply(wR.g.rotation, 0.6);
    // head bob / peck is split over neck + head so the motion reads as a real chicken nod
    if (neckD) {
      neckD.apply(head.rotation, 0.45);
      headD?.apply(head.rotation, 0.65);
    } else headD?.apply(head.rotation);
  });
  // The GLB has its own baked eyes; this material only keeps the API (mind-control shows via the aura).
  const eyeMat = ownMat(PALETTE.black);
  const aura = createAura();
  root.add(aura);
  return { root, bodyPivot, head, wingL: wL.g, wingR: wR.g, legL: lL.g, legR: lR.g, beak: beakHold, aura, eyeMat, rig };
}

interface HumanoidRig {
  root: THREE.Group;
  torso: THREE.Group;
  head: THREE.Group;
  legL: THREE.Group;
  legR: THREE.Group;
  armL: THREE.Group;
  armR: THREE.Group;
  elbowL: THREE.Group;
  elbowR: THREE.Group;
  inst: GlbInstance;
  /** Arm length (shoulder → hand) and head size in game units, for attaching props. */
  armLen: number;
  headTop: number;
  rig: ModelRig;
}

/**
 * Shared Mixamo humanoid setup (farmer, and a future human.glb). Proxy layout mirrors the
 * procedural models: legs on root, arms/head on `torso` whose base height is `torsoY`
 * (gameplay writes torso.position.y = torsoY + bob, which lifts the whole GLB body).
 */
function glbHumanoid(key: 'farmer' | 'human', torsoY: number): HumanoidRig | null {
  const inst = instantiate(key);
  if (!inst) return null;
  const root = new THREE.Group();
  const body = new THREE.Group();
  body.add(inst.root);
  root.add(body);
  const bx = inst.box;
  const h = bx.max.y;

  const torso = proxy(root, 0, torsoY, 0);
  const place = (suffix: string, parent: THREE.Object3D, fallback: THREE.Vector3) => {
    const b = bone(inst, suffix);
    const p = b ? posIn(inst.root, b) : fallback.clone();
    if (parent === torso) p.y -= torsoY;
    return { g: proxy(parent, p.x, p.y, p.z), b };
  };
  const legL = place('LeftUpLeg', root, new THREE.Vector3(0.2, h * 0.42, 0));
  const legR = place('RightUpLeg', root, new THREE.Vector3(-0.2, h * 0.42, 0));
  const armL = place('LeftArm', torso, new THREE.Vector3(0.5, h * 0.6, 0));
  const armR = place('RightArm', torso, new THREE.Vector3(-0.5, h * 0.6, 0));
  const head = place('Head', torso, new THREE.Vector3(0, h * 0.82, 0));

  const handL = bone(inst, 'LeftHand');
  const handR = bone(inst, 'RightHand');
  const armLen =
    armR.b && handR ? posIn(inst.root, handR).distanceTo(posIn(inst.root, armR.b)) : armL.b && handL ? posIn(inst.root, handL).distanceTo(posIn(inst.root, armL.b)) : h * 0.27;

  const legLD = legL.b ? new BoneDriver(legL.b, inst.root) : null;
  const legRD = legR.b ? new BoneDriver(legR.b, inst.root) : null;
  // T-pose arms are first swung down to hang at the sides, so rotation.x works like the old models
  const armLD = armL.b && handL ? hangDownDriver(inst.root, armL.b, handL) : null;
  const armRD = armR.b && handR ? hangDownDriver(inst.root, armR.b, handR) : null;
  const spine = bone(inst, 'Spine');
  const spineD = spine ? new BoneDriver(spine, inst.root) : null;
  const headD = head.b ? new BoneDriver(head.b, inst.root) : null;

  // Session 11: elbow + knee hinges, so arms and legs bend instead of swinging like stiff sticks
  // (the files ship no animation clips — see MODEL_SPECS — so this procedural rig *is* the animation).
  const FWD = new THREE.Vector3(0, 0, 1);
  const BACK = new THREE.Vector3(0, 0, -1);
  const hinge = (suffix: string, endSuffix: string, toward: THREE.Vector3) => {
    const b = bone(inst, suffix);
    const e = bone(inst, endSuffix);
    return b && e ? { d: new BoneDriver(b, inst.root), axis: hingeAxis(inst.root, b, e, toward) } : null;
  };
  const elbowLH = hinge('LeftForeArm', 'LeftHand', FWD);
  const elbowRH = hinge('RightForeArm', 'RightHand', FWD);
  const kneeLH = hinge('LeftLeg', 'LeftFoot', BACK);
  const kneeRH = hinge('RightLeg', 'RightFoot', BACK);
  const elbowL = proxy(armL.g);
  const elbowR = proxy(armR.g);
  elbowL.rotation.x = elbowR.rotation.x = 0.3; // relaxed, slightly bent at rest
  // knees follow the stride automatically: most bend on the trailing leg (toe-off), a little on the leading one
  const knee = (legRot: number) => 0.1 + Math.max(0, legRot) * 0.9 + Math.max(0, -legRot) * 0.35;

  const rig = makeRig(
    inst,
    () => {
      legLD?.apply(legL.g.rotation);
      legRD?.apply(legR.g.rotation);
      kneeLH?.d.applyAxis(kneeLH.axis, knee(legL.g.rotation.x));
      kneeRH?.d.applyAxis(kneeRH.axis, knee(legR.g.rotation.x));
      spineD?.apply(torso.rotation);
      armLD?.apply(armL.g.rotation);
      armRD?.apply(armR.g.rotation);
      elbowLH?.d.applyAxis(elbowLH.axis, elbowL.rotation.x);
      elbowRH?.d.applyAxis(elbowRH.axis, elbowR.rotation.x);
      headD?.apply(head.g.rotation);
    },
    () => {
      const lift = torso.position.y - torsoY;
      body.position.y = lift > 0 ? lift : lift * 0.5;
    },
  );
  rig.update(0);
  const headTop = h - (head.b ? posIn(inst.root, head.b).y : h * 0.82);
  return { root, torso, head: head.g, legL: legL.g, legR: legR.g, armL: armL.g, armR: armR.g, elbowL, elbowR, inst, armLen, headTop, rig };
}

/** AI Farmer (Phase 1-2) and Boss (Phase 3, scaled by the Boss class). */
function glbFarmer(): FarmerModel | null {
  const hr = glbHumanoid('farmer', 1.25);
  if (!hr) return null;
  hr.armR.rotation.x = -1.1; // holding the wand forward
  hr.elbowR.rotation.x = 0; // straight wand arm: the wand hangs off the arm proxy, so the elbow stays locked
  const { wand, nozzle } = createSprayWand();
  wand.position.set(0, -hr.armLen, 0);
  hr.armR.add(wand);
  enableShadows(wand);
  const visor = createVisor();
  const k = Math.max(0.6, hr.headTop / 0.55);
  visor.scale.set(k * 0.7, k * 0.6, k * 0.6);
  visor.position.set(0, hr.headTop * 0.22, hr.headTop * 0.45);
  hr.head.add(visor);
  const { root, torso, head, legL, legR, armL, armR, elbowL, elbowR, rig } = hr;
  return { root, torso, head, legL, legR, armL, armR, elbowL, elbowR, nozzle, visor, rig };
}

/** Phase 3 player: `public/models/Player.glb` (MODEL_SPECS.human). */
function glbHuman(): HumanModel | null {
  const hr = glbHumanoid('human', 0.85);
  if (!hr) return null;
  const { root, torso, head, legL, legR, armL, armR, elbowL, elbowR, rig } = hr;
  return { root, torso, head, legL, legR, armL, armR, elbowL, elbowR, rig };
}

/** Cabbage (only if `cabbage` is added to MODEL_SPECS); the eaten stump stays procedural. */
function glbCabbage(seed: number): CabbageModel | null {
  const inst = instantiate('cabbage');
  if (!inst) return null;
  const proc = proceduralCabbage(seed);
  proc.body.clear();
  inst.root.rotation.y = seed;
  proc.body.add(inst.root);
  return proc;
}

/** Butterfly wing halves, baked once from the GLB (split down the body axis so they can flap). */
let butterflyHalves: { left: THREE.BufferGeometry; right: THREE.BufferGeometry; material: THREE.Material[] } | null = null;

function glbButterfly(): ButterflyModel | null {
  if (!butterflyHalves) {
    const inst = instantiate('butterfly');
    if (!inst) return null;
    inst.root.updateMatrixWorld(true);
    const leftIdx: number[] = [];
    const rightIdx: number[] = [];
    const merged: THREE.BufferGeometry[] = [];
    const material: THREE.Material[] = [];
    inst.root.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      const g = m.geometry.clone().applyMatrix4(m.matrixWorld);
      merged.push(g);
      const mt = (Array.isArray(m.material) ? m.material[0] : m.material).clone();
      mt.side = THREE.DoubleSide;
      material.push(mt);
    });
    if (merged.length === 0) return null;
    // Only the first mesh is split (Tripo exports a single mesh).
    const g = merged[0];
    const pos = g.getAttribute('position');
    const index = g.getIndex();
    const tri = index ? index.count / 3 : pos.count / 3;
    const vi = (t: number, k: number) => (index ? index.getX(t * 3 + k) : t * 3 + k);
    for (let t = 0; t < tri; t++) {
      const a = vi(t, 0);
      const b = vi(t, 1);
      const c = vi(t, 2);
      const cx = pos.getX(a) + pos.getX(b) + pos.getX(c);
      (cx >= 0 ? leftIdx : rightIdx).push(a, b, c);
    }
    const half = (idx: number[]) => {
      const h = new THREE.BufferGeometry();
      for (const [name, attr] of Object.entries(g.attributes)) h.setAttribute(name, attr);
      h.setIndex(idx);
      h.computeBoundingSphere();
      return h;
    };
    butterflyHalves = { left: half(leftIdx), right: half(rightIdx), material };
  }
  const root = new THREE.Group();
  const mk = (geo: THREE.BufferGeometry) => {
    const w = new THREE.Group();
    const m = new THREE.Mesh(geo, butterflyHalves!.material[0]);
    m.castShadow = true;
    m.receiveShadow = true;
    w.add(m);
    root.add(w);
    return w;
  };
  // +X is the butterfly's left (model faces +Z), matching the procedural wingL
  return { root, wingL: mk(butterflyHalves.left), wingR: mk(butterflyHalves.right) };
}
