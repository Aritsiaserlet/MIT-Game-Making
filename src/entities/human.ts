import * as THREE from 'three';
import { createHuman, type HumanModel } from '../assets/modelFactory';
import { CONFIG } from '../game/config';
import { clamp, dampAngle, yawTo, type P2 } from '../game/collision';
import type { Input } from '../game/input';

/**
 * Phase 3 player form: the scientist, restored. Locks on to the boss —
 * W/S approach/retreat, A/D circle-strafe, Left-Click punches.
 */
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
   * Boxer's guard bounce when standing, leaning arm-pumping run, punches thrown from the hips (shoulder twist +
   * step-in + lean), a flinch when hit, and jumping cheers on victory.
   */
  animate(dt: number): void {
    const m = this.model;
    const t = performance.now() / 1000;
    const speed = Math.hypot(this.vel.x, this.vel.z);
    const run = Math.min(1, speed / 3);
    this.walkPhase += dt * speed * 3.2;
    this.guardT += dt;
    this.hurtT = Math.max(0, this.hurtT - dt * 4);
    const s = Math.sin(this.walkPhase) * run;
    m.legL.rotation.x = s * 0.75;
    m.legR.rotation.x = -s * 0.75;
    // idle: springy boxer bounce + weight shifting side to side; running: bob on each stride
    const bounce = Math.abs(Math.sin(this.guardT * 4.2)) * 0.045 * (1 - run);
    const shift = Math.sin(this.guardT * 2.1) * (1 - run);
    let ty = 0.85 + Math.abs(Math.cos(this.walkPhase)) * 0.06 * run + bounce;
    // guard stance + punch jab (thrown from the hips: shoulders twist, torso leans in, the body steps forward)
    this.punchT = Math.max(0, this.punchT - dt * 7);
    const jab = Math.sin(this.punchT * Math.PI);
    const guard = -1.2;
    const l = this.punchArm === 0 ? jab : 0;
    const r = this.punchArm === 1 ? jab : 0;
    m.armL.rotation.x = guard - l * 0.45 + s * 0.25 + bounce * 1.2;
    m.armR.rotation.x = guard - r * 0.45 - s * 0.25 + bounce * 1.2;
    m.armL.position.z = l * 0.4;
    m.armR.position.z = r * 0.4;
    // GLB rig: elbows tucked so the fists sit up by the chin; a jab snaps the elbow straight
    const tuck = 1.12 - run * 0.15 + bounce * 0.8;
    if (m.elbowL) m.elbowL.rotation.x = tuck * (1 - l) + 0.08 + Math.max(0, s) * 0.2 * run;
    if (m.elbowR) m.elbowR.rotation.x = tuck * (1 - r) + 0.08 + Math.max(0, -s) * 0.2 * run;
    m.torso.rotation.y = (r - l) * 0.6 - s * 0.12;
    m.torso.rotation.x = run * 0.18 + jab * 0.2 - this.hurtT * 0.35;
    m.torso.rotation.z = shift * 0.05 + (r - l) * 0.06;
    m.head.rotation.x = -run * 0.1 - jab * 0.1 + this.hurtT * 0.3;
    m.head.rotation.y = -(r - l) * 0.3;
    m.legL.rotation.x += l * 0.25 - r * 0.1;
    m.legR.rotation.x += r * 0.25 - l * 0.1;
    let jump = 0;
    if (this.cheer) {
      // jump for joy: arms pumping overhead, a hop every beat
      const hop = Math.abs(Math.sin(t * 6));
      m.armL.rotation.x = -2.9 + Math.sin(t * 12) * 0.25;
      m.armR.rotation.x = -2.9 - Math.sin(t * 12) * 0.25;
      m.armL.position.z = m.armR.position.z = 0;
      if (m.elbowL && m.elbowR) m.elbowL.rotation.x = m.elbowR.rotation.x = 0.35 + Math.sin(t * 12) * 0.2;
      m.torso.rotation.set(-0.12 * hop, Math.sin(t * 3) * 0.15, Math.sin(t * 6) * 0.06);
      m.head.rotation.set(-0.35, 0, 0);
      m.legL.rotation.x = m.legR.rotation.x = -0.35 * (1 - hop);
      ty = 0.85;
      jump = hop * 0.45;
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
    // punches step the whole body in a little toward the target
    const step = jab * 0.12;
    m.root.position.x += Math.sin(this.yaw) * step;
    m.root.position.z += Math.cos(this.yaw) * step;
    m.root.rotation.set(0, this.yaw, 0);
    if (this.invuln > 0) this.invuln -= dt;
    m.root.visible = this.invuln <= 0 || Math.floor(this.invuln * 12) % 2 === 0;
  }
}
