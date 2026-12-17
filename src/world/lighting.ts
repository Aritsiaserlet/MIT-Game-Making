import * as THREE from 'three';

/**
 * ▶ Session 11 — vivid storybook sky: saturated blue overhead fading to a clear pale blue at the horizon
 * (= fog colour, so distant hills melt into the sky instead of into a milky white haze).
 */
export const SKY_TOP = 0x3d98ec;
export const SKY_MID = 0x7cc4ff;
export const SKY_HORIZON = 0xc6e6ff;

/**
 * ▶ LIGHTING TUNING (Session 11: warm sun vs. cool sky for crisp contrast).
 * Warm golden sun (#FFE6B0) casting the shadows, a cooler and weaker sky/earth hemisphere fill
 * (#7CC4FF sky, #6B4A30 warm earth) so the shaded side reads clearly darker and slightly blue,
 * a gradient sky dome and far, clear-blue distance fog. Renderer: ACESFilmic @ exposure 1.0 (loop.ts).
 */
export const LIGHTING = {
  sunColor: 0xffe6b0,
  sunIntensity: 3.1,
  /** Lower, side-on sun angle (≈ 42° elevation) for longer, more readable shadows. */
  sunPos: [22, 26, 12] as const,
  hemiSky: 0x7cc4ff,
  hemiGround: 0x6b4a30,
  hemiIntensity: 1.05,
  fogNear: 55,
  fogFar: 170,
};

export function setupLighting(scene: THREE.Scene): { sun: THREE.DirectionalLight } {
  const L = LIGHTING;
  scene.background = new THREE.Color(SKY_HORIZON);
  // Fog starts well past the field so the crops and hills stay saturated; only the far horizon fades.
  scene.fog = new THREE.Fog(SKY_HORIZON, L.fogNear, L.fogFar);

  // cool sky-blue fill from above, warm earth bounce from below (kept low for light/shadow contrast)
  const hemi = new THREE.HemisphereLight(L.hemiSky, L.hemiGround, L.hemiIntensity);
  scene.add(hemi);

  const sun = new THREE.DirectionalLight(L.sunColor, L.sunIntensity);
  sun.position.set(...L.sunPos);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  const s = sun.shadow.camera;
  // Tight fit (light space) around the fenced field (±17) + scarecrow / banner / carrot box (|x| ≤ 20.5),
  // computed for sunPos above: ~35% more shadow texels per metre than the old ±28 box -> crisper shadows.
  // ▶ If you move the sun, re-check these so nothing near the fence loses its shadow.
  s.left = -25.5;
  s.right = 25.5;
  s.top = 21.5;
  s.bottom = -21.5;
  s.near = 14;
  s.far = 57;
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.025;
  // three r18x removed PCFSoftShadowMap (it silently falls back to PCF); PCF + radius gives the soft edge
  sun.shadow.radius = 2.5;
  scene.add(sun);
  scene.add(sun.target);

  // faint cool bounce from the opposite side so shaded faces keep some shape (not pure flat colour)
  const fill = new THREE.DirectionalLight(0xbfdcff, 0.3);
  fill.position.set(-18, 12, -20);
  scene.add(fill);

  scene.add(createSkyDome());
  return { sun };
}

function createSkyDome(): THREE.Mesh {
  const R = 200;
  const geo = new THREE.SphereGeometry(R, 32, 16);
  const top = new THREE.Color(SKY_TOP);
  const mid = new THREE.Color(SKY_MID);
  const horizon = new THREE.Color(SKY_HORIZON);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const colors: number[] = [];
  const c = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    const t = Math.max(0, pos.getY(i) / R);
    // horizon -> mid quickly (soft pale band), then mid -> top
    if (t < 0.25) c.copy(horizon).lerp(mid, Math.pow(t / 0.25, 0.8));
    else c.copy(mid).lerp(top, Math.pow((t - 0.25) / 0.75, 0.7));
    colors.push(c.r, c.g, c.b);
  }
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  const m = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide, fog: false, depthWrite: false });
  const sky = new THREE.Mesh(geo, m);
  sky.renderOrder = -1;
  // sun disc + soft halo
  const dir = new THREE.Vector3(80, 120, 70).normalize();
  const halo = new THREE.Mesh(
    new THREE.CircleGeometry(20, 20),
    new THREE.MeshBasicMaterial({ color: 0xfff3cf, fog: false, transparent: true, opacity: 0.35, depthWrite: false }),
  );
  halo.position.copy(dir).multiplyScalar(192);
  halo.lookAt(0, 0, 0);
  sky.add(halo);
  const sunDisc = new THREE.Mesh(new THREE.CircleGeometry(9, 16), new THREE.MeshBasicMaterial({ color: 0xfff8dc, fog: false }));
  sunDisc.position.copy(dir).multiplyScalar(190);
  sunDisc.lookAt(0, 0, 0);
  sky.add(sunDisc);
  return sky;
}
