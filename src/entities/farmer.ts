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

const COLOR_CALM = 0xffb347;
const COLOR_ALERT = 0xff4b2b;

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

  private readonly viewZone: VisionZone;
  private readonly nearZone: VisionZone;
  private readonly sprayZone: VisionZone;
  private readonly viewPivot = new THREE.Group();
  private timer = 0;
  private sweepT = 0;
  private wp = 0;
  private wpDir = 1;
  private sightLost = 0;
  private walkPhase = 0;
  private moving = 0;

  constructor(private readonly route: readonly P2[]) {
    const F = CONFIG.farmer;
    this.model = createFarmer();
    this.viewZone = new VisionZone(F.visionRange, F.visionHalfAngle, COLOR_CALM, 0.08, 0.24);
    this.nearZone = new VisionZone(F.nearRadius, Math.PI, COLOR_CALM, 0.06, 0.16);
    this.sprayZone = new VisionZone(F.sprayRange, F.sprayHalfAngle, 0xff2a2a, 0.25, 0.45);
    this.viewPivot.add(this.viewZone.mesh);
    this.model.root.add(this.viewPivot, this.nearZone.mesh, this.sprayZone.mesh);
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
    return !lineBlocked(this.pos, t.pos, cabbages, F.tightCoverRange);
  }

  /** Is the target inside the active spray mist (and not hiding tight behind a cabbage)? */
  sprayHits(t: ChickenTarget, cabbages: readonly Cabbage[]): boolean {
    if (this.state !== 'spray' || !t.visible) return false;
    const F = CONFIG.farmer;
    if (!inSector(this.pos, this.sprayYaw, F.sprayRange, F.sprayHalfAngle, t.pos)) return false;
    return !lineBlocked(this.pos, t.pos, cabbages, F.tightCoverRange);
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

    this.animate(dt);
    this.sync();
    this.model.rig?.update(dt);
    return event;
  }

  /** Freeze in place (cinematics). */
  idle(): void {
    this.setState('idle');
  }

  /** Resume patrolling after a cinematic. */
  resume(): void {
    this.setState('patrol');
  }

  private setState(s: FarmerState): void {
    this.state = s;
    this.timer = 0;
    this.sightLost = 0;
    const alert = s === 'pursue' || s === 'windup' || s === 'spray';
    this.viewZone.setColor(alert ? COLOR_ALERT : COLOR_CALM, s === 'cooldown' ? 0.4 : 1);
    this.nearZone.setColor(alert ? COLOR_ALERT : COLOR_CALM, s === 'cooldown' ? 0.4 : 1);
    this.viewZone.mesh.visible = s !== 'idle' && s !== 'windup' && s !== 'spray';
    this.nearZone.mesh.visible = s !== 'idle';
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

  private animate(dt: number): void {
    const m = this.model;
    if (this.moving > 0) {
      this.walkPhase += dt * this.moving * 2.6;
      const s = Math.sin(this.walkPhase);
      m.legL.rotation.x = s * 0.5;
      m.legR.rotation.x = -s * 0.5;
      m.armL.rotation.x = -s * 0.4;
      m.torso.position.y = 1.25 + Math.abs(Math.cos(this.walkPhase)) * 0.06;
    } else {
      m.legL.rotation.x = m.legR.rotation.x = 0;
      m.armL.rotation.x = 0;
      m.torso.position.y = 1.25;
    }
    // aim the sprayer arm: raised during windup/spray
    const aiming = this.state === 'windup' || this.state === 'spray';
    const shake = this.state === 'spray' ? Math.sin(this.timer * 50) * 0.04 : 0;
    m.armR.rotation.x += ((aiming ? -1.45 : -1.1) + shake - m.armR.rotation.x) * Math.min(1, dt * 10);
    // head follows the gaze sweep
    m.head.rotation.y = this.lookYaw - this.yaw;
    this.viewPivot.rotation.y = this.lookYaw - this.yaw;
    this.sprayZone.mesh.rotation.y = this.sprayYaw - this.yaw;
  }

  private sync(): void {
    this.model.root.position.set(this.pos.x, 0, this.pos.z);
    this.model.root.rotation.y = this.yaw;
  }
}
