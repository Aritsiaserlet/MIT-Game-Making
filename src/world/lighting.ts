import * as THREE from 'three';

/** Pastel cozy-farm sky: bright blue overhead, soft blue-cream at the horizon (= fog colour). */
export const SKY_TOP = 0x6cbcf2;
export const SKY_MID = 0xa9dcf7;
export const SKY_HORIZON = 0xe8f1e4;

/**
 * Warm golden daylight: hemisphere fill + soft shadow-casting sun + gradient sky dome +
 * blue-cream distance fog. (Renderer uses PCFSoftShadowMap + ACESFilmic tone mapping, see loop.ts.)
 */
export function setupLighting(scene: THREE.Scene): { sun: THREE.DirectionalLight } {
  scene.background = new THREE.Color(SKY_HORIZON);
  // Fog starts past the field so gameplay stays crisp; hills, trees and the windmill fade softly.
  scene.fog = new THREE.Fog(SKY_HORIZON, 38, 115);

  // sky-blue from above, warm sunlit-grass bounce from below
  const hemi = new THREE.HemisphereLight(0xd6ecff, 0xb39a5e, 1.45);
  scene.add(hemi);

  const sun = new THREE.DirectionalLight(0xffe0a8, 2.9);
  sun.position.set(20, 30, 16);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  const s = sun.shadow.camera;
  // covers the fenced field plus the scarecrow / banner / carrot box just outside it
  s.left = -28;
  s.right = 28;
  s.top = 28;
  s.bottom = -28;
  s.near = 1;
  s.far = 95;
  sun.shadow.bias = -0.0005;
  sun.shadow.normalBias = 0.03;
  sun.shadow.radius = 3; // soft PCF edges
  scene.add(sun);
  scene.add(sun.target);

  // faint warm rim light from the opposite side so shaded faces aren't flat grey
  const fill = new THREE.DirectionalLight(0xffd9c0, 0.35);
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
