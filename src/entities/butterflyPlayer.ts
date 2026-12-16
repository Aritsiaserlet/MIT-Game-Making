import * as THREE from 'three';
import { createButterfly, createWand, type ButterflyModel, type WandModel } from '../assets/modelFactory';
import { CONFIG } from '../game/config';
import { clamp, type P2 } from '../game/collision';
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

  doChomp(): void {
    this.chomp = 1;
  }

  /** Flap, hover bob, bank into turns, wand glow, invulnerability blink. */
  animate(dt: number, time: number, charges: number): void {
    const b = this.model;
    const flap = Math.sin(time * (this.speed > 1 ? 26 : 18)) * 0.9;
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
    const y = CONFIG.butterfly.hoverHeight + Math.sin(time * 3) * 0.12 - Math.sin(this.chomp * Math.PI) * 0.35;
    b.root.position.set(this.pos.x, y, this.pos.z);
    b.root.rotation.set(-0.15 + this.speed * 0.02, this.yaw, -this.turn * 0.35);
    if (this.invuln > 0) this.invuln -= dt;
    b.root.visible = this.invuln <= 0 || Math.floor(this.invuln * 12) % 2 === 0;
  }
}
