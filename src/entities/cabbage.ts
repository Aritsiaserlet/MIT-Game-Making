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
  bite(): boolean {
    if (!this.alive) return false;
    this.bitesTaken++;
    this.wobble = 1;
    if (!this.alive) {
      this.model.body.visible = false;
      this.model.stump.visible = true;
      return true;
    }
    return false;
  }

  reset(): void {
    this.bitesTaken = 0;
    this.wobble = 0;
    this.model.body.visible = true;
    this.model.stump.visible = false;
    this.model.body.scale.setScalar(1);
    this.model.body.rotation.set(0, 0, 0);
  }

  update(dt: number): void {
    if (!this.alive) return;
    this.wobble = Math.max(0, this.wobble - dt * 4);
    const s = this.scale;
    const w = Math.sin(this.wobble * 18) * this.wobble * 0.18;
    this.model.body.scale.set(s * (1 + w), s * (1 - w), s * (1 + w));
    this.model.body.rotation.z = w * 0.4;
  }

  get object(): THREE.Object3D {
    return this.model.root;
  }
}
