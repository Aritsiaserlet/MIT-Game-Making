import * as THREE from 'three';
import { createBatWeapon, createButterfly, type BatModel, type ButterflyModel } from '../assets/modelFactory';
import { CONFIG } from '../game/config';
import { clamp, dampAngle, wrapAngle, yawTo, type P2 } from '../game/collision';
import type { Input } from '../game/input';

/** Soft round glow texture shared by every aura sprite. */
let glowTex: THREE.Texture | null = null;
function glowTexture(): THREE.Texture {
  if (glowTex) return glowTex;
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d')!;
  const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.35, 'rgba(255,255,255,0.45)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  glowTex = new THREE.CanvasTexture(c);
  glowTex.colorSpace = THREE.SRGBColorSpace;
  return glowTex;
}

const easeOut = (k: number) => 1 - (1 - k) * (1 - k);
const lerp = (a: number, b: number, k: number) => a + (b - a) * k;

/**
 * Phase 2 player form: a hovering butterfly. When armed it glows gold; on a strike a giant hand with a
 * spiked baseball bat pops out, smashes down and shrinks away again (CONFIG.butterfly.bat).
 */
export class ButterflyPlayer {
  readonly model: ButterflyModel;
  readonly bat: BatModel;
  /** Gold "armed" glow around the butterfly. */
  private readonly aura: THREE.Sprite;
  private readonly auraMat: THREE.SpriteMaterial;
  private auraLevel = 0;
  /** Bat swing clock (s since the click), -1 = not swinging. */
  private swingT = -1;
  private impactFired = false;
  private impactPending = false;
  readonly pos: P2 = { x: 0, z: 0 };
  yaw = 0;
  speed = 0;
  invuln = 0;
  /** Set by cinematics: Game drives the transform directly. */
  scripted = false;
  private push: P2 = { x: 0, z: 0 };
  /** Session 15: world-space flight velocity (camera-relative controls). */
  private readonly vel: P2 = { x: 0, z: 0 };
  private readonly wish: P2 = { x: 0, z: 0 };
  private turn = 0;
  private chomp = 0;
  /** Feeding envelope 0..1 (held while chomping, eases out after the last bite). */
  private feed = 0;
  private feedHold = 0;
  /** Smoothed visual offsets (dive toward the cabbage, nose-down, yaw toward it). */
  private dive = 0;
  private feedYaw = 0;
  private readonly feedAt: P2 = { x: 0, z: 0 };
  /** Flutter Dodge: seconds left in the dash, its direction, and the cooldown before the next one. */
  private dodgeT = 0;
  /** Wing-beat phase (integrated so the flap speed can change without popping). */
  private flapPhase = 0;
  private readonly dodgeDir: P2 = { x: 0, z: 0 };
  dodgeCd = 0;

  constructor() {
    this.model = createButterfly();
    this.bat = createBatWeapon();
    this.bat.root.visible = false;
    this.model.root.add(this.bat.root);
    this.auraMat = new THREE.SpriteMaterial({
      map: glowTexture(),
      color: 0xffd54a,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.aura = new THREE.Sprite(this.auraMat);
    this.aura.scale.setScalar(2.1);
    this.aura.visible = false;
    this.model.root.add(this.aura);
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
    this.vel.x = this.vel.z = 0;
    this.turn = 0;
    this.swingT = -1;
    this.impactFired = false;
    this.impactPending = false;
    this.bat.root.visible = false;
    this.auraLevel = 0;
    this.aura.visible = false;
    this.chomp = 0;
    this.feed = 0;
    this.feedHold = 0;
    this.dive = 0;
    this.feedYaw = 0;
    this.scripted = false;
    this.dodgeT = 0;
    this.dodgeCd = 0;
    this.model.root.scale.setScalar(CONFIG.butterfly.scale);
  }

  /**
   * Session 15: camera-relative flight. W/A/S/D fly up/left/down/right *on screen* (relative to `camYaw`),
   * diagonals blend; the body smoothly turns its head toward the travel direction and brakes fast on release.
   */
  move(dt: number, input: Input, camYaw: number): void {
    const B = CONFIG.butterfly;
    const wish = this.wishDir(input, camYaw);
    const moving = wish.x !== 0 || wish.z !== 0;
    // snappy accel, even snappier braking (no ice-skating)
    const k = 1 - Math.exp(-(moving ? B.accel : B.brake) * dt);
    this.vel.x += (wish.x * B.speed - this.vel.x) * k;
    this.vel.z += (wish.z * B.speed - this.vel.z) * k;
    this.speed = Math.hypot(this.vel.x, this.vel.z);
    // face the flight direction (smooth); `turn` = normalised yaw rate, drives the bank + wing tilt
    // Hotfix: steer toward the held direction immediately (intent), the dash while dodging, otherwise the
    // actual velocity — so the head always points where it's really flying, from the very first frame
    const prevYaw = this.yaw;
    let hx = 0;
    let hz = 0;
    if (this.dodgeT > 0) {
      hx = this.dodgeDir.x;
      hz = this.dodgeDir.z;
    } else if (moving) {
      hx = wish.x;
      hz = wish.z;
    } else if (this.speed > 0.4) {
      hx = this.vel.x;
      hz = this.vel.z;
    }
    if (hx !== 0 || hz !== 0) this.yaw = wrapAngle(dampAngle(this.yaw, Math.atan2(hx, hz), B.faceTurn, dt));
    const rate = dt > 0 ? wrapAngle(this.yaw - prevYaw) / dt : 0;
    this.turn += (clamp(rate / B.turnSpeed, -1, 1) - this.turn) * (1 - Math.exp(-B.turnResponse * dt));
    // Flutter Dodge dash: fast burst that eases out
    this.dodgeCd = Math.max(0, this.dodgeCd - dt);
    let dvx = 0;
    let dvz = 0;
    if (this.dodgeT > 0) {
      const D = B.dodge;
      const k = 1 - this.dodgeT / D.duration;
      const v = D.speed * (1 - k * 0.7);
      dvx = this.dodgeDir.x * v;
      dvz = this.dodgeDir.z * v;
      this.dodgeT = Math.max(0, this.dodgeT - dt);
    }
    this.pos.x += this.vel.x * dt + this.push.x * dt + dvx * dt;
    this.pos.z += this.vel.z * dt + this.push.z * dt + dvz * dt;
    const decay = Math.exp(-5 * dt);
    this.push.x *= decay;
    this.push.z *= decay;
    const lim = CONFIG.world.halfSize - 0.6;
    this.pos.x = clamp(this.pos.x, -lim, lim);
    this.pos.z = clamp(this.pos.z, -lim, lim);
  }

  /** Unit world-space direction of the held W/A/S/D (screen-relative to `camYaw`), or (0, 0). */
  private wishDir(input: Input, camYaw: number): P2 {
    let f = 0;
    let side = 0;
    if (input.isDown('KeyW') || input.isDown('ArrowUp')) f += 1;
    if (input.isDown('KeyS') || input.isDown('ArrowDown')) f -= 1;
    if (input.isDown('KeyA') || input.isDown('ArrowLeft')) side += 1;
    if (input.isDown('KeyD') || input.isDown('ArrowRight')) side -= 1;
    const out = this.wish;
    if (f === 0 && side === 0) {
      out.x = out.z = 0;
      return out;
    }
    const s = Math.sin(camYaw);
    const c = Math.cos(camYaw);
    // forward = (sin, cos); left = (cos, -sin)
    const x = s * f + c * side;
    const z = c * f - s * side;
    const l = Math.hypot(x, z) || 1;
    out.x = x / l;
    out.z = z / l;
    return out;
  }

  /** True while the dodge dash is in motion. */
  get dodging(): boolean {
    return this.dodgeT > 0;
  }

  /** 0..1 dodge recharge (1 = ready). */
  get dodgeReady(): number {
    return 1 - this.dodgeCd / CONFIG.butterfly.dodge.cooldown;
  }

  /**
   * Spacebar Flutter Dodge toward the held WASD direction (W fwd, S back, A left, D right, combos blend;
   * nothing held = forward). Grants i-frames. Returns false while on cooldown.
   */
  tryDodge(input: Input, camYaw: number): boolean {
    const D = CONFIG.butterfly.dodge;
    if (this.dodgeCd > 0 || this.scripted) return false;
    // Session 15: dash toward the held screen direction (same mapping as flight); nothing held = facing
    const w = this.wishDir(input, camYaw);
    let x = w.x;
    let z = w.z;
    if (x === 0 && z === 0) {
      x = Math.sin(this.yaw);
      z = Math.cos(this.yaw);
    }
    this.dodgeDir.x = x;
    this.dodgeDir.z = z;
    this.dodgeT = D.duration;
    this.dodgeCd = D.cooldown;
    this.invuln = Math.max(this.invuln, D.iframes);
    return true;
  }

  knockback(dirX: number, dirZ: number, strength: number): void {
    const l = Math.hypot(dirX, dirZ) || 1;
    this.push.x = (dirX / l) * strength * 2.2;
    this.push.z = (dirZ / l) * strength * 2.2;
  }

  hit(): void {
    /* invulnerability blink + HUD flash are the feedback */
  }

  /** Total length of one bat swing (s). */
  static swingDuration(): number {
    const T = CONFIG.butterfly.bat;
    return T.popTime + T.smashTime + T.holdTime + T.shrinkTime;
  }

  /** Is the bat currently out? */
  get swinging(): boolean {
    return this.swingT >= 0;
  }

  /** Pop the bat out and smash. Returns false if a swing is already in progress. */
  strike(): boolean {
    if (this.swingT >= 0) return false;
    this.swingT = 0;
    this.impactFired = false;
    this.impactPending = false;
    return true;
  }

  /** True exactly once per swing, on the frame the bat comes down (Game resolves the hit then). */
  takeImpact(): boolean {
    const hit = this.impactPending;
    this.impactPending = false;
    return hit;
  }

  /** Cancel a swing (phase change / death) without firing its impact. */
  cancelSwing(): void {
    this.swingT = -1;
    this.impactPending = false;
    this.bat.root.visible = false;
  }

  /** World position of the bat's barrel (for whiff / impact effects). */
  batTip(out: THREE.Vector3): THREE.Vector3 {
    this.bat.root.updateWorldMatrix(true, false);
    return this.bat.root.localToWorld(out.set(0, 0.85, 0));
  }

  /** Pop-out (0 -> overshoot -> 1 + wind-up) -> smash down -> hold -> shrink to 0. */
  private animateBat(dt: number): void {
    const T = CONFIG.butterfly.bat;
    const r = this.bat.root;
    if (this.swingT < 0) {
      r.visible = false;
      return;
    }
    this.swingT += dt;
    const t = this.swingT;
    const tSmash = T.popTime;
    const tImpact = T.popTime + T.smashTime;
    const tShrink = tImpact + T.holdTime;
    const tEnd = tShrink + T.shrinkTime;
    if (!this.impactFired && t >= tImpact) {
      this.impactFired = true;
      this.impactPending = true;
    }
    if (t >= tEnd) {
      this.swingT = -1;
      r.visible = false;
      return;
    }
    let scale: number;
    let angle: number;
    let lunge = 0;
    if (t < tSmash) {
      // 1) pop out with a springy overshoot while cocking the bat up and back
      const k = t / T.popTime;
      scale = k < 0.65 ? easeOut(k / 0.65) * T.popOvershoot : lerp(T.popOvershoot, 1, (k - 0.65) / 0.35);
      angle = lerp(0.9, T.windupAngle, easeOut(k));
    } else if (t < tImpact) {
      // 2) full-force smash: ease-in so it accelerates into the chicken
      const k = (t - tSmash) / T.smashTime;
      scale = 1;
      angle = lerp(T.windupAngle, T.smashAngle, k * k);
      lunge = k * k;
    } else if (t < tShrink) {
      // 3a) freeze on the hit with a tiny recoil wobble
      const k = (t - tImpact) / T.holdTime;
      scale = 1;
      angle = T.smashAngle - Math.sin(k * Math.PI) * 0.08;
      lunge = 1;
    } else {
      // 3b) shrink away to nothing
      const k = (t - tShrink) / T.shrinkTime;
      scale = 1 - k * k;
      angle = T.smashAngle - k * 0.25;
      lunge = 1 - k;
    }
    r.visible = scale > 0.001;
    r.scale.setScalar(Math.max(0.001, scale) * T.size);
    r.position.set(T.offset.x, T.offset.y, T.offset.z + lunge * 0.12);
    r.rotation.set(angle, T.yaw, T.roll);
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

  /**
   * Session 13: WASD override — drop out of the feeding dive right now (no ease-out), so the butterfly
   * snaps back to its own position and flies off with zero delay.
   */
  cancelFeed(): void {
    this.feedHold = 0;
    this.feed = 0;
    this.dive = 0;
    this.chomp = 0;
    this.feedYaw = 0;
  }

  /** Flap, hover bob, bank into turns, armed aura, bat swing, invulnerability blink. */
  animate(dt: number, time: number, charges: number): void {
    const b = this.model;
    // feeding envelope: ramps up fast on a bite, holds, eases out
    this.feedHold = Math.max(0, this.feedHold - dt);
    const feedGoal = this.feedHold > 0 ? 1 : 0;
    this.feed += (feedGoal - this.feed) * (1 - Math.exp(-(feedGoal > this.feed ? 18 : 6) * dt));
    const f = this.feed;
    // wings: lazy flap while hovering, faster when flying, frantic flutter while feeding, a blur while dodging
    const D = CONFIG.butterfly.dodge;
    const dodgeK = this.dodgeT > 0 ? this.dodgeT / D.duration : 0;
    const sw = this.swingPose();
    const freq = (this.speed > 1 ? 26 : 18) + f * 22 + dodgeK * 30 + sw.power * 14;
    this.flapPhase += dt * freq;
    // asymmetric stroke: snappy downstroke, softer upstroke (reads as real wing beats)
    const raw = Math.sin(this.flapPhase);
    const stroke = raw > 0 ? raw : raw * 0.75;
    const flap = stroke * (0.9 - f * 0.25 + dodgeK * 0.25) + f * 0.25 - dodgeK * 0.2;
    // wings tilt with the bank so the outer wing lifts in a turn
    b.wingL.rotation.z = flap - this.turn * 0.15;
    b.wingR.rotation.z = -flap - this.turn * 0.15;
    // armed: soft pulsing gold glow (the bat itself stays hidden until a strike)
    this.auraLevel += ((charges > 0 ? 1 : 0) - this.auraLevel) * (1 - Math.exp(-6 * dt));
    this.aura.visible = this.auraLevel > 0.01;
    if (this.aura.visible) {
      this.auraMat.opacity = this.auraLevel * (0.26 + Math.sin(time * 4.5) * 0.08);
      this.aura.scale.setScalar(2.1 + Math.sin(time * 3) * 0.12);
    }
    this.animateBat(dt);
    this.chomp = Math.max(0, this.chomp - dt * 7);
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
    // soft layered wave (two slow sines + a tiny lift on every wing beat), calmer while feeding
    const calm = 1 - f;
    const bob =
      (Math.sin(time * 2.2) * 0.1 + Math.sin(time * 3.7 + 1.1) * 0.045 + Math.max(0, Math.sin(this.flapPhase)) * 0.025) * calm +
      Math.abs(Math.sin(time * 16)) * 0.08 * f;
    // dodge: a quick hop up mid-dash; bat smash: drop down into the blow
    const dodgeHop = Math.sin(dodgeK * Math.PI) * 0.25;
    const y = CONFIG.butterfly.hoverHeight + bob - this.dive * 0.45 - peck * 0.25 + dodgeHop + sw.rise;
    // gentle figure-8 drift so it never hangs perfectly still
    const driftX = Math.sin(time * 1.3) * 0.05 * calm;
    const driftZ = Math.sin(time * 2.6) * 0.03 * calm;
    const fx = Math.sin(this.yaw);
    const fz = Math.cos(this.yaw);
    b.root.position.set(
      this.pos.x + (dx / dl) * reach + driftX * fz + fx * sw.lunge,
      y,
      this.pos.z + (dz / dl) * reach - driftX * fx + driftZ + fz * sw.lunge,
    );
    // nose dips down into the leaves (+X pitch = head down), rapid side-to-side rocking while sucking
    const pitch = -0.15 + this.speed * 0.025 + this.dive * 0.55 + peck * 0.45 + sw.pitch + dodgeK * 0.25 + Math.sin(time * 2.2 + 0.8) * 0.04 * calm;
    const rock = Math.sin(time * 34) * 0.22 * f;
    const roll = this.dodgeT > 0 ? (1 - dodgeK) * Math.PI * 2 * this.rollSign() : 0;
    // bank into turns (and a touch more at speed)
    const bank = -this.turn * (0.4 + Math.min(1, Math.abs(this.speed) / CONFIG.butterfly.speed) * 0.2);
    // 'YXZ': heading first (model head = +Z points along the flight direction), then nose pitch, then bank
    b.root.rotation.set(pitch, this.yaw + this.feedYaw + sw.twist, bank + rock + roll + sw.roll, 'YXZ');
    // tiny squash on each jab; stretched long and thin while dashing
    const sc = CONFIG.butterfly.scale;
    const st = Math.sin(dodgeK * Math.PI) * 0.18;
    b.root.scale.set(sc * (1 + peck * 0.08 - st * 0.5), sc * (1 - peck * 0.1 - st * 0.3), sc * (1 + peck * 0.08 + st));
    if (this.invuln > 0) this.invuln -= dt;
    // dodge i-frames don't blink (the barrel roll is the feedback); hit invulnerability does
    b.root.visible = this.invuln <= 0 || this.dodgeCd > D.cooldown - D.iframes || Math.floor(this.invuln * 12) % 2 === 0;
  }

  /**
   * Whole-body follow-through for the bat swing (the hand + bat pop out of the butterfly): rear back and twist
   * while the bat cocks, then throw the body forward / down into the smash and settle.
   */
  private swingPose(): { pitch: number; twist: number; roll: number; lunge: number; rise: number; power: number } {
    const T = CONFIG.butterfly.bat;
    const t = this.swingT;
    if (t < 0) return { pitch: 0, twist: 0, roll: 0, lunge: 0, rise: 0, power: 0 };
    const tImpact = T.popTime + T.smashTime;
    const tEnd = tImpact + T.holdTime + T.shrinkTime;
    if (t < T.popTime) {
      const k = easeOut(t / T.popTime);
      return { pitch: -0.4 * k, twist: 0.35 * k, roll: 0.2 * k, lunge: -0.12 * k, rise: 0.12 * k, power: 0.5 * k };
    }
    if (t < tImpact) {
      const k = (t - T.popTime) / T.smashTime;
      const e = k * k;
      return { pitch: lerp(-0.4, 0.55, e), twist: lerp(0.35, -0.3, e), roll: lerp(0.2, -0.25, e), lunge: lerp(-0.12, 0.3, e), rise: lerp(0.12, -0.18, e), power: 1 };
    }
    const k = Math.min(1, (t - tImpact) / Math.max(0.01, tEnd - tImpact));
    const e = 1 - easeOut(k);
    return { pitch: 0.55 * e, twist: -0.3 * e, roll: -0.25 * e, lunge: 0.3 * e, rise: -0.18 * e, power: e };
  }

  /** Roll toward the dodge side (left dodge rolls left). */
  private rollSign(): number {
    const lx = Math.cos(this.yaw);
    const lz = -Math.sin(this.yaw);
    return this.dodgeDir.x * lx + this.dodgeDir.z * lz >= 0 ? -1 : 1;
  }
}
