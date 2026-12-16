import * as THREE from 'three';
import {
  PALETTE,
  createBarn,
  createCloud,
  createFenceSegment,
  createFlower,
  createGrassTuft,
  createLeafSign,
  createRock,
  createScarecrow,
  createTree,
  createWindmill,
  mat,
} from '../assets/modelFactory';
import { CONFIG } from '../game/config';
import type { P2 } from '../game/collision';

/** Deterministic pseudo-random so the farm looks the same every run. */
function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/** Ground height outside the fence: rolling low-poly hills, flat inside the farm. */
export function groundHeight(x: number, z: number): number {
  const edge = Math.max(Math.abs(x), Math.abs(z));
  const out = Math.max(0, edge - (CONFIG.world.halfSize + 3));
  const rolling = (Math.sin(x * 0.15) + Math.cos(z * 0.13) + Math.sin((x + z) * 0.07)) * 0.6 + 1.2;
  let h = Math.min(1, out / 10) * rolling * 2.2;
  // windmill hill behind the farm (north = -Z)
  const hx = x + 6;
  const hz = z + 40;
  h += Math.max(0, 9 - Math.hypot(hx, hz) * 0.42);
  return h;
}

export interface Farm {
  root: THREE.Group;
  windmillBlades: THREE.Group;
  clouds: THREE.Group[];
  /** Static circular obstacles inside the field (scarecrow, sign). */
  obstacles: { pos: P2; r: number }[];
  update(dt: number, time: number): void;
}

export function buildFarm(): Farm {
  const root = new THREE.Group();
  const rand = rng(1216);
  const W = CONFIG.world;
  const half = W.halfSize;

  // --- Ground --------------------------------------------------------------
  const groundGeo = new THREE.PlaneGeometry(160, 160, 64, 64);
  groundGeo.rotateX(-Math.PI / 2);
  const gp = groundGeo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < gp.count; i++) {
    const x = gp.getX(i);
    const z = gp.getZ(i);
    gp.setY(i, groundHeight(x, z) - 0.01);
  }
  groundGeo.computeVertexNormals();
  const ground = new THREE.Mesh(groundGeo, mat(PALETTE.grass, { rough: 1 }));
  ground.receiveShadow = true;
  root.add(ground);

  // Field soil inside the fence
  const soil = new THREE.Mesh(new THREE.BoxGeometry(half * 2 - 1, 0.05, half * 2 - 1), mat(0xb88a55, { rough: 1 }));
  soil.position.y = 0.0;
  soil.receiveShadow = true;
  root.add(soil);

  // Cabbage rows (raised dark dirt mounds)
  const rowLen = W.cabbageXEnd - W.cabbageXStart + 2.4;
  for (const z of W.rowZ) {
    const row = new THREE.Mesh(new THREE.BoxGeometry(rowLen, 0.14, 1.9), mat(PALETTE.dirt, { rough: 1 }));
    row.position.set((W.cabbageXStart + W.cabbageXEnd) / 2, 0.07, z);
    row.receiveShadow = true;
    root.add(row);
    const ridge = new THREE.Mesh(new THREE.BoxGeometry(rowLen - 0.3, 0.08, 1.2), mat(PALETTE.dirtDark, { rough: 1 }));
    ridge.position.set(row.position.x, 0.16, z);
    ridge.receiveShadow = true;
    root.add(ridge);
  }

  // --- Fence perimeter (with a gate gap at the south) ------------------------
  const segLen = 4;
  const n = Math.round((half * 2) / segLen);
  for (let i = 0; i < n; i++) {
    const c = -half + segLen / 2 + i * segLen;
    const north = createFenceSegment(segLen);
    north.position.set(c, 0, -half);
    root.add(north);
    if (Math.abs(c) > 2.5) {
      const south = createFenceSegment(segLen);
      south.position.set(c, 0, half);
      root.add(south);
    }
    const east = createFenceSegment(segLen);
    east.rotation.y = Math.PI / 2;
    east.position.set(half, 0, c);
    root.add(east);
    const west = createFenceSegment(segLen);
    west.rotation.y = Math.PI / 2;
    west.position.set(-half, 0, c);
    root.add(west);
  }

  // --- Landmarks -------------------------------------------------------------
  const obstacles: { pos: P2; r: number }[] = [];
  const scarecrow = createScarecrow();
  scarecrow.position.set(-15.2, 0, -6);
  scarecrow.rotation.y = 1.2;
  root.add(scarecrow);
  obstacles.push({ pos: { x: -15.2, z: -6 }, r: 0.3 });

  const sign = createLeafSign();
  sign.position.set(-3.5, 0, 15.2);
  sign.rotation.y = 0.15;
  root.add(sign);
  obstacles.push({ pos: { x: -3.5, z: 15.2 }, r: 0.3 });

  const windmill = createWindmill();
  const wx = -6;
  const wz = -40;
  windmill.root.position.set(wx, groundHeight(wx, wz) - 0.3, wz);
  windmill.root.rotation.y = 0.15;
  windmill.root.scale.setScalar(1.4);
  root.add(windmill.root);

  const barn = createBarn();
  barn.position.set(27, groundHeight(27, -12), -12);
  barn.rotation.y = -Math.PI / 2 + 0.3;
  root.add(barn);

  // --- Trees, rocks, flowers & grass outside the fence -----------------------
  for (let i = 0; i < 46; i++) {
    const a = rand() * Math.PI * 2;
    const d = half + 6 + rand() * 30;
    const x = Math.cos(a) * d;
    const z = Math.sin(a) * d;
    if (Math.hypot(x - wx, z - wz) < 7 || Math.hypot(x - 27, z + 12) < 6) continue;
    const t = createTree(i);
    const s = 0.9 + rand() * 0.9;
    t.scale.setScalar(s);
    t.position.set(x, groundHeight(x, z) - 0.1, z);
    root.add(t);
  }
  for (let i = 0; i < 30; i++) {
    const x = (rand() * 2 - 1) * (half + 14);
    const z = (rand() * 2 - 1) * (half + 14);
    if (Math.max(Math.abs(x), Math.abs(z)) < half + 1) continue;
    const r = createRock(i);
    r.position.set(x, groundHeight(x, z), z);
    root.add(r);
  }
  for (let i = 0; i < 160; i++) {
    const x = (rand() * 2 - 1) * (half + 18);
    const z = (rand() * 2 - 1) * (half + 18);
    const inside = Math.max(Math.abs(x), Math.abs(z)) < half - 0.5;
    if (inside) continue;
    const f = i % 3 === 0 ? createFlower(i) : createGrassTuft();
    f.position.set(x, groundHeight(x, z), z);
    f.rotation.y = rand() * 6;
    root.add(f);
  }
  // a few tufts along the inner fence line
  for (let i = 0; i < 40; i++) {
    const side = i % 4;
    const t = (rand() * 2 - 1) * (half - 1);
    const e = half - 0.6;
    const x = side === 0 ? t : side === 1 ? e : side === 2 ? t : -e;
    const z = side === 0 ? -e : side === 1 ? t : side === 2 ? e : t;
    const g = createGrassTuft();
    g.position.set(x, 0, z);
    root.add(g);
  }

  // --- Clouds ---------------------------------------------------------------
  const clouds: THREE.Group[] = [];
  for (let i = 0; i < 9; i++) {
    const c = createCloud(i);
    c.position.set((rand() * 2 - 1) * 70, 18 + rand() * 10, -20 - rand() * 50 + (i % 3) * 25);
    c.scale.setScalar(1.2 + rand() * 1.3);
    root.add(c);
    clouds.push(c);
  }

  return {
    root,
    windmillBlades: windmill.blades,
    clouds,
    obstacles,
    update(dt: number) {
      windmill.blades.rotation.z += dt * 0.6;
      for (const [i, c] of clouds.entries()) {
        c.position.x += dt * (0.6 + (i % 3) * 0.25);
        if (c.position.x > 80) c.position.x = -80;
      }
    },
  };
}

/** Cabbage grid positions (with stable jitter). */
export function cabbagePositions(): { x: number; z: number; seed: number }[] {
  const W = CONFIG.world;
  const rand = rng(42);
  const out: { x: number; z: number; seed: number }[] = [];
  let seed = 0;
  for (const z of W.rowZ) {
    for (let x = W.cabbageXStart; x <= W.cabbageXEnd + 1e-6; x += W.cabbageSpacing) {
      const j = W.cabbageJitter;
      out.push({ x: x + (rand() * 2 - 1) * j, z: z + (rand() * 2 - 1) * j * 0.5, seed: seed++ });
    }
  }
  return out;
}
