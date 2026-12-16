import * as THREE from 'three';

interface Wave {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  life: number;
  maxLife: number;
  from: number;
  to: number;
  opacity: number;
  /** Face the camera (true) or lie flat on the ground (false). */
  billboard: boolean;
}

interface Bolt {
  line: THREE.Line;
  mat: THREE.LineBasicMaterial;
  origin: THREE.Vector3;
  dir: THREE.Vector3;
  length: number;
  life: number;
  maxLife: number;
  rejitter: number;
}

export interface WaveOptions {
  color: number;
  /** Start / end radius in world units. */
  from?: number;
  to: number;
  life?: number;
  opacity?: number;
  billboard?: boolean;
  /** Filled glow disc instead of a ring. */
  disc?: boolean;
}

const BOLT_POINTS = 7;

/**
 * Pooled "juice" effects that particles can't do well:
 * expanding shockwave rings, glow-flash discs and jagged electric sparks.
 * Pure Three.js, no textures.
 */
export class Effects {
  private readonly ringGeo = new THREE.RingGeometry(0.82, 1, 48);
  private readonly discGeo = new THREE.CircleGeometry(1, 40);
  private readonly wavePool: Wave[] = [];
  private readonly waves: Wave[] = [];
  private readonly boltPool: Bolt[] = [];
  private readonly bolts: Bolt[] = [];
  private readonly tmp = new THREE.Vector3();
  private readonly side = new THREE.Vector3();
  private readonly up = new THREE.Vector3();

  constructor(private readonly scene: THREE.Scene) {}

  /** Expanding ring (or glow disc) that fades out. */
  wave(at: THREE.Vector3, o: WaveOptions): void {
    const w = this.wavePool.pop() ?? this.makeWave();
    w.mesh.geometry = o.disc ? this.discGeo : this.ringGeo;
    w.mat.color.setHex(o.color);
    w.mesh.position.copy(at);
    w.from = o.from ?? 0.1;
    w.to = o.to;
    w.maxLife = w.life = o.life ?? 0.45;
    w.opacity = o.opacity ?? 0.9;
    w.billboard = !!o.billboard;
    if (!w.billboard) w.mesh.rotation.set(-Math.PI / 2, 0, 0);
    w.mesh.visible = true;
    this.waves.push(w);
    this.applyWave(w, 0);
  }

  /** A cluster of electric sparks (short jagged bolts) bursting from `at`. */
  sparks(at: THREE.Vector3, count: number, length = 0.6, color = 0x9ff7ff, life = 0.16): void {
    for (let i = 0; i < count; i++) {
      const b = this.boltPool.pop() ?? this.makeBolt();
      b.origin.copy(at);
      b.dir.set(Math.random() - 0.5, Math.random() - 0.2, Math.random() - 0.5).normalize();
      b.length = length * (0.6 + Math.random() * 0.7);
      b.maxLife = b.life = life * (0.7 + Math.random() * 0.6);
      b.rejitter = 0;
      b.mat.color.setHex(Math.random() < 0.3 ? 0xffffff : color);
      b.mat.opacity = 1;
      b.line.visible = true;
      this.jitter(b);
      this.bolts.push(b);
    }
  }

  update(dt: number, camera: THREE.Camera): void {
    for (let i = this.waves.length - 1; i >= 0; i--) {
      const w = this.waves[i];
      w.life -= dt;
      if (w.life <= 0) {
        w.mesh.visible = false;
        this.waves.splice(i, 1);
        this.wavePool.push(w);
        continue;
      }
      if (w.billboard) w.mesh.quaternion.copy(camera.quaternion);
      this.applyWave(w, 1 - w.life / w.maxLife);
    }
    for (let i = this.bolts.length - 1; i >= 0; i--) {
      const b = this.bolts[i];
      b.life -= dt;
      if (b.life <= 0) {
        b.line.visible = false;
        this.bolts.splice(i, 1);
        this.boltPool.push(b);
        continue;
      }
      b.rejitter -= dt;
      if (b.rejitter <= 0) this.jitter(b);
      // flicker
      b.mat.opacity = (b.life / b.maxLife) * (Math.random() < 0.25 ? 0.3 : 1);
    }
  }

  clear(): void {
    for (const w of this.waves) {
      w.mesh.visible = false;
      this.wavePool.push(w);
    }
    for (const b of this.bolts) {
      b.line.visible = false;
      this.boltPool.push(b);
    }
    this.waves.length = 0;
    this.bolts.length = 0;
  }

  private applyWave(w: Wave, t: number): void {
    // ease-out expansion
    const e = 1 - (1 - t) * (1 - t) * (1 - t);
    w.mesh.scale.setScalar(Math.max(0.001, w.from + (w.to - w.from) * e));
    w.mat.opacity = w.opacity * (1 - t) * (1 - t * 0.3);
  }

  private makeWave(): Wave {
    const mat = new THREE.MeshBasicMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
    });
    const mesh = new THREE.Mesh(this.ringGeo, mat);
    mesh.renderOrder = 5;
    mesh.frustumCulled = false;
    this.scene.add(mesh);
    return { mesh, mat, life: 0, maxLife: 1, from: 0, to: 1, opacity: 1, billboard: false };
  }

  private makeBolt(): Bolt {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(BOLT_POINTS * 3), 3));
    const mat = new THREE.LineBasicMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
    const line = new THREE.Line(geo, mat);
    line.frustumCulled = false;
    line.renderOrder = 6;
    this.scene.add(line);
    return { line, mat, origin: new THREE.Vector3(), dir: new THREE.Vector3(), length: 1, life: 0, maxLife: 1, rejitter: 0 };
  }

  /** Re-randomise a bolt's zig-zag so it crackles. */
  private jitter(b: Bolt): void {
    b.rejitter = 0.03;
    const attr = b.line.geometry.getAttribute('position') as THREE.BufferAttribute;
    this.side.set(-b.dir.z, 0, b.dir.x);
    if (this.side.lengthSq() < 1e-4) this.side.set(1, 0, 0);
    this.side.normalize();
    this.up.crossVectors(b.dir, this.side).normalize();
    const amp = b.length * 0.22;
    for (let i = 0; i < BOLT_POINTS; i++) {
      const k = i / (BOLT_POINTS - 1);
      const off = i === 0 ? 0 : amp * (1 - k * 0.3);
      this.tmp
        .copy(b.origin)
        .addScaledVector(b.dir, b.length * k)
        .addScaledVector(this.side, (Math.random() - 0.5) * off)
        .addScaledVector(this.up, (Math.random() - 0.5) * off);
      attr.setXYZ(i, this.tmp.x, this.tmp.y, this.tmp.z);
    }
    attr.needsUpdate = true;
  }
}
