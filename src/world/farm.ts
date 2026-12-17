import * as THREE from 'three';
import {
  PALETTE,
  createBarn,
  createBush,
  createCarrotBox,
  createCloud,
  createFenceSegment,
  createFlower,
  createGrassTuft,
  createLeafBanner,
  createRockCluster,
  createScarecrow,
  createTree,
  createWindmill,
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

/** Cheap deterministic 2D value noise in roughly [-1, 1] (for faceted soil / grass tint). */
function hash2(x: number, z: number): number {
  const s = Math.sin(x * 127.1 + z * 311.7) * 43758.5453;
  return (s - Math.floor(s)) * 2 - 1;
}

/** Soft grassy mounds around the farm (centre x, z, height, radius). */
const MOUNDS: [number, number, number, number][] = [
  [-34, -22, 4.5, 11],
  [32, -32, 5, 12],
  [38, 18, 4, 10],
  [-36, 26, 4.5, 11],
  [8, 44, 3.5, 12],
  [-22, 46, 3, 10],
];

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
  // rounded grassy mounds ringing the farm (all start well outside the fence)
  for (const [mx, mz, mh, mr] of MOUNDS) {
    const d = Math.hypot(x - mx, z - mz) / mr;
    if (d < 1) h += mh * (1 - d * d) * (1 - d * d);
  }
  return h;
}

export interface Farm {
  root: THREE.Group;
  windmillBlades: THREE.Group;
  clouds: THREE.Group[];
  /** Static circular obstacles inside the field. All decor now sits outside the fence, so this is empty. */
  obstacles: { pos: P2; r: number }[];
  update(dt: number, time: number): void;
}

/** Give a non-indexed geometry one flat colour per triangle (crisp low-poly patchwork). */
function paintFaces(geo: THREE.BufferGeometry, color: (cx: number, cy: number, cz: number, out: THREE.Color) => void): void {
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const colors = new Float32Array(pos.count * 3);
  const c = new THREE.Color();
  for (let i = 0; i < pos.count; i += 3) {
    const cx = (pos.getX(i) + pos.getX(i + 1) + pos.getX(i + 2)) / 3;
    const cy = (pos.getY(i) + pos.getY(i + 1) + pos.getY(i + 2)) / 3;
    const cz = (pos.getZ(i) + pos.getZ(i + 1) + pos.getZ(i + 2)) / 3;
    color(cx, cy, cz, c);
    for (let k = 0; k < 3; k++) c.toArray(colors, (i + k) * 3);
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
}

function faceted(): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 1, metalness: 0 });
}

export function buildFarm(): Farm {
  const root = new THREE.Group();
  const rand = rng(1216);
  const W = CONFIG.world;
  const half = W.halfSize;

  // --- Grass ground: rolling hills, per-face light-green patchwork ----------
  let groundGeo: THREE.BufferGeometry = new THREE.PlaneGeometry(170, 170, 68, 68);
  groundGeo.rotateX(-Math.PI / 2);
  const gp = groundGeo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < gp.count; i++) {
    const x = gp.getX(i);
    const z = gp.getZ(i);
    // tiny vertex jitter outside the farm breaks up the grid into organic facets
    const outside = Math.max(Math.abs(x), Math.abs(z)) > half + 2;
    gp.setY(i, groundHeight(x, z) - 0.01 + (outside ? hash2(x, z) * 0.12 : 0));
  }
  groundGeo = groundGeo.toNonIndexed();
  groundGeo.computeVertexNormals();
  // Session 11: fresher, more saturated greens with a wider light/dark spread for depth
  const grassA = new THREE.Color(0x8fd14c);
  const grassB = new THREE.Color(0x63b23a);
  const grassHi = new THREE.Color(0xb4e36a);
  paintFaces(groundGeo, (x, y, z, c) => {
    c.copy(grassA).lerp(grassB, (hash2(x * 0.7, z * 0.7) + 1) * 0.5);
    c.lerp(grassHi, Math.min(0.6, Math.max(0, y) * 0.08)); // sunlit hilltops are paler
  });
  const ground = new THREE.Mesh(groundGeo, faceted());
  ground.receiveShadow = true;
  root.add(ground);

  // --- Field soil: warm brown with gentle low-poly bumps --------------------
  const soilSize = half * 2 - 1;
  let soilGeo: THREE.BufferGeometry = new THREE.PlaneGeometry(soilSize, soilSize, 40, 40);
  soilGeo.rotateX(-Math.PI / 2);
  const sp = soilGeo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < sp.count; i++) {
    const x = sp.getX(i);
    const z = sp.getZ(i);
    const rim = Math.max(Math.abs(x), Math.abs(z)) > soilSize / 2 - 0.01;
    sp.setY(i, rim ? -0.005 : 0.004 + hash2(x, z) * 0.007);
  }
  soilGeo = soilGeo.toNonIndexed();
  soilGeo.computeVertexNormals();
  // Session 11: deeper warm brown so the green caterpillar / cabbages and white chickens pop off the field
  const soilA = new THREE.Color(0xa26c3c);
  const soilB = new THREE.Color(0x8a5a32);
  paintFaces(soilGeo, (x, _y, z, c) => c.copy(soilA).lerp(soilB, (hash2(x * 1.3, z * 1.3) + 1) * 0.5));
  const soil = new THREE.Mesh(soilGeo, faceted());
  soil.receiveShadow = true;
  root.add(soil);

  // --- Cabbage rows: rounded, faceted dirt mounds (same ~0.2 height as before) ---
  const rowLen = W.cabbageXEnd - W.cabbageXStart + 2.4;
  const rowW = 2.0;
  const moundTop = new THREE.Color(PALETTE.dirtDark);
  const moundSide = new THREE.Color(PALETTE.dirt);
  for (const z of W.rowZ) {
    let g: THREE.BufferGeometry = new THREE.PlaneGeometry(rowLen, rowW, 26, 6);
    g.rotateX(-Math.PI / 2);
    const p = g.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < p.count; i++) {
      const lx = p.getX(i);
      const t = p.getZ(i) / (rowW / 2);
      const prof = Math.max(0, 1 - t * t);
      const ends = Math.min(1, (rowLen / 2 - Math.abs(lx)) / 0.9);
      const bump = prof > 0 && ends > 0 ? hash2(lx + z * 3, t * 5) * 0.025 : 0;
      p.setY(i, Math.pow(prof, 0.7) * Math.sqrt(Math.max(0, ends)) * 0.21 + bump - 0.004);
    }
    g = g.toNonIndexed();
    g.computeVertexNormals();
    paintFaces(g, (x, y, zz, c) => {
      c.copy(moundSide).lerp(moundTop, Math.min(1, y / 0.16));
      c.offsetHSL(0, 0, hash2(x * 2, zz * 2) * 0.025);
    });
    const row = new THREE.Mesh(g, faceted());
    row.position.set((W.cabbageXStart + W.cabbageXEnd) / 2, 0, z);
    row.receiveShadow = true;
    root.add(row);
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

  // Dirt path leading out of the south gate
  {
    let g: THREE.BufferGeometry = new THREE.PlaneGeometry(2.8, 30, 3, 15);
    g.rotateX(-Math.PI / 2);
    g.translate(0, 0, half + 15);
    const p = g.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i) + Math.sin(p.getZ(i) * 0.25) * 1.2;
      p.setX(i, x);
      p.setY(i, groundHeight(x, p.getZ(i)) + 0.03);
    }
    g = g.toNonIndexed();
    g.computeVertexNormals();
    paintFaces(g, (x, _y, z, c) => c.set(PALETTE.path).offsetHSL(0, 0, hash2(x, z) * 0.03));
    const path = new THREE.Mesh(g, faceted());
    path.receiveShadow = true;
    root.add(path);
  }

  // --- Landmarks (all OUTSIDE the fence, so nothing touches the play area) ----
  /** Keep-out circles for random decor so it doesn't overlap the landmarks. */
  const keepOut: { x: number; z: number; r: number }[] = [];

  // Scarecrow: left of the field, smiling in toward the cabbages
  // (Session 10: the model is `public/models/scare.glb`, normalized to 2.9 tall with its base on y = 0.)
  const scarecrow = createScarecrow();
  scarecrow.root.position.set(-18.9, 0, -3);
  // faces +Z -> yaw it to look straight at the middle of the cabbage field (0, 0)
  scarecrow.root.rotation.y = Math.atan2(0 - scarecrow.root.position.x, 0 - scarecrow.root.position.z);
  root.add(scarecrow.root);
  keepOut.push({ x: -18.9, z: -3, r: 2.2 });

  // Cloth leaf banner arch: right of the field
  const banner = createLeafBanner();
  banner.position.set(19.6, 0, 1.5);
  banner.rotation.y = -Math.PI / 2 + 0.3;
  root.add(banner);
  keepOut.push({ x: 19.6, z: 1.5, r: 2.4 });

  // Carrot planter beside the banner
  const carrots = createCarrotBox();
  carrots.position.set(19.5, 0, 5.8);
  carrots.rotation.y = -Math.PI / 2 + 0.15;
  root.add(carrots);
  keepOut.push({ x: 19.5, z: 5.8, r: 2.0 });

  // Windmill hill behind the farm, with a little wooden fence ring
  const windmill = createWindmill();
  const wx = -6;
  const wz = -40;
  windmill.root.position.set(wx, groundHeight(wx, wz) - 0.3, wz);
  windmill.root.rotation.y = 0.15;
  windmill.root.scale.setScalar(1.4);
  root.add(windmill.root);
  keepOut.push({ x: wx, z: wz, r: 8 });
  {
    const R = 5.6;
    const seg = 2;
    const count = Math.round((Math.PI * 2 * R) / seg);
    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2;
      if (Math.abs(a - Math.PI / 2) < 0.4) continue; // gap facing the farm
      const x = wx + Math.cos(a) * R;
      const z = wz + Math.sin(a) * R;
      const f = createFenceSegment(seg);
      f.scale.set(1.08, 0.85, 1);
      f.position.set(x, groundHeight(x, z) - 0.12, z);
      f.rotation.y = Math.atan2(-Math.cos(a), -Math.sin(a));
      root.add(f);
    }
  }

  const barn = createBarn();
  barn.position.set(27, groundHeight(27, -12), -12);
  barn.rotation.y = -Math.PI / 2 + 0.3;
  root.add(barn);
  keepOut.push({ x: 27, z: -12, r: 6 });

  const blocked = (x: number, z: number, pad = 0): boolean =>
    keepOut.some((k) => Math.hypot(x - k.x, z - k.z) < k.r + pad) ||
    (Math.abs(x) < 3.5 + pad && z > half && z < half + 32); // keep the gate path clear

  /** Random point on a square ring around the field, `min`..`max` beyond the fence. */
  const ringPoint = (min: number, max: number): { x: number; z: number } => {
    const d = half + min + rand() * (max - min);
    const t = (rand() * 2 - 1) * d;
    const side = Math.floor(rand() * 4);
    return side === 0 ? { x: t, z: -d } : side === 1 ? { x: d, z: t } : side === 2 ? { x: t, z: d } : { x: -d, z: t };
  };

  // --- Trees: many sizes and greens, a full ring so every camera angle is framed ---
  // (≥ 8 units beyond the fence so the follow camera never ends up inside a crown)
  let placed = 0;
  for (let tries = 0; placed < 84 && tries < 400; tries++) {
    const { x, z } = ringPoint(8, 42);
    if (blocked(x, z, 1.5)) continue;
    const t = createTree(placed);
    t.scale.setScalar(0.85 + rand() * 1.0);
    t.position.set(x, groundHeight(x, z) - 0.1, z);
    root.add(t);
    placed++;
  }
  // low bushes closer in (below camera height, outside the fence)
  placed = 0;
  for (let tries = 0; placed < 36 && tries < 300; tries++) {
    const { x, z } = ringPoint(3, 8);
    if (blocked(x, z, 0.8)) continue;
    const b = createBush(placed);
    b.scale.setScalar(0.8 + rand() * 0.6);
    b.position.set(x, groundHeight(x, z) - 0.05, z);
    root.add(b);
    placed++;
  }

  // --- Rocks & grass tufts along the outside of the fence --------------------
  for (let i = 0; i < 26; i++) {
    const { x, z } = ringPoint(1.0, 3.0);
    if (blocked(x, z, 0.3)) continue;
    const r = createRockCluster(i);
    r.position.set(x, groundHeight(x, z), z);
    r.scale.setScalar(0.8 + rand() * 0.5);
    root.add(r);
  }
  for (let i = 0; i < 18; i++) {
    const { x, z } = ringPoint(6, 30);
    if (blocked(x, z, 0.5)) continue;
    const r = createRockCluster(i + 7);
    r.position.set(x, groundHeight(x, z), z);
    r.scale.setScalar(1 + rand() * 0.9);
    root.add(r);
  }
  for (let i = 0; i < 70; i++) {
    const { x, z } = ringPoint(0.35, 1.3);
    if (blocked(x, z)) continue;
    const g = createGrassTuft(i);
    g.position.set(x, groundHeight(x, z), z);
    g.rotation.y = rand() * 6;
    root.add(g);
  }
  for (let i = 0; i < 170; i++) {
    const { x, z } = ringPoint(1.5, 34);
    if (blocked(x, z)) continue;
    const f = i % 3 === 0 ? createFlower(i) : createGrassTuft(i);
    f.position.set(x, groundHeight(x, z), z);
    f.rotation.y = rand() * 6;
    root.add(f);
  }

  // --- Clouds: drifting slowly all around the sky ----------------------------
  const clouds: THREE.Group[] = [];
  for (let i = 0; i < 14; i++) {
    const c = createCloud(i);
    const a = (i / 14) * Math.PI * 2 + rand() * 0.4;
    const d = 45 + rand() * 45;
    c.position.set(Math.cos(a) * d, 22 + rand() * 12, Math.sin(a) * d);
    c.rotation.y = rand() * Math.PI;
    c.scale.setScalar(1.4 + rand() * 1.4);
    root.add(c);
    clouds.push(c);
  }

  return {
    root,
    windmillBlades: windmill.blades,
    clouds,
    obstacles: [],
    update(dt: number, time: number) {
      windmill.blades.rotation.z += dt * 0.55;
      // the scarecrow creaks gently in the breeze (pivots at its base, so it stays planted on y = 0)
      scarecrow.sway.rotation.z = Math.sin(time * 0.9) * 0.025 + Math.sin(time * 2.3) * 0.008;
      scarecrow.sway.rotation.x = Math.sin(time * 0.7 + 1.3) * 0.015;
      for (const [i, c] of clouds.entries()) {
        c.position.x += dt * (0.5 + (i % 3) * 0.2);
        if (c.position.x > 95) c.position.x = -95;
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
