import * as THREE from 'three';
import { createButterfly, createWand, type ButterflyModel, type WandModel } from '../assets/modelFactory';
import { CONFIG } from '../game/config';
import { clamp, wrapAngle, yawTo, type P2 } from '../game/collision';
import type { Input } from '../game/input';

/** Phase 2 player form: a hovering butterfly that can carry a purifying wand. */
export class ButterflyPlayer {
  readonly model: ButterflyModel;
  readonly wand: WandModel;
  readonly pos: P2 = { x: 0, z: 0 };
  yaw = 0;
  speed = 0;
  invuln = 0;
  /** Set by cinematics: Game drives the transform directly. */
  scripted = false;
  private push: P2 = { x: 0, z: 0 };
  private turn = 0;
  private swing = 0;
  private chomp = 0;
  /** Feeding envelope 0..1 (held while chomping, eases out after the last bite). */
  private feed = 0;
  private feedHold = 0;
  /** Smoothed visual offsets (dive toward the cabbage, nose-down, yaw toward it). */
  private dive = 0;
  private feedYaw = 0;
  private readonly feedAt: P2 = { x: 0, z: 0 };

  constructor() {
    this.model = createButterfly();
    this.wand = createWand();
    // hang the wand under the body, angled forward
    this.wand.root.scale.setScalar(0.55);
    this.wand.root.position.set(0.12, -0.06, 0.1);
    this.wand.root.rotation.x = 1.1;
    this.model.root.add(this.wand.root);
    this.wand.root.visible = false;
    this.model.root.visible = false;
  }

  get object(): THREE.Group {
    return this.model.root;
  }

  reset(x: number, z: number, yaw: number): void {
    this.pos.x = x;
    this.pos.z = z;
    this.yaw = yaw;
    this.speed = 0;
    this.invuln = 0;
    this.push = { x: 0, z: 0 };
    this.swing = 0;
    this.chomp = 0;
    this.feed = 0;
    this.feedHold = 0;
    this.dive = 0;
    this.feedYaw = 0;
    this.scripted = false;
    this.model.root.scale.setScalar(CONFIG.butterfly.scale);
  }

  move(dt: number, input: Input): void {
    const B = CONFIG.butterfly;
    let turn = 0;
    if (input.isDown('KeyA') || input.isDown('ArrowLeft')) turn += 1;
    if (input.isDown('KeyD') || input.isDown('ArrowRight')) turn -= 1;
    let fwd = 0;
    if (input.isDown('KeyW') || input.isDown('ArrowUp')) fwd += 1;
    if (input.isDown('KeyS') || input.isDown('ArrowDown')) fwd -= 1;
    // smoothed turning for a gliding feel
    this.turn += (turn - this.turn) * (1 - Math.exp(-12 * dt));
    this.yaw += this.turn * B.turnSpeed * dt;
    const target = fwd > 0 ? B.speed : fwd < 0 ? -B.backSpeed : 0;
    this.speed += (target - this.speed) * (1 - Math.exp(-6 * dt));
    this.pos.x += Math.sin(this.yaw) * this.speed * dt + this.push.x * dt;
    this.pos.z += Math.cos(this.yaw) * this.speed * dt + this.push.z * dt;
    const decay = Math.exp(-5 * dt);
    this.push.x *= decay;
    this.push.z *= decay;
    const lim = CONFIG.world.halfSize - 0.6;
    this.pos.x = clamp(this.pos.x, -lim, lim);
    this.pos.z = clamp(this.pos.z, -lim, lim);
  }

  knockback(dirX: number, dirZ: number, strength: number): void {
    const l = Math.hypot(dirX, dirZ) || 1;
    this.push.x = (dirX / l) * strength * 2.2;
    this.push.z = (dirZ / l) * strength * 2.2;
  }

  hit(): void {
    /* invulnerability blink + HUD flash are the feedback */
  }

  strike(): void {
    this.swing = 1;
  }

  /** One bite on the cabbage at `at`: swoop down, jab the head in, flutter. */
  doChomp(at?: P2): void {
    this.chomp = 1;
    this.feedHold = CONFIG.butterfly.feedTime;
    if (at) {
      this.feedAt.x = at.x;
      this.feedAt.z = at.z;
    } else {
      this.feedAt.x = this.pos.x + Math.sin(this.yaw);
      this.feedAt.z = this.pos.z + Math.cos(this.yaw);
    }
  }

  /** Flap, hover bob, bank into turns, wand glow, invulnerability blink. */
  animate(dt: number, time: number, charges: number): void {
    const b = this.model;
    // feeding envelope: ramps up fast on a bite, holds, eases out
    this.feedHold = Math.max(0, this.feedHold - dt);
    const feedGoal = this.feedHold > 0 ? 1 : 0;
    this.feed += (feedGoal - this.feed) * (1 - Math.exp(-(feedGoal > this.feed ? 18 : 6) * dt));
    const f = this.feed;
    // wings: normal flap, or a frantic flutter + wide spread while feeding
    const freq = (this.speed > 1 ? 26 : 18) + f * 22;
    const flap = Math.sin(time * freq) * (0.9 - f * 0.25) + f * 0.25;
    b.wingL.rotation.z = flap;
    b.wingR.rotation.z = -flap;
    this.wand.root.visible = charges > 0;
    if (charges > 0) {
      this.wand.gem.rotation.y = time * 3;
      this.wand.gemMat.emissiveIntensity = 1.3 + Math.sin(time * 6) * 0.6;
    }
    this.swing = Math.max(0, this.swing - dt * 5);
    this.chomp = Math.max(0, this.chomp - dt * 7);
    this.wand.root.rotation.x = 1.1 - Math.sin(this.swing * Math.PI) * 1.6;
    if (this.scripted) return;
    // swoop toward the cabbage (visual only: pos stays put for collisions)
    const peck = Math.sin(this.chomp * Math.PI); // fast jab per bite
    const dx = this.feedAt.x - this.pos.x;
    const dz = this.feedAt.z - this.pos.z;
    const dl = Math.hypot(dx, dz) || 1;
    const reach = Math.min(dl * 0.45, 0.45) * f + peck * 0.15;
    this.dive += (f - this.dive) * (1 - Math.exp(-14 * dt));
    const wantYaw = f > 0.01 ? wrapAngle(yawTo(this.pos, this.feedAt) - this.yaw) : 0;
    this.feedYaw += (wantYaw * f - this.feedYaw) * (1 - Math.exp(-12 * dt));
    const bob = Math.sin(time * 3) * 0.12 * (1 - f) + Math.abs(Math.sin(time * 16)) * 0.08 * f;
    const y = CONFIG.butterfly.hoverHeight + bob - this.dive * 0.45 - peck * 0.25;
    b.root.position.set(this.pos.x + (dx / dl) * reach, y, this.pos.z + (dz / dl) * reach);
    // nose dips down into the leaves (+X pitch = head down), rapid side-to-side rocking while sucking
    const pitch = -0.15 + this.speed * 0.02 + this.dive * 0.55 + peck * 0.45;
    const rock = Math.sin(time * 34) * 0.22 * f;
    b.root.rotation.set(pitch, this.yaw + this.feedYaw, -this.turn * 0.35 + rock);
    // tiny squash on each jab
    const sc = CONFIG.butterfly.scale;
    b.root.scale.set(sc * (1 + peck * 0.08), sc * (1 - peck * 0.1), sc * (1 + peck * 0.08));
    if (this.invuln > 0) this.invuln -= dt;
    b.root.visible = this.invuln <= 0 || Math.floor(this.invuln * 12) % 2 === 0;
  }
}
