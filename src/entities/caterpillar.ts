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
  /** Set by the Game: in the eating close-up (chewing idle between bites). */
  eating = false;
  /** Set by the Game: tucked out of sight behind cover (HIDDEN) -> flatten down. */
  hidden = false;
  /** Set by the Game during the chicken QTE: wriggling in the beak, with the 0..1 escape gauge. */
  struggling = false;
  struggle = 0;
  /** Smoothed turn input (-1..1) for leaning into turns. */
  private turn = 0;
  /** Smoothed visual blends 0..1. */
  private crouch = 0;
  private chew = 0;
  private wriggle = 0;
  private struggleT = 0;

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
    this.grace = 0;
    this.graceLit = false;
    this.setFlash(0);
    this.chomp = 0;
    this.squash = 0;
    this.held = false;
    this.eating = false;
    this.hidden = false;
    this.struggling = false;
    this.struggle = 0;
    this.turn = 0;
    this.crouch = 0;
    this.chew = 0;
    this.wriggle = 0;
    this.hiddenByScript = false;
    const r = this.model.root;
    r.visible = true;
    r.scale.setScalar(1);
    r.rotation.set(0, yaw, 0);
    r.position.set(x, 0, z);
    const pose = this.model.pose;
    pose.position.set(0, 0, 0);
    pose.rotation.set(0, 0, 0);
    pose.scale.setScalar(1);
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
    this.turn += (turn - this.turn) * (1 - Math.exp(-8 * dt));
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

  /**
   * Per-frame visual animation: inchworm stretch-and-scrunch crawl, lean into turns, chewing in the eating
   * close-up, flattened sneak while HIDDEN, frantic wriggling in the chicken's beak, hit flash + i-frame blink.
   * Everything body-shaped goes on `model.pose` (inner wrapper) so the root stays free for position / yaw
   * and the hatching / death cinematics that scale or roll it.
   */
  animate(dt: number, time: number): void {
    const root = this.model.root;
    const pose = this.model.pose;
    if (!this.held) {
      root.position.set(this.pos.x, 0, this.pos.z);
      root.rotation.set(0, this.yaw, 0);
    }
    const ease = (k: number) => 1 - Math.exp(-k * dt);
    this.crouch += ((this.hidden && !this.held && !this.eating ? 1 : 0) - this.crouch) * ease(7);
    this.chew += ((this.eating ? 1 : 0) - this.chew) * ease(8);
    const wrGoal = this.struggling ? 0.45 + Math.min(1, this.struggle) * 0.55 : 0;
    this.wriggle += (wrGoal - this.wriggle) * ease(this.struggling ? 10 : 12);
    this.struggleT += dt * (14 + this.wriggle * 16);

    const segs = this.model.segments;
    const moving = clamp(Math.abs(this.speed) / CONFIG.player.speed, 0, 1);
    // sneaking: smaller, slower humps
    const humpAmp = 0.12 * (1 - this.crouch * 0.6);
    const idle = Math.sin(time * 2) * 0.012 * (1 - this.chew * 0.5);
    const wr = this.wriggle;
    for (let i = 0; i < segs.length; i++) {
      const s = segs[i];
      const base = i === 0 ? 0.24 : 0.18 - (i - 1) * 0.012;
      // inchworm: a travelling hump down the body
      const hump = Math.max(0, Math.sin(this.phase - i * 0.9)) * humpAmp * moving;
      // struggling: a whip-like S-wave thrashing side to side + up/down
      const thrashX = Math.sin(this.struggleT - i * 0.8) * 0.13 * wr * (0.4 + i / segs.length);
      const thrashY = Math.abs(Math.sin(this.struggleT * 0.7 - i * 0.6)) * 0.08 * wr;
      s.position.y = base + hump + idle * (i % 2 ? 1 : -1) + thrashY;
      s.position.x = Math.sin(this.phase * 0.5 - i * 0.6) * 0.05 * moving + thrashX;
      const sq = 1 + Math.sin(this.phase - i * 0.9) * 0.08 * moving;
      s.scale.set(1 / sq, sq, 1);
    }
    // head: chomp jab + continuous munching in the eating close-up + looking into the turn
    this.chomp = Math.max(0, this.chomp - dt * 7);
    const head = segs[0];
    const jab = Math.sin(this.chomp * Math.PI);
    const munch = (Math.sin(time * 13) * 0.5 + 0.5) * this.chew;
    head.position.z = jab * 0.14 + this.chew * 0.05 + munch * 0.03;
    head.rotation.x = jab * 0.5 + this.chew * 0.25 + munch * 0.22 - this.crouch * 0.1;
    head.rotation.y = this.turn * 0.35 + Math.sin(this.struggleT * 1.3) * 0.5 * wr;
    head.rotation.z = Math.sin(time * 6.5) * 0.06 * this.chew;
    head.position.y -= this.chew * 0.04 + jab * 0.05;

    // whole body: inchworm stretch (long + thin) / scrunch (short + tall), turn lean, crouch, chomp lunge
    const crawl = Math.sin(this.phase * 0.5) * moving; // one stretch-scrunch per two humps
    let sx = 1 - crawl * 0.04;
    let sy = 1 - crawl * 0.06;
    let sz = 1 + crawl * 0.13;
    // HIDDEN: pressed flat to the ground, a little wider
    sx *= 1 + this.crouch * 0.12;
    sy *= 1 - this.crouch * 0.38;
    sz *= 1 + this.crouch * 0.08;
    // chewing: tiny rhythmic swallow-pulse through the whole body
    sy *= 1 + munch * 0.04;
    // squash & stretch: a springy wobble that decays after each bite / struggle press
    if (this.squash > 0) {
      this.squash = Math.max(0, this.squash - dt * 4.5);
      const t = 1 - this.squash;
      const w = Math.sin(t * Math.PI * 3) * this.squash * this.squash * 0.32;
      sx *= 1 + w * 0.45;
      sy *= 1 - w;
      sz *= 1 + w * 0.8;
    }
    // shiver while struggling (fast jitter on top of the thrash)
    const shiver = wr > 0.01 ? Math.sin(time * 70) * 0.05 * wr : 0;
    pose.scale.set(sx * (1 + shiver), sy * (1 - shiver), sz);
    // lean into turns (roll toward the inside) + bank a bit more when moving fast
    const lean = -this.turn * (0.16 + moving * 0.1) * (1 - this.crouch * 0.5);
    pose.rotation.set(-jab * 0.06 + this.chew * 0.05, 0, lean + Math.sin(this.struggleT * 0.9) * 0.25 * wr);
    pose.position.set(0, 0, jab * 0.05);

    for (const [i, a] of this.model.antennae.entries()) {
      // perk up when moving, droop flat when hiding, twitch while chewing, flail while struggling
      a.rotation.x = -0.25 + Math.sin(time * 6 + i) * 0.12 + moving * 0.2 + this.crouch * 0.7 + munch * 0.15 + Math.sin(time * 40 + i * 2) * 0.3 * wr;
    }
    // GLB model: copy the wiggle handles onto the skeleton (or play an embedded clip)
    const rig = this.model.rig;
    if (rig) {
      rig.setAnim(
        this.struggling ? 'struggle' : this.eating ? 'eat' : this.hidden && moving < 0.2 ? 'hide' : moving > 0.05 ? 'walk' : 'idle',
        moving > 0.05 ? 0.5 + moving : 1,
      );
      rig.update(dt);
    }

    if (this.flash > 0) {
      this.flash -= dt;
      this.setFlash(this.flash > 0 ? 1 : 0);
    } else if (this.grace > 0) {
      // grace period: gentle warm glow pulsing ~3x a second (fades out with the last half second)
      const k = (0.5 + 0.5 * Math.sin(time * 19)) * Math.min(1, this.grace * 2);
      this.setGlow(k);
      this.graceLit = true;
    } else if (this.graceLit) {
      this.graceLit = false;
      this.setFlash(0);
    }
    if (this.invuln > 0) this.invuln -= dt;
    const blinkOff = this.invuln > 0 && this.grace <= 0 && Math.floor(this.invuln * 12) % 2 !== 0;
    root.visible = !this.hiddenByScript && !blinkOff;
  }

  /** Set by cinematics to keep the model hidden. */
  hiddenByScript = false;
  /** Set by the Game: seconds left of the post-QTE grace period (soft golden pulse, no hard blink). */
  grace = 0;

  private graceLit = false;

  private setGlow(v: number): void {
    for (const m of this.model.materials) m.emissive.setRGB(v * 0.55, v * 0.48, v * 0.22);
  }

  private setFlash(v: number): void {
    for (const m of this.model.materials) m.emissive.setRGB(v * 0.9, v * 0.15, v * 0.1);
  }
}
