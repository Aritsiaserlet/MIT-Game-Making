import * as THREE from 'three';
import { createFarmer, type FarmerModel } from '../assets/modelFactory';
import { CONFIG } from '../game/config';
import { clamp, dampAngle, dist2D, inSector, turnToward, yawTo, type P2 } from '../game/collision';
import { VisionZone } from './visionZone';

export type BossState =
  | 'dormant'
  | 'intro'
  | 'chase'
  | 'sweepWindup'
  | 'sweep'
  | 'sweepRecover'
  | 'slamWindup'
  | 'vulnerable'
  | 'defeated';

export type BossEvent = 'sweepWindup' | 'sweep' | 'slamWindup' | 'slam' | 'recovered' | null;

/** Phase 3 boss: the AI Farmer in Boss Mode. Two clearly telegraphed attacks. */
export class Boss {
  readonly model: FarmerModel;
  readonly pos: P2 = { x: 0, z: 0 };
  yaw = 0;
  state: BossState = 'dormant';
  hp: number = CONFIG.boss.maxHp;
  /** Locked sweep direction. */
  sweepYaw = 0;
  /** Has the current attack already hit the player? */
  attackLanded = false;
  private timer = 0;
  private cooldown = 0;
  private walkPhase = 0;
  private moving = 0;
  private flinch = 0;
  private push: P2 = { x: 0, z: 0 };
  private readonly cone: VisionZone;
  private readonly circle: VisionZone;
  /** Telegraph fills that grow from the centre to the full danger zone during wind-ups. */
  private readonly coneFill: VisionZone;
  private readonly circleFill: VisionZone;
  /** Own (cloned) materials so the hit flash doesn't tint other models sharing the palette. */
  private readonly flashMats: { m: THREE.MeshStandardMaterial; base: THREE.Color; col: THREE.Color }[] = [];
  private hitFlash = 0;
  /** Session 13: 0..1 red-hot "shorted out" tint once defeated. */
  private overheat = 0;
  private fallImpact = false;
  private fallImpactPending = false;

  constructor() {
    const B = CONFIG.boss;
    this.model = createFarmer();
    this.model.visor.visible = true;
    this.model.root.scale.setScalar(B.scale);
    this.model.root.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh || mesh === this.model.visor) return;
      const src = mesh.material as THREE.MeshStandardMaterial;
      if (!src.isMeshStandardMaterial) return;
      const m = src.clone();
      mesh.material = m;
      this.flashMats.push({ m, base: m.emissive.clone(), col: m.color.clone() });
    });
    // telegraphs live in world units, so undo the root scale
    this.cone = new VisionZone(B.sweepRange / B.scale, B.sweepHalfAngle, 0xff2020, 0.3, 0.5);
    this.circle = new VisionZone(B.slamRadius / B.scale, Math.PI, 0xff2020, 0.3, 0.5);
    this.coneFill = new VisionZone(B.sweepRange / B.scale, B.sweepHalfAngle, 0xff3010, 0.4, 0.55);
    this.circleFill = new VisionZone(B.slamRadius / B.scale, Math.PI, 0xff3010, 0.4, 0.55);
    this.cone.mesh.position.y = 0.06;
    this.circle.mesh.position.y = 0.07;
    this.coneFill.mesh.position.y = 0.075;
    this.circleFill.mesh.position.y = 0.08;
    this.model.root.add(this.cone.mesh, this.circle.mesh, this.coneFill.mesh, this.circleFill.mesh);
    this.reset();
  }

  get object(): THREE.Group {
    return this.model.root;
  }

  get enraged(): boolean {
    return this.hp / CONFIG.boss.maxHp < CONFIG.boss.enrageBelow;
  }

  get vulnerable(): boolean {
    return this.state === 'vulnerable';
  }

  get alive(): boolean {
    return this.state !== 'defeated';
  }

  reset(): void {
    this.hp = CONFIG.boss.maxHp;
    this.setState('dormant');
    this.model.root.visible = false;
    this.push = { x: 0, z: 0 };
    this.flinch = 0;
    this.hitFlash = 0;
    this.overheat = 0;
    this.fallImpact = this.fallImpactPending = false;
    this.applyFlash(0);
    this.model.root.rotation.set(0, 0, 0);
  }

  /** Eased 0..1 progress of the current wind-up (for the growing telegraph). */
  private windupK(total: number): number {
    const k = Math.min(1, this.timer / total);
    return 1 - (1 - k) * (1 - k);
  }

  /** Hit flash (white, `v`) layered with the defeated red-hot overheat tint (uniform changes only — no recompiles). */
  private applyFlash(v: number): void {
    const h = this.overheat;
    // flickering like a shorted circuit
    const fl = h > 0 ? 0.8 + Math.random() * 0.35 : 1;
    for (const { m, base, col } of this.flashMats) {
      const er = base.r + (1 - base.r) * v;
      const eg = base.g + (1 - base.g) * v;
      const eb = base.b + (1 - base.b) * v;
      m.emissive.setRGB(er + (0.95 - er) * h * fl, eg + (0.06 - eg) * h, eb + (0.02 - eb) * h);
      m.emissiveIntensity = 1 + v * 1.5 + h * 0.6 * fl;
      m.color.setRGB(col.r + (1 - col.r) * h * 0.75, col.g * (1 - h * 0.8), col.b * (1 - h * 0.85));
    }
  }

  /** Session 13: true once, on the frame the defeated boss slams into the ground. */
  takeFallImpact(): boolean {
    const v = this.fallImpactPending;
    this.fallImpactPending = false;
    return v;
  }

  /** Session 13: world point roughly along the fallen body (for the rising smoke). */
  bodyPointWorld(out: THREE.Vector3, k: number): THREE.Vector3 {
    // fallen backwards: the body lies behind `pos`, opposite the facing direction
    const len = 2.6 * CONFIG.boss.scale * 0.5;
    return out.set(this.pos.x - Math.sin(this.yaw) * len * k, 0.45 + Math.random() * 0.3, this.pos.z - Math.cos(this.yaw) * len * k);
  }

  /** Appear and start powering up. */
  spawn(x: number, z: number, yaw: number): void {
    this.pos.x = x;
    this.pos.z = z;
    this.yaw = yaw;
    this.model.root.visible = true;
    this.setState('intro');
    this.sync();
  }

  /** Begin fighting (after the intro cinematic). */
  engage(): void {
    this.cooldown = 0.8;
    this.setState('chase');
  }

  nozzleWorld(out: THREE.Vector3): THREE.Vector3 {
    return this.model.nozzle.getWorldPosition(out);
  }

  /** Is `p` inside the active pesticide sweep cone? */
  sweepHits(p: P2): boolean {
    return this.state === 'sweep' && inSector(this.pos, this.sweepYaw, CONFIG.boss.sweepRange, CONFIG.boss.sweepHalfAngle, p);
  }

  slamHits(p: P2): boolean {
    return dist2D(this.pos, p) < CONFIG.boss.slamRadius;
  }

  /** Apply a punch. Returns damage dealt. */
  takeHit(base: number, from: P2): number {
    if (!this.alive || this.state === 'intro' || this.state === 'dormant') return 0;
    const B = CONFIG.boss;
    const dmg = Math.round(this.vulnerable ? base * CONFIG.human.vulnerableMultiplier : base);
    this.hp = Math.max(0, this.hp - dmg);
    const dx = this.pos.x - from.x;
    const dz = this.pos.z - from.z;
    const l = Math.hypot(dx, dz) || 1;
    const p = (this.vulnerable ? B.vulnerablePush : B.punchPush) * 6;
    this.push.x = (dx / l) * p;
    this.push.z = (dz / l) * p;
    this.flinch = 1;
    this.hitFlash = 1;
    this.applyFlash(1);
    if (this.hp <= 0) this.setState('defeated');
    return dmg;
  }

  update(dt: number, player: P2): BossEvent {
    const B = CONFIG.boss;
    let ev: BossEvent = null;
    this.timer += dt;
    this.moving = 0;
    const d = dist2D(this.pos, player);
    const toPlayer = yawTo(this.pos, player);

    switch (this.state) {
      case 'dormant':
        return null;
      case 'intro':
        this.yaw = dampAngle(this.yaw, toPlayer, 4, dt);
        break;
      case 'chase': {
        this.cooldown -= dt;
        this.yaw = dampAngle(this.yaw, toPlayer, 5, dt);
        const reach = Math.max(B.slamPreferDist, B.sweepRange * 0.7);
        if (d > B.slamPreferDist * 0.8) {
          const step = Math.min(d - B.slamPreferDist * 0.8, (this.enraged ? B.enragedSpeed : B.speed) * dt);
          this.pos.x += Math.sin(this.yaw) * step;
          this.pos.z += Math.cos(this.yaw) * step;
          this.moving = 1;
        }
        if (this.cooldown <= 0 && d < reach) {
          // close -> slam; mid-range -> sweep; mix it up a little
          const slam = d < B.slamPreferDist ? Math.random() < 0.75 : Math.random() < 0.2;
          if (slam) {
            this.setState('slamWindup');
            ev = 'slamWindup';
          } else {
            this.sweepYaw = toPlayer;
            this.yaw = toPlayer;
            this.setState('sweepWindup');
            ev = 'sweepWindup';
          }
        }
        break;
      }
      case 'sweepWindup': {
        // locked aim: a fair, readable telegraph
        const pulse = 0.4 + Math.sin(this.timer * 28) * 0.2;
        this.cone.setColor(0xff2020, pulse);
        const k = this.windupK(B.sweepWindup);
        this.coneFill.mesh.scale.set(k, 1, k);
        this.coneFill.setColor(k > 0.92 ? 0xffffff : 0xff3010, 0.85);
        if (this.timer >= B.sweepWindup) {
          this.setState('sweep');
          ev = 'sweep';
        }
        break;
      }
      case 'sweep':
        if (this.timer >= B.sweepTime) this.setState('sweepRecover');
        break;
      case 'sweepRecover':
        if (this.timer >= B.sweepRecover) this.finishAttack();
        break;
      case 'slamWindup': {
        this.yaw = turnToward(this.yaw, toPlayer, 2 * dt);
        const pulse = 0.4 + Math.sin(this.timer * 28) * 0.2;
        this.circle.setColor(0xff2020, pulse);
        const k = this.windupK(B.slamWindup);
        this.circleFill.mesh.scale.set(k, 1, k);
        this.circleFill.setColor(k > 0.92 ? 0xffffff : 0xff3010, 0.85);
        if (this.timer >= B.slamWindup) {
          this.setState('vulnerable');
          ev = 'slam';
        }
        break;
      }
      case 'vulnerable':
        if (this.timer >= B.slamRecover) {
          this.finishAttack();
          ev = 'recovered';
        }
        break;
      case 'defeated':
        break;
    }

    // knockback slide
    this.pos.x += this.push.x * dt;
    this.pos.z += this.push.z * dt;
    const decay = Math.exp(-8 * dt);
    this.push.x *= decay;
    this.push.z *= decay;
    const lim = CONFIG.world.halfSize - 1;
    this.pos.x = clamp(this.pos.x, -lim, lim);
    this.pos.z = clamp(this.pos.z, -lim, lim);

    this.animate(dt);
    this.sync();
    this.model.rig?.update(dt);
    return ev;
  }

  private finishAttack(): void {
    const B = CONFIG.boss;
    this.cooldown = this.enraged ? B.enragedCooldown : B.attackCooldown;
    this.setState('chase');
  }

  private setState(s: BossState): void {
    this.state = s;
    this.timer = 0;
    this.attackLanded = false;
    this.cone.mesh.visible = s === 'sweepWindup' || s === 'sweep';
    this.circle.mesh.visible = s === 'slamWindup';
    this.coneFill.mesh.visible = s === 'sweepWindup';
    this.circleFill.mesh.visible = s === 'slamWindup';
    this.coneFill.mesh.scale.set(0.001, 1, 0.001);
    this.circleFill.mesh.scale.set(0.001, 1, 0.001);
    if (s === 'sweep') this.cone.setColor(0xffffff, 0.35);
    this.cone.mesh.rotation.y = 0;
  }

  /**
   * Heavy stomping walk, hot-headed rage shakes (intro + enraged), torso wound back then whipped across for
   * the sweep, arms raised overhead then hammered down for the slam, slumped daze, flinch on every punch.
   */
  private animate(dt: number): void {
    const m = this.model;
    const B = CONFIG.boss;
    const t = this.timer;
    let swing = 0;
    let stomp = 0;
    if (this.moving > 0) {
      this.walkPhase += dt * (this.enraged ? 7.5 : 6);
      swing = Math.sin(this.walkPhase);
      stomp = Math.abs(Math.cos(this.walkPhase));
    }
    const walkK = this.moving > 0 ? 1 : 0;
    m.legL.rotation.x += (swing * 0.55 - m.legL.rotation.x) * Math.min(1, dt * 16);
    m.legR.rotation.x += (-swing * 0.55 - m.legR.rotation.x) * Math.min(1, dt * 16);
    this.flinch = Math.max(0, this.flinch - dt * 6);
    if (this.state === 'defeated') this.overheat = Math.min(1, this.overheat + dt * 7);
    if (this.hitFlash > 0 || this.overheat > 0) {
      this.hitFlash = Math.max(0, this.hitFlash - dt * 9);
      this.applyFlash(this.hitFlash > 0.5 ? 1 : this.hitFlash * 2);
    }
    // hot-headed: when enraged the whole upper body trembles and the head jerks about
    const rage = this.enraged && this.state !== 'defeated' && this.state !== 'vulnerable' ? 1 : 0;
    const now = performance.now() / 1000;
    let armL = -swing * 0.45 * walkK;
    let armR = -1.1;
    let lean = -this.flinch * 0.35 + walkK * 0.08;
    let twist = -swing * 0.14 * walkK;
    let roll = swing * 0.06 * walkK;
    let y = 1.25 + stomp * 0.1 * walkK;
    let headX = this.flinch * -0.4 + Math.sin(this.walkPhase * 2) * 0.05 * walkK;
    let headY = rage ? Math.sin(now * 23) * 0.18 + Math.sin(now * 37) * 0.08 : 0;
    let headZ = rage ? Math.sin(now * 29) * 0.1 : 0;
    switch (this.state) {
      case 'intro':
        // powering up: fists to the sky, shaking with fury
        armL = -2.6 + Math.sin(t * 20) * 0.1;
        armR = -2.6 - Math.sin(t * 20) * 0.1;
        lean = -0.15 + Math.sin(t * 31) * 0.03;
        headY = Math.sin(t * 24) * 0.22;
        headZ = Math.sin(t * 17) * 0.12;
        headX = -0.25;
        break;
      case 'sweepWindup': {
        // wind the torso back to the right, sprayer cocked
        const k = Math.min(1, t / B.sweepWindup);
        armR = -1.1 - k * 0.5;
        armL = -0.4 * k;
        lean = -0.12 * k;
        twist = 0.55 * k + Math.sin(t * 40) * 0.02 * k;
        y = 1.25 - 0.08 * k;
        break;
      }
      case 'sweep': {
        // whip across the cone
        const k = Math.min(1, t / B.sweepTime);
        armR = -1.5 + Math.sin(t * 50) * 0.05;
        armL = -0.5;
        twist = 0.55 - k * 1.1;
        lean = 0.05;
        y = 1.2;
        break;
      }
      case 'sweepRecover':
        twist = -0.55 * (1 - Math.min(1, t / B.sweepRecover));
        armL = -0.3;
        break;
      case 'slamWindup': {
        const k = Math.min(1, t / B.slamWindup);
        armL = armR = -2.9 * k;
        lean = -0.3 * k + Math.sin(t * 45) * 0.03 * k;
        y = 1.25 + k * 0.18;
        headX = -0.3 * k;
        break;
      }
      case 'vulnerable': {
        if (t < 0.18) {
          // the hammer-fist slam lands: body folds forward, arms smash down
          const k = t / 0.18;
          armL = armR = -2.9 + k * 2.7;
          lean = 0.85 * k;
          y = 1.25 - 0.3 * k;
        } else {
          // slumped over, dazed
          armL = armR = -0.6 + Math.sin(t * 3) * 0.05;
          lean = 0.55 + Math.sin(t * 6) * 0.05;
          y = 1.1;
          headZ = Math.sin(t * 7) * 0.3;
          headY = Math.sin(t * 3.5) * 0.2;
        }
        twist = 0;
        roll = Math.sin(t * 3.5) * 0.06;
        break;
      }
      case 'defeated':
        // thrown backwards: arms fling up, back arched
        armL = -2.3;
        armR = -2.0;
        lean = -0.2;
        y = 0.9;
        twist = roll = headY = headZ = 0;
        break;
    }
    if (rage && this.state !== 'intro') {
      lean += Math.sin(now * 41) * 0.02;
      roll += Math.sin(now * 33) * 0.025;
    }
    const r = Math.min(1, dt * 14);
    const fast = this.state === 'vulnerable' && t < 0.18 ? 1 : r;
    m.armL.rotation.x += (armL - m.armL.rotation.x) * fast;
    m.armR.rotation.x += (armR - m.armR.rotation.x) * fast;
    m.torso.rotation.x += (lean - m.torso.rotation.x) * fast;
    m.torso.rotation.y += (twist - m.torso.rotation.y) * r;
    m.torso.rotation.z += (roll - m.torso.rotation.z) * r;
    m.torso.position.y += (y - m.torso.position.y) * fast;
    m.head.rotation.x += (headX - m.head.rotation.x) * r;
    m.head.rotation.y = headY;
    m.head.rotation.z = headZ;
    const vis = this.state === 'vulnerable' ? 0.6 + Math.sin(t * 12) * 0.6 : 2.2 + Math.sin(t * 8) * 0.6 + (rage ? Math.abs(Math.sin(now * 19)) * 1.4 : 0);
    (m.visor.material as THREE.MeshStandardMaterial).emissiveIntensity = Math.max(0.1, vis);
    // cone is authored in local space; sweep direction is locked in world space
    this.cone.mesh.rotation.y = this.sweepYaw - this.yaw;
    this.coneFill.mesh.rotation.y = this.cone.mesh.rotation.y;
    m.rig?.setAnim(
      this.state === 'defeated' ? 'fall'
      : this.state === 'vulnerable' ? 'stunned'
      : this.state === 'sweep' ? 'attack'
      : this.state === 'sweepWindup' || this.state === 'slamWindup' ? 'windup'
      : this.state === 'intro' ? 'celebrate'
      : this.moving > 0 ? (this.enraged ? 'run' : 'walk')
      : 'idle',
    );
  }

  /** World-space point on the boss's chest (for hit sparks). */
  chestWorld(out: THREE.Vector3): THREE.Vector3 {
    return this.model.torso.getWorldPosition(out).setY(out.y + 0.6 * CONFIG.boss.scale);
  }

  private sync(): void {
    this.model.root.position.set(this.pos.x, 0, this.pos.z);
    this.model.root.rotation.y = this.yaw;
    if (this.state === 'defeated') {
      // Session 13: topples straight over (accelerating like a falling tree), slams flat, small bounce
      const T = 0.4;
      const t = this.timer;
      const k = Math.min(1, (t / T) * (t / T));
      if (t >= T && !this.fallImpact) {
        this.fallImpact = true;
        this.fallImpactPending = true;
      }
      const bounce = t > T ? Math.sin(Math.min(1, (t - T) / 0.22) * Math.PI) * 0.1 : 0;
      this.model.root.rotation.set(-(Math.PI / 2) * k + bounce, this.yaw, 0.16 * k, 'YXZ');
    } else this.model.root.rotation.order = 'XYZ';
  }
}
