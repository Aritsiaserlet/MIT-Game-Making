import * as THREE from 'three';
import { createChrysalis, createEgg } from '../assets/modelFactory';
import { sfx } from '../audio/sfx';
import { Boss, type BossEvent } from '../entities/boss';
import { ButterflyPlayer } from '../entities/butterflyPlayer';
import { Cabbage } from '../entities/cabbage';
import { Caterpillar } from '../entities/caterpillar';
import { Chicken, type ChickenTarget } from '../entities/chicken';
import { Farmer } from '../entities/farmer';
import { HumanPlayer } from '../entities/human';
import { FloatingText } from '../ui/floatingText';
import { ICONS } from '../ui/icons';
import { Hud, type FormIcon } from '../ui/hud';
import { Menus, type RunSummary } from '../ui/menus';
import { WorldLabel } from '../ui/worldLabels';
import { buildFarm, cabbagePositions, type Farm } from '../world/farm';
import { Effects } from '../world/effects';
import { setupLighting } from '../world/lighting';
import { Particles } from '../world/particles';
import { clamp, damp, dampAngle, dist2D, pushOutOfCircle, type P2 } from './collision';
import { CONFIG } from './config';
import { Input } from './input';
import { setStaticOccluders } from './sight';
import { LOSE_TEXT, RunState, STAGE_NAME, type LoseReason, type Phase, type Stage } from './state';

/** Anything that can be hit: shared by caterpillar, butterfly and human. */
interface PlayerBody {
  pos: P2;
  yaw: number;
  invuln: number;
  knockback(dirX: number, dirZ: number, strength: number): void;
  hit(): void;
}

const MOVE_KEYS = ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'];

const STAGE_UI: Record<Stage, { icon: FormIcon; hint: string }> = {
  1: { icon: 'caterpillar', hint: 'WASD Move · Click Eat · Space Escape' },
  2: { icon: 'butterfly', hint: 'WASD Fly · Click Eat / Bonk · Space Dodge' },
  3: { icon: 'human', hint: 'W/S Approach · A/D Strafe · Click Punch' },
};

/** Owns the renderer, the world and every entity; runs the main loop and state machine. */
export class Game {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera: THREE.PerspectiveCamera;
  private readonly input: Input;
  private readonly hud: Hud;
  private readonly menus: Menus;
  private readonly particles: Particles;
  private readonly effects: Effects;
  private readonly floats: FloatingText;
  private readonly farm: Farm;

  private readonly cabbages: Cabbage[] = [];
  private readonly chickens: Chicken[] = [];
  /** Phase 2 anti-mobbing: earliest time the next waiting chicken may be let in to attack. */
  private nextAttackAt = 0;
  private readonly farmer: Farmer;
  private readonly boss = new Boss();
  private readonly cat = new Caterpillar();
  private readonly fly = new ButterflyPlayer();
  private readonly human = new HumanPlayer();
  private readonly egg = createEgg();
  private readonly chrysalis = createChrysalis();

  private readonly chickenLabels: WorldLabel[] = [];
  /** Phase 2: HP pips over each mind-controlled chicken (hits left before it's freed). */
  private readonly chickenHpLabels: WorldLabel[] = [];
  private readonly farmerLabel: WorldLabel;
  private readonly actionLabel: WorldLabel;

  private readonly run = new RunState();
  private phase: Phase = 'title';
  private paused = false;
  private phaseTime = 0;
  private time = 0;
  private biteCd = 0;
  private cureCd = 0;
  private sprayAccum = 0;
  private heartbeatT = 0;
  // ---- game feel ----
  /** Hitstop: real seconds left with the game frozen. */
  private freeze = 0;
  /** Slow-motion: real seconds left, and the time scale while active. */
  private slowT = 0;
  private slowScale = 1;
  /** Camera shake amplitude (world units), decays quickly. */
  private shake = 0;
  /** Session 12: sustained rumble (boss ground slam) — keeps the shake up and eases it out over its duration. */
  private rumbleT = 0;
  /** Session 13: fractional smoke puffs owed (defeated boss). */
  private smokeAcc = 0;
  private rumbleDur = 1;
  private rumbleAmp = 0;
  private readonly shakeOff = new THREE.Vector3();
  /** Consecutive fast bites (raises the crunch pitch). */
  private chompCombo = 0;
  private lastChompAt = -10;
  private wasHidden = false;
  private hiddenPopAt = -10;
  /** Spotted-by-an-enemy screen FX: smoothed red-edge level, last frame's state, last alert time. */
  private spottedLevel = 0;
  private wasSpotted = false;
  private spottedFxAt = -10;
  private trailAcc = 0;
  private winBoomDone = false;
  private qte = { fill: 0, time: 0, chicken: null as Chicken | null, peckT: 0 };
  /** Session 11: seconds left of the post-QTE grace period (other chickens + farmer ignore the caterpillar). */
  private graceT = 0;
  /** Distance crawled since the last caterpillar footstep sound. */
  private stepAcc = 0;
  /** Cabbage in reach (Phase 1/2) / being eaten in close-up mode. */
  private targetCabbage: Cabbage | null = null;
  private cureTarget: Chicken | null = null;
  /** Chicken the bat is currently swinging at (resolved on the impact frame), null = swinging at air. */
  private swingTarget: Chicken | null = null;
  private gacha: { t: number; blips: number } | null = null;
  /** Delay before the Phase 3 cinematic once the last chicken is cured. */
  private pendingStage3 = -1;
  /** Which form the current 'evolving' cinematic turns into. */
  private evolveTo: Stage = 2;
  private shownFirstEatHint = false;

  // camera state
  private readonly camPos = new THREE.Vector3(0, 14, 26);
  private readonly camLook = new THREE.Vector3();
  private camYaw = 0;
  private readonly tmpV = new THREE.Vector3();
  private readonly tmpV2 = new THREE.Vector3();
  private lastFrame = performance.now();

  constructor(container: HTMLElement, ui: HTMLElement, menus?: Menus) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.shadowMap.enabled = true;
    // three r18x removed PCFSoftShadowMap; PCFShadowMap + sun.shadow.radius (lighting.ts) gives the soft edges
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    // Session 11: 1.0 (was 1.05) — ACES keeps the warm sun from blowing out the pale chickens / sky
    this.renderer.toneMappingExposure = 1.0;
    container.appendChild(this.renderer.domElement);

    this.camera = new THREE.PerspectiveCamera(CONFIG.camera.fov, window.innerWidth / window.innerHeight, 0.05, 400);
    this.input = new Input(this.renderer.domElement);
    this.particles = new Particles(this.scene);
    this.effects = new Effects(this.scene);

    setupLighting(this.scene);
    this.farm = buildFarm();
    this.scene.add(this.farm.root);
    // in-field props (rocks, crates…) block enemy line-of-sight just like cabbages do
    setStaticOccluders(this.farm.obstacles.map((o) => ({ pos: o.pos, radius: o.r })));

    for (const p of cabbagePositions()) {
      const c = new Cabbage(p.x, p.z, p.seed);
      this.cabbages.push(c);
      this.scene.add(c.object);
    }
    // Session 9: all four chickens patrol from the start (SkeletonUtils-cloned .glb per chicken)
    for (const route of CONFIG.chicken.routes) {
      const ch = new Chicken(route);
      this.chickens.push(ch);
      this.scene.add(ch.object);
      this.chickenLabels.push(new WorldLabel(ui, 'alert-label', '!'));
      this.chickenHpLabels.push(new WorldLabel(ui, 'hp-pips', ''));
    }
    this.farmer = new Farmer(CONFIG.farmer.route);
    this.scene.add(this.farmer.object);
    this.farmerLabel = new WorldLabel(ui, 'alert-label', '!');
    this.actionLabel = new WorldLabel(ui, 'chomp-label', 'Click to eat!');

    this.scene.add(this.cat.object, this.egg, this.chrysalis, this.fly.object, this.human.object, this.boss.object);
    this.cat.hiddenByScript = true;
    this.cat.object.visible = false;
    this.egg.visible = false;
    this.chrysalis.visible = false;

    this.hud = new Hud(
      ui,
      () => this.togglePause(),
      () => this.toggleMute(),
    );
    this.hud.setMuted(sfx.muted);
    this.floats = new FloatingText(ui);
    this.menus = menus ?? new Menus(ui);
    this.menus.bind({
      onPlay: () => this.startRun(),
      onResume: () => this.setPaused(false),
      onRestart: () => this.startRun(),
      onMuteChanged: (m) => this.hud.setMuted(m),
    });
    this.menus.bringToFront();
    this.menus.showTitle();

    window.addEventListener('resize', () => this.onResize());
    document.addEventListener('visibilitychange', () => {
      if (document.hidden && this.canPause()) this.setPaused(true);
    });
    this.prewarm();
    this.renderer.setAnimationLoop(() => this.frame());
  }

  /**
   * Session 13: build every pooled slam / death / punch effect up front and compile their shaders (plus the
   * still-hidden boss + human) once at startup, so the first ground slam doesn't hitch.
   */
  private prewarm(): void {
    const P: [number, boolean][] = [
      // slam dust / chunks
      [0x9a6a3f, false], [0xfff4dc, true], [0xc9a77c, true], [0xe3cfae, true],
      // punch puff, boss death + victory confetti / motes
      [0xf4f1ea, true], [0x9ff7ff, false], [0xffffff, false], [0xff7a3c, false], [0xff3020, false],
      [0xf7a440, false], [0xffe680, false], [0xf59ab0, false], [0xb58cf0, false], [0xffd54a, true], [0xfff6c8, true],
      [0x6b5a4a, true], [0x8a7a68, true],
    ];
    const front = new THREE.Vector3(0, 0, -4).applyQuaternion(this.camera.quaternion).add(this.camera.position);
    let shown: THREE.Object3D[] = [];
    const hidden = [this.boss.object, this.human.object].filter((o) => !o.visible);
    this.effects.prewarm(
      this.renderer,
      this.scene,
      this.camera,
      () => {
        shown = this.particles.prewarm(P, 260, front);
        for (const o of hidden) o.visible = true;
      },
      () => {
        for (const o of shown) o.visible = false;
        for (const o of hidden) o.visible = false;
      },
    );
  }

  // -------------------------------------------------------------------------
  // Run lifecycle
  // -------------------------------------------------------------------------
  private startRun(): void {
    sfx.unlock();
    // Session 14: Play Again / Restart starts from silence — every SFX + BGM note / timer of the old run is cleared
    sfx.stopAll();
    sfx.click();
    this.run.reset(CONFIG.hearts.caterpillar);
    for (const c of this.cabbages) c.reset();
    for (const ch of this.chickens) {
      ch.reset();
      ch.setActive(true);
    }
    this.nextAttackAt = 0;
    this.farmer.reset();
    this.farmer.object.visible = true;
    this.boss.reset();
    this.particles.clear();
    this.effects.clear();
    this.floats.clear();

    const spawn = this.pickSpawn();
    const yaw = spawn.x > 0 ? -Math.PI / 2 : Math.PI / 2; // face the field centre
    this.cat.reset(spawn.x, spawn.z, yaw);
    this.cat.hiddenByScript = true;
    this.fly.reset(spawn.x, spawn.z, yaw);
    this.fly.object.visible = false;
    this.human.reset(spawn.x, spawn.z, yaw);
    this.human.object.visible = false;
    this.egg.position.set(spawn.x, 0, spawn.z);
    this.egg.rotation.set(0, 0, 0);
    this.egg.scale.setScalar(1);
    this.egg.visible = true;
    this.chrysalis.visible = false;

    this.qte = { fill: 0, time: 0, chicken: null, peckT: 0 };
    this.graceT = 0;
    this.cat.grace = 0;
    this.stepAcc = 0;
    this.biteCd = 0;
    this.cureCd = 0;
    this.sprayAccum = 0;
    this.heartbeatT = 0;
    this.freeze = 0;
    this.slowT = 0;
    this.slowScale = 1;
    this.shake = 0;
    this.rumbleT = 0;
    this.rumbleAmp = 0;
    this.chompCombo = 0;
    this.lastChompAt = -10;
    this.wasHidden = false;
    this.hiddenPopAt = -10;
    this.spottedLevel = 0;
    this.wasSpotted = false;
    this.spottedFxAt = -10;
    this.trailAcc = 0;
    this.winBoomDone = false;
    this.boss.object.rotation.set(0, 0, 0);
    this.targetCabbage = null;
    this.cureTarget = null;
    this.swingTarget = null;
    this.gacha = null;
    this.pendingStage3 = -1;
    this.shownFirstEatHint = false;
    this.camera.fov = CONFIG.camera.fov;
    this.camera.updateProjectionMatrix();

    this.hud.reset();
    this.applyStageUi();
    this.hud.setVisible(true);
    this.menus.hideAll();
    this.setPaused(false);
    this.setPhase('hatching');
    sfx.setMusic(1, true); // restart: fade out whatever was playing and start Phase 1's BGM from the top
    this.syncHud();

    // snap camera behind the egg
    this.camYaw = yaw;
    this.camPos.set(
      spawn.x - Math.sin(yaw) * CONFIG.camera.distance,
      CONFIG.camera.height,
      spawn.z - Math.cos(yaw) * CONFIG.camera.distance,
    );
    this.camLook.set(spawn.x, 0.4, spawn.z);
  }

  /** Random point on a path between rows, far from every enemy and outside their view. */
  private pickSpawn(): P2 {
    const W = CONFIG.world;
    let best: P2 = { x: 0, z: W.pathZ[0] };
    let bestScore = -Infinity;
    const enemyPos = [...this.chickens.filter((c) => c.active).map((c) => c.pos), this.farmer.pos];
    for (let i = 0; i < 80; i++) {
      const p = {
        x: (Math.random() * 2 - 1) * 11,
        z: W.pathZ[Math.floor(Math.random() * W.pathZ.length)],
      };
      if (this.cabbages.some((c) => dist2D(c.pos, p) < c.radius + 0.6)) continue;
      const minD = Math.min(...enemyPos.map((e) => dist2D(e, p)));
      const t: ChickenTarget = { pos: p, visible: true, grabbable: false };
      const seen = this.chickens.some((c) => c.canSee(t, this.cabbages)) || this.farmer.canSee(t, this.cabbages);
      if (minD >= CONFIG.player.spawnMinEnemyDist && !seen) return p;
      const score = minD - (seen ? 100 : 0);
      if (score > bestScore) {
        bestScore = score;
        best = p;
      }
    }
    return best;
  }

  /** Un-narrowed read (phase can change inside the update calls). */
  private get currentPhase(): Phase {
    return this.phase;
  }

  private setPhase(p: Phase): void {
    this.phase = p;
    this.phaseTime = 0;
  }

  private canPause(): boolean {
    return this.phase === 'hatching' || this.phase === 'playing' || this.phase === 'eating' || this.phase === 'grabbed';
  }

  private togglePause(): void {
    if (this.canPause()) this.setPaused(!this.paused);
  }

  private setPaused(p: boolean): void {
    if (p && !this.canPause()) return;
    if (this.paused !== p) {
      // Session 14: nothing keeps ringing across Pause / Resume (spray hiss, QTE pecks, heartbeat…)
      sfx.cutSfx();
      sfx.click();
    }
    this.paused = p;
    sfx.duckMusic(p);
    this.menus.showPause(p);
    this.hud.setPaused(p);
  }

  private toggleMute(): void {
    sfx.unlock();
    const muted = sfx.toggleMute();
    this.hud.setMuted(muted);
    this.menus.setMuted(muted);
  }

  // -------------------------------------------------------------------------
  // Main loop
  // -------------------------------------------------------------------------
  private frame(): void {
    const now = performance.now();
    const dt = Math.min(0.05, (now - this.lastFrame) / 1000);
    this.lastFrame = now;

    if (this.input.wasPressed('KeyP') || this.input.wasPressed('Escape')) this.togglePause();
    if (this.input.wasPressed('KeyM')) this.toggleMute();

    if (!this.paused) this.update(this.timeControl(dt));
    sfx.updateMusic();

    // sustained rumble (real time, so it keeps shaking through the hitstop) eases out quadratically
    if (!this.paused && this.rumbleT > 0) {
      this.rumbleT = Math.max(0, this.rumbleT - dt);
      const k = this.rumbleT / this.rumbleDur;
      this.shake = Math.max(this.shake, this.rumbleAmp * k * k);
    }
    // camera shake is applied only for the render, so it never feeds back into the follow camera
    if (!this.paused && this.shake > 0.0005) {
      const a = this.shake;
      this.shakeOff.set((Math.random() * 2 - 1) * a, (Math.random() * 2 - 1) * a, (Math.random() * 2 - 1) * a);
      this.shake *= Math.exp(-14 * dt);
    } else this.shakeOff.set(0, 0, 0);
    this.camera.position.add(this.shakeOff);
    this.renderer.render(this.scene, this.camera);
    this.camera.position.sub(this.shakeOff);
    this.input.endFrame();
  }

  /** Hitstop (frozen) and slow-motion; returns the scaled game dt. Timers run on real time. */
  private timeControl(dt: number): number {
    if (this.freeze > 0) {
      this.freeze -= dt;
      return 0;
    }
    if (this.slowT > 0) {
      this.slowT -= dt;
      // ease back to full speed over the last 0.15 s
      const ease = Math.min(1, this.slowT / 0.15);
      return dt * (1 + (this.slowScale - 1) * ease);
    }
    return dt;
  }

  private hitStop(seconds: number): void {
    this.freeze = Math.max(this.freeze, seconds);
  }

  private slowMo(seconds: number, scale: number): void {
    this.slowT = Math.max(this.slowT, seconds);
    this.slowScale = scale;
  }

  private addShake(amount: number): void {
    this.shake = Math.max(this.shake, amount);
  }

  /** Strong shake held for `seconds`, easing out (unlike addShake's instant kick). */
  private addRumble(amount: number, seconds: number): void {
    if (this.rumbleT > 0 && this.rumbleAmp * (this.rumbleT / this.rumbleDur) ** 2 > amount) return;
    this.rumbleAmp = amount;
    this.rumbleDur = this.rumbleT = seconds;
  }

  /** The current player form. */
  private get body(): PlayerBody {
    return this.run.stage === 1 ? this.cat : this.run.stage === 2 ? this.fly : this.human;
  }

  private get target(): ChickenTarget {
    const live = this.phase === 'playing' || this.phase === 'eating';
    // grace period after escaping a beak: invisible to every enemy, so nobody spots / chases / grabs you
    const seen = live && this.graceT <= 0;
    return { pos: this.body.pos, visible: seen, grabbable: seen && this.body.invuln <= 0 };
  }

  private update(dt: number): void {
    this.time += dt;
    this.phaseTime += dt;
    this.farm.update(dt, this.time);
    this.particles.update(dt);
    this.effects.update(dt, this.camera);
    for (const c of this.cabbages) c.update(dt);
    this.hud.update(dt);
    if (this.phase !== 'title') sfx.ambient(dt);
    if (this.phase !== 'eating') this.hud.setDanger(0, dt);
    if (this.graceT > 0 && this.phase !== 'grabbed') {
      this.graceT = Math.max(0, this.graceT - dt);
      this.cat.grace = this.graceT;
    }

    switch (this.phase) {
      case 'title':
      case 'victory':
      case 'gameover':
        this.updateEnemies(dt);
        this.orbitCamera(dt);
        break;
      case 'hatching':
        this.updateHatching(dt);
        this.updateEnemies(dt);
        this.followStageCamera(dt);
        break;
      case 'playing':
        if (this.run.stage === 1) this.updateCaterpillar(dt);
        else if (this.run.stage === 2) this.updateButterfly(dt);
        else this.updateBossFight(dt);
        if (this.currentPhase === 'eating') this.eatingCamera(dt);
        else this.followStageCamera(dt);
        break;
      case 'eating':
        this.updateEatingMode(dt);
        if (this.currentPhase === 'eating') this.eatingCamera(dt);
        else this.followStageCamera(dt);
        break;
      case 'grabbed':
        this.updateGrabbed(dt);
        this.followStageCamera(dt);
        break;
      case 'dying':
        this.updateDying(dt);
        this.followStageCamera(dt);
        break;
      case 'evolving':
        if (this.evolveTo === 2) this.updateEvolveButterfly(dt);
        else this.updateEvolveHuman(dt);
        break;
      case 'winning':
        this.updateWinning(dt);
        break;
    }

    this.updateSpottedFx(dt);
    const stage = this.run.stage;
    // caterpillar body-language flags (chewing / flattened while hidden / wriggling in the beak)
    this.cat.eating = this.phase === 'eating';
    this.cat.struggling = this.phase === 'grabbed';
    this.cat.struggle = this.qte.fill;
    if (this.phase !== 'playing') this.cat.hidden = false;
    if (stage === 1 && this.phase !== 'evolving' && this.phase !== 'title') this.cat.animate(dt, this.time);
    if (stage === 2 || (this.phase === 'evolving' && this.fly.object.visible)) this.fly.animate(dt, this.time, this.run.weaponCharges);
    if (stage === 3 || (this.phase === 'evolving' && this.human.object.visible)) this.human.animate(dt);
    this.updateLabels();
    this.floats.update(dt, this.camera);
  }

  private applyStageUi(): void {
    const s = this.run.stage;
    this.hud.setStage(STAGE_NAME[s], STAGE_UI[s].icon, this.objectiveText(), STAGE_UI[s].hint, s);
  }

  private objectiveText(): string {
    switch (this.run.stage) {
      case 1:
        return 'Eat cabbages to evolve — hide behind them to stay safe!';
      case 2:
        return this.run.weaponCharges > 0
          ? `Weapon ready! Hit a chicken ${CONFIG.butterfly.chickenHitsToCure}× to cure it — one peck and you’re out!`
          : 'Eat cabbages — SALT or WEAPON? Get a weapon to cure the chickens!';
      case 3:
        return this.boss.vulnerable ? 'He’s dazed — PUNCH HIM NOW!' : 'Dodge the red warnings, then punch the AI Farmer!';
    }
  }

  // -------------------------------------------------------------------------
  // Phase 1: hatching + caterpillar
  // -------------------------------------------------------------------------
  private updateHatching(_dt: number): void {
    const T = CONFIG.player.hatchTime;
    const t = this.phaseTime;
    const popAt = T * 0.6;
    if (t < popAt) {
      const k = t / popAt;
      this.egg.rotation.z = Math.sin(t * (10 + k * 25)) * 0.12 * k;
      this.egg.scale.set(1 + Math.sin(t * 20) * 0.03 * k, 1 - Math.sin(t * 20) * 0.03 * k, 1);
    } else if (this.egg.visible) {
      this.egg.visible = false;
      this.cat.hiddenByScript = false;
      sfx.hatch();
      const at = this.tmpV.set(this.cat.pos.x, 0.4, this.cat.pos.z);
      this.particles.burst(at, { count: 14, color: 0xfff4dc, speed: 2.2, up: 3, size: 0.08, life: 0.8 });
      this.particles.burst(at, { count: 8, color: 0xffe680, speed: 1.4, up: 3.5, size: 0.04, life: 0.9, gravity: 2 });
    }
    if (!this.egg.visible) {
      const k = Math.min(1, (t - popAt) / (T - popAt));
      const s = k < 1 ? 1 + Math.sin(k * Math.PI) * 0.25 : 1;
      this.cat.object.scale.setScalar(Math.max(0.01, k) * s);
    }
    if (t >= T) {
      this.cat.object.scale.setScalar(1);
      this.setPhase('playing');
      this.hud.showToast('Eat cabbages to evolve!');
    }
  }

  private updateCaterpillar(dt: number): void {
    this.run.elapsed += dt;
    this.biteCd -= dt;

    this.cat.move(dt, this.input, this.cabbages);
    // soft "dib-dib" footsteps in time with the crawl
    this.stepAcc += Math.abs(this.cat.speed) * dt;
    if (this.stepAcc > 0.6) {
      this.stepAcc = 0;
      sfx.caterpillarStep();
    }
    for (const o of this.farm.obstacles) pushOutOfCircle(this.cat.pos, CONFIG.player.radius, o.pos, o.r);

    // nearest cabbage in chomp range
    this.targetCabbage = this.nearestCabbage(this.cat.pos, CONFIG.player.radius, CONFIG.cabbage.eatRange);
    // Session 13: WASD has priority — while a move key is held, clicks can't drag you back into eating
    const clicks = this.input.consumeClicks();
    if (clicks > 0 && this.targetCabbage && !this.moveHeld()) {
      this.enterEating(this.targetCabbage);
      return;
    }

    this.updateEnemies(dt);
    if (this.phase !== 'playing') return; // grabbed / dead
    this.updateSpray(dt);
    if (this.phase !== 'playing') return;
    this.updateStealthHud();
    this.syncHud();
  }

  private nearestCabbage(p: P2, selfR: number, range: number): Cabbage | null {
    let best: Cabbage | null = null;
    let bd = Infinity;
    for (const c of this.cabbages) {
      if (!c.alive) continue;
      const d = dist2D(c.pos, p) - c.radius - selfR;
      if (d < range && d < bd) {
        bd = d;
        best = c;
      }
    }
    return best;
  }

  /** Any WASD / arrow key held right now. */
  private moveHeld(): boolean {
    return MOVE_KEYS.some((k) => this.input.isDown(k));
  }

  // ---- Close-up eating mode ------------------------------------------------
  private enterEating(c: Cabbage): void {
    this.setPhase('eating');
    this.targetCabbage = c;
    this.cat.speed = 0;
    this.biteCd = 0;
    this.chompCaterpillar(c);
  }

  private exitEating(): void {
    this.setPhase('playing');
    this.hud.setDanger(0, 0);
    this.hud.setEatingPrompt(false);
    // the close-up hides the surroundings; give the follow camera the caterpillar's heading back
    this.camYaw = this.cat.yaw;
  }

  private updateEatingMode(dt: number): void {
    // Any movement key instantly cancels eating and moves this very frame.
    if (this.moveHeld()) {
      this.exitEating();
      this.updateCaterpillar(dt);
      return;
    }
    const c = this.targetCabbage;
    if (!c || !c.alive) {
      this.exitEating();
      return;
    }
    this.run.elapsed += dt;
    this.biteCd -= dt;
    const yawToCab = Math.atan2(c.pos.x - this.cat.pos.x, c.pos.z - this.cat.pos.z);
    this.cat.yaw = dampAngle(this.cat.yaw, yawToCab, 10, dt);
    this.camYaw = this.cat.yaw;

    if (this.input.consumeClicks() > 0 && this.biteCd <= 0) {
      this.chompCaterpillar(c);
      if (this.phase !== 'eating') return; // evolved
      if (!c.alive) {
        this.exitEating();
        return;
      }
    }

    this.updateEnemies(dt);
    if (this.phase !== 'eating') {
      this.hud.setDanger(0, dt);
      return;
    }
    this.updateSpray(dt);
    if (this.phase !== 'eating') {
      this.hud.setDanger(0, dt);
      return;
    }
    this.updateDanger(dt);
    this.updateStealthHud();
    this.syncHud();
  }

  /** Red screen-edge warning + heartbeat when enemies close in while you're eating. */
  private updateDanger(dt: number): void {
    const E = CONFIG.eating;
    const p = this.cat.pos;
    let level = 0;
    for (const ch of this.chickens) {
      if (!ch.hostile || ch.state === 'stunned' || ch.state === 'dazed') continue;
      const d = dist2D(ch.pos, p);
      let l = d < E.dangerRange ? 1 - d / E.dangerRange : 0;
      if (ch.alerted) l = Math.max(l, E.alertedDanger);
      level = Math.max(level, l);
    }
    const fd = dist2D(this.farmer.pos, p);
    let fl = fd < E.dangerRange ? 1 - fd / E.dangerRange : 0;
    if (this.farmer.alerted) fl = Math.max(fl, E.alertedDanger);
    level = Math.max(level, fl);
    // ease in so the very edge of the range is subtle
    level = level > 0 ? 0.25 + level * 0.75 : 0;
    this.hud.setDanger(level, dt);
    this.heartbeatT -= dt;
    if (level > 0 && this.heartbeatT <= 0) {
      sfx.heartbeat(level);
      this.heartbeatT = 1.1 - level * 0.65;
    }
  }

  private chompCaterpillar(c: Cabbage): void {
    const C = CONFIG.cabbage;
    this.biteCd = C.biteCooldown;
    const finished = c.bite();
    this.cat.doChomp();
    sfx.crunch(this.bumpCombo());
    this.run.bites++;
    this.run.score += C.scorePerBite;
    const at = this.tmpV.set((c.pos.x + this.cat.pos.x) / 2, 0.45 * c.scale + 0.2, (c.pos.z + this.cat.pos.z) / 2);
    this.particles.burst(at, { count: 7, color: 0x8fd35a, speed: 1.6, up: 2.6, size: 0.06, life: 0.55 });
    this.particles.burst(at, { count: 3, color: 0xd4f09a, speed: 1.2, up: 2, size: 0.05, life: 0.5 });
    // flying leaf shreds
    this.particles.burst(at, { count: 5, color: 0x5fae3a, speed: 2.6, up: 3.2, size: 0.09, life: 0.75, gravity: 7, drag: 1.5 });
    this.floats.spawn(
      this.tmpV2.set(c.pos.x + (Math.random() - 0.5) * 0.4, 0.9 * c.scale + 0.3, c.pos.z + (Math.random() - 0.5) * 0.4),
      `+${C.scorePerBite}${this.chompCombo >= 3 ? ` <small>x${this.chompCombo}</small>` : ''}`,
      'score',
      0.7,
      0.7,
    );

    if (finished) {
      this.run.cabbagesEaten++;
      this.run.score += C.scoreFullBonus;
      sfx.gulp();
      this.particles.burst(this.tmpV.set(c.pos.x, 0.3, c.pos.z), { count: 14, color: 0x6cb845, speed: 2.4, up: 3, size: 0.08, life: 0.7 });
      if (!this.shownFirstEatHint) {
        this.shownFirstEatHint = true;
        this.hud.showToast('Yum! But that cabbage can’t hide you anymore…', 2.4);
      } else {
        this.hud.showToast(`+${C.scoreFullBonus} Cabbage devoured!`, 1.2);
      }
    }
    this.syncHud();
    if (this.evolution >= 1) this.startEvolving(2);
  }

  /** Consecutive bites within a short window build a combo (pitch + popup). */
  private bumpCombo(): number {
    this.chompCombo = this.time - this.lastChompAt < 0.65 ? this.chompCombo + 1 : 0;
    this.lastChompAt = this.time;
    return this.chompCombo;
  }

  private get evolution(): number {
    return this.run.bites / (CONFIG.cabbage.bitesToEat * CONFIG.run.cabbagesToEvolve);
  }

  // ---- Chicken struggle QTE -----------------------------------------------
  private startGrab(ch: Chicken): void {
    this.setPhase('grabbed');
    this.hud.setDanger(0, 0);
    this.qte = { fill: 0, time: CONFIG.qte.duration, chicken: ch, peckT: 0.35 };
    this.cat.held = true;
    this.cat.speed = 0;
    this.targetCabbage = null;
    sfx.grabbed();
    sfx.peck();
    // caught! hard jolt + red flash
    this.hud.flashDamage('heavy');
    this.addShake(0.22);
    this.hitStop(0.05);
    this.hud.setStealth(false, true);
    this.hud.setQte(true, 0, 1);
  }

  private updateGrabbed(dt: number): void {
    const Q = CONFIG.qte;
    const ch = this.qte.chicken!;
    this.run.elapsed += dt;

    const presses = this.input.pressCount('Space');
    if (presses > 0) {
      this.qte.fill += Q.fillPerPress * presses;
      sfx.struggle(Math.min(1, this.qte.fill));
      this.hud.qtePulse();
      this.cat.doChomp();
      this.addShake(0.035 + Math.min(1, this.qte.fill) * 0.03);
    }
    this.qte.fill = Math.max(0, this.qte.fill - Q.decayPerSec * dt);
    this.qte.time -= dt;
    // the chicken keeps pecking away at you while you struggle
    this.qte.peckT -= dt;
    if (this.qte.peckT <= 0) {
      sfx.peck();
      this.hud.flashDamage('light');
      this.addShake(0.07);
      this.qte.peckT = 0.5 + Math.random() * 0.2;
    }
    this.input.consumeClicks();

    // dangle from the beak
    const beak = ch.model.beak.getWorldPosition(this.tmpV);
    const o = this.cat.object;
    o.position.set(beak.x, beak.y - 0.25, beak.z);
    o.rotation.set(Math.sin(this.time * 25) * 0.3 * (0.5 + this.qte.fill), ch.yaw + Math.PI / 2, Math.PI / 2.4);

    this.updateEnemies(dt);
    this.hud.setQte(true, this.qte.fill, this.qte.time / Q.duration);
    this.syncHud();

    if (this.qte.fill >= 1) {
      this.releaseFromChicken(ch, true);
      sfx.escape();
      sfx.impact();
      this.hitStop(0.06);
      this.addShake(0.22);
      this.effects.wave(this.tmpV.set(ch.pos.x, 0.08, ch.pos.z), { color: 0xffffff, from: 0.2, to: 3.2, life: 0.5 });
      this.effects.wave(this.tmpV.set(ch.pos.x, 0.9, ch.pos.z), { color: 0xfff2a8, from: 0.1, to: 1.6, life: 0.3, billboard: true, disc: true, opacity: 0.7 });
      this.particles.burst(this.tmpV.set(ch.pos.x, 1, ch.pos.z), { count: 12, color: 0xffffff, speed: 2.5, up: 2, size: 0.07, life: 1, gravity: 2 });
      this.particles.burst(this.tmpV.set(ch.pos.x, 1, ch.pos.z), { count: 8, color: 0xf0f0f0, speed: 3.5, up: 3, size: 0.05, life: 0.9, gravity: 6 });
      this.hud.showToast('You wriggled free! RUN!', 1.4);
    } else if (this.qte.time <= 0) {
      // Failed the QTE: lose a heart. Last heart = gobbled up.
      this.run.hearts = Math.max(0, this.run.hearts - 1);
      this.hud.flashDamage('heavy');
      this.addShake(0.26);
      sfx.heartLost();
      this.cat.hit();
      this.floats.spawn(this.tmpV2.set(beak.x, beak.y + 0.4, beak.z), '-1 ♥', 'dmg');
      if (this.run.hearts <= 0) {
        ch.eat();
        this.cat.hiddenByScript = true;
        sfx.eaten();
        this.particles.burst(this.tmpV.set(beak.x, beak.y, beak.z), { count: 10, color: 0x7fd34e, speed: 1.5, up: 1.5, size: 0.06, life: 0.7 });
        this.hud.setQte(false);
        this.die('eaten');
      } else {
        this.releaseFromChicken(ch);
        this.hud.showToast(`Pecked! ${this.run.hearts} ${this.run.hearts === 1 ? 'heart' : 'hearts'} left — RUN!`, 1.8);
      }
      this.syncHud();
    }
  }

  /** Drop out of the beak with knockback, 2s invulnerability, chicken stunned. */
  private releaseFromChicken(ch: Chicken, knockOver = false): void {
    this.cat.held = false;
    const fx = Math.sin(ch.yaw);
    const fz = Math.cos(ch.yaw);
    this.cat.pos.x = ch.pos.x + fx * 1.1;
    this.cat.pos.z = ch.pos.z + fz * 1.1;
    this.cat.yaw = ch.yaw;
    this.cat.knockback(fx, fz, CONFIG.qte.knockback);
    this.cat.resolveCollisions(this.cabbages);
    this.cat.invuln = CONFIG.player.invulnTime;
    // Session 11: the biter stays down longer (CONFIG.chicken.escapeStunTime; knockOver adds a 0.45 s get-up)…
    const stunFor = CONFIG.chicken.escapeStunTime;
    if (knockOver) ch.knockOver(Math.max(0.5, stunFor - 0.45));
    else ch.stun(stunFor);
    // …and a grace period where every other chicken + the farmer forget you, so you can reach cover
    this.graceT = CONFIG.qte.graceTime;
    this.cat.grace = this.graceT;
    for (const other of this.chickens) if (other !== ch) other.calmDown();
    this.farmer.calmDown();
    this.hud.setQte(false);
    this.setPhase('playing');
  }

  // -------------------------------------------------------------------------
  // Phase 2: butterfly gacha + curing
  // -------------------------------------------------------------------------
  private updateButterfly(dt: number): void {
    const B = CONFIG.butterfly;
    this.run.elapsed += dt;
    this.biteCd -= dt;
    this.cureCd -= dt;

    // Session 15: camera-relative flight + dodge (WASD = screen directions)
    if (this.input.wasPressed('Space') && this.fly.tryDodge(this.input)) this.onFlutterDodge();
    // Session 13: WASD has priority over feeding — cancel the feeding dive instantly so the butterfly flies off
    if (this.moveHeld()) this.fly.cancelFeed();
    this.fly.move(dt, this.input);
    for (const o of this.farm.obstacles) pushOutOfCircle(this.fly.pos, B.radius, o.pos, o.r);
    this.emitGoldTrail(dt);
    if (this.fly.dodging) this.emitDodgeDust();

    // regrow eaten cabbages so the gacha never runs dry
    for (const c of this.cabbages) {
      if (!c.alive && c.deadTime > B.regrowTime && dist2D(c.pos, this.fly.pos) > 1.6) {
        c.regrow();
        this.particles.burst(this.tmpV.set(c.pos.x, 0.3, c.pos.z), { count: 6, color: 0xb6ec74, speed: 1, up: 2.5, size: 0.05, life: 0.7, gravity: 3 });
      }
    }

    this.updateGachaRoll(dt);

    // targets
    this.cureTarget = null;
    if (this.run.weaponCharges > 0) {
      let bd: number = B.cureRange;
      for (const ch of this.chickens) {
        if (!ch.hostile) continue;
        const d = dist2D(ch.pos, this.fly.pos);
        if (d < bd) {
          bd = d;
          this.cureTarget = ch;
        }
      }
    }
    // Session 9: while holding the bat (charges left) cabbages are off the menu — clicks only swing
    const armed = this.run.weaponCharges > 0;
    this.targetCabbage = this.gacha || armed ? null : this.nearestCabbage(this.fly.pos, B.radius, B.eatRange);

    if (this.input.consumeClicks() > 0) {
      if (armed) {
        if (this.cureCd <= 0 && !this.fly.swinging) this.swingBat(this.cureTarget);
      } else if (this.targetCabbage && this.biteCd <= 0 && !this.moveHeld()) this.chompButterfly(this.targetCabbage);
    }
    // the bat comes down this frame: hit the chicken if it's still in reach, otherwise a free whiff
    if (this.fly.takeImpact()) this.resolveBatImpact();

    this.assignAttackSlots();
    this.updateEnemies(dt);
    if (this.phase !== 'playing') return;
    this.updateSpray(dt);
    if (this.phase !== 'playing') return;
    this.hud.setStealth(false, this.chickens.some((c) => c.hostile && c.alerted) || this.farmer.alerted);
    this.syncHud();

    if (this.pendingStage3 >= 0) {
      this.pendingStage3 -= dt;
      if (this.pendingStage3 < 0) this.startEvolving(3);
    }
  }

  /**
   * Phase 2 anti-mobbing: at most `swarm.maxAttackers` chickens may chase / wind up / lunge at once.
   * Engaged chickens closest to the butterfly keep their slot; free slots go to the nearest waiting
   * chicken, one at a time (`engageGap`) so attacks come in staggered waves instead of a dog-pile.
   */
  private assignAttackSlots(): void {
    const S = CONFIG.butterfly.swarm;
    const p = this.fly.pos;
    const hostile = this.chickens.filter((c) => c.hostile);
    const byDist = (a: Chicken, b: Chicken): number => dist2D(a.pos, p) - dist2D(b.pos, p);
    let used = 0;
    for (const c of hostile.filter((h) => h.engaged).sort(byDist)) {
      // over the cap: a chase backs off to circle (a wind-up / lunge already in motion just finishes)
      c.attackToken = used < S.maxAttackers;
      if (c.attackToken) used++;
    }
    const waiting = hostile.filter((h) => h.waitingForTurn);
    for (const c of waiting) {
      if (!c.attackToken) continue;
      if (used < S.maxAttackers) used++;
      else c.attackToken = false;
    }
    for (const c of hostile) if (!c.engaged && !c.waitingForTurn) c.attackToken = false;
    if (used < S.maxAttackers && this.time >= this.nextAttackAt) {
      const next = waiting.filter((c) => !c.attackToken).sort(byDist)[0];
      if (next) {
        next.attackToken = true;
        this.nextAttackAt = this.time + S.engageGap;
      }
    }
  }

  /** Spacebar Flutter Dodge kicked off: wing-dust puff + "fwump". */
  private onFlutterDodge(): void {
    sfx.flutter();
    this.addShake(0.04);
    const o = this.fly.object.position;
    const at = this.tmpV.set(o.x, o.y, o.z);
    this.particles.burst(at, { count: 14, color: 0xfff6c8, speed: 2.4, up: 0.8, size: 0.05, life: 0.6, gravity: -0.3, drag: 3, translucent: true });
    this.particles.burst(at, { count: 8, color: 0xf7a440, speed: 1.8, up: 0.6, size: 0.04, life: 0.5, gravity: -0.2, drag: 3, translucent: true });
    this.effects.wave(at, { color: 0xfff6c8, from: 0.2, to: 1.6, life: 0.25, billboard: true, opacity: 0.55 });
  }

  /** Shimmering wing scales streaming off the butterfly mid-dodge. */
  private emitDodgeDust(): void {
    const o = this.fly.object.position;
    this.particles.burst(this.tmpV.set(o.x, o.y, o.z), {
      count: 2,
      color: Math.random() < 0.5 ? 0xfff6c8 : 0xffd54a,
      speed: 0.4,
      up: 0.3,
      size: 0.045,
      life: 0.45,
      gravity: -0.2,
      drag: 2,
      translucent: true,
    });
  }

  /** Golden pollen drifting behind the butterfly. */
  private emitGoldTrail(dt: number): void {
    const o = this.fly.object;
    if (!o.visible) return;
    this.trailAcc += dt * (10 + Math.abs(this.fly.speed) * 4);
    while (this.trailAcc >= 1) {
      this.trailAcc -= 1;
      const back = this.tmpV.set(
        o.position.x - Math.sin(this.fly.yaw) * 0.25 + (Math.random() - 0.5) * 0.3,
        o.position.y + (Math.random() - 0.5) * 0.2,
        o.position.z - Math.cos(this.fly.yaw) * 0.25 + (Math.random() - 0.5) * 0.3,
      );
      this.particles.burst(back, {
        count: 1,
        color: Math.random() < 0.7 ? 0xffd54a : 0xfff6c8,
        speed: 0.25,
        up: 0.25,
        size: 0.035,
        life: 0.9,
        gravity: -0.3,
        drag: 2,
        translucent: true,
      });
    }
  }

  private chompButterfly(c: Cabbage): void {
    const C = CONFIG.cabbage;
    this.biteCd = 0.12;
    const finished = c.bite(CONFIG.butterfly.bitesPerChomp);
    this.fly.doChomp(c.pos);
    sfx.crunch(this.bumpCombo());
    this.run.score += C.scorePerBite;
    this.addShake(0.035);
    const at = this.tmpV.set(c.pos.x, 0.5 * c.scale + 0.3, c.pos.z);
    // torn leaf shreds flying off the cabbage
    this.particles.burst(at, { count: 8, color: 0x8fd35a, speed: 1.8, up: 2.6, size: 0.07, life: 0.55 });
    this.particles.burst(at, { count: 6, color: 0xc9ef8a, speed: 2.4, up: 2.0, size: 0.09, life: 0.7, gravity: 6, drag: 1.5 });
    this.particles.burst(at, { count: 4, color: 0x5fa83a, speed: 1.4, up: 3.2, size: 0.06, life: 0.6 });
    // pollen puff shaken off the butterfly's wings while it feeds
    const fo = this.fly.object.position;
    this.particles.burst(this.tmpV2.set(fo.x, fo.y + 0.1, fo.z), {
      count: 10,
      color: Math.random() < 0.5 ? 0xffd54a : 0xfff2a8,
      speed: 1.1,
      up: 0.7,
      size: 0.04,
      life: 1.1,
      gravity: -0.6,
      drag: 2.2,
      translucent: true,
    });
    this.effects.wave(this.tmpV2.set(c.pos.x, 0.55 * c.scale + 0.35, c.pos.z), { color: 0xd6f59a, from: 0.15, to: 0.9, life: 0.2, billboard: true, disc: true, opacity: 0.5 });
    if (finished) {
      this.particles.burst(at, { count: 18, color: 0x8fd35a, speed: 3.2, up: 3.4, size: 0.08, life: 0.8, gravity: 7 });
      this.particles.burst(at, { count: 12, color: 0xffe680, speed: 1.6, up: 1.8, size: 0.05, life: 1.2, gravity: -0.4, drag: 2, translucent: true });
      this.run.cabbagesEaten++;
      sfx.gulp();
      this.gacha = { t: 0, blips: 0 };
      this.hud.showGacha(
        `<div class="g-title"><span class="g-inline">${ICONS.saltShaker}</span> SALT … or WEAPON <span class="g-inline">${ICONS.bat}</span></div>`,
        'rolling',
        CONFIG.gacha.rollTime + 0.2,
      );
    }
  }

  private updateGachaRoll(dt: number): void {
    const g = this.gacha;
    if (!g) return;
    g.t += dt;
    const n = Math.floor(g.t / 0.08);
    if (n > g.blips) {
      g.blips = n;
      sfx.rollBlip(n % 6);
      this.hud.showGacha(
        n % 2
          ? `<div class="g-title"><span class="g-inline">${ICONS.saltShaker}</span> SALT?</div>`
          : `<div class="g-title"><span class="g-inline">${ICONS.bat}</span> WEAPON?</div>`,
        'rolling',
        0.3,
      );
    }
    if (g.t < CONFIG.gacha.rollTime) return;
    this.gacha = null;
    const G = CONFIG.gacha;
    const pity = this.run.saltStreak >= G.pityAfterSalts;
    const weapon = pity || Math.random() >= G.saltChance;
    const at = this.tmpV.set(this.fly.pos.x, CONFIG.butterfly.hoverHeight + 0.6, this.fly.pos.z);
    if (weapon) {
      this.run.saltStreak = 0;
      this.run.weaponsCrafted++;
      this.run.weaponCharges = Math.min(G.maxCharges, this.run.weaponCharges + G.chargesPerWeapon);
      this.run.score += G.weaponScore;
      sfx.itemGet();
      this.addShake(0.12);
      this.hud.flashScreen('radial-gradient(circle, rgba(255,226,106,0.32), rgba(240,162,30,0.08) 70%, transparent)');
      this.hud.showGacha(
        `<div class="g-medal">${ICONS.bat}</div>` +
          `<div class="g-title">ได้อาวุธ!</div>` +
          `<div class="g-pill">${pity ? 'Pity bonus! ' : ''}SPIKED BAT READY — Click a glowing chicken to BONK!</div>`,
        'weapon',
        2,
      );
      this.effects.wave(at, { color: 0xffd54a, from: 0.1, to: 2.2, life: 0.45, billboard: true });
      this.effects.wave(at, { color: 0xfff6c8, from: 0.1, to: 1.1, life: 0.3, billboard: true, disc: true, opacity: 0.8 });
      for (const color of [0xffd54a, 0xfff6c8, 0x9ff7ff]) {
        this.particles.burst(at, { count: 12, color, speed: 3, up: 3, size: 0.07, life: 1, gravity: 2 });
      }
    } else {
      this.run.saltStreak++;
      this.run.saltCount++;
      this.run.score += G.saltScore;
      sfx.plop();
      sfx.salt();
      const guaranteed = this.run.saltStreak >= G.pityAfterSalts;
      const next = guaranteed
        ? 'Next: 100% Weapon — GUARANTEED!'
        : `Next: ${Math.round((1 - G.saltChance) * 100)}% Weapon — try another cabbage!`;
      this.hud.showGacha(
        `<div class="g-icon">${ICONS.saltShaker}</div><div class="g-title">เกลือ! (SALT!)</div><div class="g-pill">${next}</div>`,
        'salt',
        1.8,
      );
      this.floats.spawn(at, '🧂', 'salt', 1.3);
      this.particles.burst(at, { count: 14, color: 0xffffff, speed: 1.6, up: 1.5, size: 0.04, life: 0.9, gravity: 5 });
      // salt grains raining down around the butterfly
      for (let i = 0; i < 26; i++) {
        this.particles.burst(
          this.tmpV2.set(at.x + (Math.random() - 0.5) * 2.2, at.y + 0.6 + Math.random() * 1.2, at.z + (Math.random() - 0.5) * 2.2),
          { count: 1, color: Math.random() < 0.8 ? 0xffffff : 0xdde6ee, speed: 0.15, up: 0, size: 0.028, life: 1.4, gravity: 4.5 },
        );
      }
    }
    this.applyStageUi();
  }

  /** Click with a weapon: the bat pops out and swings. The hit itself lands in resolveBatImpact(). */
  private swingBat(target: Chicken | null): void {
    if (!this.fly.strike()) return;
    this.swingTarget = target;
    // no new swing until this one has shrunk away
    this.cureCd = Math.max(target ? CONFIG.butterfly.cureCooldown : 0, ButterflyPlayer.swingDuration());
    sfx.batSwing(); // Session 15: instant heavy "whoosh" on every click
  }

  private resolveBatImpact(): void {
    const B = CONFIG.butterfly;
    const ch = this.swingTarget;
    this.swingTarget = null;
    if (ch && ch.hostile && this.run.weaponCharges > 0 && dist2D(ch.pos, this.fly.pos) < B.cureRange + B.bat.reachSlack) {
      this.hitChicken(ch);
      return;
    }
    // whiffed (no chicken / it got away): show the swing, keep the charge
    const tip = this.fly.batTip(this.tmpV);
    this.addShake(0.04);
    this.effects.wave(tip, { color: 0xfff6c8, from: 0.1, to: 0.9, life: 0.18, billboard: true, opacity: 0.5 });
    this.particles.burst(tip, { count: 6, color: 0xffe680, speed: 2, up: 1, size: 0.05, life: 0.35, gravity: 3 });
  }

  /** Bat strike on a mind-controlled chicken: knockback + stagger until its last hit point, then cure. */
  private hitChicken(ch: Chicken): void {
    const B = CONFIG.butterfly;
    this.cureCd = Math.max(this.cureCd, 0.1);
    this.run.weaponCharges--;
    // BONK! — heavy thwack + ground shock ring on every connecting swing
    sfx.bonk();
    // Session 15: impact on EVERY connecting hit (incl. the one that cures): hitstop, shake, shock ring,
    // feathers and star sparkles at the point of contact
    this.hitStop(B.hitStop);
    this.addShake(B.hitShake);
    const hit = this.fly.batTip(this.tmpV2);
    hit.y = Math.max(0.5, Math.min(1.3, hit.y));
    this.effects.wave(hit, { color: 0xffffff, from: 0.15, to: 1.5, life: 0.18, billboard: true, opacity: 0.85 });
    this.effects.wave(hit, { color: 0xfff1a0, from: 0.1, to: 0.7, life: 0.12, billboard: true, disc: true, opacity: 0.7 });
    this.particles.burst(hit, { count: 9, color: 0xf6efe2, speed: 3, up: 2.8, size: 0.08, life: 0.9, gravity: 2.5, drag: 1.6 }); // feathers
    this.particles.burst(hit, { count: 10, color: 0xffe680, speed: 4.5, up: 2.4, size: 0.05, life: 0.45, gravity: 4 }); // stars
    this.particles.burst(hit, { count: 6, color: 0xffffff, speed: 5.5, up: 1.6, size: 0.035, life: 0.3, gravity: 3 }); // sparks
    const shockY = 0.06;
    this.effects.wave(this.tmpV.set(ch.pos.x, shockY, ch.pos.z), { color: 0xffe680, from: 0.3, to: 2.2, life: 0.35 });
    this.effects.wave(this.tmpV.set(ch.pos.x, 1.2, ch.pos.z), { color: 0xffffff, from: 0.2, to: 1.6, life: 0.22, billboard: true });
    this.floats.spawn(this.tmpV.set(ch.pos.x + 0.3, 2.6, ch.pos.z), 'BONK!', 'dmg', 0.7, 1.3);
    if (ch.takeHit(this.fly.pos)) {
      this.cureChicken(ch);
      return;
    }
    this.run.score += 20;
    sfx.zap();
    const at = this.tmpV.set(ch.pos.x, 0.9, ch.pos.z);
    this.particles.burst(at, { count: 10, color: 0xffffff, speed: 3.5, up: 2.5, size: 0.06, life: 0.45, gravity: 5 });
    this.particles.burst(at, { count: 8, color: 0xb04cff, speed: 4, up: 2, size: 0.07, life: 0.5, gravity: 5 });
    this.particles.burst(at, { count: 5, color: 0xf6efe2, speed: 2.2, up: 2.6, size: 0.08, life: 0.8, gravity: 3, drag: 1.5 }); // feathers
    this.effects.wave(at, { color: 0x9ff7ff, from: 0.1, to: 1.3, life: 0.2, billboard: true, disc: true, opacity: 0.7 });
    const left = ch.hp;
    this.floats.spawn(this.tmpV.set(ch.pos.x, 2.1, ch.pos.z), `HIT! ${left} more`, 'dmg', 0.9, 1.1);
    if (this.run.weaponCharges <= 0) this.hud.showToast('Out of weapon charges — eat cabbages for a new one!', 1.6);
    this.applyStageUi();
  }

  private cureChicken(ch: Chicken): void {
    this.cureCd = CONFIG.butterfly.cureCooldown;
    this.run.chickensCured++;
    this.run.score += CONFIG.run.scorePerCure;
    sfx.cure();
    sfx.shatter();
    this.hitStop(0.08);
    this.addShake(0.15);
    const at = this.tmpV.set(ch.pos.x, 0.9, ch.pos.z);
    // mind-control aura shatters (purple/red shards), then the happy sparkles
    for (const color of [0xb04cff, 0xff3df0, 0xff2a2a]) {
      this.particles.burst(at, { count: 10, color, speed: 5.5, up: 3, size: 0.09, life: 0.7, gravity: 6, drag: 1 });
    }
    this.effects.wave(at, { color: 0xc04cff, from: 0.4, to: 2.6, life: 0.4, billboard: true });
    this.effects.wave(this.tmpV.set(ch.pos.x, 0.08, ch.pos.z), { color: 0xff3df0, from: 0.6, to: 2.4, life: 0.5 });
    at.set(ch.pos.x, 0.9, ch.pos.z);
    for (const color of [0xffffff, 0x9ff7ff, 0xffe680, 0xff9ac0]) {
      this.particles.burst(at, { count: 6, color, speed: 3.2, up: 3.2, size: 0.07, life: 1, gravity: 2 });
    }
    this.floats.spawn(this.tmpV.set(ch.pos.x, 1.8, ch.pos.z), 'CURED! ♥', 'love', 1.4);
    for (let i = 0; i < 4; i++) {
      this.floats.spawn(
        this.tmpV.set(ch.pos.x + (Math.random() - 0.5) * 1, 1.4 + Math.random() * 0.5, ch.pos.z + (Math.random() - 0.5) * 1),
        '♥',
        'heart',
        1.1 + Math.random() * 0.6,
        1.2 + Math.random() * 0.8,
      );
    }
    const left = this.run.chickensTotal - this.run.chickensCured;
    this.hud.showToast(left > 0 ? `Chicken cured! ${left} to go.` : 'All chickens cured! Something is happening…', 2);
    this.applyStageUi();
    if (left <= 0) this.pendingStage3 = 1.0;
  }

  // -------------------------------------------------------------------------
  // Phase 3: boss fight
  // -------------------------------------------------------------------------
  private updateBossFight(dt: number): void {
    const H = CONFIG.human;
    this.run.elapsed += dt;
    const boss = this.boss;
    this.human.move(dt, this.input, boss.pos);
    pushOutOfCircle(this.human.pos, H.radius, boss.pos, CONFIG.boss.radius);
    for (const o of this.farm.obstacles) pushOutOfCircle(this.human.pos, H.radius, o.pos, o.r);

    // Session 13: click starts the wind-up; the hit resolves when the fist snaps out (Anticipation -> Punch!)
    if (this.input.consumeClicks() > 0 && this.human.tryPunch()) sfx.punchSwing(); // whoosh during the wind-up
    const fist = this.human.takePunchExtend(this.tmpV);
    if (fist) {
      this.punchFx(fist);
      const d = dist2D(this.human.pos, boss.pos);
      if (boss.alive && d - CONFIG.boss.radius < H.punchRange) {
        const crit = boss.vulnerable;
        const dmg = boss.takeHit(H.punchDamage, this.human.pos);
        if (dmg > 0) this.onPunchLanded(dmg, crit);
      } // a miss is just the swing whoosh
    }

    const ev = this.updateEnemies(dt);
    if (this.phase !== 'playing') return;
    this.handleBossEvent(ev);
    if (this.phase !== 'playing') return;

    // pesticide sweep
    if (boss.state === 'sweep') {
      this.emitMist(dt, boss.nozzleWorld(this.tmpV), boss.sweepYaw);
      if (!boss.attackLanded && boss.sweepHits(this.human.pos)) {
        boss.attackLanded = true;
        this.damagePlayer('boss', boss.pos);
        if (this.phase !== 'playing') return;
      }
    }
    if (!boss.alive) {
      this.startWinning();
      return;
    }
    this.hud.setObjective(this.objectiveText());
    this.syncHud();
  }

  /** Session 13: wind lines + a small shock ring + air puff at the fist as the punch snaps out. */
  private punchFx(fist: THREE.Vector3): void {
    const fwd = this.human.forward(this.tmpV2);
    this.effects.windStreaks(fist, fwd, 7, 0xffffff, 0.24);
    this.effects.wave(fist, { color: 0xfff3d0, from: 0.05, to: 0.5, life: 0.16, billboard: true, opacity: 0.7 });
    this.effects.wave(fist, { color: 0xffffff, from: 0.05, to: 0.22, life: 0.1, billboard: true, disc: true, opacity: 0.45 });
    this.particles.burst(fist, { count: 5, color: 0xf4f1ea, speed: 1.4, up: 0.3, size: 0.04, life: 0.3, gravity: 0, drag: 4, translucent: true });
  }

  private onPunchLanded(dmg: number, crit: boolean): void {
    const H = CONFIG.human;
    const boss = this.boss;
    this.run.score += dmg * 5;
    this.hitStop(crit ? H.hitstopHeavy : H.hitstop);
    this.addShake(crit ? 0.2 : 0.1);
    sfx.punch(crit); // crit (Vulnerable) adds the electric zap inside punch()
    this.hud.bossHitShake();
    const mx = (this.human.pos.x + boss.pos.x) / 2;
    const mz = (this.human.pos.z + boss.pos.z) / 2;
    const at = this.tmpV.set(mx, 1.5, mz);
    this.particles.burst(at, { count: crit ? 14 : 7, color: crit ? 0xffe14a : 0xffffff, speed: crit ? 4 : 2.6, up: 2, size: crit ? 0.08 : 0.06, life: 0.4, gravity: 4 });
    // the AI short-circuits: electric sparks off its chest
    const chest = boss.chestWorld(this.tmpV2);
    this.effects.sparks(chest, crit ? 9 : 5, crit ? 1.1 : 0.75);
    this.particles.burst(chest, { count: crit ? 10 : 5, color: 0x9ff7ff, speed: 3.5, up: 2.5, size: 0.04, life: 0.35, gravity: 6 });
    this.effects.wave(at, { color: crit ? 0xffe14a : 0xffffff, from: 0.1, to: crit ? 1.6 : 0.9, life: 0.18, billboard: true, disc: true, opacity: 0.7 });
    this.floats.spawn(this.tmpV.set(boss.pos.x + (Math.random() - 0.5) * 0.6, 3.2, boss.pos.z), crit ? `${dmg}!` : String(dmg), crit ? 'crit' : 'dmg', 0.9, 1.2);
  }

  private handleBossEvent(ev: BossEvent): void {
    const boss = this.boss;
    switch (ev) {
      case 'sweepWindup':
        sfx.windup();
        break;
      case 'sweep':
        sfx.spray();
        break;
      case 'slamWindup':
        sfx.windup();
        this.hud.showToast('SLAM incoming — get out of the red circle!', 1.1);
        break;
      case 'slam': {
        // Session 12: full ground-slam impact — crack decal, flying debris, double shockwave, flash,
        // hitstop and a heavy rumble (felt even when the player dodged). Damage / timing / radius unchanged.
        sfx.groundSlam();
        this.effects.groundSlam(this.tmpV.set(boss.pos.x, 0, boss.pos.z), CONFIG.boss.slamRadius);
        this.hitStop(0.06);
        this.addRumble(0.34, 0.42);
        this.hud.flashScreen('radial-gradient(circle, rgba(255,214,150,0.38), rgba(255,120,40,0.12) 65%, transparent)');
        const at = this.tmpV.set(boss.pos.x, 0.15, boss.pos.z);
        this.particles.burst(at, { count: 26, color: 0x9a6a3f, speed: 5.5, up: 2.2, size: 0.1, life: 0.7 });
        this.particles.burst(at, { count: 10, color: 0xfff4dc, speed: 4, up: 1, size: 0.14, grow: 3, life: 0.6, translucent: true, gravity: 0, drag: 3 });
        // billowing dust cloud rolling out with the shockwave
        this.particles.burst(at, { count: 16, color: 0xc9a77c, speed: 6, up: 0.6, size: 0.2, grow: 4, life: 0.9, translucent: true, gravity: -0.6, drag: 2.6 });
        this.particles.burst(at, { count: 8, color: 0xe3cfae, speed: 1.6, up: 2.4, size: 0.24, grow: 3.5, life: 1.1, translucent: true, gravity: -0.4, drag: 1.5 });
        if (boss.slamHits(this.human.pos)) this.damagePlayer('boss', boss.pos);
        else this.hud.showToast('He’s dazed — PUNCH!', 1.2);
        break;
      }
      default:
        break;
    }
  }

  // -------------------------------------------------------------------------
  // Shared: enemies, spray, damage
  // -------------------------------------------------------------------------
  private updateEnemies(dt: number): BossEvent {
    const t = this.target;
    const stage = this.run.stage;
    // Phase 1: any cover on the sight line hides the caterpillar from the farmer too
    this.farmer.fullCover = stage === 1 && CONFIG.sight.farmerFullCoverStage1;
    for (const ch of this.chickens) {
      ch.lunger = stage === 2;
      if (stage !== 2) ch.attackToken = true;
      const ev = ch.update(dt, t, this.cabbages);
      if (ev === 'alert') sfx.cluck();
      else if (ev === 'windup') sfx.chickenWarn();
      else if (ev === 'lunge') sfx.lungeWhoosh();
      else if (ev === 'dazed') this.onChickenDazed(ch);
      else if (ev === 'grab') {
        if (stage === 1 && (this.phase === 'playing' || this.phase === 'eating')) this.startGrab(ch);
        else if (stage === 2 && this.phase === 'playing') {
          if (CONFIG.butterfly.chickenOneShot) this.oneShotButterfly(ch);
          else this.damagePlayer('pecked', ch.pos);
          ch.stun();
        } else ch.stun();
      }
    }
    if (stage < 3) {
      const fev = this.farmer.update(dt, t, this.cabbages);
      if (fev === 'alert') sfx.farmerHey();
      else if (fev === 'windup') sfx.windup();
      else if (fev === 'spray') sfx.spray();
      return null;
    }
    return this.boss.update(dt, this.human.pos);
  }

  /** Phase 2: a chicken whiffed its lunge and is reeling — the opening to bonk it. */
  private onChickenDazed(ch: Chicken): void {
    sfx.dizzy();
    this.addShake(0.06);
    this.particles.burst(this.tmpV.set(ch.pos.x, 0.15, ch.pos.z), { count: 10, color: 0xb08a5a, speed: 2.2, up: 1.4, size: 0.08, life: 0.5 });
    if (this.phase === 'playing' && this.run.stage === 2) {
      this.floats.spawn(this.tmpV.set(ch.pos.x, 2.4, ch.pos.z), this.run.weaponCharges > 0 ? 'DAZED! BONK IT!' : 'DAZED!', 'crit', 0.9, 1.1);
    }
  }

  private emitMist(dt: number, origin: THREE.Vector3, yaw: number): void {
    this.sprayAccum += dt * 70;
    const dir = this.tmpV2.set(Math.sin(yaw), -0.18, Math.cos(yaw));
    while (this.sprayAccum >= 1) {
      this.sprayAccum -= 1;
      this.particles.burst(origin, {
        count: 1,
        color: 0xf4f8ff,
        speed: 5.2,
        dir,
        spread: 0.55,
        size: 0.14,
        grow: 4.5,
        life: 0.85,
        gravity: -0.4,
        drag: 2.2,
        translucent: true,
      });
    }
  }

  private updateSpray(dt: number): void {
    const f = this.farmer;
    if (f.state !== 'spray') return;
    this.emitMist(dt, f.nozzleWorld(this.tmpV), f.sprayYaw);
    if (this.body.invuln <= 0 && f.sprayHits(this.target, this.cabbages)) this.damagePlayer('sprayed', f.pos);
  }

  /** Lose one heart: flash + SFX + knockback + invulnerability; Game Over at 0. */
  private damagePlayer(reason: LoseReason, from: P2): void {
    const b = this.body;
    if (b.invuln > 0) return;
    this.run.hearts = Math.max(0, this.run.hearts - 1);
    b.hit();
    this.hud.flashDamage('heavy');
    this.addShake(0.26);
    this.hitStop(0.05);
    sfx.heartLost();
    b.knockback(b.pos.x - from.x, b.pos.z - from.z, CONFIG.hearts.knockback);
    b.invuln = CONFIG.hearts.invulnTime;
    const y = this.run.stage === 1 ? 0.8 : this.run.stage === 2 ? 2 : 2.4;
    this.floats.spawn(this.tmpV2.set(b.pos.x, y, b.pos.z), '-1 ♥', 'dmg');
    this.syncHud();
    if (this.run.hearts <= 0) this.die(reason);
  }

  /** Phase 2: a chicken peck/charge instantly KOs the fragile butterfly. */
  private oneShotButterfly(ch: Chicken): void {
    const b = this.fly;
    if (b.invuln > 0) return;
    this.run.hearts = 0;
    b.knockback(b.pos.x - ch.pos.x, b.pos.z - ch.pos.z, CONFIG.hearts.knockback * 1.6);
    this.hitStop(0.16);
    this.addShake(0.35);
    this.slowMo(0.6, 0.35);
    this.hud.flashDamage('heavy');
    this.hud.flashScreen('radial-gradient(circle, rgba(255,60,40,0.15), rgba(160,0,0,0.6))');
    sfx.heartLost();
    sfx.punch(true);
    sfx.cluck();
    const at = this.tmpV2.set(b.pos.x, CONFIG.butterfly.hoverHeight, b.pos.z);
    for (const color of [0xff3b2b, 0xffd54a, 0xf7a440, 0xffffff]) {
      this.particles.burst(at, { count: 10, color, speed: 4.5, up: 3, size: 0.08, life: 0.8, gravity: 5, drag: 1 });
    }
    this.effects.wave(at, { color: 0xff3b2b, from: 0.2, to: 2.4, life: 0.35, billboard: true });
    this.floats.spawn(this.tmpV2.set(b.pos.x, 2.3, b.pos.z), 'K.O.!', 'crit', 1.4, 1.6);
    this.syncHud();
    this.die('chickenKO');
  }

  /**
   * Red "you've been seen" feedback. The moment a chicken or the farmer starts hunting you: red edge flash +
   * short alert shake + "SPOTTED!" pop + alarm sting. While still hunted a soft red edge lingers, and it
   * fades away once every enemy loses you (faster when you duck out of sight = HIDDEN).
   */
  private updateSpottedFx(dt: number): void {
    const stage = this.run.stage;
    const live = this.phase === 'playing' || this.phase === 'eating' || this.phase === 'grabbed';
    const spotted =
      live && stage < 3 && (this.chickens.some((c) => c.hostile && c.alerted) || this.farmer.alerted);
    if (spotted && !this.wasSpotted && this.phase !== 'grabbed' && this.time - this.spottedFxAt > 1.2) {
      this.spottedFxAt = this.time;
      this.hud.spottedAlert();
      this.addShake(0.1);
      sfx.alert();
    }
    this.wasSpotted = spotted;
    const goal = spotted ? 0.6 : 0;
    const rate = goal > this.spottedLevel ? 10 : this.wasHidden ? 2.6 : 1.1;
    this.spottedLevel += (goal - this.spottedLevel) * (1 - Math.exp(-rate * dt));
    if (!live) this.spottedLevel = 0;
    this.hud.setSpottedLevel(this.spottedLevel, dt);
  }

  private updateStealthHud(): void {
    const t = this.target;
    const spotted = this.chickens.some((c) => c.hostile && c.alerted) || this.farmer.alerted;
    // "Hidden" = an enemy is looking your way but something on the sight line (cabbage / prop) blocks it.
    // Session 9: no need to hug the cabbage — any occluder between you and the watcher counts.
    let shielded = false;
    let seen = false;
    for (const c of this.chickens) {
      if (!c.inView(t)) continue;
      if (c.canSee(t, this.cabbages)) seen = true;
      else shielded = true;
    }
    if (this.farmer.inView(t)) {
      if (this.farmer.canSee(t, this.cabbages)) seen = true;
      else shielded = true;
    }
    const hidden = shielded && !seen;
    this.hud.setStealth(hidden, spotted);
    const showing = hidden && !spotted;
    this.cat.hidden = showing && this.run.stage === 1;
    if (showing && !this.wasHidden && this.time - this.hiddenPopAt > 0.9) {
      this.hiddenPopAt = this.time;
      sfx.pop();
    }
    this.wasHidden = showing;
  }

  private syncHud(): void {
    const r = this.run;
    this.hud.setScore(r.score);
    this.hud.setTimer(r.elapsed);
    this.hud.setHearts(r.hearts, r.maxHearts);
    if (r.stage === 1) {
      this.hud.setProgress('Evolution', `${Math.min(100, Math.floor(this.evolution * 100))}%`, this.evolution);
      this.hud.setWeapon(-1);
      this.hud.setDodge(-1);
      this.hud.setBoss(false);
    } else if (r.stage === 2) {
      const frac = r.chickensTotal ? r.chickensCured / r.chickensTotal : 0;
      this.hud.setProgress('Chickens Cured', `${r.chickensCured} / ${r.chickensTotal}`, frac);
      this.hud.setWeapon(r.weaponCharges);
      this.hud.setDodge(this.fly.dodgeReady);
      this.hud.setBoss(false);
    } else {
      this.hud.setProgress(null);
      this.hud.setWeapon(-1);
      this.hud.setDodge(-1);
      this.hud.setBoss(true, this.boss.hp / CONFIG.boss.maxHp, this.boss.vulnerable);
    }
  }

  // -------------------------------------------------------------------------
  // Losing
  // -------------------------------------------------------------------------
  private die(reason: LoseReason): void {
    this.run.loseReason = reason;
    sfx.setMusic(0);
    this.targetCabbage = null;
    this.cureTarget = null;
    this.swingTarget = null;
    this.cat.speed = 0;
    this.setPhase('dying');
    this.hud.setStealth(false, false);
    this.hud.setDanger(0, 0);
    if (this.run.stage === 1 && reason === 'sprayed') this.cat.held = true; // freeze pose for the curl-up
    if (this.run.stage === 2) this.fly.scripted = true;
    if (this.run.stage === 3) this.human.fallDown();
    this.hud.showToast(reason === 'sprayed' ? 'Pesticide!' : reason === 'chickenKO' ? 'One-shot by a chicken!' : 'Out of hearts!', 1.2);
    this.syncHud();
  }

  private updateDying(dt: number): void {
    this.updateEnemies(dt);
    const k = Math.min(1, this.phaseTime / 0.6);
    if (this.run.stage === 1 && this.run.loseReason === 'sprayed') {
      // curl up and flip over
      this.cat.object.rotation.z = k * Math.PI * 0.95;
      this.cat.object.position.y = Math.sin(k * Math.PI) * 0.3 + k * 0.3;
    } else if (this.run.stage === 2) {
      // flutter down to the ground
      const o = this.fly.object;
      o.visible = true;
      o.position.y = Math.max(0.15, o.position.y - dt * 2.2);
      o.rotation.z += dt * 6;
    }
    if (this.phaseTime >= CONFIG.deathDelay) {
      this.setPhase('gameover');
      sfx.lose();
      this.hud.setVisible(false);
      this.hideLabels();
      this.menus.showGameOver(LOSE_TEXT[this.run.loseReason ?? 'eaten'], this.summary());
    }
  }

  private summary(): RunSummary {
    const r = this.run;
    return {
      score: r.score,
      time: r.elapsed,
      stage: r.stage,
      cabbages: r.cabbagesEaten,
      cured: r.chickensCured,
      chickens: r.chickensTotal,
      salts: r.saltCount,
      weapons: r.weaponsCrafted,
    };
  }

  // -------------------------------------------------------------------------
  // Evolution cinematics
  // -------------------------------------------------------------------------
  private startEvolving(to: Stage): void {
    this.evolveTo = to;
    this.setPhase('evolving');
    this.targetCabbage = null;
    this.cureTarget = null;
    this.swingTarget = null;
    this.fly.cancelSwing();
    this.gacha = null;
    this.pendingStage3 = -1;
    this.hud.setStealth(false, false);
    this.hud.setDanger(0, 0);
    this.syncHud();
    sfx.sparkle();
    sfx.setMusic(0);
    for (const ch of this.chickens) if (ch.hostile) ch.stun();
    this.farmer.idle();
    if (to === 2) {
      this.chrysalis.position.set(this.cat.pos.x, 0, this.cat.pos.z);
      this.chrysalis.scale.setScalar(0.01);
      this.chrysalis.visible = true;
      this.hud.showToast('Evolving!', 1.8);
    } else {
      this.fly.scripted = true;
      this.fly.object.visible = true;
      this.hud.showToast('Evolving… back into a HUMAN!', 2);
    }
  }

  /** Caterpillar -> chrysalis -> butterfly (Phase 2). */
  private updateEvolveButterfly(dt: number): void {
    const t = this.phaseTime;
    const popAt = 1.2;
    const cx = this.cat.pos.x;
    const cz = this.cat.pos.z;
    const o = this.fly.object;

    if (t < popAt) {
      const k = t / popAt;
      this.cat.object.scale.setScalar(Math.max(0.01, 1 - k));
      this.cat.object.rotation.y = this.cat.yaw + k * 8;
      this.chrysalis.scale.setScalar(Math.min(1, k * 1.6));
      this.chrysalis.rotation.z = Math.sin(t * 30) * 0.08 * k;
      if (Math.random() < dt * 25) {
        this.particles.burst(this.tmpV.set(cx, 0.5, cz), { count: 1, color: 0xffe680, speed: 1.2, up: 2.5, size: 0.05, life: 0.8, gravity: 0 });
      }
    } else if (this.chrysalis.visible) {
      this.chrysalis.visible = false;
      this.cat.hiddenByScript = true;
      this.cat.object.visible = false;
      this.fly.reset(cx, cz, this.cat.yaw);
      this.fly.scripted = true;
      o.visible = true;
      o.position.set(cx, 0.6, cz);
      sfx.evoLevelUp();
      sfx.impact();
      this.slowMo(0.4, 0.3);
      this.addShake(0.12);
      this.hud.flashScreen('radial-gradient(circle, rgba(255,240,160,0.95), rgba(255,200,60,0.6))');
      const at = this.tmpV.set(cx, 0.6, cz);
      // golden light explosion: glow disc + two rings (one upright, one along the ground)
      this.effects.wave(at, { color: 0xffe680, from: 0.2, to: 2.4, life: 0.5, billboard: true, disc: true, opacity: 0.85 });
      this.effects.wave(at, { color: 0xffd54a, from: 0.3, to: 4.2, life: 0.7, billboard: true });
      this.effects.wave(this.tmpV2.set(cx, 0.08, cz), { color: 0xffc43a, from: 0.3, to: 5, life: 0.8 });
      for (const color of [0xf7a440, 0xffe680, 0xf59ab0, 0xb58cf0]) {
        this.particles.burst(at, { count: 12, color, speed: 3, up: 3.5, size: 0.07, life: 1.2, gravity: 2 });
      }
      this.particles.burst(at, { count: 24, color: 0xffd54a, speed: 2.2, up: 1.5, size: 0.04, life: 1.6, gravity: -0.4, drag: 1.5, translucent: true });
    }
    if (t >= popAt) {
      // spiral up to hover height
      const k = Math.min(1, (t - popAt) / (CONFIG.evolve.duration - popAt));
      const r = (1 - k) * 1.2;
      const a = this.time * 5;
      o.position.set(cx + Math.cos(a) * r, 0.6 + (CONFIG.butterfly.hoverHeight - 0.6) * k + Math.sin(k * Math.PI) * 1.2, cz + Math.sin(a) * r);
      o.rotation.set(-0.2, this.cat.yaw + (1 - k) * a, 0);
      this.emitGoldTrail(dt);
    }

    this.cinematicCamera(dt, cx, cz, o.visible ? o.position : this.tmpV2.set(cx, 0.5, cz), 5, 2.2 + Math.min(2, t * 0.8));

    if (t >= CONFIG.evolve.duration) {
      // ---- enter Phase 2 ----
      this.run.stage = 2;
      this.run.setHearts(CONFIG.hearts.butterfly);
      this.fly.reset(cx, cz, this.cat.yaw);
      this.fly.invuln = 1.5;
      this.nextAttackAt = this.time + 1.5;
      this.run.chickensTotal = this.chickens.filter((c) => c.active).length;
      this.farmer.resume();
      this.applyStageUi();
      this.hud.showBanner('PHASE 2: BUTTERFLY', 'Eat cabbages for a weapon and cure the mind-controlled chickens!', 4, 'butterfly');
      sfx.setMusic(2);
      this.setPhase('playing');
      this.syncHud();
    }
  }

  /** Butterfly -> human scientist; the AI Farmer powers up into Boss Mode (Phase 3). */
  private updateEvolveHuman(dt: number): void {
    const t = this.phaseTime;
    const popAt = 1.2;
    const bossAt = 2.0;
    const px = this.fly.pos.x;
    const pz = this.fly.pos.z;
    const o = this.fly.object;

    if (t < popAt) {
      const k = t / popAt;
      o.position.set(px, CONFIG.butterfly.hoverHeight * (1 - k) + 0.5 * k, pz);
      o.rotation.set(-0.2, this.fly.yaw + k * k * 14, 0);
      if (Math.random() < dt * 30) {
        this.particles.burst(this.tmpV.set(px, 0.8, pz), { count: 1, color: Math.random() < 0.5 ? 0xffe680 : 0xffffff, speed: 1.5, up: 3, size: 0.06, life: 0.9, gravity: 0 });
      }
    } else if (o.visible) {
      o.visible = false;
      this.fly.scripted = true;
      this.human.reset(px, pz, this.fly.yaw);
      this.human.scripted = true;
      this.human.object.visible = true;
      this.human.object.position.set(px, 0, pz);
      sfx.evoLevelUp();
      this.hud.flashScreen('radial-gradient(circle, rgba(255,255,255,1), rgba(255,220,120,0.7))');
      const at = this.tmpV.set(px, 1, pz);
      this.effects.wave(at, { color: 0xffe680, from: 0.3, to: 3.5, life: 0.6, billboard: true });
      this.effects.wave(this.tmpV2.set(px, 0.08, pz), { color: 0xfff2a8, from: 0.3, to: 4.5, life: 0.7 });
      for (const color of [0xffffff, 0xffe680, 0x9ff7ff, 0xf7a440]) {
        this.particles.burst(at, { count: 14, color, speed: 4, up: 4, size: 0.08, life: 1.3, gravity: 2 });
      }
    }
    if (t >= popAt) {
      const k = Math.min(1, (t - popAt) / 0.5);
      const s = k < 1 ? k * (1 + Math.sin(k * Math.PI) * 0.2) : 1;
      this.human.object.scale.setScalar(Math.max(0.01, s));
      this.human.object.rotation.set(0, this.human.yaw + (1 - k) * 6, 0);
    }

    if (t >= bossAt && !this.boss.object.visible) {
      // AI Farmer -> Boss Mode. It scorches the field into an arena.
      const sp = this.bossSpawn();
      this.farmer.object.visible = false;
      this.boss.spawn(sp.x, sp.z, Math.atan2(px - sp.x, pz - sp.z));
      sfx.bossRoar();
      sfx.setMusic(3);
      this.addShake(0.2);
      this.hud.flashScreen('radial-gradient(circle, rgba(255,60,40,0.5), rgba(120,0,0,0.85))');
      const at = this.tmpV.set(sp.x, 1.5, sp.z);
      this.particles.burst(at, { count: 30, color: 0xff2a2a, speed: 5, up: 3, size: 0.09, life: 1.2, gravity: 1 });
      for (const c of this.cabbages) {
        if (!c.alive) continue;
        c.setEaten();
        this.particles.burst(this.tmpV.set(c.pos.x, 0.3, c.pos.z), { count: 3, color: Math.random() < 0.5 ? 0x5a3a22 : 0xff7a3c, speed: 1.2, up: 2.5, size: 0.07, life: 0.8 });
      }
      this.hud.showToast('AI FARMER: “PROTOCOL: EXTINCTION.”', 2.2);
    }

    // camera: frame the human, then swing to look at the boss
    const lookBoss = t >= bossAt;
    const focus = lookBoss
      ? this.tmpV2.set(this.boss.pos.x, 2.2, this.boss.pos.z)
      : this.tmpV2.set(px, 1.1, pz);
    const yaw = lookBoss ? Math.atan2(this.boss.pos.x - px, this.boss.pos.z - pz) : this.camYaw;
    this.camYaw = dampAngle(this.camYaw, yaw, 3, dt);
    this.cinematicCamera(dt, px, pz, focus, lookBoss ? 6 : 4.5, lookBoss ? 3.2 : 2.2);

    if (t >= CONFIG.evolve.humanDuration) {
      // ---- enter Phase 3 ----
      this.run.stage = 3;
      this.run.setHearts(CONFIG.hearts.human);
      this.human.scripted = false;
      this.human.object.scale.setScalar(1);
      this.human.invuln = 1;
      this.boss.engage();
      this.applyStageUi();
      this.hud.showBanner('PHASE 3: HUMAN vs AI FARMER', 'Dodge the red warnings — punch him after his SLAM!', 4, 'human');
      this.setPhase('playing');
      this.syncHud();
    }
  }

  /** Boss appears where the farmer is, but never on top of the player. */
  private bossSpawn(): P2 {
    const p = this.human.pos;
    const f = this.farmer.pos;
    if (dist2D(p, f) >= 7) return { x: f.x, z: f.z };
    let dx = -p.x;
    let dz = -p.z;
    const l = Math.hypot(dx, dz);
    if (l < 1) {
      dx = 0;
      dz = 1;
    } else {
      dx /= l;
      dz /= l;
    }
    const lim = CONFIG.world.halfSize - 2;
    return { x: clamp(p.x + dx * 8, -lim, lim), z: clamp(p.z + dz * 8, -lim, lim) };
  }

  // ---- Victory ------------------------------------------------------------
  private startWinning(): void {
    this.setPhase('winning');
    this.run.score += CONFIG.run.scoreBossDefeat;
    this.human.cheer = true;
    this.hud.setBoss(true, 0);
    this.hud.flashScreen('radial-gradient(circle, rgba(255,255,255,1), rgba(255,230,140,0.7))');
    sfx.setMusic(0);
    sfx.slam();
    // Session 14: the machine shorts out and powers down first, then the victory fanfare follows
    sfx.bossPowerDown();
    this.slowMo(0.6, 0.25);
    this.hitStop(0.1);
    this.addShake(0.3);
    this.winBoomDone = false;
    this.smokeAcc = 0;
    const chest = this.boss.chestWorld(this.tmpV);
    this.effects.sparks(chest, 14, 1.4);
    this.particles.burst(chest, { count: 18, color: 0x9ff7ff, speed: 4.5, up: 3, size: 0.05, life: 0.6, gravity: 5 });
    sfx.win(1.45);
    this.hud.showBanner('WORLD SAVED!', 'The AI Farmer is offline.', CONFIG.evolve.victoryDuration, 'trophy');
    this.syncHud();
  }

  private updateWinning(dt: number): void {
    const t = this.phaseTime;
    this.updateEnemies(dt);
    const b = this.boss;
    // Session 13: the red-hot boss topples (Boss.sync) and slams flat → thud, dust ring, shake
    if (b.takeFallImpact()) {
      sfx.impact();
      this.addShake(0.22);
      const g = b.bodyPointWorld(this.tmpV2, 0.6).setY(0.1);
      this.effects.wave(g, { color: 0xe3cfae, from: 0.5, to: 5, life: 0.55, opacity: 0.7 });
      this.particles.burst(g, { count: 14, color: 0xc9a77c, speed: 4.5, up: 0.8, size: 0.2, grow: 3.5, life: 0.9, translucent: true, gravity: -0.4, drag: 2.6 });
      this.particles.burst(g, { count: 10, color: 0x9a6a3f, speed: 3.5, up: 2.4, size: 0.08, life: 0.7 });
    }
    // continuous grey / black smoke billowing off the shorted-out machine (pooled sprites)
    this.smokeAcc += dt * (t < 2 ? 16 : 10);
    while (this.smokeAcc >= 1) {
      this.smokeAcc -= 1;
      this.effects.smoke(b.bodyPointWorld(this.tmpV2, Math.random()), 0.55 + Math.random() * 0.4, Math.random());
    }
    if (Math.random() < dt * 8) {
      const colors = [0xf7a440, 0xffe680, 0xf59ab0, 0xb58cf0, 0x9ff7ff];
      this.particles.burst(this.tmpV.set(this.human.pos.x + (Math.random() - 0.5) * 6, 2 + Math.random() * 2, this.human.pos.z + (Math.random() - 0.5) * 6), {
        count: 10,
        color: colors[Math.floor(Math.random() * colors.length)],
        speed: 3,
        up: 2,
        size: 0.07,
        life: 1.2,
        gravity: 2,
      });
    }
    if (Math.random() < dt * 4) {
      this.particles.burst(b.bodyPointWorld(this.tmpV, Math.random()), { count: 3, color: 0xff3020, speed: 2, up: 3, size: 0.05, life: 0.6 });
    }
    // the AI shorts out: crackling sparks, then a final blow-out
    if (t < 2.2 && Math.random() < dt * 18) {
      const p = this.boss.chestWorld(this.tmpV);
      p.x += (Math.random() - 0.5) * 1.2;
      p.y += (Math.random() - 0.5) * 1.4;
      p.z += (Math.random() - 0.5) * 1.2;
      this.effects.sparks(p, 2 + Math.floor(Math.random() * 3), 0.9);
      if (Math.random() < 0.35) sfx.zap();
    }
    if (!this.winBoomDone && t >= 0.55) {
      this.winBoomDone = true;
      const p = this.boss.chestWorld(this.tmpV);
      sfx.impact();
      this.addShake(0.25);
      this.effects.sparks(p, 18, 1.8);
      this.effects.wave(p, { color: 0x9ff7ff, from: 0.3, to: 3.5, life: 0.5, billboard: true, disc: true, opacity: 0.7 });
      this.effects.wave(p, { color: 0xffffff, from: 0.3, to: 5, life: 0.7, billboard: true });
      this.effects.wave(this.tmpV2.set(b.pos.x, 0.08, b.pos.z), { color: 0xffd54a, from: 0.5, to: 7, life: 0.9 });
      for (const color of [0x9ff7ff, 0xffffff, 0xff7a3c]) {
        this.particles.burst(p, { count: 14, color, speed: 5, up: 4, size: 0.07, life: 1, gravity: 4 });
      }
    }
    // golden motes drifting up all over the field
    if (Math.random() < dt * 30) {
      const r = 2 + Math.random() * 11;
      const a = Math.random() * Math.PI * 2;
      this.particles.burst(this.tmpV.set(this.human.pos.x + Math.cos(a) * r, 0.2 + Math.random() * 2.5, this.human.pos.z + Math.sin(a) * r), {
        count: 1,
        color: Math.random() < 0.75 ? 0xffd54a : 0xfff6c8,
        speed: 0.2,
        up: 0.8,
        size: 0.05,
        life: 2.2,
        gravity: -0.5,
        drag: 0.6,
        translucent: true,
      });
    }
    // slow orbit around the hero
    const a = this.camYaw + t * 0.5;
    const hx = this.human.pos.x;
    const hz = this.human.pos.z;
    this.camPos.lerp(this.tmpV.set(hx - Math.sin(a) * 6, 3, hz - Math.cos(a) * 6), 1 - Math.exp(-2 * dt));
    this.camLook.lerp(this.tmpV2.set(hx, 1.2, hz), 1 - Math.exp(-4 * dt));
    this.camera.position.copy(this.camPos);
    this.camera.lookAt(this.camLook);

    if (t >= CONFIG.evolve.victoryDuration) {
      this.run.score += Math.max(0, Math.round(CONFIG.run.parTime - this.run.elapsed)) * CONFIG.run.timeBonusPerSecond;
      this.setPhase('victory');
      this.hud.setVisible(false);
      this.hideLabels();
      this.menus.showVictory(this.summary());
    }
  }

  // -------------------------------------------------------------------------
  // Camera & labels
  // -------------------------------------------------------------------------
  private followStageCamera(dt: number): void {
    const C = CONFIG.camera;
    const s = this.run.stage;
    if (s === 1) this.followCamera(dt, this.cat.pos, this.cat.yaw, C.distance, C.height, C.lookAhead, 0.4);
    // Hotfix: the Phase 2 camera swings round behind the butterfly's heading (A/D turn the view, like Phase 1)
    else if (s === 2) this.followCamera(dt, this.fly.pos, this.fly.yaw, C.butterflyDistance, C.butterflyHeight, 2.2, 0.8);
    else this.followCamera(dt, this.human.pos, this.human.yaw, C.humanDistance, C.humanHeight, 2.4, 1.2);
  }

  private followCamera(dt: number, pos: P2, yaw: number, dist: number, height: number, lookAhead: number, lookY: number): void {
    const C = CONFIG.camera;
    this.camYaw = dampAngle(this.camYaw, yaw, C.yawLerp, dt);
    const fx = Math.sin(this.camYaw);
    const fz = Math.cos(this.camYaw);
    const desired = this.tmpV.set(pos.x - fx * dist, height, pos.z - fz * dist);
    this.camPos.x = damp(this.camPos.x, desired.x, C.followLerp, dt);
    this.camPos.y = damp(this.camPos.y, desired.y, C.followLerp, dt);
    this.camPos.z = damp(this.camPos.z, desired.z, C.followLerp, dt);
    const look = this.tmpV2.set(pos.x + fx * lookAhead, lookY, pos.z + fz * lookAhead);
    this.camLook.lerp(look, 1 - Math.exp(-C.followLerp * 1.5 * dt));
    this.camera.position.copy(this.camPos);
    this.camera.lookAt(this.camLook);
  }

  /** Close-up from the side-front of the munching caterpillar. */
  private eatingCamera(dt: number): void {
    const E = CONFIG.eating;
    const c = this.targetCabbage;
    const p = this.cat.pos;
    const a = this.cat.yaw + E.camAngle;
    const desired = this.tmpV.set(p.x + Math.sin(a) * E.camDistance, E.camHeight, p.z + Math.cos(a) * E.camDistance);
    const k = 1 - Math.exp(-E.camLerp * dt);
    this.camPos.lerp(desired, k);
    const hx = p.x + Math.sin(this.cat.yaw) * 0.3;
    const hz = p.z + Math.cos(this.cat.yaw) * 0.3;
    const look = c ? this.tmpV2.set((hx + c.pos.x) / 2, 0.35, (hz + c.pos.z) / 2) : this.tmpV2.set(hx, 0.3, hz);
    this.camLook.lerp(look, k);
    this.camera.position.copy(this.camPos);
    this.camera.lookAt(this.camLook);
  }

  private cinematicCamera(dt: number, cx: number, cz: number, focus: THREE.Vector3, dist: number, height: number): void {
    const back = this.tmpV.set(cx - Math.sin(this.camYaw) * dist, height, cz - Math.cos(this.camYaw) * dist);
    this.camPos.lerp(back, 1 - Math.exp(-2 * dt));
    this.camLook.lerp(focus, 1 - Math.exp(-4 * dt));
    this.camera.position.copy(this.camPos);
    this.camera.lookAt(this.camLook);
  }

  private orbitCamera(dt: number): void {
    const a = this.time * 0.05;
    const desired = this.tmpV.set(Math.sin(a) * 30, 15, Math.cos(a) * 30);
    this.camPos.lerp(desired, 1 - Math.exp(-1.5 * dt));
    this.camLook.lerp(this.tmpV2.set(0, 0, 0), 1 - Math.exp(-1.5 * dt));
    this.camera.position.copy(this.camPos);
    this.camera.lookAt(this.camLook);
  }

  private updateLabels(): void {
    const active = this.phase === 'playing' || this.phase === 'eating' || this.phase === 'grabbed' || this.phase === 'dying';
    if (!active) {
      this.hideLabels();
      return;
    }
    const w = window.innerWidth;
    const h = window.innerHeight;
    const v = this.tmpV;
    this.chickens.forEach((ch, i) => {
      const l = this.chickenLabels[i];
      const pl = this.chickenHpLabels[i];
      const showPips = this.run.stage === 2 && ch.hostile;
      if (showPips) {
        const max = CONFIG.butterfly.chickenHitsToCure;
        let html = '';
        for (let k = 0; k < max; k++) html += `<i class="${k < ch.hp ? 'on' : ''}"></i>`;
        pl.setHtml(html);
        pl.el.classList.toggle('flash', ch.hitFlash > 0.5);
        pl.show(v.set(ch.pos.x, 1.8, ch.pos.z), this.camera, w, h);
      } else pl.hide();
      if (!ch.active) {
        l.hide();
        return;
      }
      l.el.classList.remove('calm', 'love');
      if (ch.cured) {
        l.setHtml('♥');
        l.el.classList.add('love');
      } else if (ch.state === 'windup' || ch.state === 'lunge') {
        l.setHtml('!!');
      } else if (ch.state === 'dazed') {
        l.setHtml('@');
        l.el.classList.add('calm');
      } else if (ch.state === 'alert' || ch.state === 'chase' || ch.state === 'grabbing') {
        l.setHtml('!');
      } else if (ch.state === 'circle') {
        // waiting its turn: dimmed "!" so you can tell who's coming next
        l.setHtml('!');
        l.el.classList.add('calm');
      } else if (ch.state === 'search') {
        l.setHtml('?');
        l.el.classList.add('calm');
      } else if (ch.state === 'stunned') {
        l.setHtml('✶');
        l.el.classList.add('calm');
      } else {
        l.hide();
        return;
      }
      l.show(v.set(ch.pos.x, (showPips ? 2.15 : 1.9) + (ch.cured ? Math.sin(this.time * 3 + i) * 0.15 : 0), ch.pos.z), this.camera, w, h);
    });
    const f = this.farmer;
    if (this.run.stage < 3 && (f.state === 'pursue' || f.state === 'windup' || f.state === 'spray')) {
      this.farmerLabel.setHtml(f.state === 'pursue' ? '!' : '!!');
      this.farmerLabel.show(v.set(f.pos.x, 3.7, f.pos.z), this.camera, w, h);
    } else this.farmerLabel.hide();

    // context action prompt
    const L = this.actionLabel;
    const c = this.targetCabbage;
    // Close-up eating uses the bottom-centre HUD prompt instead of a world label (no overlap with the timer).
    const eating = this.phase === 'eating' && !!c;
    this.hud.setEatingPrompt(eating, c?.bitesTaken ?? 0, CONFIG.cabbage.bitesToEat);
    if (eating) {
      L.hide();
    } else if (this.phase === 'playing' && this.run.stage === 1 && c) {
      L.setHtml('Click to eat!');
      L.show(v.set(c.pos.x, 1.05 * c.scale + 0.25, c.pos.z), this.camera, w, h);
    } else if (this.phase === 'playing' && this.run.stage === 2 && this.cureTarget) {
      L.setHtml(this.cureTarget.hp > 1 ? `Click to BONK! <span class="dim">(${this.cureTarget.hp} left)</span>` : 'Click to CURE!');
      L.show(v.set(this.cureTarget.pos.x, 2.4, this.cureTarget.pos.z), this.camera, w, h);
    } else if (this.phase === 'playing' && this.run.stage === 2 && c) {
      L.setHtml('Click to eat! <span class="dim">Salt or Bat?</span>');
      L.show(v.set(c.pos.x, 1.05 * c.scale + 0.25, c.pos.z), this.camera, w, h);
    } else if (this.phase === 'playing' && this.run.stage === 3 && this.boss.vulnerable) {
      L.setHtml('★ PUNCH! ★');
      L.show(v.set(this.boss.pos.x, 3.4, this.boss.pos.z), this.camera, w, h);
    } else L.hide();
  }

  private hideLabels(): void {
    for (const l of this.chickenLabels) l.hide();
    for (const l of this.chickenHpLabels) l.hide();
    this.farmerLabel.hide();
    this.actionLabel.hide();
    this.hud.setEatingPrompt(false);
  }

  private onResize(): void {
    this.camera.aspect = window.innerWidth / window.innerHeight;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(window.innerWidth, window.innerHeight);
  }
}
