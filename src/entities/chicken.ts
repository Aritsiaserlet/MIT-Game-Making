import * as THREE from 'three';
import { createChicken, type ChickenModel } from '../assets/modelFactory';
import { CONFIG } from '../game/config';
import { clamp, dampAngle, dist2D, inSector, pushOutOfCircle, wrapAngle, yawTo, type P2 } from '../game/collision';
import { lineBlocked } from '../game/sight';
import type { Cabbage } from './cabbage';

export type ChickenState =
  | 'patrol'
  | 'peck'
  | 'alert'
  | 'chase'
  | 'search'
  | 'grabbing'
  | 'eating'
  | 'stunned'
  /** Phase 2 lunge attack: crouch + red ground warning -> straight-line dash -> dazed if it whiffs. */
  | 'windup'
  | 'lunge'
  | 'dazed'
  /** Phase 2 anti-mobbing: hostile and aware, but circling at a distance waiting for its turn to attack. */
  | 'circle';
export type ChickenEvent = 'alert' | 'grab' | 'lost' | 'windup' | 'lunge' | 'dazed' | null;

export interface ChickenTarget {
  pos: P2;
  /** False while hatching / invulnerable / already grabbed. */
  grabbable: boolean;
  /** False when the target should not be noticed at all (cinematics, dead). */
  visible: boolean;
}

const NO_TARGET: ChickenTarget = { pos: { x: 9999, z: 9999 }, visible: false, grabbable: false };

/** Red ground strip pointing along the chicken's forward (+Z), showing where the lunge will go. */
function buildLungeWarning(): { group: THREE.Group; fill: THREE.Mesh; mats: THREE.MeshBasicMaterial[] } {
  const L = CONFIG.butterfly.lunge;
  const len = L.distance + L.hitRange;
  const w = L.warnWidth;
  const mk = (opacity: number): THREE.MeshBasicMaterial =>
    new THREE.MeshBasicMaterial({
      color: 0xff2a2a,
      transparent: true,
      opacity,
      depthWrite: false,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -3,
      polygonOffsetUnits: -3,
    });
  const outlineMat = mk(0.22);
  const fillMat = mk(0.5);
  const headMat = mk(0.6);
  const strip = new THREE.PlaneGeometry(w, len).rotateX(-Math.PI / 2).translate(0, 0, len / 2);
  const outline = new THREE.Mesh(strip, outlineMat);
  // fill strip grows from the chicken to the tip as the wind-up charges
  const fillGeo = new THREE.PlaneGeometry(w * 0.7, 1).rotateX(-Math.PI / 2).translate(0, 0, 0.5);
  const fill = new THREE.Mesh(fillGeo, fillMat);
  // arrow head at the far end
  const tri = new THREE.Shape();
  tri.moveTo(-w * 0.85, 0);
  tri.lineTo(w * 0.85, 0);
  tri.lineTo(0, w * 1.1);
  const headGeo = new THREE.ShapeGeometry(tri).rotateX(Math.PI / 2).translate(0, 0, len);
  const head = new THREE.Mesh(headGeo, headMat);
  const group = new THREE.Group();
  group.add(outline, fill, head);
  group.position.y = 0.05;
  group.renderOrder = 3;
  for (const m of [outline, fill, head]) m.renderOrder = 3;
  group.visible = false;
  return { group, fill, mats: [outlineMat, fillMat, headMat] };
}

/** Little yellow stars circling the head while dazed. */
function buildDizzyStars(): THREE.Group {
  const g = new THREE.Group();
  const mat = new THREE.MeshBasicMaterial({ color: 0xffe14a });
  const geo = new THREE.OctahedronGeometry(0.1, 0);
  for (let i = 0; i < 3; i++) {
    const m = new THREE.Mesh(geo, mat);
    const a = (i / 3) * Math.PI * 2;
    m.position.set(Math.cos(a) * 0.36, 0, Math.sin(a) * 0.36);
    g.add(m);
  }
  g.position.y = 1.75;
  g.visible = false;
  return g;
}

/** Ground-level hunter: patrols rows, sees in a forward cone blocked by cabbages. */
export class Chicken {
  readonly model: ChickenModel;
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
  /** Plain-stun length for the current stun (0 = CONFIG.chicken.stunTime). */
  private stunDur = 0;
  /** Happy hopping after being cured (seconds left). */
  private joy = 0;
  private hop = 0;
  /** Startled jump when it spots you (1 -> 0). */
  private startle = 0;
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
  /** Phase 2: attack with the telegraphed lunge instead of a plain grab-on-contact chase. */
  lunger = false;
  /** Distance left in the current lunge. */
  private lungeLeft = 0;
  /**
   * Phase 2: permission to attack (chase / wind up / lunge), handed out by the Game so only a couple of
   * chickens press the butterfly at once. Without it, an aware chicken circles at a distance instead.
   */
  attackToken = true;
  /** Orbit direction while circling (+1 / -1), picked per chicken so they spread around you. */
  private orbitDir = Math.random() < 0.5 ? 1 : -1;
  private readonly warn = buildLungeWarning();
  private readonly stars = buildDizzyStars();

  constructor(private readonly route: readonly P2[]) {
    this.model = createChicken();
    // (Session 9: no vision-cone decal on the ground — the "!" label and lunge warning remain.)
    this.model.root.add(this.warn.group, this.stars);
    this.reset();
  }

  get object(): THREE.Group {
    return this.model.root;
  }

  get alerted(): boolean {
    return (
      this.state === 'alert' ||
      this.state === 'chase' ||
      this.state === 'grabbing' ||
      this.state === 'eating' ||
      this.state === 'windup' ||
      this.state === 'lunge' ||
      this.state === 'circle'
    );
  }

  /** Actively attacking (uses one of the Game's attacker slots). */
  get engaged(): boolean {
    return this.state === 'chase' || this.state === 'windup' || this.state === 'lunge' || this.state === 'grabbing';
  }

  /** Aware of the butterfly but waiting for an attacker slot. */
  get waitingForTurn(): boolean {
    return this.state === 'alert' || this.state === 'circle';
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
    this.stunDur = 0;
    this.flipSlide = { x: 0, z: 0 };
    this.joy = 0;
    this.hop = 0;
    this.startle = 0;
    this.lungeLeft = 0;
    this.lunger = false;
    this.attackToken = true;
    this.warn.group.visible = false;
    this.stars.visible = false;
    this.model.root.rotation.set(0, 0, 0);
    this.setMindControl(true);
    this.model.head.rotation.set(0, 0, 0);
    this.model.head.position.z = 0.4;
    this.model.bodyPivot.rotation.set(0, 0, 0);
    this.model.bodyPivot.position.set(0, 0, 0);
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
    return this.state !== 'stunned' && this.state !== 'eating' && this.state !== 'dazed';
  }

  update(dt: number, target: ChickenTarget, cabbages: readonly Cabbage[]): ChickenEvent {
    const C = CONFIG.chicken;
    if (!this.active) return null;
    if (this.cured) target = NO_TARGET;
    this.auraT += dt;
    if (this.joy > 0) this.joy = Math.max(0, this.joy - dt);
    if (this.recoil > 0) this.recoil = Math.max(0, this.recoil - dt * 3);
    if (this.startle > 0) this.startle = Math.max(0, this.startle - dt * 2.6);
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
        if (this.timer > C.alertTime) this.setState(this.lunger && !this.attackToken ? 'circle' : 'chase');
        break;
      }
      case 'circle':
        event = this.updateCircle(dt, target, cabbages);
        break;
      case 'chase': {
        if (this.lunger && !this.attackToken) {
          // another chicken took the attacker slot: back off and wait
          this.setState('circle');
          break;
        }
        if (this.canSee(target, cabbages, true)) {
          this.sightLost = 0;
          this.lastSeen = { ...target.pos };
        } else {
          this.sightLost += dt;
        }
        const goal = this.sightLost > 0 ? this.lastSeen : target.pos;
        if (
          this.lunger &&
          this.sightLost === 0 &&
          target.visible &&
          dist2D(this.pos, target.pos) < CONFIG.butterfly.lunge.triggerRange
        ) {
          // Phase 2: stop and telegraph a straight-line dash
          this.setState('windup');
          this.yaw = yawTo(this.pos, target.pos);
          event = 'windup';
          break;
        }
        this.walkTo(goal, C.chaseSpeed, dt, cabbages, 0.05);
        if (target.grabbable && target.visible && dist2D(this.pos, target.pos) < this.contactRange) {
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
      case 'windup':
        event = this.updateWindup(dt, target);
        break;
      case 'lunge':
        event = this.updateLunge(dt, target, cabbages);
        break;
      case 'dazed':
        event = this.updateDazed(dt, target, cabbages);
        break;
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
        if (this.timer > (this.flipDur > 0 ? this.flipDur : this.stunDur > 0 ? this.stunDur : C.stunTime)) {
          this.model.head.rotation.z = 0;
          this.model.bodyPivot.rotation.z = 0;
          this.model.legL.rotation.x = this.model.legR.rotation.x = 0;
          this.flipDur = 0;
          this.flip = 0;
          this.stunDur = 0;
          this.returnToRoute();
        }
        break;
    }

    this.animate(dt);
    this.sync();
    this.model.rig?.update(dt);
    return event;
  }

  /** Deadly body-contact range (Phase 2 uses the butterfly's smaller, fairer hitbox). */
  private get contactRange(): number {
    return this.lunger ? CONFIG.butterfly.contactRange : CONFIG.chicken.grabRange;
  }

  // ---- Phase 2 anti-mobbing: circle and wait -----------------------------------
  /** Orbit the butterfly at a respectful distance, always facing it, until the Game grants an attack slot. */
  private updateCircle(dt: number, target: ChickenTarget, cabbages: readonly Cabbage[]): ChickenEvent {
    const S = CONFIG.butterfly.swarm;
    if (!target.visible || !this.lunger) {
      this.returnToRoute();
      return null;
    }
    if (this.attackToken) {
      this.lastSeen = { ...target.pos };
      this.sightLost = 0;
      this.setState('chase');
      return null;
    }
    const dx = this.pos.x - target.pos.x;
    const dz = this.pos.z - target.pos.z;
    const d = Math.hypot(dx, dz) || 1;
    const ux = dx / d;
    const uz = dz / d;
    // radial correction toward the ring + tangential drift around it
    const radial = clamp((S.circleRadius - d) / 2, -1, 1);
    let vx = ux * radial * 1.3 - uz * this.orbitDir * 0.8;
    let vz = uz * radial * 1.3 + ux * this.orbitDir * 0.8;
    const vl = Math.hypot(vx, vz) || 1;
    vx = (vx / vl) * S.circleSpeed;
    vz = (vz / vl) * S.circleSpeed;
    this.pos.x += vx * dt;
    this.pos.z += vz * dt;
    for (const c of cabbages) if (c.radius > 0) pushOutOfCircle(this.pos, CONFIG.chicken.radius, c.pos, c.radius);
    const lim = CONFIG.world.halfSize - 0.6;
    // reverse the orbit when pinned against the fence so it doesn't grind in a corner
    if (Math.abs(this.pos.x) > lim || Math.abs(this.pos.z) > lim) this.orbitDir *= -1;
    this.pos.x = clamp(this.pos.x, -lim, lim);
    this.pos.z = clamp(this.pos.z, -lim, lim);
    this.yaw = dampAngle(this.yaw, yawTo(this.pos, target.pos), 6, dt);
    this.moving = S.circleSpeed;
    // still dangerous to fly straight into
    if (target.grabbable && dist2D(this.pos, target.pos) < this.contactRange) {
      this.setState('grabbing');
      return 'grab';
    }
    return null;
  }

  // ---- Phase 2 lunge attack ---------------------------------------------------
  /** Crouch back, aim (then lock), charge the red warning strip. */
  private updateWindup(dt: number, target: ChickenTarget): ChickenEvent {
    const L = CONFIG.butterfly.lunge;
    const t = this.timer;
    const k = Math.min(1, t / L.windupTime);
    const locked = t >= L.windupTime - L.lockTime;
    if (!locked && target.visible) this.yaw = dampAngle(this.yaw, yawTo(this.pos, target.pos), L.aimTurnSpeed, dt);
    const m = this.model;
    // lean back, head pulled in, wings raised and trembling
    const tremble = Math.sin(t * 60) * 0.05 * k;
    // squat low and rock back, tail waggling side to side like a cat about to pounce
    m.bodyPivot.rotation.x = -0.4 * k + tremble;
    m.bodyPivot.rotation.y = Math.sin(t * 18) * 0.12 * k;
    m.bodyPivot.rotation.z = Math.sin(t * 47) * 0.04 * k;
    m.bodyPivot.position.y = -0.12 * k;
    m.head.rotation.x = -0.35 * k;
    m.head.position.z = 0.4 - 0.08 * k;
    m.wingL.rotation.z = 0.8 * k + Math.sin(t * 50) * 0.15;
    m.wingR.rotation.z = -0.8 * k - Math.sin(t * 50) * 0.15;
    m.legL.rotation.x = m.legR.rotation.x = 0.25 * k;
    // warning strip: fill grows to the tip; flashes once the aim is locked
    const W = this.warn;
    const len = L.distance + L.hitRange;
    W.fill.scale.z = Math.max(0.001, len * k);
    const flash = locked ? 0.5 + 0.5 * Math.abs(Math.sin(t * 28)) : 1;
    W.mats[0].opacity = (0.12 + 0.18 * k) * flash;
    W.mats[1].opacity = (0.3 + 0.35 * k) * flash;
    W.mats[2].opacity = (0.3 + 0.5 * k) * flash;
    if (t >= L.windupTime) {
      this.setState('lunge');
      this.lungeLeft = L.distance;
      m.bodyPivot.position.y = 0;
      return 'lunge';
    }
    return null;
  }

  /** Straight-line dash along the locked yaw; connects = one-shot, otherwise ends dazed. */
  private updateLunge(dt: number, target: ChickenTarget, cabbages: readonly Cabbage[]): ChickenEvent {
    const L = CONFIG.butterfly.lunge;
    const step = Math.min(this.lungeLeft, L.speed * dt);
    this.lungeLeft -= step;
    const px = this.pos.x;
    const pz = this.pos.z;
    this.pos.x += Math.sin(this.yaw) * step;
    this.pos.z += Math.cos(this.yaw) * step;
    for (const c of cabbages) if (c.radius > 0) pushOutOfCircle(this.pos, CONFIG.chicken.radius, c.pos, c.radius);
    const lim = CONFIG.world.halfSize - 0.6;
    const hitWall = Math.abs(this.pos.x) > lim || Math.abs(this.pos.z) > lim;
    this.pos.x = Math.max(-lim, Math.min(lim, this.pos.x));
    this.pos.z = Math.max(-lim, Math.min(lim, this.pos.z));
    // stuck against a cabbage / fence: the dash is over
    const moved = Math.hypot(this.pos.x - px, this.pos.z - pz);
    const blocked = hitWall || (step > 0.02 && moved < step * 0.35);
    // body thrust forward, legs a blur, wings swept back
    const m = this.model;
    const t = this.timer;
    // thrown forward like a spear: body pitched down, neck stretched out, a little bounce per stride
    m.bodyPivot.rotation.set(0.6, 0, Math.sin(t * 45) * 0.06);
    m.bodyPivot.position.y = Math.abs(Math.sin(t * 22.5)) * 0.08;
    m.head.rotation.x = 0.45;
    m.head.position.z = 0.6;
    m.legL.rotation.x = Math.sin(t * 45) * 0.9;
    m.legR.rotation.x = -Math.sin(t * 45) * 0.9;
    m.wingL.rotation.z = 1.1;
    m.wingR.rotation.z = -1.1;
    const fade = Math.max(0, this.lungeLeft / L.distance);
    this.warn.mats[0].opacity = 0.25 * fade;
    this.warn.mats[1].opacity = 0.55 * fade;
    this.warn.mats[2].opacity = 0.6 * fade;
    if (target.grabbable && target.visible && dist2D(this.pos, target.pos) < L.hitRange) {
      this.setState('grabbing');
      return 'grab';
    }
    if (this.lungeLeft <= 0 || blocked) {
      this.setState('dazed');
      return 'dazed';
    }
    return null;
  }

  /** Whiffed: wobble on the spot with stars circling — free hits for the butterfly. */
  private updateDazed(dt: number, target: ChickenTarget, cabbages: readonly Cabbage[]): ChickenEvent {
    const L = CONFIG.butterfly.lunge;
    const t = this.timer;
    const m = this.model;
    // woozy: head shakes "no-no", body wobbles in a slow circle, knees buckle now and then
    m.head.rotation.z = Math.sin(t * 9) * 0.45;
    m.head.rotation.y = Math.sin(t * 5.5) * 0.35;
    m.head.rotation.x = 0.15 + Math.sin(t * 4.5) * 0.1;
    m.head.position.z += (0.4 - m.head.position.z) * Math.min(1, dt * 10);
    m.bodyPivot.rotation.z = Math.sin(t * 9) * 0.12 + Math.sin(t * 2.6) * 0.1;
    m.bodyPivot.rotation.x = Math.sin(t * 4.5) * 0.06 + Math.cos(t * 2.6) * 0.08;
    m.bodyPivot.position.y = -Math.max(0, Math.sin(t * 3.1)) * 0.07;
    m.wingL.rotation.z = 0.25 + Math.sin(t * 6) * 0.15;
    m.wingR.rotation.z = -0.25 - Math.sin(t * 6) * 0.15;
    m.legL.rotation.x = m.legR.rotation.x = 0;
    this.stars.rotation.y += dt * 6;
    this.stars.position.y = 1.75 + Math.sin(t * 5) * 0.05;
    if (t >= L.recoverTime) {
      m.head.rotation.set(0, 0, 0);
      m.bodyPivot.rotation.set(0, 0, 0);
      m.bodyPivot.position.y = 0;
      if (this.canSee(target, cabbages, true)) return this.spot(target);
      this.returnToRoute();
    }
    return null;
  }

  /** Called when the player escapes the struggle. `duration` overrides CONFIG.chicken.stunTime. */
  stun(duration = 0): void {
    this.flipDur = 0;
    this.staggerDur = 0;
    this.flip = 0;
    this.stunDur = duration;
    this.setState('stunned');
  }

  /**
   * Session 11 grace period: forget the player — any chicken that is alerted / chasing / searching / winding up
   * goes back to its patrol (stunned, eating, dazed and cured chickens are left alone).
   */
  calmDown(): void {
    const s = this.state;
    if (s === 'alert' || s === 'chase' || s === 'search' || s === 'windup' || s === 'circle' || s === 'grabbing') this.returnToRoute();
  }

  /** Breakout gag: thrown onto its back, feet in the air for `downTime` s, then gets up. */
  knockOver(downTime = 2): void {
    this.setState('stunned');
    this.staggerDur = 0;
    this.stunDur = 0;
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
    this.startle = 1;
    return 'alert';
  }

  private setState(s: ChickenState): void {
    this.state = s;
    this.timer = 0;
    this.warn.group.visible = s === 'windup' || s === 'lunge';
    if (s === 'windup') this.warn.fill.scale.z = 0.001;
    this.stars.visible = s === 'dazed';
    if (s !== 'peck') this.model.head.rotation.x = 0;
    if (s !== 'windup' && s !== 'lunge' && s !== 'dazed') {
      // leaving an attack pose: settle the body back to neutral
      this.model.bodyPivot.rotation.set(0, 0, 0);
      this.model.bodyPivot.position.y = 0;
      this.model.head.rotation.y = 0;
    }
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

  /** Walk cycle + idle / startle / joy layers (attack, stun and grab poses are set in their state updates). */
  private animate(dt: number): void {
    const m = this.model;
    const st = this.state;
    const locomotion = st === 'patrol' || st === 'peck' || st === 'chase' || st === 'search' || st === 'circle' || st === 'alert';
    if (this.moving > 0) {
      const running = st === 'chase';
      this.walkPhase += dt * this.moving * 6;
      const w = this.walkPhase;
      m.legL.rotation.x = Math.sin(w) * (running ? 0.8 : 0.6);
      m.legR.rotation.x = -Math.sin(w) * (running ? 0.8 : 0.6);
      m.bodyPivot.position.y = Math.abs(Math.sin(w)) * (running ? 0.09 : 0.06);
      // the classic chicken walk: head shoots forward / pulls back twice per stride and nods with it
      m.head.position.z = 0.4 + Math.sin(w * 2) * (running ? 0.09 : 0.07);
      m.head.rotation.x = Math.sin(w * 2 + 0.6) * 0.12 + (running ? 0.12 : 0);
      if (locomotion) {
        // waddle: roll onto the planted foot, lean forward when running (Session 13: bigger, goofier sway)
        m.bodyPivot.rotation.z = Math.sin(w) * (running ? 0.09 : 0.17);
        m.bodyPivot.rotation.x = running ? 0.22 : 0.04;
        m.bodyPivot.rotation.y = Math.sin(w) * 0.06;
      }
      const flap = running ? Math.sin(w * 3) * 0.7 : st === 'circle' ? 0.25 + Math.sin(w * 2) * 0.2 : 0.22 + Math.abs(Math.sin(w)) * 0.12;
      m.wingL.rotation.z = flap;
      m.wingR.rotation.z = -flap;
      // Session 13: silly marching "arms" — the wings swing forward / back opposite each other (and opposite
      // the legs) like a proud little power-walk; smaller while sprinting since the wings are flapping then
      const armSwing = Math.sin(w) * (running ? 0.45 : 1.0);
      m.wingL.rotation.x = -armSwing;
      m.wingR.rotation.x = armSwing;
    } else {
      m.legL.rotation.x = m.legR.rotation.x = 0;
      // let the marching wing swing settle back (other states only drive rotation.z)
      const settle = Math.exp(-12 * dt);
      m.wingL.rotation.x *= settle;
      m.wingR.rotation.x *= settle;
      if (st !== 'windup' && st !== 'lunge' && st !== 'dazed') m.bodyPivot.position.y = 0;
      if (st !== 'windup' && st !== 'lunge') m.head.position.z += (0.4 - m.head.position.z) * Math.min(1, dt * 12);
      if (locomotion) {
        m.bodyPivot.rotation.z *= Math.exp(-10 * dt);
        m.bodyPivot.rotation.y *= Math.exp(-10 * dt);
        m.bodyPivot.rotation.x *= Math.exp(-10 * dt);
        // idle: wings tucked, tiny breathing bob
        m.wingL.rotation.z = m.wingR.rotation.z = 0;
        m.bodyPivot.position.y = Math.sin(this.auraT * 2.4) * 0.012;
      }
      if (st === 'peck') {
        // dip the whole body forward with each peck, head darting down fast
        const p = Math.max(0, Math.sin(this.timer * 9));
        m.head.rotation.x = p * 0.9;
        m.bodyPivot.rotation.x = p * 0.22;
        m.head.position.z = 0.4 + p * 0.08;
      }
    }
    // startled "!": a little jump with wings thrown up and the head snapping up
    if (this.startle > 0 && st === 'alert') {
      const k = this.startle;
      m.wingL.rotation.z = 1.1 * k + Math.sin(this.timer * 40) * 0.3 * k;
      m.wingR.rotation.z = -m.wingL.rotation.z;
      m.head.rotation.x = -0.45 * k;
      m.bodyPivot.rotation.x = -0.2 * k;
    }
    // freed: happy wing flaps + chest puffed while it hops around
    if (this.joy > 0 && this.cured) {
      const k = Math.min(1, this.joy);
      const f = Math.sin(this.joy * 24) * 0.9 * k;
      m.wingL.rotation.z = 0.5 * k + f;
      m.wingR.rotation.z = -(0.5 * k + f);
      m.head.rotation.x = -0.3 * k + Math.sin(this.joy * 18) * 0.15;
      m.bodyPivot.rotation.x = -0.15 * k;
    }
    // GLB: report the state (plays an embedded clip if the file has one, otherwise the bones follow the handles)
    const anim =
      st === 'lunge' || st === 'grabbing' ? 'attack'
      : st === 'windup' ? 'windup'
      : st === 'dazed' || st === 'stunned' ? (this.flipDur > 0 ? 'fall' : 'stunned')
      : st === 'eating' || st === 'peck' ? 'eat'
      : this.joy > 0 && this.cured ? 'celebrate'
      : this.moving > 0 ? (st === 'chase' ? 'run' : 'walk')
      : 'idle';
    m.rig?.setAnim(anim, this.moving > 0 ? this.moving / CONFIG.chicken.patrolSpeed : 1);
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
    const startleHop = this.state === 'alert' ? Math.sin(this.startle * Math.PI) * 0.32 : 0;
    // a happy twirl on the first hops after being freed
    const twirl = this.cured && this.joy > 0.9 ? ((1.8 - this.joy) / 0.9) * Math.PI * 2 : 0;
    this.model.root.position.set(this.pos.x, this.hop + startleHop + e * 1.3 + arc, this.pos.z);
    this.model.root.rotation.set(0, this.yaw + twirl, e * Math.PI);
  }
}
