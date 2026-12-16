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
import { Hud, type FormIcon } from '../ui/hud';
import { Menus, type RunSummary } from '../ui/menus';
import { WorldLabel } from '../ui/worldLabels';
import { buildFarm, cabbagePositions, type Farm } from '../world/farm';
import { setupLighting } from '../world/lighting';
import { Particles } from '../world/particles';
import { clamp, damp, dampAngle, dist2D, pushOutOfCircle, type P2 } from './collision';
import { CONFIG } from './config';
import { Input } from './input';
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
  1: { icon: 'caterpillar', hint: 'WASD move · Left-Click eat (WASD cancels) · Space escape' },
  2: { icon: 'butterfly', hint: 'WASD fly · Left-Click eat cabbage / cure chicken' },
  3: { icon: 'human', hint: 'W/S approach · A/D strafe · Left-Click punch' },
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
  private readonly floats: FloatingText;
  private readonly farm: Farm;

  private readonly cabbages: Cabbage[] = [];
  private readonly chickens: Chicken[] = [];
  /** How many chickens patrol from the start (the rest are Phase 2 reinforcements). */
  private readonly baseChickens: number;
  private readonly farmer: Farmer;
  private readonly boss = new Boss();
  private readonly cat = new Caterpillar();
  private readonly fly = new ButterflyPlayer();
  private readonly human = new HumanPlayer();
  private readonly egg = createEgg();
  private readonly chrysalis = createChrysalis();

  private readonly chickenLabels: WorldLabel[] = [];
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
  private hitstop = 0;
  private heartbeatT = 0;
  private qte = { fill: 0, time: 0, chicken: null as Chicken | null };
  /** Cabbage in reach (Phase 1/2) / being eaten in close-up mode. */
  private targetCabbage: Cabbage | null = null;
  private cureTarget: Chicken | null = null;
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

  constructor(container: HTMLElement, ui: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    container.appendChild(this.renderer.domElement);

    this.camera = new THREE.PerspectiveCamera(CONFIG.camera.fov, window.innerWidth / window.innerHeight, 0.05, 400);
    this.input = new Input(this.renderer.domElement);
    this.particles = new Particles(this.scene);

    setupLighting(this.scene);
    this.farm = buildFarm();
    this.scene.add(this.farm.root);

    for (const p of cabbagePositions()) {
      const c = new Cabbage(p.x, p.z, p.seed);
      this.cabbages.push(c);
      this.scene.add(c.object);
    }
    this.baseChickens = CONFIG.chicken.routes.length;
    for (const route of [...CONFIG.chicken.routes, ...CONFIG.butterfly.extraRoutes]) {
      const ch = new Chicken(route);
      this.chickens.push(ch);
      this.scene.add(ch.object);
      this.chickenLabels.push(new WorldLabel(ui, 'alert-label', '!'));
    }
    this.chickens.forEach((c, i) => c.setActive(i < this.baseChickens));
    this.farmer = new Farmer(CONFIG.farmer.route);
    this.scene.add(this.farmer.object);
    this.farmerLabel = new WorldLabel(ui, 'alert-label', '!');
    this.actionLabel = new WorldLabel(ui, 'chomp-label', 'Click to chomp!');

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
    this.menus = new Menus(ui, {
      onPlay: () => this.startRun(),
      onResume: () => this.setPaused(false),
      onRestart: () => this.startRun(),
    });
    this.menus.showTitle();

    window.addEventListener('resize', () => this.onResize());
    document.addEventListener('visibilitychange', () => {
      if (document.hidden && this.canPause()) this.setPaused(true);
    });
    this.renderer.setAnimationLoop(() => this.frame());
  }

  // -------------------------------------------------------------------------
  // Run lifecycle
  // -------------------------------------------------------------------------
  private startRun(): void {
    sfx.unlock();
    sfx.click();
    this.run.reset(CONFIG.hearts.caterpillar);
    for (const c of this.cabbages) c.reset();
    this.chickens.forEach((ch, i) => {
      ch.reset();
      ch.setActive(i < this.baseChickens);
    });
    this.farmer.reset();
    this.farmer.object.visible = true;
    this.boss.reset();
    this.particles.clear();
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

    this.qte = { fill: 0, time: 0, chicken: null };
    this.biteCd = 0;
    this.cureCd = 0;
    this.sprayAccum = 0;
    this.hitstop = 0;
    this.heartbeatT = 0;
    this.targetCabbage = null;
    this.cureTarget = null;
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
    if (this.paused !== p) sfx.click();
    this.paused = p;
    this.menus.showPause(p);
    this.hud.setPaused(p);
  }

  private toggleMute(): void {
    sfx.unlock();
    this.hud.setMuted(sfx.toggleMute());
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

    if (!this.paused) this.update(dt);
    this.renderer.render(this.scene, this.camera);
    this.input.endFrame();
  }

  /** The current player form. */
  private get body(): PlayerBody {
    return this.run.stage === 1 ? this.cat : this.run.stage === 2 ? this.fly : this.human;
  }

  private get target(): ChickenTarget {
    const live = this.phase === 'playing' || this.phase === 'eating';
    return { pos: this.body.pos, visible: live, grabbable: live && this.body.invuln <= 0 };
  }

  private update(dt: number): void {
    this.time += dt;
    this.phaseTime += dt;
    this.farm.update(dt, this.time);
    this.particles.update(dt);
    for (const c of this.cabbages) c.update(dt);
    this.hud.update(dt);
    if (this.phase !== 'title') sfx.ambient(dt);
    if (this.phase !== 'eating') this.hud.setDanger(0, dt);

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

    const stage = this.run.stage;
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
          ? 'Weapon ready! Click near a glowing chicken to cure it.'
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
    for (const o of this.farm.obstacles) pushOutOfCircle(this.cat.pos, CONFIG.player.radius, o.pos, o.r);

    // nearest cabbage in chomp range
    this.targetCabbage = this.nearestCabbage(this.cat.pos, CONFIG.player.radius, CONFIG.cabbage.eatRange);
    const clicks = this.input.consumeClicks();
    if (clicks > 0 && this.targetCabbage) {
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
    // the close-up hides the surroundings; give the follow camera the caterpillar's heading back
    this.camYaw = this.cat.yaw;
  }

  private updateEatingMode(dt: number): void {
    // Any movement key instantly cancels eating and moves this very frame.
    if (MOVE_KEYS.some((k) => this.input.isDown(k))) {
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
      if (!ch.hostile || ch.state === 'stunned') continue;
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
    sfx.crunch();
    this.run.bites++;
    this.run.score += C.scorePerBite;
    const at = this.tmpV.set((c.pos.x + this.cat.pos.x) / 2, 0.45 * c.scale + 0.2, (c.pos.z + this.cat.pos.z) / 2);
    this.particles.burst(at, { count: 7, color: 0x8fd35a, speed: 1.6, up: 2.6, size: 0.06, life: 0.55 });
    this.particles.burst(at, { count: 3, color: 0xd4f09a, speed: 1.2, up: 2, size: 0.05, life: 0.5 });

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

  private get evolution(): number {
    return this.run.bites / (CONFIG.cabbage.bitesToEat * CONFIG.run.cabbagesToEvolve);
  }

  // ---- Chicken struggle QTE -----------------------------------------------
  private startGrab(ch: Chicken): void {
    this.setPhase('grabbed');
    this.hud.setDanger(0, 0);
    this.qte = { fill: 0, time: CONFIG.qte.duration, chicken: ch };
    this.cat.held = true;
    this.cat.speed = 0;
    this.targetCabbage = null;
    sfx.grabbed();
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
    }
    this.qte.fill = Math.max(0, this.qte.fill - Q.decayPerSec * dt);
    this.qte.time -= dt;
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
      this.releaseFromChicken(ch);
      sfx.escape();
      this.particles.burst(this.tmpV.set(ch.pos.x, 1, ch.pos.z), { count: 12, color: 0xffffff, speed: 2.5, up: 2, size: 0.07, life: 1, gravity: 2 });
      this.hud.showToast('You wriggled free! RUN!', 1.4);
    } else if (this.qte.time <= 0) {
      // Failed the QTE: lose a heart. Last heart = gobbled up.
      this.run.hearts = Math.max(0, this.run.hearts - 1);
      this.hud.flashDamage();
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
  private releaseFromChicken(ch: Chicken): void {
    this.cat.held = false;
    const fx = Math.sin(ch.yaw);
    const fz = Math.cos(ch.yaw);
    this.cat.pos.x = ch.pos.x + fx * 1.1;
    this.cat.pos.z = ch.pos.z + fz * 1.1;
    this.cat.yaw = ch.yaw;
    this.cat.knockback(fx, fz, CONFIG.qte.knockback);
    this.cat.resolveCollisions(this.cabbages);
    this.cat.invuln = CONFIG.player.invulnTime;
    ch.stun();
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

    this.fly.move(dt, this.input);
    for (const o of this.farm.obstacles) pushOutOfCircle(this.fly.pos, B.radius, o.pos, o.r);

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
    this.targetCabbage = this.gacha ? null : this.nearestCabbage(this.fly.pos, B.radius, B.eatRange);

    if (this.input.consumeClicks() > 0) {
      if (this.cureTarget && this.cureCd <= 0) this.cureChicken(this.cureTarget);
      else if (this.targetCabbage && this.biteCd <= 0) this.chompButterfly(this.targetCabbage);
      else if (this.run.weaponCharges > 0 && this.cureCd <= 0) {
        this.fly.strike();
        sfx.whiff();
        this.cureCd = 0.2;
      }
    }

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

  private chompButterfly(c: Cabbage): void {
    const C = CONFIG.cabbage;
    this.biteCd = 0.12;
    const finished = c.bite(CONFIG.butterfly.bitesPerChomp);
    this.fly.doChomp();
    sfx.crunch();
    this.run.score += C.scorePerBite;
    const at = this.tmpV.set(c.pos.x, 0.5 * c.scale + 0.3, c.pos.z);
    this.particles.burst(at, { count: 8, color: 0x8fd35a, speed: 1.8, up: 2.6, size: 0.07, life: 0.55 });
    if (finished) {
      this.run.cabbagesEaten++;
      sfx.gulp();
      this.gacha = { t: 0, blips: 0 };
      this.hud.showGacha('🎲 SALT … or WEAPON?', 'rolling', CONFIG.gacha.rollTime + 0.2);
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
      this.hud.showGacha(n % 2 ? '🧂 SALT?' : '✨ WEAPON?', 'rolling', 0.3);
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
      sfx.weapon();
      this.hud.showGacha(`✨ WEAPON CRAFTED! ✨<small>${pity ? 'Pity bonus! ' : ''}Click near a glowing chicken to cure it</small>`, 'weapon', 2);
      for (const color of [0xffd54a, 0xfff6c8, 0x9ff7ff]) {
        this.particles.burst(at, { count: 12, color, speed: 3, up: 3, size: 0.07, life: 1, gravity: 2 });
      }
    } else {
      this.run.saltStreak++;
      this.run.saltCount++;
      this.run.score += G.saltScore;
      sfx.salt();
      const next = this.run.saltStreak >= G.pityAfterSalts ? 'Next cabbage is a GUARANTEED weapon!' : 'Just seasoning… try another cabbage!';
      this.hud.showGacha(`🧂 SALT! (เกลือ)<small>${next}</small>`, 'salt', 1.8);
      this.floats.spawn(at, '🧂', 'salt', 1.3);
      this.particles.burst(at, { count: 14, color: 0xffffff, speed: 1.6, up: 1.5, size: 0.04, life: 0.9, gravity: 5 });
    }
    this.applyStageUi();
  }

  private cureChicken(ch: Chicken): void {
    this.cureCd = CONFIG.butterfly.cureCooldown;
    this.fly.strike();
    ch.cure();
    this.run.weaponCharges--;
    this.run.chickensCured++;
    this.run.score += CONFIG.run.scorePerCure;
    sfx.cure();
    const at = this.tmpV.set(ch.pos.x, 0.9, ch.pos.z);
    for (const color of [0xffffff, 0x9ff7ff, 0xffe680, 0xff9ac0]) {
      this.particles.burst(at, { count: 10, color, speed: 3.2, up: 3.2, size: 0.07, life: 1, gravity: 2 });
    }
    this.floats.spawn(this.tmpV.set(ch.pos.x, 1.8, ch.pos.z), 'CURED! ♥', 'love', 1.4);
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
    if (this.hitstop > 0) {
      this.hitstop -= dt;
      this.input.consumeClicks();
      return;
    }
    this.run.elapsed += dt;
    const boss = this.boss;
    this.human.move(dt, this.input, boss.pos);
    pushOutOfCircle(this.human.pos, H.radius, boss.pos, CONFIG.boss.radius);
    for (const o of this.farm.obstacles) pushOutOfCircle(this.human.pos, H.radius, o.pos, o.r);

    if (this.input.consumeClicks() > 0 && this.human.tryPunch()) {
      const d = dist2D(this.human.pos, boss.pos);
      if (boss.alive && d - CONFIG.boss.radius < H.punchRange) {
        const crit = boss.vulnerable;
        const dmg = boss.takeHit(H.punchDamage, this.human.pos);
        if (dmg > 0) this.onPunchLanded(dmg, crit);
      } else sfx.whiff();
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

  private onPunchLanded(dmg: number, crit: boolean): void {
    const H = CONFIG.human;
    const boss = this.boss;
    this.run.score += dmg * 5;
    this.hitstop = crit ? H.hitstopHeavy : H.hitstop;
    sfx.punch(crit);
    this.hud.bossHitShake();
    const mx = (this.human.pos.x + boss.pos.x) / 2;
    const mz = (this.human.pos.z + boss.pos.z) / 2;
    const at = this.tmpV.set(mx, 1.5, mz);
    this.particles.burst(at, { count: crit ? 14 : 7, color: crit ? 0xffe14a : 0xffffff, speed: crit ? 4 : 2.6, up: 2, size: crit ? 0.08 : 0.06, life: 0.4, gravity: 4 });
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
        sfx.slam();
        const at = this.tmpV.set(boss.pos.x, 0.15, boss.pos.z);
        this.particles.burst(at, { count: 26, color: 0x9a6a3f, speed: 5.5, up: 2.2, size: 0.1, life: 0.7 });
        this.particles.burst(at, { count: 10, color: 0xfff4dc, speed: 4, up: 1, size: 0.14, grow: 3, life: 0.6, translucent: true, gravity: 0, drag: 3 });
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
    for (const ch of this.chickens) {
      const ev = ch.update(dt, t, this.cabbages);
      if (ev === 'alert') sfx.cluck();
      else if (ev === 'grab') {
        if (stage === 1 && (this.phase === 'playing' || this.phase === 'eating')) this.startGrab(ch);
        else if (stage === 2 && this.phase === 'playing') {
          this.damagePlayer('pecked', ch.pos);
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
    this.hud.flashDamage();
    sfx.heartLost();
    b.knockback(b.pos.x - from.x, b.pos.z - from.z, CONFIG.hearts.knockback);
    b.invuln = CONFIG.hearts.invulnTime;
    const y = this.run.stage === 1 ? 0.8 : this.run.stage === 2 ? 2 : 2.4;
    this.floats.spawn(this.tmpV2.set(b.pos.x, y, b.pos.z), '-1 ♥', 'dmg');
    this.syncHud();
    if (this.run.hearts <= 0) this.die(reason);
  }

  private updateStealthHud(): void {
    const t = this.target;
    const spotted = this.chickens.some((c) => c.hostile && c.alerted) || this.farmer.alerted;
    const nearCover = this.cabbages.some(
      (c) => c.alive && dist2D(c.pos, this.cat.pos) - c.radius - CONFIG.player.radius < CONFIG.cabbage.coverRange,
    );
    // "Hidden" = an enemy is looking your way but a cabbage is shielding you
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
    this.hud.setStealth(nearCover && shielded && !seen, spotted);
  }

  private syncHud(): void {
    const r = this.run;
    this.hud.setScore(r.score);
    this.hud.setTimer(r.elapsed);
    this.hud.setHearts(r.hearts, r.maxHearts);
    if (r.stage === 1) {
      this.hud.setProgress('Evolution', `${Math.min(100, Math.floor(this.evolution * 100))}%`, this.evolution);
      this.hud.setWeapon(-1);
      this.hud.setBoss(false);
    } else if (r.stage === 2) {
      const frac = r.chickensTotal ? r.chickensCured / r.chickensTotal : 0;
      this.hud.setProgress('Chickens Cured', `${r.chickensCured} / ${r.chickensTotal}`, frac);
      this.hud.setWeapon(r.weaponCharges);
      this.hud.setBoss(false);
    } else {
      this.hud.setProgress(null);
      this.hud.setWeapon(-1);
      this.hud.setBoss(true, this.boss.hp / CONFIG.boss.maxHp, this.boss.vulnerable);
    }
  }

  // -------------------------------------------------------------------------
  // Losing
  // -------------------------------------------------------------------------
  private die(reason: LoseReason): void {
    this.run.loseReason = reason;
    this.targetCabbage = null;
    this.cureTarget = null;
    this.cat.speed = 0;
    this.setPhase('dying');
    this.hud.setStealth(false, false);
    this.hud.setDanger(0, 0);
    if (this.run.stage === 1 && reason === 'sprayed') this.cat.held = true; // freeze pose for the curl-up
    if (this.run.stage === 2) this.fly.scripted = true;
    if (this.run.stage === 3) this.human.fallDown();
    this.hud.showToast(reason === 'sprayed' ? 'Pesticide!' : 'Out of hearts!', 1.2);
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
    this.gacha = null;
    this.pendingStage3 = -1;
    this.hud.setStealth(false, false);
    this.hud.setDanger(0, 0);
    this.syncHud();
    sfx.sparkle();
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
      sfx.win();
      sfx.transform();
      this.hud.flashScreen('radial-gradient(circle, rgba(255,240,160,0.95), rgba(255,200,60,0.6))');
      const at = this.tmpV.set(cx, 0.6, cz);
      for (const color of [0xf7a440, 0xffe680, 0xf59ab0, 0xb58cf0]) {
        this.particles.burst(at, { count: 12, color, speed: 3, up: 3.5, size: 0.07, life: 1.2, gravity: 2 });
      }
    }
    if (t >= popAt) {
      // spiral up to hover height
      const k = Math.min(1, (t - popAt) / (CONFIG.evolve.duration - popAt));
      const r = (1 - k) * 1.2;
      const a = this.time * 5;
      o.position.set(cx + Math.cos(a) * r, 0.6 + (CONFIG.butterfly.hoverHeight - 0.6) * k + Math.sin(k * Math.PI) * 1.2, cz + Math.sin(a) * r);
      o.rotation.set(-0.2, this.cat.yaw + (1 - k) * a, 0);
    }

    this.cinematicCamera(dt, cx, cz, o.visible ? o.position : this.tmpV2.set(cx, 0.5, cz), 5, 2.2 + Math.min(2, t * 0.8));

    if (t >= CONFIG.evolve.duration) {
      // ---- enter Phase 2 ----
      this.run.stage = 2;
      this.run.setHearts(CONFIG.hearts.butterfly);
      this.fly.reset(cx, cz, this.cat.yaw);
      this.fly.invuln = 1.5;
      this.chickens.forEach((ch, i) => {
        if (i >= this.baseChickens) {
          ch.reset();
          ch.setActive(true);
          this.particles.burst(this.tmpV.set(ch.pos.x, 0.8, ch.pos.z), { count: 16, color: 0xb04cff, speed: 2.5, up: 3, size: 0.08, life: 1 });
        }
      });
      this.run.chickensTotal = this.chickens.filter((c) => c.active).length;
      this.farmer.resume();
      this.applyStageUi();
      this.hud.showBanner('PHASE 2: BUTTERFLY', 'Eat cabbages for a weapon and cure the mind-controlled chickens!', 4);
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
      sfx.transform();
      sfx.win();
      this.hud.flashScreen('radial-gradient(circle, rgba(255,255,255,1), rgba(255,220,120,0.7))');
      const at = this.tmpV.set(px, 1, pz);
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
      this.hud.showBanner('PHASE 3: HUMAN vs AI FARMER', 'Dodge the red warnings — punch him after his SLAM!', 4);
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
    sfx.slam();
    sfx.win();
    this.hud.showBanner('WORLD SAVED!', 'The AI Farmer is offline.', CONFIG.evolve.victoryDuration);
    this.syncHud();
  }

  private updateWinning(dt: number): void {
    const t = this.phaseTime;
    this.updateEnemies(dt);
    const b = this.boss;
    b.object.rotation.x = -Math.min(1, t / 0.7) * Math.PI * 0.48;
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
      this.particles.burst(this.tmpV.set(b.pos.x, 2.6, b.pos.z), { count: 3, color: 0xff3020, speed: 2, up: 3, size: 0.05, life: 0.6 });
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
      if (!ch.active) {
        l.hide();
        return;
      }
      l.el.classList.remove('calm', 'love');
      if (ch.cured) {
        l.setHtml('♥');
        l.el.classList.add('love');
      } else if (ch.state === 'alert' || ch.state === 'chase' || ch.state === 'grabbing') {
        l.setHtml('!');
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
      l.show(v.set(ch.pos.x, 1.9 + (ch.cured ? Math.sin(this.time * 3 + i) * 0.15 : 0), ch.pos.z), this.camera, w, h);
    });
    const f = this.farmer;
    if (this.run.stage < 3 && (f.state === 'pursue' || f.state === 'windup' || f.state === 'spray')) {
      this.farmerLabel.setHtml(f.state === 'pursue' ? '!' : '!!');
      this.farmerLabel.show(v.set(f.pos.x, 3.7, f.pos.z), this.camera, w, h);
    } else this.farmerLabel.hide();

    // context action prompt
    const L = this.actionLabel;
    const c = this.targetCabbage;
    if (this.phase === 'eating' && c) {
      const left = CONFIG.cabbage.bitesToEat - c.bitesTaken;
      L.setHtml(`Click to chomp! <span style="opacity:.6">(${left})</span> · <b>WASD</b> to flee`);
      L.show(v.set(c.pos.x, 1.05 * c.scale + 0.25, c.pos.z), this.camera, w, h);
    } else if (this.phase === 'playing' && this.run.stage === 1 && c) {
      L.setHtml('Click to eat!');
      L.show(v.set(c.pos.x, 1.05 * c.scale + 0.25, c.pos.z), this.camera, w, h);
    } else if (this.phase === 'playing' && this.run.stage === 2 && this.cureTarget) {
      L.setHtml('✨ Click to CURE!');
      L.show(v.set(this.cureTarget.pos.x, 2.4, this.cureTarget.pos.z), this.camera, w, h);
    } else if (this.phase === 'playing' && this.run.stage === 2 && c) {
      L.setHtml('Click to eat! <span style="opacity:.6">🧂 or ✨?</span>');
      L.show(v.set(c.pos.x, 1.05 * c.scale + 0.25, c.pos.z), this.camera, w, h);
    } else if (this.phase === 'playing' && this.run.stage === 3 && this.boss.vulnerable) {
      L.setHtml('★ PUNCH! ★');
      L.show(v.set(this.boss.pos.x, 3.4, this.boss.pos.z), this.camera, w, h);
    } else L.hide();
  }

  private hideLabels(): void {
    for (const l of this.chickenLabels) l.hide();
    this.farmerLabel.hide();
    this.actionLabel.hide();
  }

  private onResize(): void {
    this.camera.aspect = window.innerWidth / window.innerHeight;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(window.innerWidth, window.innerHeight);
  }
}
