import * as THREE from 'three';

interface Particle {
  mesh: THREE.Mesh;
  vel: THREE.Vector3;
  life: number;
  maxLife: number;
  gravity: number;
  grow: number;
  baseScale: number;
  spin: number;
  drag: number;
}

export interface BurstOptions {
  count: number;
  color: number;
  speed: number;
  up?: number;
  size?: number;
  life?: number;
  gravity?: number;
  /** Scale multiplier reached at end of life (1 = constant). */
  grow?: number;
  dir?: THREE.Vector3;
  spread?: number;
  drag?: number;
  translucent?: boolean;
}

/** Tiny pooled low-poly particle system (chomp bits, egg shells, mist, sparkles). */
export class Particles {
  private readonly pool: Particle[] = [];
  private readonly active: Particle[] = [];
  private readonly geo = new THREE.IcosahedronGeometry(1, 0);
  private readonly mats = new Map<string, THREE.Material>();
  private readonly tmp = new THREE.Vector3();

  constructor(private readonly scene: THREE.Scene) {}

  private material(color: number, translucent: boolean): THREE.Material {
    const key = `${color}|${translucent}`;
    let m = this.mats.get(key);
    if (!m) {
      m = translucent
        ? new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.55, depthWrite: false })
        : new THREE.MeshStandardMaterial({ color, flatShading: true, roughness: 0.8 });
      this.mats.set(key, m);
    }
    return m;
  }

  /**
   * Session 13: create the given (color, translucent) materials and `count` pooled meshes up front, and
   * show one mesh per material so the caller's `renderer.compile()` builds their shaders at startup.
   * Returns the meshes it made visible (hide them again after compiling).
   */
  prewarm(materials: readonly [number, boolean][], count: number, at: THREE.Vector3): THREE.Object3D[] {
    while (this.pool.length < count) this.pool.push(this.make());
    const shown: THREE.Object3D[] = [];
    materials.forEach(([color, translucent], i) => {
      const p = this.pool[i % this.pool.length];
      p.mesh.material = this.material(color, translucent);
      p.mesh.position.copy(at);
      p.mesh.scale.setScalar(0.001);
      p.mesh.visible = true;
      shown.push(p.mesh);
    });
    return shown;
  }

  burst(at: THREE.Vector3, o: BurstOptions): void {
    for (let i = 0; i < o.count; i++) {
      const p = this.pool.pop() ?? this.make();
      p.mesh.material = this.material(o.color, !!o.translucent);
      p.mesh.position.copy(at);
      p.mesh.visible = true;
      const spread = o.spread ?? 1;
      if (o.dir) {
        this.tmp.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(spread);
        p.vel.copy(o.dir).add(this.tmp).normalize().multiplyScalar(o.speed * (0.6 + Math.random() * 0.6));
      } else {
        const a = Math.random() * Math.PI * 2;
        const s = o.speed * (0.4 + Math.random() * 0.8);
        p.vel.set(Math.cos(a) * s, (o.up ?? 2) * (0.6 + Math.random() * 0.6), Math.sin(a) * s);
      }
      p.maxLife = p.life = (o.life ?? 0.6) * (0.75 + Math.random() * 0.5);
      p.gravity = o.gravity ?? 9;
      p.grow = o.grow ?? 0;
      p.baseScale = (o.size ?? 0.06) * (0.7 + Math.random() * 0.6);
      p.spin = (Math.random() - 0.5) * 12;
      p.drag = o.drag ?? 0;
      p.mesh.scale.setScalar(p.baseScale);
      this.active.push(p);
    }
  }

  private make(): Particle {
    const mesh = new THREE.Mesh(this.geo);
    mesh.castShadow = false;
    mesh.visible = false;
    this.scene.add(mesh);
    return { mesh, vel: new THREE.Vector3(), life: 0, maxLife: 1, gravity: 0, grow: 0, baseScale: 1, spin: 0, drag: 0 };
  }

  update(dt: number): void {
    for (let i = this.active.length - 1; i >= 0; i--) {
      const p = this.active[i];
      p.life -= dt;
      if (p.life <= 0) {
        p.mesh.visible = false;
        this.active.splice(i, 1);
        this.pool.push(p);
        continue;
      }
      p.vel.y -= p.gravity * dt;
      if (p.drag > 0) p.vel.multiplyScalar(Math.exp(-p.drag * dt));
      p.mesh.position.addScaledVector(p.vel, dt);
      if (p.mesh.position.y < 0.03) {
        p.mesh.position.y = 0.03;
        p.vel.set(p.vel.x * 0.5, Math.abs(p.vel.y) * 0.2, p.vel.z * 0.5);
      }
      const t = 1 - p.life / p.maxLife;
      const fade = t > 0.7 ? 1 - (t - 0.7) / 0.3 : 1;
      const g = p.grow > 0 ? 1 + (p.grow - 1) * t : 1;
      p.mesh.scale.setScalar(p.baseScale * g * fade);
      p.mesh.rotation.x += p.spin * dt;
      p.mesh.rotation.y += p.spin * dt;
    }
  }

  clear(): void {
    for (const p of this.active) {
      p.mesh.visible = false;
      this.pool.push(p);
    }
    this.active.length = 0;
  }
}
