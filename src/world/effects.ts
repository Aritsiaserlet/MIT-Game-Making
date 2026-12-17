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
  /** Seconds before the wave appears (for staggered double shockwaves). */
  delay: number;
}

/** Session 12: scorched ground-crack decal left by the boss slam (dark cracks + cooling ember glow). */
interface Crack {
  root: THREE.Group;
  dark: THREE.MeshBasicMaterial;
  glow: THREE.MeshBasicMaterial;
  life: number;
  size: number;
}

/** Session 12: low-poly dirt / stone chunk thrown by the boss slam. */
interface Debris {
  mesh: THREE.Mesh;
  vel: THREE.Vector3;
  spin: THREE.Vector3;
  size: number;
  life: number;
  maxLife: number;
  groundY: number;
  bounces: number;
}

/** Session 13: straight speed-line that shoots along the punch direction and fades (punch wind streaks). */
interface Streak {
  line: THREE.LineSegments;
  mat: THREE.LineBasicMaterial;
  origin: THREE.Vector3;
  dir: THREE.Vector3;
  speed: number;
  length: number;
  life: number;
  maxLife: number;
}

/** Session 13: pooled smoke puff (soft sprite) — the shorted-out boss smoking on the ground. */
interface Smoke {
  sprite: THREE.Sprite;
  mat: THREE.SpriteMaterial;
  vel: THREE.Vector3;
  life: number;
  maxLife: number;
  size: number;
  grow: number;
  opacity: number;
}

/** Pool sizes created up front by prewarm() so nothing is allocated mid-fight. */
const POOL = { waves: 24, bolts: 48, streaks: 32, cracks: 3, debris: 40, smoke: 48 };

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
  /** Seconds to wait before the wave appears. */
  delay?: number;
}

/** Crack decal timing (seconds): full strength for HOLD, then fades out over FADE. */
const CRACK_HOLD = 2.5;
const CRACK_FADE = 0.7;
/** Crack decal sits just above the flat farm soil (avoids z-fighting). */
const CRACK_Y = 0.03;
const CRACK_TEX = 512;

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
  private readonly streakPool: Streak[] = [];
  private readonly streaks: Streak[] = [];
  private smokeTex: THREE.CanvasTexture | null = null;
  private readonly smokePool: Smoke[] = [];
  private readonly smokes: Smoke[] = [];
  private readonly tmp = new THREE.Vector3();
  private readonly side = new THREE.Vector3();
  private readonly up = new THREE.Vector3();
  // ---- Session 12: boss ground-slam impact ----
  private readonly crackGeo = new THREE.PlaneGeometry(1, 1);
  private crackTex: { dark: THREE.CanvasTexture; glow: THREE.CanvasTexture } | null = null;
  private readonly crackPool: Crack[] = [];
  private readonly cracks: Crack[] = [];
  private readonly debrisGeos: THREE.BufferGeometry[] = [
    new THREE.DodecahedronGeometry(1, 0),
    new THREE.IcosahedronGeometry(1, 0),
    new THREE.TetrahedronGeometry(1, 0),
  ];
  private readonly debrisMats: THREE.MeshStandardMaterial[] = [0x5e3b22, 0x7a4e2c, 0x8f6440, 0x8a8277, 0x6f6a62].map(
    (c) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.95, flatShading: true }),
  );
  private readonly debrisPool: Debris[] = [];
  private readonly debris: Debris[] = [];
  /** Impact flash light: always in the scene (intensity 0 when idle) so shaders never recompile mid-fight. */
  private readonly flashLight = new THREE.PointLight(0xffa450, 0, 13, 2);
  private flashT = 0;
  private flashPeak = 0;
  private static readonly FLASH_TIME = 0.28;

  constructor(private readonly scene: THREE.Scene) {
    this.flashLight.castShadow = false;
    scene.add(this.flashLight);
  }

  /**
   * Session 12: the full ground-slam impact at `at` (ground point) — scorched crack decal,
   * 12-18 flying low-poly dirt/stone chunks, a staggered double shockwave and a bright impact flash.
   * `radius` = the slam's hit radius (purely visual sizing; gameplay is untouched).
   */
  groundSlam(at: THREE.Vector3, radius: number): void {
    const gy = at.y;
    this.crack(at.x, gy, at.z, radius * 2.15);
    // debris: arcs up and out, bounces, then crumbles away
    const n = 12 + Math.floor(Math.random() * 5);
    for (let i = 0; i < n; i++) {
      const d = this.debrisPool.pop() ?? this.makeDebris();
      const a = (i / n) * Math.PI * 2 + (Math.random() - 0.5) * 0.7;
      const r0 = 0.25 + Math.random() * 0.9;
      d.mesh.geometry = this.debrisGeos[Math.floor(Math.random() * this.debrisGeos.length)];
      d.mesh.material = this.debrisMats[Math.floor(Math.random() * this.debrisMats.length)];
      d.size = 0.07 + Math.random() * 0.13;
      d.mesh.scale.set(d.size * (0.8 + Math.random() * 0.5), d.size * (0.6 + Math.random() * 0.5), d.size);
      d.mesh.position.set(at.x + Math.cos(a) * r0, gy + 0.15, at.z + Math.sin(a) * r0);
      d.mesh.rotation.set(Math.random() * 6, Math.random() * 6, Math.random() * 6);
      const out = 2.2 + Math.random() * 4.2;
      d.vel.set(Math.cos(a) * out, 4.5 + Math.random() * 4.5, Math.sin(a) * out);
      d.spin.set((Math.random() - 0.5) * 16, (Math.random() - 0.5) * 16, (Math.random() - 0.5) * 16);
      d.maxLife = d.life = 1.6 + Math.random() * 0.7;
      d.groundY = gy;
      d.bounces = 0;
      d.mesh.visible = true;
      this.debris.push(d);
    }
    // double shockwave: a bright inner ring, then a wider hot-orange one a beat later
    const ring = this.tmp.set(at.x, gy + 0.07, at.z);
    this.wave(ring, { color: 0xfff1d2, from: 0.3, to: radius * 1.55, life: 0.42, opacity: 1 });
    this.wave(ring, { color: 0xff8a3c, from: 0.2, to: radius * 2.5, life: 0.62, opacity: 0.85, delay: 0.1 });
    // impact flash: a glowing disc at the fists + a burst of warm point light
    this.wave(ring.set(at.x, gy + 0.6, at.z), { color: 0xffd9a0, from: 0.4, to: 2.6, life: 0.2, billboard: true, disc: true, opacity: 0.9 });
    this.flashLight.position.set(at.x, gy + 1.2, at.z);
    this.flashPeak = 18;
    this.flashT = Effects.FLASH_TIME;
    this.flashLight.intensity = this.flashPeak;
  }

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
    w.delay = o.delay ?? 0;
    if (!w.billboard) w.mesh.rotation.set(-Math.PI / 2, 0, 0);
    w.mesh.visible = w.delay <= 0;
    this.waves.push(w);
    this.applyWave(w, 0);
  }

  /**
   * Session 13: build every pool + the crack / smoke canvas textures at startup, then make it all visible for a
   * single `compile()` (shader programs) and upload the textures, then hide it again. After this, the first
   * boss ground slam / death smoke only moves and shows already-existing objects — no new CanvasTexture,
   * Material, Geometry or light mid-fight, so no shader-compile / texture-upload hitch.
   */
  prewarm(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera, extra: () => void = () => {}, done: () => void = () => {}): void {
    this.crackTex ??= buildCrackTextures();
    this.smokeTex ??= buildSmokeTexture();
    while (this.wavePool.length < POOL.waves) this.wavePool.push(this.makeWave());
    while (this.boltPool.length < POOL.bolts) this.boltPool.push(this.makeBolt());
    while (this.streakPool.length < POOL.streaks) this.streakPool.push(this.makeStreak());
    while (this.crackPool.length < POOL.cracks) this.crackPool.push(this.makeCrack());
    while (this.debrisPool.length < POOL.debris) this.debrisPool.push(this.makeDebris());
    while (this.smokePool.length < POOL.smoke) this.smokePool.push(this.makeSmoke());
    // show everything once (every debris geometry × material combo, ring + disc waves) in front of the camera
    const front = new THREE.Vector3(0, 0, -4).applyQuaternion(camera.quaternion).add(camera.position);
    const shown: THREE.Object3D[] = [];
    const show = (o: THREE.Object3D) => {
      o.position.copy(front);
      o.visible = true;
      shown.push(o);
    };
    this.wavePool.forEach((w, i) => {
      w.mesh.geometry = i % 2 ? this.discGeo : this.ringGeo;
      w.mat.opacity = 0.001;
      show(w.mesh);
    });
    this.debrisPool.forEach((d, i) => {
      d.mesh.geometry = this.debrisGeos[i % this.debrisGeos.length];
      d.mesh.material = this.debrisMats[Math.floor(i / this.debrisGeos.length) % this.debrisMats.length];
      d.mesh.scale.setScalar(0.001);
      show(d.mesh);
    });
    for (const c of this.crackPool) show(c.root);
    for (const b of this.boltPool) show(b.line);
    for (const s of this.streakPool) show(s.line);
    for (const m of this.smokePool) {
      m.mat.opacity = 0.001;
      show(m.sprite);
    }
    this.flashLight.intensity = 0.0001;
    extra();
    renderer.compile(scene, camera);
    renderer.initTexture(this.crackTex.dark);
    renderer.initTexture(this.crackTex.glow);
    renderer.initTexture(this.smokeTex);
    // one real (throwaway) render so shadow-pass + per-object state is warmed too; the next frame overwrites it
    renderer.render(scene, camera);
    for (const o of shown) o.visible = false;
    this.flashLight.intensity = 0;
    done();
  }

  /**
   * Session 13: one grey / black smoke puff rising from `at` (shorted-out boss). Pooled sprites only —
   * when the pool is empty the puff is skipped rather than allocated.
   */
  smoke(at: THREE.Vector3, size = 0.5, dark = 0.5): void {
    const m = this.smokePool.pop();
    if (!m) return;
    m.sprite.position.set(at.x + (Math.random() - 0.5) * 0.3, at.y, at.z + (Math.random() - 0.5) * 0.3);
    m.vel.set((Math.random() - 0.5) * 0.5, 1.4 + Math.random() * 1.1, (Math.random() - 0.5) * 0.5);
    m.maxLife = m.life = 1.6 + Math.random() * 1.0;
    m.size = size * (0.7 + Math.random() * 0.6);
    m.grow = 2.6 + Math.random() * 1.4;
    const g = 0.08 + (1 - dark) * 0.35 + Math.random() * 0.12;
    m.mat.color.setRGB(g, g, g * 1.03);
    m.mat.rotation = Math.random() * Math.PI * 2;
    m.opacity = 0.55 + Math.random() * 0.25;
    m.mat.opacity = 0;
    m.sprite.scale.setScalar(m.size);
    m.sprite.visible = true;
    this.smokes.push(m);
  }

  private makeSmoke(): Smoke {
    const mat = new THREE.SpriteMaterial({ map: this.smokeTex ?? (this.smokeTex = buildSmokeTexture()), transparent: true, depthWrite: false, opacity: 0 });
    const sprite = new THREE.Sprite(mat);
    sprite.visible = false;
    sprite.renderOrder = 4;
    this.scene.add(sprite);
    return { sprite, mat, vel: new THREE.Vector3(), life: 0, maxLife: 1, size: 1, grow: 3, opacity: 0.6 };
  }

  private updateSmoke(dt: number): void {
    for (let i = this.smokes.length - 1; i >= 0; i--) {
      const m = this.smokes[i];
      m.life -= dt;
      if (m.life <= 0) {
        m.sprite.visible = false;
        this.smokes.splice(i, 1);
        this.smokePool.push(m);
        continue;
      }
      const t = 1 - m.life / m.maxLife;
      m.vel.multiplyScalar(Math.exp(-0.8 * dt));
      m.vel.y += 0.25 * dt; // keeps billowing up
      m.sprite.position.addScaledVector(m.vel, dt);
      m.sprite.scale.setScalar(m.size * (1 + (m.grow - 1) * (1 - (1 - t) * (1 - t))));
      m.mat.rotation += dt * 0.4;
      // quick fade-in, long fade-out
      m.mat.opacity = m.opacity * Math.min(1, t / 0.12) * (1 - t) * (1 - t * 0.3);
    }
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

  /**
   * Session 13: wind / speed lines bursting out along `dir` from `at` (the fist on a punch). Each line is
   * offset sideways around the axis, shoots forward and stretches, then fades.
   */
  windStreaks(at: THREE.Vector3, dir: THREE.Vector3, count: number, color = 0xffffff, spread = 0.22): void {
    this.side.set(-dir.z, 0, dir.x);
    if (this.side.lengthSq() < 1e-4) this.side.set(1, 0, 0);
    this.side.normalize();
    this.up.crossVectors(dir, this.side).normalize();
    for (let i = 0; i < count; i++) {
      const s = this.streakPool.pop() ?? this.makeStreak();
      const a = (i / count) * Math.PI * 2 + Math.random() * 0.6;
      const r = spread * (0.45 + Math.random() * 0.55);
      s.origin
        .copy(at)
        .addScaledVector(this.side, Math.cos(a) * r)
        .addScaledVector(this.up, Math.sin(a) * r)
        .addScaledVector(dir, -0.25 + Math.random() * 0.2);
      s.dir.copy(dir);
      s.speed = 5 + Math.random() * 3;
      s.length = 0.3 + Math.random() * 0.35;
      s.maxLife = s.life = 0.14 + Math.random() * 0.08;
      s.mat.color.setHex(color);
      s.mat.opacity = 0.9;
      s.line.visible = true;
      this.placeStreak(s);
      this.streaks.push(s);
    }
  }

  update(dt: number, camera: THREE.Camera): void {
    for (let i = this.waves.length - 1; i >= 0; i--) {
      const w = this.waves[i];
      if (w.delay > 0) {
        w.delay -= dt;
        if (w.delay > 0) continue;
        w.mesh.visible = true;
      }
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
    for (let i = this.streaks.length - 1; i >= 0; i--) {
      const s = this.streaks[i];
      s.life -= dt;
      if (s.life <= 0) {
        s.line.visible = false;
        this.streaks.splice(i, 1);
        this.streakPool.push(s);
        continue;
      }
      s.origin.addScaledVector(s.dir, s.speed * dt);
      this.placeStreak(s);
    }
    this.updateSlam(dt);
    this.updateSmoke(dt);
  }

  private updateSlam(dt: number): void {
    // crack decals: pop in, embers cool, hold, then fade away
    for (let i = this.cracks.length - 1; i >= 0; i--) {
      const c = this.cracks[i];
      c.life += dt;
      if (c.life >= CRACK_HOLD + CRACK_FADE) {
        c.root.visible = false;
        this.cracks.splice(i, 1);
        this.crackPool.push(c);
        continue;
      }
      const pop = Math.min(1, c.life / 0.09);
      c.root.scale.setScalar(c.size * (0.55 + 0.45 * (1 - (1 - pop) * (1 - pop))));
      const fade = c.life < CRACK_HOLD ? 1 : 1 - (c.life - CRACK_HOLD) / CRACK_FADE;
      c.dark.opacity = 0.92 * fade;
      // ember glow: white-hot flash, cools to a dull red smoulder with a slight flicker
      const cool = Math.exp(-c.life * 1.6);
      c.glow.opacity = (0.3 + 0.7 * cool) * fade * (0.9 + Math.random() * 0.1);
      c.glow.color.setRGB(1, 0.45 + 0.45 * cool, 0.2 + 0.5 * cool * cool);
    }
    // debris: ballistic arcs, a couple of dull bounces, then shrink into the soil
    for (let i = this.debris.length - 1; i >= 0; i--) {
      const d = this.debris[i];
      d.life -= dt;
      if (d.life <= 0) {
        d.mesh.visible = false;
        this.debris.splice(i, 1);
        this.debrisPool.push(d);
        continue;
      }
      const p = d.mesh.position;
      const rest = d.groundY + d.size * 0.5;
      if (d.bounces < 3) {
        d.vel.y -= 24 * dt;
        p.addScaledVector(d.vel, dt);
        d.mesh.rotation.x += d.spin.x * dt;
        d.mesh.rotation.y += d.spin.y * dt;
        d.mesh.rotation.z += d.spin.z * dt;
        if (p.y < rest && d.vel.y < 0) {
          p.y = rest;
          d.bounces++;
          d.vel.y = d.bounces >= 3 ? 0 : -d.vel.y * 0.32;
          d.vel.x *= 0.45;
          d.vel.z *= 0.45;
          d.spin.multiplyScalar(0.4);
          if (Math.abs(d.vel.y) < 0.6) d.bounces = 3;
        }
      }
      const k = Math.min(1, d.life / 0.35);
      if (k < 1) d.mesh.scale.setScalar(d.size * k);
    }
    // impact flash light: sharp attack, quick quadratic falloff
    if (this.flashT > 0) {
      this.flashT = Math.max(0, this.flashT - dt);
      const k = this.flashT / Effects.FLASH_TIME;
      this.flashLight.intensity = this.flashPeak * k * k;
    }
  }

  /** Spawn a scorched crack decal (flat on the ground) centred at x/z. */
  private crack(x: number, groundY: number, z: number, size: number): void {
    const c = this.crackPool.pop() ?? this.makeCrack();
    c.root.position.set(x, groundY + CRACK_Y, z);
    c.root.rotation.set(0, Math.random() * Math.PI * 2, 0);
    c.root.scale.setScalar(size * 0.55);
    c.size = size;
    c.life = 0;
    c.dark.opacity = 0.92;
    c.glow.opacity = 1;
    c.glow.color.setRGB(1, 0.9, 0.7);
    c.root.visible = true;
    this.cracks.push(c);
  }

  private makeCrack(): Crack {
    const tex = this.crackTex ?? (this.crackTex = buildCrackTextures());
    const common = { transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 };
    const dark = new THREE.MeshBasicMaterial({ ...common, map: tex.dark });
    const glow = new THREE.MeshBasicMaterial({ ...common, map: tex.glow, blending: THREE.AdditiveBlending });
    const root = new THREE.Group();
    const dm = new THREE.Mesh(this.crackGeo, dark);
    const gm = new THREE.Mesh(this.crackGeo, glow);
    for (const m of [dm, gm]) {
      m.rotation.x = -Math.PI / 2;
      m.frustumCulled = false;
      root.add(m);
    }
    dm.renderOrder = 3;
    gm.renderOrder = 4;
    this.scene.add(root);
    return { root, dark, glow, life: 0, size: 1 };
  }

  private makeDebris(): Debris {
    const mesh = new THREE.Mesh(this.debrisGeos[0], this.debrisMats[0]);
    // Session 13: no shadow casting (keeps the slam frame light — the crack decal grounds them anyway)
    mesh.castShadow = false;
    mesh.visible = false;
    this.scene.add(mesh);
    return { mesh, vel: new THREE.Vector3(), spin: new THREE.Vector3(), size: 0.1, life: 0, maxLife: 1, groundY: 0, bounces: 0 };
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
    for (const c of this.cracks) {
      c.root.visible = false;
      this.crackPool.push(c);
    }
    for (const d of this.debris) {
      d.mesh.visible = false;
      this.debrisPool.push(d);
    }
    for (const s of this.streaks) {
      s.line.visible = false;
      this.streakPool.push(s);
    }
    this.streaks.length = 0;
    for (const m of this.smokes) {
      m.sprite.visible = false;
      this.smokePool.push(m);
    }
    this.smokes.length = 0;
    this.waves.length = 0;
    this.bolts.length = 0;
    this.cracks.length = 0;
    this.debris.length = 0;
    this.flashT = 0;
    this.flashLight.intensity = 0;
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
    return { mesh, mat, life: 0, maxLife: 1, from: 0, to: 1, opacity: 1, billboard: false, delay: 0 };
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

  private makeStreak(): Streak {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(6), 3));
    const mat = new THREE.LineBasicMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
    const line = new THREE.LineSegments(geo, mat);
    line.frustumCulled = false;
    line.renderOrder = 6;
    this.scene.add(line);
    return { line, mat, origin: new THREE.Vector3(), dir: new THREE.Vector3(), speed: 0, length: 0.4, life: 0, maxLife: 1 };
  }

  /** Streak = tail at `origin`, head stretched ahead along `dir` (grows a little as it flies, fades out). */
  private placeStreak(s: Streak): void {
    const k = s.life / s.maxLife;
    const len = s.length * (1.4 - k * 0.6);
    const attr = s.line.geometry.getAttribute('position') as THREE.BufferAttribute;
    attr.setXYZ(0, s.origin.x, s.origin.y, s.origin.z);
    this.tmp.copy(s.origin).addScaledVector(s.dir, len);
    attr.setXYZ(1, this.tmp.x, this.tmp.y, this.tmp.z);
    attr.needsUpdate = true;
    s.mat.opacity = 0.9 * k;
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

/**
 * Session 12: procedurally draw the radial crack pattern once into two canvases that share the same
 * jagged branches — a dark scorched layer (normal blend) and an ember-glow layer (additive).
 */
function buildCrackTextures(): { dark: THREE.CanvasTexture; glow: THREE.CanvasTexture } {
  const S = CRACK_TEX;
  const c = S / 2;
  type Seg = { pts: [number, number][]; w: number };
  const segs: Seg[] = [];
  const branch = (x: number, y: number, ang: number, len: number, w: number, depth: number): void => {
    const pts: [number, number][] = [[x, y]];
    const steps = 6 + Math.floor(Math.random() * 4);
    let a = ang;
    for (let i = 1; i <= steps; i++) {
      a += (Math.random() - 0.5) * 0.7;
      x += Math.cos(a) * (len / steps);
      y += Math.sin(a) * (len / steps);
      pts.push([x, y]);
      if (depth < 2 && i > 1 && i < steps && Math.random() < 0.3) {
        branch(x, y, a + (Math.random() < 0.5 ? -1 : 1) * (0.5 + Math.random() * 0.6), len * (0.3 + Math.random() * 0.25), w * 0.55, depth + 1);
      }
    }
    segs.push({ pts, w });
  };
  const main = 9 + Math.floor(Math.random() * 4);
  for (let i = 0; i < main; i++) {
    const a = (i / main) * Math.PI * 2 + (Math.random() - 0.5) * 0.4;
    const r0 = S * 0.03;
    branch(c + Math.cos(a) * r0, c + Math.sin(a) * r0, a, S * (0.3 + Math.random() * 0.17), S * 0.016, 0);
  }

  const make = (): [HTMLCanvasElement, CanvasRenderingContext2D] => {
    const cv = document.createElement('canvas');
    cv.width = cv.height = S;
    return [cv, cv.getContext('2d') as CanvasRenderingContext2D];
  };
  const stroke = (g: CanvasRenderingContext2D, scale: number, style: string): void => {
    g.strokeStyle = style;
    g.lineCap = 'round';
    g.lineJoin = 'round';
    for (const s of segs) {
      // taper: thick near the centre, thinner along the branch
      for (let i = 1; i < s.pts.length; i++) {
        g.lineWidth = Math.max(1, s.w * scale * (1 - (i / s.pts.length) * 0.75));
        g.beginPath();
        g.moveTo(s.pts[i - 1][0], s.pts[i - 1][1]);
        g.lineTo(s.pts[i][0], s.pts[i][1]);
        g.stroke();
      }
    }
  };

  // dark layer: scorched crater blot + soot halo + near-black fissures
  const [dc, dg] = make();
  const blot = dg.createRadialGradient(c, c, 0, c, c, S * 0.2);
  blot.addColorStop(0, 'rgba(28,16,9,0.9)');
  blot.addColorStop(0.55, 'rgba(48,28,14,0.55)');
  blot.addColorStop(1, 'rgba(60,36,18,0)');
  dg.fillStyle = blot;
  dg.fillRect(0, 0, S, S);
  stroke(dg, 2.6, 'rgba(45,26,12,0.45)');
  stroke(dg, 1, 'rgba(18,9,4,1)');

  // glow layer (additive, on black): wide red haze, orange body, hot yellow core
  const [gc, gg] = make();
  gg.fillStyle = '#000';
  gg.fillRect(0, 0, S, S);
  const hot = gg.createRadialGradient(c, c, 0, c, c, S * 0.16);
  hot.addColorStop(0, 'rgba(255,120,40,0.9)');
  hot.addColorStop(1, 'rgba(255,60,20,0)');
  gg.fillStyle = hot;
  gg.fillRect(0, 0, S, S);
  gg.filter = 'blur(6px)';
  stroke(gg, 2.8, 'rgba(200,40,10,0.75)');
  gg.filter = 'blur(2px)';
  stroke(gg, 1.2, 'rgba(255,120,30,1)');
  gg.filter = 'none';
  stroke(gg, 0.45, 'rgba(255,220,120,1)');
  // fade the glow out towards the rim so the outer crack tips are just dark
  gg.globalCompositeOperation = 'multiply';
  const rim = gg.createRadialGradient(c, c, S * 0.1, c, c, S * 0.5);
  rim.addColorStop(0, '#fff');
  rim.addColorStop(1, '#222');
  gg.fillStyle = rim;
  gg.fillRect(0, 0, S, S);

  const dark = new THREE.CanvasTexture(dc);
  const glow = new THREE.CanvasTexture(gc);
  for (const t of [dark, glow]) {
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 4;
  }
  return { dark, glow };
}

/** Session 13: soft round puff (white, tinted per sprite) for the boss smoke — built once at prewarm. */
function buildSmokeTexture(): THREE.CanvasTexture {
  const S = 64;
  const cv = document.createElement('canvas');
  cv.width = cv.height = S;
  const g = cv.getContext('2d')!;
  // a few overlapping blobs so the puff isn't a perfect circle
  for (const [x, y, r] of [
    [32, 32, 30],
    [24, 28, 18],
    [40, 26, 17],
    [34, 40, 18],
  ] as const) {
    const grd = g.createRadialGradient(x, y, 0, x, y, r);
    grd.addColorStop(0, 'rgba(255,255,255,0.55)');
    grd.addColorStop(0.6, 'rgba(255,255,255,0.22)');
    grd.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grd;
    g.fillRect(0, 0, S, S);
  }
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}
