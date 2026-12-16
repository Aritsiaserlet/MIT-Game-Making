import * as THREE from 'three';
import { createChicken, type ChickenModel } from '../assets/modelFactory';
import { CONFIG } from '../game/config';
import { dampAngle, dist2D, inSector, pushOutOfCircle, wrapAngle, yawTo, type P2 } from '../game/collision';
import { lineBlocked } from '../game/sight';
import type { Cabbage } from './cabbage';
import { VisionZone } from './visionZone';

export type ChickenState = 'patrol' | 'peck' | 'alert' | 'chase' | 'search' | 'grabbing' | 'eating' | 'stunned';
export type ChickenEvent = 'alert' | 'grab' | 'lost' | null;

export interface ChickenTarget {
  pos: P2;
  /** False while hatching / invulnerable / already grabbed. */
  grabbable: boolean;
  /** False when the target should not be noticed at all (cinematics, dead). */
  visible: boolean;
}

const COLOR_CALM = 0xffe066;
const COLOR_ALERT = 0xff5a3c;
const NO_TARGET: ChickenTarget = { pos: { x: 9999, z: 9999 }, visible: false, grabbable: false };

/** Ground-level hunter: patrols rows, sees in a forward cone blocked by cabbages. */
export class Chicken {
  readonly model: ChickenModel;
  readonly zone: VisionZone;
  readonly pos: P2 = { x: 0, z: 0 };
  yaw = 0;
  state: ChickenState = 'patrol';
  private timer = 0;
  private wp = 0;
  private wpDir = 1;
  private sightLost = 0;
  private lastSeen: P2 = { x: 0, z: 0 };
  private walkPhase = 0;
  private moving = 0;
  private auraT = Math.random() * 10;
  /** Knocked-over gag: total stun time (0 = normal stun) and current roll 0..1. */
  private flipDur = 0;
  private flip = 0;
  private flipSlide: P2 = { x: 0, z: 0 };
  /** Happy hopping after being cured (seconds left). */
  private joy = 0;
  private hop = 0;
  /** Purified by the butterfly's weapon: friendly forever, never attacks. */
  cured = false;
  /** Phase 2: weapon hits left before this chicken is freed. */
  hp: number = CONFIG.butterfly.chickenHitsToCure;
  /** Short stagger after a weapon hit (0 = normal stun timing) + knockback slide. */
  private staggerDur = 0;
  private slide: P2 = { x: 0, z: 0 };
  /** 0..1 recoil pulse after a weapon hit (body leans back, flashes). */
  private recoil = 0;
  /** Inactive chickens are hidden and skipped (Phase 2 reinforcements). */
  active = true;

  constructor(private readonly route: readonly P2[]) {
    this.model = createChicken();
    this.zone = new VisionZone(CONFIG.chicken.visionRange, CONFIG.chicken.visionHalfAngle, COLOR_CALM);
    this.model.root.add(this.zone.mesh);
    this.reset();
  }

  get object(): THREE.Group {
    return this.model.root;
  }

  get alerted(): boolean {
    return this.state === 'alert' || this.state === 'chase' || this.state === 'grabbing' || this.state === 'eating';
  }

  reset(): void {
    const start = this.route[0];
    this.pos.x = start.x;
    this.pos.z = start.z;
    this.wp = 1 % this.route.length;
    this.wpDir = 1;
    this.yaw = yawTo(start, this.route[this.wp]);
    this.state = 'patrol';
    this.timer = 0;
    this.sightLost = 0;
    this.cured = false;
    this.hp = CONFIG.butterfly.chickenHitsToCure;
    this.staggerDur = 0;
    this.slide = { x: 0, z: 0 };
    this.recoil = 0;
    this.flipDur = 0;
    this.flip = 0;
    this.flipSlide = { x: 0, z: 0 };
    this.joy = 0;
    this.hop = 0;
    this.model.root.rotation.set(0, 0, 0);
    this.setMindControl(true);
    this.zone.mesh.visible = true;
    this.zone.setColor(COLOR_CALM);
    this.model.head.rotation.set(0, 0, 0);
    this.model.bodyPivot.rotation.set(0, 0, 0);
    this.sync();
  }

  setActive(on: boolean): void {
    this.active = on;
    this.model.root.visible = on;
  }

  /**
   * Phase 2 weapon hit: lose 1 hp. If hp remains, the chicken is knocked back away from
   * `from` and staggers briefly (gives the butterfly time to back off). Returns true when freed.
   */
  takeHit(from: P2): boolean {
    if (!this.hostile) return false;
    this.hp = Math.max(0, this.hp - 1);
    if (this.hp <= 0) {
      this.cure();
      return true;
    }
    const B = CONFIG.butterfly;
    const dx = this.pos.x - from.x;
    const dz = this.pos.z - from.z;
    const l = Math.hypot(dx, dz) || 1;
    this.flipDur = 0;
    this.flip = 0;
    this.setState('stunned');
    this.staggerDur = B.hitStagger;
    this.slide = { x: (dx / l) * B.hitKnockback, z: (dz / l) * B.hitKnockback };
    this.recoil = 1;
    // face the attacker while being shoved back
    this.yaw = Math.atan2(-dx, -dz);
    return false;
  }

  /** Purify: drop the aura, stop hunting, wander happily. */
  cure(): void {
    this.cured = true;
    this.hp = 0;
    this.staggerDur = 0;
    this.flipDur = 0;
    this.flip = 0;
    this.setMindControl(false);
    this.setState('patrol');
    this.joy = 1.8;
  }

  /** Is this chicken still a threat? */
  get hostile(): boolean {
    return this.active && !this.cured;
  }

  private setMindControl(on: boolean): void {
    this.model.aura.visible = on;
    this.model.eyeMat.color.setHex(on ? 0xff2a2a : 0x222222);
    this.model.eyeMat.emissive.setHex(on ? 0xff1010 : 0x000000);
  }

  /** Can this chicken currently see the target? */
  canSee(t: ChickenTarget, cabbages: readonly Cabbage[], wide = false): boolean {
    if (!t.visible || !this.hostile) return false;
    const C = CONFIG.chicken;
    const range = wide ? C.visionRange * 1.35 : C.visionRange;
    const half = wide ? Math.PI : C.visionHalfAngle;
    if (!inSector(this.pos, this.yaw, range, half, t.pos)) return false;
    return !lineBlocked(this.pos, t.pos, cabbages);
  }

  /** Target inside the vision cone (ignoring cabbage cover). */
  inView(t: ChickenTarget): boolean {
    const C = CONFIG.chicken;
    return t.visible && this.hostile && this.watching && inSector(this.pos, this.yaw, C.visionRange, C.visionHalfAngle, t.pos);
  }

  /** Is the chicken's vision currently active (for "Hidden" checks)? */
  get watching(): boolean {
    return this.state !== 'stunned' && this.state !== 'eating';
  }

  update(dt: number, target: ChickenTarget, cabbages: readonly Cabbage[]): ChickenEvent {
    const C = CONFIG.chicken;
    if (!this.active) return null;
    if (this.cured) target = NO_TARGET;
    this.auraT += dt;
    if (this.joy > 0) this.joy = Math.max(0, this.joy - dt);
    if (this.recoil > 0) this.recoil = Math.max(0, this.recoil - dt * 3);
    if (this.model.aura.visible) {
      const k = 1 + Math.sin(this.auraT * 5) * 0.06;
      this.model.aura.scale.set(k, k, k);
      this.model.aura.rotation.y = this.auraT * 1.5;
    }
    let event: ChickenEvent = null;
    this.timer += dt;
    this.moving = 0;

    switch (this.state) {
      case 'patrol': {
        const goal = this.route[this.wp];
        if (this.walkTo(goal, C.patrolSpeed, dt, cabbages)) this.nextWaypoint();
        if (Math.random() < C.peckChance * dt) this.setState('peck');
        if (this.canSee(target, cabbages)) event = this.spot(target);
        break;
      }
      case 'peck': {
        // look around a little while pecking (cone sways)
        this.yaw += Math.sin(this.timer * 3) * dt * 0.9;
        if (this.timer > C.peckTime) this.setState('patrol');
        if (this.canSee(target, cabbages)) event = this.spot(target);
        break;
      }
      case 'alert': {
        this.yaw = dampAngle(this.yaw, yawTo(this.pos, target.pos), 12, dt);
        if (this.timer > C.alertTime) this.setState('chase');
        break;
      }
      case 'chase': {
        if (this.canSee(target, cabbages, true)) {
          this.sightLost = 0;
          this.lastSeen = { ...target.pos };
        } else {
          this.sightLost += dt;
        }
        const goal = this.sightLost > 0 ? this.lastSeen : target.pos;
        this.walkTo(goal, C.chaseSpeed, dt, cabbages, 0.05);
        if (target.grabbable && target.visible && dist2D(this.pos, target.pos) < C.grabRange) {
          this.setState('grabbing');
          event = 'grab';
        } else if (this.sightLost > C.loseSightTime || (this.sightLost > 0 && dist2D(this.pos, this.lastSeen) < 0.3)) {
          this.setState('search');
          event = 'lost';
        }
        break;
      }
      case 'search': {
        this.yaw += dt * 2.2;
        if (this.timer > 1.4) this.returnToRoute();
        else if (this.canSee(target, cabbages)) event = this.spot(target);
        break;
      }
      case 'grabbing':
        // held still; the Game drives the struggle QTE
        this.model.wingL.rotation.z = Math.sin(this.timer * 30) * 0.6;
        this.model.wingR.rotation.z = -Math.sin(this.timer * 30) * 0.6;
        this.model.head.rotation.x = Math.sin(this.timer * 22) * 0.15;
        break;
      case 'eating':
        this.model.head.rotation.x = 0.4 + Math.sin(this.timer * 16) * 0.35;
        break;
      case 'stunned':
        if (this.flipDur > 0) {
          this.updateFlip(dt, cabbages);
        } else if (this.staggerDur > 0) {
          this.updateStagger(dt, cabbages);
          if (this.timer > this.staggerDur) {
            // shake it off and come straight back for the butterfly
            this.staggerDur = 0;
            this.model.head.rotation.set(0, 0, 0);
            this.model.bodyPivot.rotation.set(0, 0, 0);
            if (this.canSee(target, cabbages, true)) event = this.spot(target);
            else this.returnToRoute();
          }
          break;
        } else {
          this.model.head.rotation.z = Math.sin(this.timer * 8) * 0.4;
          this.model.bodyPivot.rotation.z = Math.sin(this.timer * 8) * 0.1;
        }
        if (this.timer > (this.flipDur > 0 ? this.flipDur : C.stunTime)) {
          this.model.head.rotation.z = 0;
          this.model.bodyPivot.rotation.z = 0;
          this.model.legL.rotation.x = this.model.legR.rotation.x = 0;
          this.flipDur = 0;
          this.flip = 0;
          this.returnToRoute();
        }
        break;
    }

    this.animate(dt);
    this.sync();
    this.model.rig?.update(dt);
    return event;
  }

  /** Called when the player escapes the struggle. */
  stun(): void {
    this.flipDur = 0;
    this.staggerDur = 0;
    this.flip = 0;
    this.setState('stunned');
  }

  /** Breakout gag: thrown onto its back, feet in the air for `downTime` s, then gets up. */
  knockOver(downTime = 2): void {
    this.setState('stunned');
    this.staggerDur = 0;
    this.flipDur = downTime + 0.45;
    this.flip = 0;
    // slide backwards (away from where the caterpillar was flung)
    this.flipSlide = { x: -Math.sin(this.yaw) * 3, z: -Math.cos(this.yaw) * 3 };
  }

  /** Knocked back by a weapon hit: slide away, body jolts, wings flail. */
  private updateStagger(dt: number, cabbages: readonly Cabbage[]): void {
    this.pos.x += this.slide.x * dt;
    this.pos.z += this.slide.z * dt;
    const decay = Math.exp(-9 * dt);
    this.slide.x *= decay;
    this.slide.z *= decay;
    for (const c of cabbages) if (c.radius > 0) pushOutOfCircle(this.pos, CONFIG.chicken.radius, c.pos, c.radius);
    const lim = CONFIG.world.halfSize - 0.6;
    this.pos.x = Math.max(-lim, Math.min(lim, this.pos.x));
    this.pos.z = Math.max(-lim, Math.min(lim, this.pos.z));
    const m = this.model;
    const t = this.timer;
    m.bodyPivot.rotation.x = -0.45 * this.recoil;
    m.head.rotation.x = -0.6 * this.recoil;
    m.head.rotation.z = Math.sin(t * 30) * 0.3 * (1 - t / Math.max(0.01, this.staggerDur));
    m.wingL.rotation.z = Math.sin(t * 40) * 0.9;
    m.wingR.rotation.z = -Math.sin(t * 40) * 0.9;
  }

  /** 0..1 flash amount right after a weapon hit (for the Game's HP pips etc.). */
  get hitFlash(): number {
    return this.recoil;
  }

  private updateFlip(dt: number, cabbages: readonly Cabbage[]): void {
    const t = this.timer;
    const getUp = this.flipDur - 0.35;
    // roll over fast, stay down, roll back up
    this.flip = t < 0.22 ? t / 0.22 : t < getUp ? 1 : Math.max(0, 1 - (t - getUp) / 0.35);
    this.pos.x += this.flipSlide.x * dt;
    this.pos.z += this.flipSlide.z * dt;
    const decay = Math.exp(-6 * dt);
    this.flipSlide.x *= decay;
    this.flipSlide.z *= decay;
    for (const c of cabbages) if (c.radius > 0) pushOutOfCircle(this.pos, CONFIG.chicken.radius, c.pos, c.radius);
    const lim = CONFIG.world.halfSize - 0.6;
    this.pos.x = Math.max(-lim, Math.min(lim, this.pos.x));
    this.pos.z = Math.max(-lim, Math.min(lim, this.pos.z));
    // legs kick at the sky, head lolls
    const m = this.model;
    const kick = t < getUp ? Math.sin(t * 22) * 0.7 : 0;
    m.legL.rotation.x = kick;
    m.legR.rotation.x = -kick;
    m.head.rotation.z = Math.sin(t * 5) * 0.35 * this.flip;
    m.wingL.rotation.z = Math.sin(t * 18) * 0.5 * this.flip;
    m.wingR.rotation.z = -Math.sin(t * 18) * 0.5 * this.flip;
  }

  eat(): void {
    this.setState('eating');
  }

  private spot(t: ChickenTarget): ChickenEvent {
    this.lastSeen = { ...t.pos };
    this.sightLost = 0;
    this.setState('alert');
    return 'alert';
  }

  private setState(s: ChickenState): void {
    this.state = s;
    this.timer = 0;
    const alert = s === 'alert' || s === 'chase' || s === 'grabbing' || s === 'eating';
    this.zone.setColor(alert ? COLOR_ALERT : COLOR_CALM, s === 'search' ? 0.7 : 1);
    this.zone.mesh.visible = !this.cured && s !== 'stunned' && s !== 'grabbing' && s !== 'eating';
    if (s !== 'peck') this.model.head.rotation.x = 0;
  }

  private returnToRoute(): void {
    // nearest waypoint
    let best = 0;
    let bd = Infinity;
    this.route.forEach((p, i) => {
      const d = dist2D(p, this.pos);
      if (d < bd) {
        bd = d;
        best = i;
      }
    });
    this.wp = best;
    this.setState('patrol');
  }

  private nextWaypoint(): void {
    if (this.route.length < 2) return;
    if (this.wp + this.wpDir >= this.route.length || this.wp + this.wpDir < 0) this.wpDir *= -1;
    this.wp += this.wpDir;
  }

  /** Returns true when the goal is reached. */
  private walkTo(goal: P2, speed: number, dt: number, cabbages: readonly Cabbage[], arrive = 0.25): boolean {
    const d = dist2D(this.pos, goal);
    if (d < arrive) return true;
    const desired = yawTo(this.pos, goal);
    this.yaw = dampAngle(this.yaw, desired, CONFIG.chicken.turnSpeed, dt);
    // slow down while turning sharply
    const align = Math.max(0.25, Math.cos(wrapAngle(desired - this.yaw)));
    const step = Math.min(d, speed * align * dt);
    this.pos.x += Math.sin(this.yaw) * step;
    this.pos.z += Math.cos(this.yaw) * step;
    for (const c of cabbages) if (c.radius > 0) pushOutOfCircle(this.pos, CONFIG.chicken.radius, c.pos, c.radius);
    this.moving = speed;
    return false;
  }

  private animate(dt: number): void {
    const m = this.model;
    if (this.moving > 0) {
      this.walkPhase += dt * this.moving * 6;
      m.legL.rotation.x = Math.sin(this.walkPhase) * 0.6;
      m.legR.rotation.x = -Math.sin(this.walkPhase) * 0.6;
      m.bodyPivot.position.y = Math.abs(Math.sin(this.walkPhase)) * 0.06;
      m.head.position.z = 0.4 + Math.sin(this.walkPhase * 2) * 0.06;
      const flap = this.state === 'chase' ? Math.sin(this.walkPhase * 3) * 0.7 : 0;
      m.wingL.rotation.z = flap;
      m.wingR.rotation.z = -flap;
    } else {
      m.legL.rotation.x = m.legR.rotation.x = 0;
      m.bodyPivot.position.y = 0;
      if (this.state === 'peck') m.head.rotation.x = Math.max(0, Math.sin(this.timer * 9)) * 0.9;
    }
  }

  private sync(): void {
    // cured celebration: bouncy hops
    if (this.joy > 0) {
      this.hop = Math.abs(Math.sin(this.joy * 9)) * 0.45 * Math.min(1, this.joy);
    } else this.hop = 0;
    // flipped onto its back: roll around the forward axis and lift so the back rests on the ground
    const f = this.flip;
    const e = f * f * (3 - 2 * f);
    const arc = f > 0 && f < 1 ? Math.sin(f * Math.PI) * 0.5 : 0;
    this.model.root.position.set(this.pos.x, this.hop + e * 1.3 + arc, this.pos.z);
    this.model.root.rotation.set(0, this.yaw, e * Math.PI);
  }
}
