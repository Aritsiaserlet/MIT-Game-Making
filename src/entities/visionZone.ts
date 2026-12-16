import * as THREE from 'three';

/**
 * Soft translucent sector drawn on the ground (enemy vision / danger zones).
 * The sector is centred on local +Z. Alpha fades from `innerAlpha` near the
 * origin to `outerAlpha` at the rim, then a brighter rim band.
 */
export class VisionZone {
  readonly mesh: THREE.Mesh;
  readonly material: THREE.MeshBasicMaterial;

  constructor(range: number, halfAngle: number, color: number, innerAlpha = 0.12, outerAlpha = 0.32) {
    const geo = VisionZone.buildGeometry(range, halfAngle, innerAlpha, outerAlpha);
    this.material = new THREE.MeshBasicMaterial({
      color,
      vertexColors: true,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    this.mesh = new THREE.Mesh(geo, this.material);
    this.mesh.renderOrder = 2;
    this.mesh.position.y = 0.04;
  }

  setColor(color: number, opacity = 1): void {
    this.material.color.setHex(color);
    this.material.opacity = opacity;
  }

  private static buildGeometry(range: number, half: number, a0: number, a1: number): THREE.BufferGeometry {
    const arcSeg = Math.max(8, Math.round((half * 2 * 24) / Math.PI));
    const rings = [0, 0.35, 0.7, 0.92, 1];
    const alphas = [a0, (a0 + a1) / 2, a1, a1 * 1.25, a1 * 2.2];
    const pos: number[] = [];
    const col: number[] = [];
    const idx: number[] = [];
    // ring 0 is a single centre vertex replicated per arc step for simplicity
    for (let r = 0; r < rings.length; r++) {
      for (let i = 0; i <= arcSeg; i++) {
        const a = -half + (i / arcSeg) * half * 2;
        const d = rings[r] * range;
        pos.push(Math.sin(a) * d, 0, Math.cos(a) * d);
        col.push(1, 1, 1, Math.min(1, alphas[r]));
      }
    }
    const row = arcSeg + 1;
    for (let r = 0; r < rings.length - 1; r++) {
      for (let i = 0; i < arcSeg; i++) {
        const a = r * row + i;
        const b = a + 1;
        const c = a + row;
        const d = c + 1;
        idx.push(a, c, b, b, c, d);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 4));
    g.setIndex(idx);
    return g;
  }
}
