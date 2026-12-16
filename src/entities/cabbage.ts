import * as THREE from 'three';
import { createCabbage, type CabbageModel } from '../assets/modelFactory';
import { CONFIG } from '../game/config';
import type { P2 } from '../game/collision';

/** A single cabbage: food, and (while not fully eaten) cover from enemies. */
export class Cabbage {
  readonly model: CabbageModel;
  readonly pos: P2;
  bitesTaken = 0;
  private wobble = 0;
  private readonly baseYaw: number;
  /** Seconds since fully eaten (drives Phase 2 regrowth). */
  deadTime = 0;
  /** 0..1 grow-in animation after regrowing. */
  private growIn = 1;

  constructor(x: number, z: number, seed: number) {
    this.pos = { x, z };
    this.model = createCabbage(seed);
    this.baseYaw = seed * 2.3;
    this.model.root.position.set(x, 0, z);
    this.model.root.rotation.y = this.baseYaw;
  }

  get alive(): boolean {
    return this.bitesTaken < CONFIG.cabbage.bitesToEat;
  }

  /** Current visual & collision scale (shrinks as it gets eaten). */
  get scale(): number {
    const t = this.bitesTaken / CONFIG.cabbage.bitesToEat;
    return 1 - t * (1 - CONFIG.cabbage.minScale);
  }

  /** Radius used for collision and line-of-sight blocking; 0 once eaten. */
  get radius(): number {
    return this.alive ? CONFIG.cabbage.radius * this.scale : 0;
  }

  /** Returns true if this bite finished the cabbage. */
  bite(count = 1): boolean {
    if (!this.alive) return false;
    this.bitesTaken = Math.min(CONFIG.cabbage.bitesToEat, this.bitesTaken + count);
    this.wobble = 1;
    if (!this.alive) {
      this.setEaten();
      return true;
    }
    return false;
  }

  /** Instantly reduce to a stump (no score). */
  setEaten(): void {
    this.bitesTaken = CONFIG.cabbage.bitesToEat;
    this.deadTime = 0;
    this.model.body.visible = false;
    this.model.stump.visible = true;
  }

  /** Grow back a fresh cabbage with a pop-in animation. */
  regrow(): void {
    this.reset();
    this.growIn = 0;
    this.model.body.scale.setScalar(0.01);
  }

  reset(): void {
    this.bitesTaken = 0;
    this.deadTime = 0;
    this.growIn = 1;
    this.wobble = 0;
    this.model.body.visible = true;
    this.model.stump.visible = false;
    this.model.body.scale.setScalar(1);
    this.model.body.rotation.set(0, 0, 0);
  }

  update(dt: number): void {
    if (!this.alive) {
      this.deadTime += dt;
      return;
    }
    this.wobble = Math.max(0, this.wobble - dt * 4);
    this.growIn = Math.min(1, this.growIn + dt * 2.5);
    const g = this.growIn < 1 ? Math.sin(this.growIn * Math.PI * 0.5) * (1 + Math.sin(this.growIn * Math.PI) * 0.2) : 1;
    const s = this.scale * Math.max(0.01, g);
    const w = Math.sin(this.wobble * 18) * this.wobble * 0.18;
    this.model.body.scale.set(s * (1 + w), s * (1 - w), s * (1 + w));
    this.model.body.rotation.z = w * 0.4;
    // quick shiver on every bite
    this.model.body.rotation.x = Math.sin(this.wobble * 47) * this.wobble * this.wobble * 0.14;
  }

  get object(): THREE.Object3D {
    return this.model.root;
  }
}
