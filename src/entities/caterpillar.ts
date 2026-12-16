import * as THREE from 'three';
import { createCaterpillar, type CaterpillarModel } from '../assets/modelFactory';
import { CONFIG } from '../game/config';
import { clamp, pushOutOfCircle, type P2 } from '../game/collision';
import type { Input } from '../game/input';
import type { Cabbage } from './cabbage';

/** The player: a tiny caterpillar with an inchworm wiggle. */
export class Caterpillar {
  readonly model: CaterpillarModel;
  readonly pos: P2 = { x: 0, z: 0 };
  yaw = 0;
  speed = 0;
  invuln = 0;
  /** Extra velocity from knockback (decays). */
  private push: P2 = { x: 0, z: 0 };
  private phase = 0;
  private flash = 0;
  private chomp = 0;
  /** Squash & stretch impulse (1 -> 0) from bites / struggling. */
  private squash = 0;
  /** When held by a chicken, the model is parented elsewhere visually. */
  held = false;

  constructor() {
    this.model = createCaterpillar();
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
    this.flash = 0;
    this.chomp = 0;
    this.squash = 0;
    this.held = false;
    this.hiddenByScript = false;
    const r = this.model.root;
    r.visible = true;
    r.scale.setScalar(1);
    r.rotation.set(0, yaw, 0);
    r.position.set(x, 0, z);
    this.setFlash(0);
  }

  move(dt: number, input: Input, cabbages: readonly Cabbage[]): void {
    const P = CONFIG.player;
    let turn = 0;
    if (input.isDown('KeyA') || input.isDown('ArrowLeft')) turn += 1;
    if (input.isDown('KeyD') || input.isDown('ArrowRight')) turn -= 1;
    let fwd = 0;
    if (input.isDown('KeyW') || input.isDown('ArrowUp')) fwd += 1;
    if (input.isDown('KeyS') || input.isDown('ArrowDown')) fwd -= 1;

    this.yaw += turn * P.turnSpeed * dt;
    const targetSpeed = fwd > 0 ? P.speed : fwd < 0 ? -P.backSpeed : 0;
    // smooth acceleration
    this.speed += (targetSpeed - this.speed) * (1 - Math.exp(-10 * dt));

    this.pos.x += Math.sin(this.yaw) * this.speed * dt + this.push.x * dt;
    this.pos.z += Math.cos(this.yaw) * this.speed * dt + this.push.z * dt;
    const decay = Math.exp(-5 * dt);
    this.push.x *= decay;
    this.push.z *= decay;

    this.resolveCollisions(cabbages);
    // wiggle also when only turning
    this.phase += dt * (Math.abs(this.speed) * 5 + Math.abs(turn) * 4);
  }

  resolveCollisions(cabbages: readonly Cabbage[]): void {
    const r = CONFIG.player.radius;
    for (const c of cabbages) {
      if (c.radius > 0) pushOutOfCircle(this.pos, r, c.pos, c.radius);
    }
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
    this.flash = 0.18;
  }

  doChomp(): void {
    this.chomp = 1;
    this.squash = 1;
  }

  /** Per-frame visual animation (wiggle, chomp, flashing, invulnerability blink). */
  animate(dt: number, time: number): void {
    const root = this.model.root;
    if (!this.held) {
      root.position.set(this.pos.x, 0, this.pos.z);
      root.rotation.set(0, this.yaw, 0);
    }
    const segs = this.model.segments;
    const moving = clamp(Math.abs(this.speed) / CONFIG.player.speed, 0, 1);
    const idle = Math.sin(time * 2) * 0.012;
    for (let i = 0; i < segs.length; i++) {
      const s = segs[i];
      const base = i === 0 ? 0.24 : 0.18 - (i - 1) * 0.012;
      // inchworm: a travelling hump down the body
      const hump = Math.max(0, Math.sin(this.phase - i * 0.9)) * 0.12 * moving;
      s.position.y = base + hump + idle * (i % 2 ? 1 : -1);
      s.position.x = Math.sin(this.phase * 0.5 - i * 0.6) * 0.05 * moving;
      const sq = 1 + Math.sin(this.phase - i * 0.9) * 0.08 * moving;
      s.scale.set(1 / sq, sq, 1);
    }
    // chomp: head bob forward
    this.chomp = Math.max(0, this.chomp - dt * 7);
    const head = segs[0];
    head.position.z = Math.sin(this.chomp * Math.PI) * 0.1;
    head.rotation.x = Math.sin(this.chomp * Math.PI) * 0.35;
    // squash & stretch: a springy wobble that decays after each bite
    if (this.squash > 0) {
      this.squash = Math.max(0, this.squash - dt * 4.5);
      const t = 1 - this.squash;
      const w = Math.sin(t * Math.PI * 3) * this.squash * this.squash * 0.32;
      root.scale.set(1 + w * 0.45, 1 - w, 1 + w * 0.8);
      if (this.squash === 0) root.scale.setScalar(1);
    }
    for (const [i, a] of this.model.antennae.entries()) {
      a.rotation.x = -0.25 + Math.sin(time * 6 + i) * 0.12 + moving * 0.2;
    }
    // GLB model: copy the wiggle handles onto the skeleton
    this.model.rig?.update(dt);

    if (this.flash > 0) {
      this.flash -= dt;
      this.setFlash(this.flash > 0 ? 1 : 0);
    }
    if (this.invuln > 0) this.invuln -= dt;
    root.visible = !this.hiddenByScript && (this.invuln <= 0 || Math.floor(this.invuln * 12) % 2 === 0);
  }

  /** Set by cinematics to keep the model hidden. */
  hiddenByScript = false;

  private setFlash(v: number): void {
    for (const m of this.model.materials) m.emissive.setRGB(v * 0.9, v * 0.15, v * 0.1);
  }
}
