import * as THREE from 'three';
import { createHuman, type HumanModel } from '../assets/modelFactory';
import { CONFIG } from '../game/config';
import { clamp, dampAngle, yawTo, type P2 } from '../game/collision';
import type { Input } from '../game/input';

/**
 * Phase 3 player form: the scientist, restored. Locks on to the boss —
 * W/S approach/retreat, A/D circle-strafe, Left-Click punches.
 */
/** Session 13 punch timeline (s): cock the arm back, snap out, hold the extension, recover to guard. */
const PUNCH = { windup: 0.07, snap: 0.06, hold: 0.05, recover: 0.12, total: 0.3 };

export class HumanPlayer {
  readonly model: HumanModel;
  readonly pos: P2 = { x: 0, z: 0 };
  yaw = 0;
  invuln = 0;
  scripted = false;
  /** Fallen over (game over). */
  down = false;
  /** Victory pose. */
  cheer = false;
  private push: P2 = { x: 0, z: 0 };
  private vel: P2 = { x: 0, z: 0 };
  private walkPhase = 0;
  private punchCd = 0;
  private punchT = 0;
  private punchArm = 0;
  private downT = 0;
  private guardT = 0;
  /** Flinch after taking a hit (1 -> 0). */
  private hurtT = 0;
  /** Smoothed local-frame travel (forward / sideways, -1..1) used for leaning. */
  private leanF = 0;
  private leanS = 0;
  private cheerT = 0;
  private punchExtended = false;
  private punchExtendPending = false;

  constructor() {
    this.model = createHuman();
    this.model.root.visible = false;
  }

  get object(): THREE.Group {
    return this.model.root;
  }

  reset(x: number, z: number, yaw: number): void {
    this.pos.x = x;
    this.pos.z = z;
    this.yaw = yaw;
    this.invuln = 0;
    this.push = { x: 0, z: 0 };
    this.vel = { x: 0, z: 0 };
    this.punchCd = 0;
    this.punchT = 0;
    this.scripted = false;
    this.down = false;
    this.cheer = false;
    this.downT = 0;
    this.hurtT = 0;
    this.leanF = this.leanS = 0;
    this.cheerT = 0;
    this.punchExtended = this.punchExtendPending = false;
    this.model.root.scale.setScalar(1);
    this.model.root.rotation.set(0, yaw, 0);
  }

  move(dt: number, input: Input, lockOn: P2): void {
    const H = CONFIG.human;
    this.yaw = dampAngle(this.yaw, yawTo(this.pos, lockOn), 10, dt);
    let fwd = 0;
    let side = 0;
    if (input.isDown('KeyW') || input.isDown('ArrowUp')) fwd += 1;
    if (input.isDown('KeyS') || input.isDown('ArrowDown')) fwd -= 1;
    if (input.isDown('KeyA') || input.isDown('ArrowLeft')) side += 1;
    if (input.isDown('KeyD') || input.isDown('ArrowRight')) side -= 1;
    const fx = Math.sin(this.yaw);
    const fz = Math.cos(this.yaw);
    // +side = to the player's left (yaw + 90°)
    const fs = fwd > 0 ? H.speed : H.backSpeed;
    const tx = fx * fwd * fs + fz * side * H.strafeSpeed;
    const tz = fz * fwd * fs - fx * side * H.strafeSpeed;
    const k = 1 - Math.exp(-14 * dt);
    this.vel.x += (tx - this.vel.x) * k;
    this.vel.z += (tz - this.vel.z) * k;
    this.pos.x += (this.vel.x + this.push.x) * dt;
    this.pos.z += (this.vel.z + this.push.z) * dt;
    const decay = Math.exp(-5 * dt);
    this.push.x *= decay;
    this.push.z *= decay;
    const lim = CONFIG.world.halfSize - 0.7;
    this.pos.x = clamp(this.pos.x, -lim, lim);
    this.pos.z = clamp(this.pos.z, -lim, lim);
    this.punchCd -= dt;
  }

  /** Starts a punch if off cooldown. */
  tryPunch(): boolean {
    if (this.punchCd > 0) return false;
    this.punchCd = CONFIG.human.punchCooldown;
    this.punchT = 1;
    this.punchArm = 1 - this.punchArm;
    this.punchExtended = false;
    this.punchExtendPending = false;
    return true;
  }

  knockback(dirX: number, dirZ: number, strength: number): void {
    const l = Math.hypot(dirX, dirZ) || 1;
    this.push.x = (dirX / l) * strength * 2.4;
    this.push.z = (dirZ / l) * strength * 2.4;
  }

  hit(): void {
    this.hurtT = 1;
  }

  fallDown(): void {
    this.down = true;
    this.downT = 0;
  }

  /**
   * Fires once per punch, at the moment the fist reaches full extension (the Game spawns wind lines + a
   * small impact ring there). Returns the fist position in world space, or null.
   */
  takePunchExtend(out: THREE.Vector3): THREE.Vector3 | null {
    if (!this.punchExtendPending) return null;
    this.punchExtendPending = false;
    const fx = Math.sin(this.yaw);
    const fz = Math.cos(this.yaw);
    // the punching shoulder: +side = player's left (left fist = arm 0)
    const side = this.punchArm === 0 ? 0.2 : -0.2;
    const reach = 1.05;
    return out.set(this.pos.x + fx * reach + fz * side, 1.42, this.pos.z + fz * reach - fx * side);
  }

  /** Facing direction (unit, XZ). */
  forward(out: THREE.Vector3): THREE.Vector3 {
    return out.set(Math.sin(this.yaw), 0, Math.cos(this.yaw));
  }

  /**
   * Session 13 procedural animation (Player.glb ships no clips, so this *is* the animation):
   * - Idle: orthodox fighting stance (lead foot + lead shoulder forward), springy bounce on the toes,
   *   slow breathing in the chest, weight shifting foot to foot, fists rolling a little in the guard.
   * - Move: lean into the direction of travel (forward / back-pedal / strafe), a bob on every footfall,
   *   opposite arm + leg swing with shoulder counter-rotation, all scaled by the real speed.
   * - Punch: ~0.07 s wind-up (arm cocks back, shoulders turn away) → snap: shoulders + hips twist hard into the punch, the arm drives out straight,
   *   the rear leg pushes off, the body drops and steps in; left / right alternate.
   * - Victory: goofy dance — alternating-leg kicks, hip wiggle, noodle arms waving overhead, a spin every 4th bar.
   */
  animate(dt: number): void {
    const m = this.model;
    const H = CONFIG.human;
    const speed = Math.hypot(this.vel.x, this.vel.z);
    const run = Math.min(1, speed / 3.2);
    this.guardT += dt;
    this.hurtT = Math.max(0, this.hurtT - dt * 4);
    // local-frame velocity → smoothed lean (forward + / back -, left + / right -)
    const fx = Math.sin(this.yaw);
    const fz = Math.cos(this.yaw);
    const vf = (this.vel.x * fx + this.vel.z * fz) / H.speed;
    const vs = (this.vel.x * fz - this.vel.z * fx) / H.strafeSpeed;
    const ek = 1 - Math.exp(-8 * dt);
    this.leanF += (clamp(vf, -1, 1) - this.leanF) * ek;
    this.leanS += (clamp(vs, -1, 1) - this.leanS) * ek;
    const strafe = Math.abs(this.leanS) / (Math.abs(this.leanF) + Math.abs(this.leanS) + 1e-3);

    // ---- stride ----
    this.walkPhase += dt * (4 + speed * 2.1) * (run > 0.02 ? 1 : 0);
    const s = Math.sin(this.walkPhase) * run;
    const footfall = Math.abs(Math.cos(this.walkPhase)); // 1 = mid-stride (airborne), 0 = foot plant
    const still = 1 - run;

    // ---- idle: bounce on the toes, breathe, shift weight ----
    const g = this.guardT;
    const bounce = (0.5 - 0.5 * Math.cos(g * 8.4)) * still; // ~1.3 hops / s
    const breath = Math.sin(g * 1.7);
    const shift = Math.sin(g * 1.3) * still;

    // ---- punch (Session 13): wind-up — arm cocks back ~0.07 s — then snaps out full force, holds, recovers ----
    this.punchT = Math.max(0, this.punchT - dt / PUNCH.total);
    let ext = 0;
    let chamber = 0;
    if (this.punchT > 0) {
      const tt = (1 - this.punchT) * PUNCH.total;
      const snapEnd = PUNCH.windup + PUNCH.snap;
      if (tt < PUNCH.windup) {
        const k = tt / PUNCH.windup;
        chamber = 1 - (1 - k) * (1 - k);
      } else if (tt < snapEnd) {
        const k = (tt - PUNCH.windup) / PUNCH.snap;
        chamber = 1 - k;
        ext = 1 - (1 - k) * (1 - k) * (1 - k);
      } else if (tt < snapEnd + PUNCH.hold) ext = 1;
      else {
        const k = Math.min(1, (tt - snapEnd - PUNCH.hold) / (PUNCH.total - snapEnd - PUNCH.hold));
        ext = 1 - k * k * (3 - 2 * k);
      }
      if (tt >= PUNCH.windup + PUNCH.snap * 0.75 && !this.punchExtended) {
        this.punchExtended = true;
        this.punchExtendPending = true;
      }
    }
    const jab = Math.max(0, ext);
        const dir = this.punchArm === 1 ? 1 : -1; // +1 right hand (twists +Y), -1 left hand
    const l = this.punchArm === 0 ? jab : 0;
    const r = this.punchArm === 1 ? jab : 0;

    // ---- torso: stance twist + run counter-rotation + punch twist; lean with travel ----
    const stanceTwist = -0.18 * still; // left (lead) shoulder forward
    m.torso.rotation.y = stanceTwist - s * 0.22 + dir * (jab * 0.8 - chamber * 0.45);
    m.torso.rotation.x =
      0.1 + this.leanF * 0.2 * (1 - strafe) + run * 0.06 + breath * 0.025 * still + jab * 0.22 - chamber * 0.1 - this.hurtT * 0.4 + bounce * 0.03;
    m.torso.rotation.z = -this.leanS * 0.16 + shift * 0.05 + Math.sin(this.walkPhase * 2) * 0.03 * run + dir * jab * 0.06;
    let ty = 0.85 - 0.05 + bounce * 0.05 + footfall * 0.08 * run - (1 - footfall) * 0.02 * run - jab * 0.06 + breath * 0.006;
    // head stays on the target: counter the twist, look slightly up against the lean
    m.head.rotation.set(
      -m.torso.rotation.x * 0.6 + this.hurtT * 0.35,
      -m.torso.rotation.y * 0.75,
      -m.torso.rotation.z * 0.5,
    );

    // ---- legs: staggered stance → stride (side-steps when strafing) → punch drive ----
    const legSwing = 0.9 * (1 - strafe * 0.6);
    m.legL.rotation.x = -0.2 * still + s * legSwing - shift * 0.05;
    m.legR.rotation.x = 0.24 * still - s * legSwing + shift * 0.05;
    const sideStep = Math.sin(this.walkPhase) * strafe * run * 0.3;
    m.legL.rotation.z = 0.08 + sideStep + bounce * 0.02;
    m.legR.rotation.z = -0.08 + sideStep - bounce * 0.02;
    m.legL.rotation.y = m.legR.rotation.y = 0;
    // rear leg drives the punch (pushes back + straightens), lead leg braces
    m.legL.rotation.x += l * 0.3 - r * 0.12;
    m.legR.rotation.x += r * 0.3 - l * 0.12;

    // ---- arms: guard, run pump (opposite the legs), the punch itself ----
    const guardL = -1.3 + bounce * 0.12 + Math.sin(g * 2.6) * 0.05 * still;
    const guardR = -1.12 + bounce * 0.12 + Math.sin(g * 2.6 + 1.7) * 0.05 * still;
    const pump = 0.65 * run;
    const armRun = (base: number) => base + run * 0.45; // fists drop a little at full sprint
    const punchArmX = -1.62; // straight out at shoulder height
    // the non-punching hand tucks in tight to the chin
    let aLx = armRun(guardL) - s * pump - r * 0.15 + (dir < 0 ? chamber * 0.6 : 0);
    let aRx = armRun(guardR) + s * pump - l * 0.15 + (dir > 0 ? chamber * 0.6 : 0);
    aLx += (punchArmX - aLx) * l;
    aRx += (punchArmX - aRx) * r;
    m.armL.rotation.set(aLx, 0, 0.12 * (1 - l) + l * -0.08);
    m.armR.rotation.set(aRx, 0, -0.12 * (1 - r) + r * 0.08);
    m.armL.position.z = l * 0.4;
    m.armR.position.z = r * 0.4;
    // elbows: tucked guard, deeper bend while pumping, snap straight on the punch
    const tuckBase = 1.2 + bounce * 0.1 + run * 0.15;
    if (m.elbowL) m.elbowL.rotation.x = (tuckBase + Math.max(0, s) * 0.25 + (dir < 0 ? chamber * 0.45 : r * 0.15)) * (1 - l) + 0.05;
    if (m.elbowR) m.elbowR.rotation.x = (tuckBase + Math.max(0, -s) * 0.25 + (dir > 0 ? chamber * 0.45 : l * 0.15)) * (1 - r) + 0.05;

    // ---- victory (Session 13): goofy "I won!" dance — alternating-leg hops, wild hip wiggle, arms waving
    // overhead like noodles, head bobbing to the beat; every 4th bar a cheeky spin with a fist pump ----
    let jump = 0;
    let spin = 0;
    if (this.cheer) {
      this.cheerT += dt;
      const ct = this.cheerT;
      const beat = ct * Math.PI * 2 * 2.4; // ~2.4 hops / s
      const hop = Math.abs(Math.sin(beat * 0.5)); // a hop per beat
      const side = Math.sin(beat * 0.5) >= 0 ? 1 : -1; // which leg kicks this hop
      const wiggle = Math.sin(beat); // hips: twice per hop
      const wave = Math.sin(ct * 7.5);
      const bar = Math.floor(ct / 1.7);
      const spinning = bar % 4 === 3;
      if (spinning) spin = ((ct % 1.7) / 1.7) * Math.PI * 2;
      jump = hop * 0.32;
      ty = 0.85 - (1 - hop) * 0.1;
      // arms: both up and waving side to side, out of phase (noodle arms); spin bar = one fist pumping
      m.armL.rotation.set(-2.7 + wave * 0.25, 0, 0.45 + wave * 0.55);
      m.armR.rotation.set(spinning ? -2.9 + Math.abs(Math.sin(ct * 14)) * 0.5 : -2.7 - wave * 0.25, 0, -0.45 + wave * 0.55);
      m.armL.position.z = m.armR.position.z = 0;
      if (m.elbowL && m.elbowR) {
        m.elbowL.rotation.x = 0.5 + Math.sin(ct * 15) * 0.45;
        m.elbowR.rotation.x = spinning ? 1.2 : 0.5 + Math.sin(ct * 15 + Math.PI) * 0.45;
      }
      // hips sway hard: torso rolls + twists against the hops, a little lean back between hops
      m.torso.rotation.set(-0.08 + (1 - hop) * 0.12, wiggle * 0.35, wiggle * 0.28);
      m.head.rotation.set(-0.2 + Math.sin(beat) * 0.18, -wiggle * 0.3, -wiggle * 0.35 + Math.sin(beat * 0.5) * 0.15);
      // legs: the kicking leg flicks out forward + sideways while the other stays planted
      const kick = hop;
      m.legL.rotation.set(side > 0 ? -0.7 * kick : 0.1, 0, side > 0 ? 0.35 * kick : 0.06);
      m.legR.rotation.set(side < 0 ? -0.7 * kick : 0.1, 0, side < 0 ? -0.35 * kick : -0.06);
    }
    m.torso.position.y = ty;
    const anim = this.down ? 'fall' : this.cheer ? 'celebrate' : this.punchT > 0 ? 'attack' : this.hurtT > 0.3 ? 'hit' : speed > 0.3 ? 'run' : 'idle';
    m.rig?.setAnim(anim, anim === 'run' ? 0.6 + run * 0.6 : 1);
    m.rig?.update(dt);
    if (this.scripted) return;
    m.root.position.set(this.pos.x, jump, this.pos.z);
    if (this.down) {
      this.downT = Math.min(1, this.downT + dt * 2.5);
      m.root.rotation.set(-this.downT * Math.PI * 0.5, this.yaw, 0);
      m.root.visible = true;
      return;
    }
    // punches step the whole body in toward the target (and rock back a touch in the chamber)
    const step = jab * 0.22 - chamber * 0.07;
    m.root.position.x += fx * step;
    m.root.position.z += fz * step;
    m.root.rotation.set(0, this.yaw + spin, 0);
    if (this.invuln > 0) this.invuln -= dt;
    m.root.visible = this.invuln <= 0 || Math.floor(this.invuln * 12) % 2 === 0;
  }
}
