import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';

/**
 * Loads the Tripo `.glb` character models from `public/models/`, normalizes them
 * (centre on X/Z, feet on y = 0, fit to the old procedural size, face +Z) and hands out
 * rig-safe clones (SkeletonUtils.clone) to the factory in `modelFactory.ts`.
 *
 * Any model that is missing / fails to load simply isn't registered, and the factory
 * falls back to the procedural low-poly version — so the game never breaks.
 *
 * ▶ To add a new model later: drop `<name>.glb` into `public/models/` and add an entry
 *   to MODEL_SPECS below (the keys `human` and `cabbage` are already wired up in the factory).
 */

export type ModelKey = 'caterpillar' | 'butterfly' | 'chicken' | 'farmer' | 'human' | 'cabbage' | 'bat' | 'scarecrow';

export interface ModelSpec {
  /** File name inside `public/models/` (loaded via the relative URL `./models/<file>`). */
  file: string;
  /** Which bounding-box dimension is fitted to `size` (after facing is applied). */
  fit: 'height' | 'length' | 'width';
  /** Target size in world units (matches the old procedural model / hitbox). */
  size: number;
  /**
   * How to find which way the model faces:
   *  - 'humanoid': from the Left/Right UpLeg bones (Mixamo-style rigs)
   *  - 'headBone': from the Head bone vs. the furthest Spine bone (Tripo caterpillar rig)
   *  - 'none': trust the file (+ `yaw`)
   */
  face: 'humanoid' | 'headBone' | 'none';
  /** Extra yaw (radians) added after auto-facing. ▶ Tweak this if a model faces the wrong way. */
  yaw?: number;
  /** Rotation (radians, XYZ) applied to the raw file first, e.g. to lay a flat model down. */
  preRotation?: [number, number, number];
  /** 'floor' = feet on y = 0 (default); 'center' = centred on y = 0 (flying models). */
  anchor?: 'floor' | 'center';
}

/**
 * ▶ SIZE / FACING TUNING TABLE — edit here to rescale or rotate any GLB model.
 * Sizes match the old code-built models so hitboxes, camera framing and effects still line up.
 */
export const MODEL_SPECS: Partial<Record<ModelKey, ModelSpec>> = {
  /** Phase 1 player. The Tripo caterpillar sits up with a big head, so it is fitted by height
   *  (old model ~0.5 tall) to stay shorter than the cabbages it hides behind (~0.95). */
  caterpillar: { file: 'caterpillar.glb', fit: 'height', size: 0.85, face: 'headBone' },
  /** Phase 2 player. Old model: ~1.5 wingspan (then ×CONFIG.butterfly.scale). The file is an upright
   *  "picture" (wings in XY), so preRotation lays it flat; yaw = π turns the head to +Z. */
  butterfly: {
    file: 'butterfly.glb',
    fit: 'width',
    size: 1.5,
    face: 'none',
    preRotation: [-Math.PI / 2, 0, 0],
    // the file's head ends up at -Z after preRotation -> spin 180° so it faces the flight direction (+Z)
    yaw: Math.PI,
    anchor: 'center',
  },
  /** Phase 1-2 enemy. Old model: ~1.55 tall. */
  chicken: { file: 'chicken.glb', fit: 'height', size: 1.55, face: 'humanoid' },
  /** Phase 1-2 AI Farmer + Phase 3 boss (boss multiplies by CONFIG.boss.scale). Old model: ~3.0 tall. */
  farmer: { file: 'farmer.glb', fit: 'height', size: 3.0, face: 'humanoid' },
  /** Phase 3 player (scientist, restored human form). Same Mixamo rig as the farmer; old model ~2.05 tall.
   *  The file has no animation clips, so the procedural walk / guard / punch / cheer is driven on its bones. */
  human: { file: 'Player.glb', fit: 'height', size: 2.05, face: 'humanoid' },
  // cabbage: { file: 'cabbage.glb', fit: 'height', size: 0.95, face: 'none' },
  /** Phase 2 weapon: a hand gripping a spiked baseball bat (upright in the file: wrist at the bottom,
   *  spiked barrel at the top). Normalized to 1 unit tall here; the wrist pivot, tilt fix and real size
   *  are set in `createBatWeapon()` (modelFactory.ts) + CONFIG.butterfly.bat. */
  bat: { file: 'butterfly bat.glb', fit: 'height', size: 1, face: 'none' },
  /** Farm scenery: the scarecrow left of the field (replaces the old code-built one). Tripo exports face +Z,
   *  so no extra yaw. 2.9 tall: a head taller than the 1.1 fence, about as tall as the 3.0 farmer. */
  scarecrow: { file: 'scare.glb', fit: 'height', size: 2.9, face: 'none' },
};

interface Template {
  root: THREE.Group;
  clips: THREE.AnimationClip[];
  /** Normalized bounding box (game frame: +Z forward, y = 0 floor). */
  box: THREE.Box3;
}

const templates = new Map<ModelKey, Template>();

/** Has the GLB for `key` loaded successfully? */
export function hasModel(key: ModelKey): boolean {
  return templates.has(key);
}

/** Normalized bounding box of a loaded model (game units). */
export function modelBox(key: ModelKey): THREE.Box3 | null {
  return templates.get(key)?.box.clone() ?? null;
}

let preloadPromise: Promise<void> | null = null;

/**
 * Load every model in MODEL_SPECS. Never rejects: failures are logged and that model
 * falls back to the procedural version. `onProgress` receives 0..1.
 */
export function preloadModels(onProgress?: (p: number) => void): Promise<void> {
  if (preloadPromise) return preloadPromise;
  const loader = new GLTFLoader();
  const entries = Object.entries(MODEL_SPECS) as [ModelKey, ModelSpec][];
  const progress = new Map<ModelKey, number>();
  const report = () => {
    if (!onProgress || entries.length === 0) return;
    let sum = 0;
    for (const [k] of entries) sum += progress.get(k) ?? 0;
    onProgress(sum / entries.length);
  };
  preloadPromise = Promise.all(
    entries.map(
      ([key, spec]) =>
        new Promise<void>((resolve) => {
          loader.load(
            `./models/${encodeURIComponent(spec.file)}`,
            (gltf) => {
              try {
                templates.set(key, buildTemplate(gltf.scene, gltf.animations, spec));
                const names = gltf.animations.map((c) => c.name);
                console.info(`[models] ${spec.file}: ${names.length ? `clips ${names.join(', ')}` : 'no clips -> procedural animation'}`);
              } catch (err) {
                console.warn(`[models] ${spec.file} could not be prepared, using procedural model`, err);
              }
              progress.set(key, 1);
              report();
              resolve();
            },
            (e) => {
              // some hosts (gzip / chunked, e.g. itch.io's CDN) send no Content-Length: estimate instead,
              // so the title-screen bar still moves (~63% at 3 MB, capped below 100% until the file is parsed)
              const p = e.lengthComputable && e.total > 0 ? e.loaded / e.total : 1 - Math.exp(-e.loaded / 3e6);
              progress.set(key, Math.min(0.95, Math.max(progress.get(key) ?? 0, p)));
              report();
            },
            (err) => {
              console.warn(`[models] ${spec.file} failed to load, using procedural model`, err);
              progress.set(key, 1);
              report();
              resolve();
            },
          );
        }),
    ),
  ).then(() => undefined);
  return preloadPromise;
}

// ---------------------------------------------------------------------------
// Normalization
// ---------------------------------------------------------------------------
const _v = new THREE.Vector3();
const _v2 = new THREE.Vector3();

/** Update world matrices + skeletons so (skinned) bounding boxes are correct. */
function refresh(root: THREE.Object3D): void {
  root.updateMatrixWorld(true);
  root.traverse((o) => {
    const sm = o as THREE.SkinnedMesh;
    if (sm.isSkinnedMesh) {
      sm.skeleton.update();
      sm.computeBoundingBox();
      sm.computeBoundingSphere();
    }
  });
}

/** Find a bone/node whose (sanitized) name ends with `suffix`, e.g. 'LeftUpLeg'. */
export function findNode(root: THREE.Object3D, suffix: string): THREE.Object3D | undefined {
  let hit: THREE.Object3D | undefined;
  root.traverse((o) => {
    if (!hit && o.name && o.name.replace(/[^A-Za-z0-9_]/g, '').endsWith(suffix)) hit = o;
  });
  return hit;
}

/** Position of `o` expressed in `root`'s local frame. */
export function posIn(root: THREE.Object3D, o: THREE.Object3D, out = new THREE.Vector3()): THREE.Vector3 {
  root.updateMatrixWorld(true);
  o.getWorldPosition(out);
  return root.worldToLocal(out);
}

/** Yaw that turns the model's detected forward direction onto +Z (0 if undetectable). */
function detectYaw(root: THREE.Group, face: ModelSpec['face']): number {
  let fx = 0;
  let fz = 0;
  if (face === 'humanoid') {
    const l = findNode(root, 'LeftUpLeg') ?? findNode(root, 'LeftArm');
    const r = findNode(root, 'RightUpLeg') ?? findNode(root, 'RightArm');
    if (!l || !r) return 0;
    const left = posIn(root, l).sub(posIn(root, r, _v2));
    // facing +Z means the character's left is +X: forward = left × up
    fx = -left.z;
    fz = left.x;
  } else if (face === 'headBone') {
    let head: THREE.Object3D | undefined;
    root.traverse((o) => {
      if (!head && /Head/.test(o.name) && (o as THREE.Bone).isBone) head = o;
    });
    if (!head) return 0;
    const hp = posIn(root, head);
    let best = -1;
    root.traverse((o) => {
      if (!/Spine/.test(o.name) || !(o as THREE.Bone).isBone) return;
      const p = posIn(root, o, _v2);
      const d = Math.hypot(hp.x - p.x, hp.z - p.z);
      if (d > best) {
        best = d;
        fx = hp.x - p.x;
        fz = hp.z - p.z;
      }
    });
  }
  if (Math.hypot(fx, fz) < 1e-6) return 0;
  return -Math.atan2(fx, fz);
}

function buildTemplate(scene: THREE.Group, clips: THREE.AnimationClip[], spec: ModelSpec): Template {
  // root (identity) -> orient (yaw, scale, offset) -> pre (preRotation) -> gltf scene
  const pre = new THREE.Group();
  if (spec.preRotation) pre.rotation.set(...spec.preRotation);
  pre.add(scene);
  const orient = new THREE.Group();
  orient.add(pre);
  const root = new THREE.Group();
  root.name = `glb:${spec.file}`;
  root.add(orient);
  refresh(root);

  orient.rotation.y = detectYaw(root, spec.face) + (spec.yaw ?? 0);
  refresh(root);
  const box = new THREE.Box3().setFromObject(root, true);
  const size = box.getSize(_v);
  const dim = spec.fit === 'height' ? size.y : spec.fit === 'length' ? size.z : size.x;
  orient.scale.setScalar(dim > 1e-6 ? spec.size / dim : 1);
  refresh(root);
  box.setFromObject(root, true);
  const c = box.getCenter(_v);
  orient.position.set(-c.x, spec.anchor === 'center' ? -c.y : -box.min.y, -c.z);
  refresh(root);
  box.setFromObject(root, true);

  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    m.castShadow = true;
    m.receiveShadow = true;
    // skinned bounds are computed from the rest pose; procedural bone wiggles could pop them out
    if ((m as THREE.SkinnedMesh).isSkinnedMesh) m.frustumCulled = false;
  });
  return { root, clips, box };
}

// ---------------------------------------------------------------------------
// Instances + embedded animation clips
// ---------------------------------------------------------------------------
/**
 * Gameplay animation states a character can be in. Entities report one per frame via `rig.setAnim()`;
 * if the GLB has a matching clip it is played (cross-faded), otherwise the procedural bone animation runs.
 */
export type AnimState =
  | 'idle'
  | 'walk'
  | 'run'
  | 'attack'
  | 'windup'
  | 'hit'
  | 'stunned'
  | 'celebrate'
  | 'eat'
  | 'hide'
  | 'struggle'
  | 'dodge'
  | 'fall';

/**
 * ▶ CLIP NAME MATCHING — which clip names (case-insensitive) count as each state. The first matching
 * pattern wins, so put the most specific names first. Add names here if a new `.glb` uses other words.
 */
const CLIP_ALIASES: Record<AnimState, RegExp[]> = {
  idle: [/idle/i, /breath/i, /stand/i, /hover/i, /fly/i],
  walk: [/walk/i, /crawl/i, /fly/i, /move/i],
  run: [/run/i, /sprint/i, /chase/i, /walk/i],
  attack: [/attack/i, /punch/i, /spray/i, /shoot/i, /swing/i, /hit(?!_?react)/i, /peck/i],
  windup: [/wind.?up/i, /charge/i, /crouch/i, /aim/i],
  hit: [/hit.?react/i, /hurt/i, /damage/i, /flinch/i],
  stunned: [/dizzy/i, /stun/i, /daze/i],
  celebrate: [/cheer/i, /celebrat/i, /victory/i, /dance/i, /jump/i],
  eat: [/eat/i, /chew/i, /bite/i, /peck/i],
  hide: [/hide/i, /crouch/i, /sneak/i],
  struggle: [/struggle/i, /wiggle/i, /flail/i],
  dodge: [/dodge/i, /roll/i, /dash/i],
  fall: [/death/i, /die/i, /fall/i, /knock/i],
};

/** States that play once and hold the last frame instead of looping. */
const ONE_SHOT: ReadonlySet<AnimState> = new Set<AnimState>(['attack', 'hit', 'fall']);

/**
 * ▶ Session 11 — SINGLE / UNNAMED CLIP FALLBACK. Tripo / Mixamo exports often ship one clip with a generic name
 * ("Take 001", "Animation", "mixamo.com", "Armature|Action"). Those never matched CLIP_ALIASES, so the clip was
 * loaded but never played. Now, for these "active" states, the file's first clip is looped when no named clip
 * matches, sped up by the factor below × the entity's speed (walk cadence / punch snap). Idle / hit / fall / etc.
 * still fall back to the procedural bone animation, so a lone walk cycle never plays while standing still.
 */
const FALLBACK_SCALE: Partial<Record<AnimState, number>> = {
  walk: 1,
  run: 1.35,
  attack: 1.7,
  windup: 0.7,
  celebrate: 1.2,
  struggle: 1.6,
  dodge: 1.6,
};

/**
 * Per-instance clip player: owns its own AnimationMixer (bound to that clone's skeleton, so the 4 chickens
 * never share or freeze each other's animation) and cross-fades between clips as the state changes.
 */
export class ClipPlayer {
  readonly mixer: THREE.AnimationMixer;
  private readonly byState = new Map<AnimState, THREE.AnimationAction | null>();
  private current: THREE.AnimationAction | null = null;
  private state: AnimState | null = null;
  /** timeScale multiplier of the current state (≠ 1 only for single-clip fallback states). */
  private baseScale = 1;
  private readonly fallbackFor = new Set<AnimState>();

  constructor(
    root: THREE.Object3D,
    private readonly clips: THREE.AnimationClip[],
  ) {
    this.mixer = new THREE.AnimationMixer(root);
  }

  private action(s: AnimState): THREE.AnimationAction | null {
    if (this.byState.has(s)) return this.byState.get(s)!;
    let clip: THREE.AnimationClip | undefined;
    for (const re of CLIP_ALIASES[s]) {
      clip = this.clips.find((c) => re.test(c.name));
      if (clip) break;
    }
    if (!clip && this.clips.length > 0 && FALLBACK_SCALE[s] !== undefined) {
      // generic-named clip: reuse it (looping) for every active state
      clip = this.clips[0];
      this.fallbackFor.add(s);
    }
    const a = clip ? this.mixer.clipAction(clip) : null;
    if (a && ONE_SHOT.has(s) && !this.fallbackFor.has(s)) {
      a.setLoop(THREE.LoopOnce, 1);
      a.clampWhenFinished = true;
    }
    this.byState.set(s, a);
    return a;
  }

  /** Does the file have a clip for this state? */
  has(s: AnimState): boolean {
    return this.action(s) !== null;
  }

  /** True while a clip (not the procedural fallback) is driving the skeleton. */
  get active(): boolean {
    return this.current !== null;
  }

  /** Switch state; cross-fades from the previous clip. Returns false if no clip covers `s`. */
  play(s: AnimState, fade = 0.25): boolean {
    if (s === this.state) return this.current !== null;
    this.state = s;
    const next = this.action(s);
    this.baseScale = this.fallbackFor.has(s) ? (FALLBACK_SCALE[s] ?? 1) : 1;
    const prev = this.current;
    if (!next) {
      // no clip for this state: let the procedural animation take over
      prev?.fadeOut(fade);
      this.current = null;
      return false;
    }
    if (next === prev) {
      // same (fallback) clip shared by two states: keep it running, only the speed changes
      next.setEffectiveTimeScale(this.baseScale);
      return true;
    }
    next.reset();
    next.enabled = true;
    next.setEffectiveWeight(1);
    next.setEffectiveTimeScale(this.baseScale);
    next.play();
    if (prev) prev.crossFadeTo(next, fade, false);
    else next.fadeIn(fade);
    this.current = next;
    return true;
  }

  /** Speed up / slow down the current clip (e.g. walk cycle matched to movement speed). */
  setSpeed(k: number): void {
    this.current?.setEffectiveTimeScale(Math.max(0.05, k) * this.baseScale);
  }

  update(dt: number): void {
    this.mixer.update(dt);
  }
}

export interface GlbInstance {
  root: THREE.Group;
  /** Plays clips embedded in the file (null when the file has none). */
  clips: ClipPlayer | null;
  box: THREE.Box3;
}

/** Rig-safe clone of a loaded model, or null if it isn't loaded (→ use procedural fallback). */
export function instantiate(key: ModelKey): GlbInstance | null {
  const t = templates.get(key);
  if (!t) return null;
  // SkeletonUtils.clone re-binds the skinned mesh to its own copy of the bones, and each clone
  // gets its own ClipPlayer/AnimationMixer, so instances animate independently.
  const root = SkeletonUtils.clone(t.root) as THREE.Group;
  let clips: ClipPlayer | null = null;
  if (t.clips.length > 0) {
    // the mixer is bound to this clone's root, so the clip's track names resolve to *this* clone's bones
    clips = new ClipPlayer(root, t.clips);
    clips.play('idle', 0);
  }
  refresh(root);
  return { root, clips, box: t.box.clone() };
}

/** Give every mesh in `root` its own material copies (for per-instance flashing / tinting). */
export function ownMaterials(root: THREE.Object3D): THREE.MeshStandardMaterial[] {
  const out: THREE.MeshStandardMaterial[] = [];
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    const list = Array.isArray(m.material) ? m.material : [m.material];
    const cloned = list.map((src) => {
      const c = src.clone();
      if ((c as THREE.MeshStandardMaterial).isMeshStandardMaterial) out.push(c as THREE.MeshStandardMaterial);
      return c;
    });
    m.material = Array.isArray(m.material) ? cloned : cloned[0];
  });
  return out;
}

// ---------------------------------------------------------------------------
// Procedural rig driving
// ---------------------------------------------------------------------------
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();

/**
 * Applies a rotation expressed in the *model's* frame (+X left, +Y up, +Z forward) to a bone,
 * on top of its rest pose. This lets the old gameplay code keep writing simple
 * `legL.rotation.x = swing` values on proxy groups while the real skeleton follows,
 * regardless of how each bone's local axes are oriented in the file.
 */
export class BoneDriver {
  private readonly rest: THREE.Quaternion;
  /** Parent's rest orientation relative to the model root (and its inverse). */
  private readonly p = new THREE.Quaternion();
  private readonly pInv = new THREE.Quaternion();
  /** Constant model-space offset applied before the driven rotation (e.g. drop T-pose arms). */
  readonly pre: THREE.Quaternion;

  constructor(
    readonly bone: THREE.Object3D,
    modelRoot: THREE.Object3D,
    pre?: THREE.Quaternion,
  ) {
    this.rest = bone.quaternion.clone();
    modelRoot.updateMatrixWorld(true);
    const rootQ = modelRoot.getWorldQuaternion(new THREE.Quaternion()).invert();
    if (bone.parent) bone.parent.getWorldQuaternion(this.p);
    this.p.premultiply(rootQ);
    this.pInv.copy(this.p).invert();
    this.pre = pre ?? new THREE.Quaternion();
  }

  /** Set the bone to rest ∘ (model-space rotation `e` × gain). */
  apply(e: THREE.Euler, gain = 1): void {
    _q.setFromEuler(_e.set(e.x * gain, e.y * gain, e.z * gain, e.order)).multiply(this.pre);
    this.bone.quaternion.copy(this.pInv).multiply(_q).multiply(this.p).multiply(this.rest);
  }

  /** Set the bone to rest ∘ (rotation by `angle` around a model-space `axis`) — e.g. an elbow / knee hinge. */
  applyAxis(axis: THREE.Vector3, angle: number): void {
    _q.setFromAxisAngle(axis, angle).multiply(this.pre);
    this.bone.quaternion.copy(this.pInv).multiply(_q).multiply(this.p).multiply(this.rest);
  }

  /** Same as apply() but from raw angles. */
  applyXYZ(x: number, y: number, z: number, gain = 1): void {
    this.apply(_e2.set(x, y, z), gain);
  }
}
const _e2 = new THREE.Euler();

/**
 * A driver whose `pre` rotation swings a bone chain (start→end) toward straight down.
 * `amount` 1 = hang fully down (humanoid arms), < 1 = only part of the way (e.g. chicken wings folded
 * against the body without clipping into it).
 */
export function hangDownDriver(
  modelRoot: THREE.Object3D,
  bone: THREE.Object3D,
  end: THREE.Object3D,
  amount = 1,
): BoneDriver {
  const dir = posIn(modelRoot, end).sub(posIn(modelRoot, bone, _v2)).normalize();
  const pre = new THREE.Quaternion().setFromUnitVectors(dir, new THREE.Vector3(0, -1, 0));
  if (amount < 1) pre.slerp(new THREE.Quaternion(), 1 - amount);
  return new BoneDriver(bone, modelRoot, pre);
}

/**
 * Hinge axis (model frame) for an elbow / knee whose segment runs `bone`→`end`: positive angles swing the
 * segment toward `toward` (e.g. +Z = forward for elbows, -Z = backward for knees).
 */
export function hingeAxis(modelRoot: THREE.Object3D, bone: THREE.Object3D, end: THREE.Object3D, toward: THREE.Vector3): THREE.Vector3 {
  const dir = posIn(modelRoot, end).sub(posIn(modelRoot, bone, _v2)).normalize();
  const axis = new THREE.Vector3().crossVectors(dir, toward);
  return axis.lengthSq() > 1e-8 ? axis.normalize() : new THREE.Vector3(1, 0, 0);
}
