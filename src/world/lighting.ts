import * as THREE from 'three';

export const SKY_TOP = 0x6fb8ff;
export const SKY_HORIZON = 0xfde9c8;

/** Warm daylight: hemisphere fill + soft shadow-casting sun + gradient sky dome + fog. */
export function setupLighting(scene: THREE.Scene): { sun: THREE.DirectionalLight } {
  scene.fog = new THREE.Fog(SKY_HORIZON, 45, 120);

  const hemi = new THREE.HemisphereLight(0xd8ecff, 0x9a7b4f, 1.5);
  scene.add(hemi);

  const sun = new THREE.DirectionalLight(0xfff0d2, 2.6);
  sun.position.set(18, 30, 14);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  const s = sun.shadow.camera;
  s.left = -26;
  s.right = 26;
  s.top = 26;
  s.bottom = -26;
  s.near = 1;
  s.far = 90;
  sun.shadow.bias = -0.0005;
  sun.shadow.normalBias = 0.03;
  scene.add(sun);
  scene.add(sun.target);

  scene.add(createSkyDome());
  return { sun };
}

function createSkyDome(): THREE.Mesh {
  const geo = new THREE.SphereGeometry(200, 24, 12);
  const top = new THREE.Color(SKY_TOP);
  const horizon = new THREE.Color(SKY_HORIZON);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const colors: number[] = [];
  const c = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    const t = Math.max(0, pos.getY(i) / 200);
    c.copy(horizon).lerp(top, Math.pow(t, 0.6));
    colors.push(c.r, c.g, c.b);
  }
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  const m = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide, fog: false, depthWrite: false });
  const sky = new THREE.Mesh(geo, m);
  sky.renderOrder = -1;
  // sun disc
  const sunDisc = new THREE.Mesh(
    new THREE.CircleGeometry(9, 16),
    new THREE.MeshBasicMaterial({ color: 0xfff6c8, fog: false }),
  );
  sunDisc.position.set(80, 120, 70).normalize().multiplyScalar(190);
  sunDisc.lookAt(0, 0, 0);
  sky.add(sunDisc);
  return sky;
}
