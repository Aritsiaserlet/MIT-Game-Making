import * as THREE from 'three';
import { createFarmer, type FarmerModel } from '../assets/modelFactory';
import { CONFIG } from '../game/config';
import { dampAngle, dist2D, inSector, turnToward, yawTo, type P2 } from '../game/collision';
import { lineBlocked } from '../game/sight';
import type { Cabbage } from './cabbage';
import type { ChickenTarget } from './chicken';
import { VisionZone } from './visionZone';

export type FarmerState = 'patrol' | 'pursue' | 'windup' | 'spray' | 'cooldown' | 'idle';
export type FarmerEvent = 'alert' | 'windup' | 'spray' | null;

/** Tall pesticide farmer: elevated sweeping view, telegraphed spray attack. */
export class Farmer {
  readonly model: FarmerModel;
  readonly pos: P2 = { x: 0, z: 0 };
  yaw = 0;
  state: FarmerState = 'patrol';
  /** Direction the farmer is looking (body yaw + sweep). */
  lookYaw = 0;
  /** Locked spray direction during the spray. */
  sprayYaw = 0;

  /** Red spray-attack telegraph (kept). Session 9 removed the gaze / near-awareness ground decals. */
  private readonly sprayZone: VisionZone;
  private timer = 0;
  private sweepT = 0;
  private wp = 0;
  private wpDir = 1;
  private sightLost = 0;
  private walkPhase = 0;
  private moving = 0;
  /** "Hey!" jolt when it spots you (1 -> 0). */
  private jolt = 0;
  private clock = 0;
  /**
   * Phase 1: any cover on the sight line hides you, even from the farmer's elevated view.
   * Off (Phase 2) = only cover you're pressed up against (CONFIG.farmer.tightCoverRange) counts.
   */
  fullCover = true;

  constructor(private readonly route: readonly P2[]) {
    const F = CONFIG.farmer;
    this.model = createFarmer();
    this.sprayZone = new VisionZone(F.sprayRange, F.sprayHalfAngle, 0xff2a2a, 0.25, 0.45);
    this.model.root.add(this.sprayZone.mesh);
    this.sprayZone.mesh.position.y = 0.05;
    this.reset();
  }

  get object(): THREE.Group {
    return this.model.root;
  }

  get alerted(): boolean {
    return this.state === 'pursue' || this.state === 'windup' || this.state === 'spray';
  }

  get watching(): boolean {
    return this.state !== 'idle';
  }

  reset(): void {
    const s = this.route[0];
    this.pos.x = s.x;
    this.pos.z = s.z;
    this.wp = 1 % this.route.length;
    this.wpDir = 1;
    this.yaw = yawTo(s, this.route[this.wp]);
    this.lookYaw = this.yaw;
    this.sweepT = 0;
    this.sightLost = 0;
    this.jolt = 0;
    this.setState('patrol');
    this.sync();
  }

  /** Target inside the gaze zone (ignoring cabbage cover). */
  inView(t: ChickenTarget): boolean {
    const F = CONFIG.farmer;
    if (!t.visible || !this.watching) return false;
    return inSector(this.pos, this.lookYaw, F.visionRange, F.visionHalfAngle, t.pos) || dist2D(this.pos, t.pos) < F.nearRadius;
  }

  canSee(t: ChickenTarget, cabbages: readonly Cabbage[]): boolean {
    if (!t.visible) return false;
    const F = CONFIG.farmer;
    const inView =
      inSector(this.pos, this.lookYaw, F.visionRange, F.visionHalfAngle, t.pos) || dist2D(this.pos, t.pos) < F.nearRadius;
    if (!inView) return false;
    return !lineBlocked(this.pos, t.pos, cabbages, this.coverRange);
  }

  /** undefined = full line-of-sight occlusion; a number = only tight cover within that range counts. */
  private get coverRange(): number | undefined {
    return this.fullCover ? undefined : CONFIG.farmer.tightCoverRange;
  }

  /** Is the target inside the active spray mist (and not hiding tight behind a cabbage)? */
  sprayHits(t: ChickenTarget, cabbages: readonly Cabbage[]): boolean {
    if (this.state !== 'spray' || !t.visible) return false;
    const F = CONFIG.farmer;
    if (!inSector(this.pos, this.sprayYaw, F.sprayRange, F.sprayHalfAngle, t.pos)) return false;
    return !lineBlocked(this.pos, t.pos, cabbages, this.coverRange);
  }

  /** World position + direction of the spray nozzle (for mist particles). */
  nozzleWorld(out: THREE.Vector3): THREE.Vector3 {
    return this.model.nozzle.getWorldPosition(out);
  }

  update(dt: number, target: ChickenTarget, cabbages: readonly Cabbage[]): FarmerEvent {
    const F = CONFIG.farmer;
    let event: FarmerEvent = null;
    this.timer += dt;
    this.moving = 0;
    const sees = this.canSee(target, cabbages);

    switch (this.state) {
      case 'patrol': {
        const goal = this.route[this.wp];
        if (this.walkTo(goal, F.patrolSpeed, dt)) this.nextWaypoint();
        this.sweepT += dt * F.sweepSpeed;
        this.lookYaw = this.yaw + Math.sin(this.sweepT) * F.sweepAngle;
        if (sees) {
          this.setState('pursue');
          event = 'alert';
        }
        break;
      }
      case 'pursue': {
        if (sees) this.sightLost = 0;
        else this.sightLost += dt;
        this.walkTo(target.pos, F.pursueSpeed, dt);
        this.lookYaw = dampAngle(this.lookYaw, this.yaw, 8, dt);
        if (sees && dist2D(this.pos, target.pos) < F.sprayRange * 0.85) {
          this.setState('windup');
          event = 'windup';
        } else if (this.sightLost > F.loseSightTime) {
          this.setState('patrol');
        }
        break;
      }
      case 'windup': {
        // turn (rate-limited, so you can dodge) toward the target
        this.yaw = turnToward(this.yaw, yawTo(this.pos, target.pos), F.windupTurnSpeed * dt);
        this.lookYaw = this.yaw;
        this.sprayYaw = this.yaw;
        const pulse = 0.55 + Math.sin(this.timer * 30) * 0.45;
        this.sprayZone.setColor(0xff2a2a, pulse);
        if (this.timer >= F.windupTime) {
          this.setState('spray');
          event = 'spray';
        }
        break;
      }
      case 'spray':
        this.lookYaw = this.yaw;
        if (this.timer >= F.sprayTime) this.setState('cooldown');
        break;
      case 'cooldown':
        this.lookYaw = this.yaw;
        if (this.timer >= F.cooldown) {
          if (sees) {
            this.setState('pursue');
            event = 'alert';
          } else this.setState('patrol');
        }
        break;
      case 'idle':
        break;
    }

    if (event === 'alert') this.jolt = 1;
    this.animate(dt);
    this.sync();
    this.model.rig?.update(dt);
    return event;
  }

  /** Freeze in place (cinematics). */
  idle(): void {
    this.setState('idle');
  }

  /** Session 11 grace period: stop pursuing / cancel a spray and go back to the patrol sweep. */
  calmDown(): void {
    if (this.state === 'pursue' || this.state === 'windup' || this.state === 'spray' || this.state === 'cooldown') this.setState('patrol');
  }

  /** Resume patrolling after a cinematic. */
  resume(): void {
    this.setState('patrol');
  }

  private setState(s: FarmerState): void {
    this.state = s;
    this.timer = 0;
    this.sightLost = 0;
    this.sprayZone.mesh.visible = s === 'windup' || s === 'spray';
    if (s === 'spray') this.sprayZone.setColor(0xffffff, 0.5);
  }

  private nextWaypoint(): void {
    if (this.route.length < 2) return;
    if (this.wp + this.wpDir >= this.route.length || this.wp + this.wpDir < 0) this.wpDir *= -1;
    this.wp += this.wpDir;
  }

  private walkTo(goal: P2, speed: number, dt: number): boolean {
    const d = dist2D(this.pos, goal);
    if (d < 0.3) return true;
    this.yaw = dampAngle(this.yaw, yawTo(this.pos, goal), 4, dt);
    const step = Math.min(d, speed * dt);
    this.pos.x += Math.sin(this.yaw) * step;
    this.pos.z += Math.cos(this.yaw) * step;
    const lim = CONFIG.world.halfSize - 1;
    this.pos.x = Math.max(-lim, Math.min(lim, this.pos.x));
    this.pos.z = Math.max(-lim, Math.min(lim, this.pos.z));
    this.moving = speed;
    return false;
  }

  /** Rolling farmer's walk, "Hey!" jolt, braced wind-up, rocking spray recoil, slumped cooldown. */
  private animate(dt: number): void {
    const m = this.model;
    this.clock += dt;
    this.jolt = Math.max(0, this.jolt - dt * 2.5);
    const st = this.state;
    let swing = 0;
    let bob = 0;
    if (this.moving > 0) {
      this.walkPhase += dt * this.moving * 2.6;
      swing = Math.sin(this.walkPhase);
      bob = Math.abs(Math.cos(this.walkPhase));
    }
    const walkK = this.moving > 0 ? Math.min(1, this.moving / CONFIG.farmer.patrolSpeed) : 0;
    const hurry = st === 'pursue' ? 1 : 0;
    m.legL.rotation.x = swing * (0.5 + hurry * 0.15);
    m.legR.rotation.x = -swing * (0.5 + hurry * 0.15);
    m.armL.rotation.x = -swing * (0.4 + hurry * 0.2) * walkK;
    m.armL.rotation.z = 0;
    // GLB rig: free arm bends more on the forward swing (and when hurrying), like a real stride
    let elbow = 0.3 + Math.max(0, swing) * 0.35 * walkK + hurry * 0.35;
    // heavy, rolling gait: torso bobs, sways over the planted leg and counter-twists against the stride
    const breathe = Math.sin(this.clock * 1.8) * 0.012;
    let ty = 1.25 + bob * 0.07 * walkK + breathe;
    let lean = hurry * 0.12 * walkK;
    let twist = -swing * 0.12 * walkK;
    let roll = swing * 0.05 * walkK;
    let nod = Math.sin(this.walkPhase * 2) * 0.05 * walkK;
    const t = this.timer;
    if (st === 'windup') {
      // plant the feet, rear back and brace for the spray
      const k = Math.min(1, t / CONFIG.farmer.windupTime);
      lean = -0.18 * k;
      ty = 1.25 - 0.06 * k;
      twist = 0.12 * k + Math.sin(t * 40) * 0.015;
      m.legL.rotation.x = -0.25 * k;
      m.legR.rotation.x = 0.2 * k;
      m.armL.rotation.x = -0.5 * k;
      m.armL.rotation.z = 0.3 * k;
      elbow = 0.3 + 0.9 * k; // free hand comes up to steady the sprayer
      nod = 0.1 * k;
    } else if (st === 'spray') {
      // rocking back against the pressure of the sprayer, swinging it slightly side to side
      lean = -0.1 + Math.sin(t * 9) * 0.05;
      twist = Math.sin(t * 3.2) * 0.12;
      roll = Math.sin(t * 9) * 0.025;
      ty = 1.22 + Math.sin(t * 18) * 0.012;
      m.legL.rotation.x = -0.25;
      m.legR.rotation.x = 0.2;
      m.armL.rotation.x = -0.6;
      m.armL.rotation.z = 0.35;
      elbow = 1.2 + Math.sin(t * 18) * 0.05;
    } else if (st === 'cooldown') {
      // catching his breath: shoulders slump, chest heaves
      lean = 0.1 + Math.sin(t * 5) * 0.03;
      ty = 1.22 + Math.sin(t * 5) * 0.015;
      nod = 0.15;
    }
    if (m.elbowL) m.elbowL.rotation.x += (elbow - m.elbowL.rotation.x) * Math.min(1, dt * 10);
    // "Hey!": jerk upright and push the head forward
    lean -= Math.sin(this.jolt * Math.PI) * 0.18;
    nod += Math.sin(this.jolt * Math.PI) * 0.25;
    const r = Math.min(1, dt * 12);
    m.torso.position.y += (ty - m.torso.position.y) * r;
    m.torso.rotation.x += (lean - m.torso.rotation.x) * r;
    m.torso.rotation.y += (twist - m.torso.rotation.y) * r;
    m.torso.rotation.z += (roll - m.torso.rotation.z) * r;
    // aim the sprayer arm: raised during windup/spray
    const aiming = st === 'windup' || st === 'spray';
    const shake = st === 'spray' ? Math.sin(t * 50) * 0.04 : 0;
    m.armR.rotation.x += ((aiming ? -1.45 : -1.1) + shake - m.armR.rotation.x) * Math.min(1, dt * 10);
    // head follows the gaze sweep
    m.head.rotation.y = this.lookYaw - this.yaw - m.torso.rotation.y;
    m.head.rotation.x = nod;
    this.sprayZone.mesh.rotation.y = this.sprayYaw - this.yaw;
    m.rig?.setAnim(
      st === 'spray' ? 'attack' : st === 'windup' ? 'windup' : this.moving > 0 ? (st === 'pursue' ? 'run' : 'walk') : 'idle',
      this.moving > 0 ? 0.6 + walkK * 0.4 : 1,
    );
  }

  private sync(): void {
    this.model.root.position.set(this.pos.x, 0, this.pos.z);
    this.model.root.rotation.y = this.yaw;
  }
}
