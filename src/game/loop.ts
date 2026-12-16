import * as THREE from 'three';
import { createButterfly, createChrysalis, createEgg, type ButterflyModel } from '../assets/modelFactory';
import { sfx } from '../audio/sfx';
import { Cabbage } from '../entities/cabbage';
import { Caterpillar } from '../entities/caterpillar';
import { Chicken, type ChickenTarget } from '../entities/chicken';
import { Farmer } from '../entities/farmer';
import { Hud } from '../ui/hud';
import { Menus } from '../ui/menus';
import { WorldLabel } from '../ui/worldLabels';
import { buildFarm, cabbagePositions, type Farm } from '../world/farm';
import { setupLighting } from '../world/lighting';
import { Particles } from '../world/particles';
import { damp, dampAngle, dist2D, pushOutOfCircle, type P2 } from './collision';
import { CONFIG } from './config';
import { Input } from './input';
import { LOSE_TEXT, RunState, type LoseReason, type Phase } from './state';

/** Owns the renderer, the world and every entity; runs the main loop and phase machine. */
export class Game {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera: THREE.PerspectiveCamera;
  private readonly input: Input;
  private readonly hud: Hud;
  private readonly menus: Menus;
  private readonly particles: Particles;
  private readonly farm: Farm;

  private readonly cabbages: Cabbage[] = [];
  private readonly chickens: Chicken[] = [];
  private readonly farmer: Farmer;
  private readonly cat = new Caterpillar();
  private readonly egg = createEgg();
  private readonly chrysalis = createChrysalis();
  private readonly butterfly: ButterflyModel = createButterfly();

  private readonly chickenLabels: WorldLabel[] = [];
  private readonly farmerLabel: WorldLabel;
  private readonly chompLabel: WorldLabel;

  private readonly run = new RunState();
  private phase: Phase = 'title';
  private paused = false;
  private phaseTime = 0;
  private time = 0;
  private biteCd = 0;
  private sprayAccum = 0;
  private damageTick = 0;
  private lastTickSecond = -1;
  private qte = { fill: 0, time: 0, chicken: null as Chicken | null };
  private targetCabbage: Cabbage | null = null;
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

    this.camera = new THREE.PerspectiveCamera(CONFIG.camera.fov, window.innerWidth / window.innerHeight, 0.1, 400);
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
    for (const route of CONFIG.chicken.routes) {
      const ch = new Chicken(route);
      this.chickens.push(ch);
      this.scene.add(ch.object);
      this.chickenLabels.push(new WorldLabel(ui, 'alert-label', '!'));
    }
    this.farmer = new Farmer(CONFIG.farmer.route);
    this.scene.add(this.farmer.object);
    this.farmerLabel = new WorldLabel(ui, 'alert-label', '!');
    this.chompLabel = new WorldLabel(ui, 'chomp-label', 'Click to chomp!');

    this.scene.add(this.cat.object, this.egg, this.chrysalis, this.butterfly.root);
    this.cat.object.visible = false;
    this.egg.visible = false;
    this.chrysalis.visible = false;
    this.butterfly.root.visible = false;

    this.hud = new Hud(
      ui,
      () => this.togglePause(),
      () => this.toggleMute(),
    );
    this.hud.setMuted(sfx.muted);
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
    this.run.reset(CONFIG.run.timeLimit, CONFIG.player.maxHp);
    for (const c of this.cabbages) c.reset();
    for (const ch of this.chickens) ch.reset();
    this.farmer.reset();
    this.particles.clear();

    const spawn = this.pickSpawn();
    const yaw = spawn.x > 0 ? -Math.PI / 2 : Math.PI / 2; // face the field centre
    this.cat.reset(spawn.x, spawn.z, yaw);
    this.cat.hiddenByScript = true;
    this.egg.position.set(spawn.x, 0, spawn.z);
    this.egg.rotation.set(0, 0, 0);
    this.egg.scale.setScalar(1);
    this.egg.visible = true;
    this.chrysalis.visible = false;
    this.butterfly.root.visible = false;

    this.qte = { fill: 0, time: 0, chicken: null };
    this.biteCd = 0;
    this.sprayAccum = 0;
    this.damageTick = 0;
    this.lastTickSecond = -1;
    this.targetCabbage = null;
    this.shownFirstEatHint = false;

    this.hud.reset();
    this.hud.setVisible(true);
    this.menus.hideAll();
    this.setPaused(false);
    this.setPhase('hatching');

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
    const enemyPos = [...this.chickens.map((c) => c.pos), this.farmer.pos];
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

  private setPhase(p: Phase): void {
    this.phase = p;
    this.phaseTime = 0;
  }

  private canPause(): boolean {
    return this.phase === 'hatching' || this.phase === 'playing' || this.phase === 'grabbed';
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

  private get target(): ChickenTarget {
    return {
      pos: this.cat.pos,
      visible: this.phase === 'playing',
      grabbable: this.phase === 'playing' && this.cat.invuln <= 0,
    };
  }

  private update(dt: number): void {
    this.time += dt;
    this.phaseTime += dt;
    this.farm.update(dt, this.time);
    this.particles.update(dt);
    for (const c of this.cabbages) c.update(dt);
    this.hud.update(dt);
    if (this.phase !== 'title') sfx.ambient(dt);

    switch (this.phase) {
      case 'title':
      case 'victory':
      case 'gameover':
        this.updateEnemies(dt);
        if (this.phase === 'victory') this.animateButterfly(dt, true);
        this.orbitCamera(dt);
        break;
      case 'hatching':
        this.updateHatching(dt);
        this.updateEnemies(dt);
        this.followCamera(dt);
        break;
      case 'playing':
        this.updatePlaying(dt);
        this.followCamera(dt);
        break;
      case 'grabbed':
        this.updateGrabbed(dt);
        this.followCamera(dt);
        break;
      case 'dying':
        this.updateDying(dt);
        this.followCamera(dt);
        break;
      case 'evolving':
        this.updateEvolving(dt);
        break;
    }

    if (this.phase !== 'evolving') this.cat.animate(dt, this.time);
    this.updateLabels();
  }

  // -------------------------------------------------------------------------
  // Phases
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

  private updatePlaying(dt: number): void {
    const run = this.run;
    // countdown
    run.timeLeft -= dt;
    run.elapsed += dt;
    this.tickTimer();
    if (run.timeLeft <= 0) {
      run.timeLeft = 0;
      this.die('timeout');
      return;
    }

    // movement & static obstacles
    this.cat.move(dt, this.input, this.cabbages);
    for (const o of this.farm.obstacles) pushOutOfCircle(this.cat.pos, CONFIG.player.radius, o.pos, o.r);

    this.updateEating(dt);
    if (this.phase !== 'playing') return; // evolved

    this.updateEnemies(dt);
    if (this.phase !== 'playing') return; // grabbed

    this.updateSpray(dt);
    this.updateStealthHud();
    this.syncHud();
  }

  private tickTimer(): void {
    const s = Math.ceil(this.run.timeLeft);
    if (s <= 10 && s !== this.lastTickSecond) {
      this.lastTickSecond = s;
      sfx.tick();
    }
  }

  private updateEating(dt: number): void {
    const C = CONFIG.cabbage;
    this.biteCd -= dt;
    // nearest cabbage in chomp range
    let best: Cabbage | null = null;
    let bd = Infinity;
    for (const c of this.cabbages) {
      if (!c.alive) continue;
      const d = dist2D(c.pos, this.cat.pos) - c.radius - CONFIG.player.radius;
      if (d < C.eatRange && d < bd) {
        bd = d;
        best = c;
      }
    }
    this.targetCabbage = best;
    const clicks = this.input.consumeClicks();
    if (!best || clicks === 0 || this.biteCd > 0) return;

    this.biteCd = C.biteCooldown;
    const finished = best.bite();
    this.cat.doChomp();
    // gently turn toward the cabbage you're eating
    const yawToCab = Math.atan2(best.pos.x - this.cat.pos.x, best.pos.z - this.cat.pos.z);
    this.cat.yaw = dampAngle(this.cat.yaw, yawToCab, 30, 0.03);
    sfx.crunch();
    this.run.bites++;
    this.run.score += C.scorePerBite;
    const at = this.tmpV.set(
      (best.pos.x + this.cat.pos.x) / 2,
      0.45 * best.scale + 0.2,
      (best.pos.z + this.cat.pos.z) / 2,
    );
    this.particles.burst(at, { count: 7, color: 0x8fd35a, speed: 1.6, up: 2.6, size: 0.06, life: 0.55 });
    this.particles.burst(at, { count: 3, color: 0xd4f09a, speed: 1.2, up: 2, size: 0.05, life: 0.5 });

    if (finished) {
      this.run.cabbagesEaten++;
      this.run.score += C.scoreFullBonus;
      sfx.gulp();
      this.particles.burst(this.tmpV.set(best.pos.x, 0.3, best.pos.z), {
        count: 14,
        color: 0x6cb845,
        speed: 2.4,
        up: 3,
        size: 0.08,
        life: 0.7,
      });
      if (!this.shownFirstEatHint) {
        this.shownFirstEatHint = true;
        this.hud.showToast('Yum! But that cabbage can’t hide you anymore…', 2.4);
      } else {
        this.hud.showToast(`+${C.scoreFullBonus} Cabbage devoured!`, 1.2);
      }
    }

    if (this.evolution >= 1) this.startEvolving();
  }

  private get evolution(): number {
    return this.run.bites / (CONFIG.cabbage.bitesToEat * CONFIG.run.cabbagesToEvolve);
  }

  private updateEnemies(dt: number): void {
    const t = this.target;
    for (const ch of this.chickens) {
      const ev = ch.update(dt, t, this.cabbages);
      if (ev === 'alert') sfx.cluck();
      else if (ev === 'grab') {
        if (this.phase === 'playing') this.startGrab(ch);
        else ch.stun();
      }
    }
    const fev = this.farmer.update(dt, t, this.cabbages);
    if (fev === 'alert') sfx.farmerHey();
    else if (fev === 'windup') sfx.windup();
    else if (fev === 'spray') sfx.spray();
  }

  private updateSpray(dt: number): void {
    const f = this.farmer;
    if (f.state !== 'spray') return;
    // mist particles
    this.sprayAccum += dt * 70;
    const origin = f.nozzleWorld(this.tmpV);
    const dir = this.tmpV2.set(Math.sin(f.sprayYaw), -0.18, Math.cos(f.sprayYaw));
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
    // damage
    if (this.cat.invuln <= 0 && f.sprayHits(this.target, this.cabbages)) {
      this.run.hp -= CONFIG.farmer.sprayDps * dt;
      this.damageTick -= dt;
      if (this.damageTick <= 0) {
        this.damageTick = 0.25;
        this.cat.hit();
        this.hud.flashDamage();
        sfx.hurt();
      }
      if (this.run.hp <= 0) {
        this.run.hp = 0;
        this.syncHud();
        this.die('sprayed');
      }
    }
  }

  private updateStealthHud(): void {
    const t = this.target;
    const spotted = this.chickens.some((c) => c.alerted) || this.farmer.alerted;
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
    this.hud.setScore(this.run.score);
    this.hud.setTimer(this.run.timeLeft);
    this.hud.setEvolution(this.evolution);
    this.hud.setHp(this.run.hp, CONFIG.player.maxHp);
  }

  // ---- Chicken struggle QTE -----------------------------------------------
  private startGrab(ch: Chicken): void {
    this.setPhase('grabbed');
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
    this.run.timeLeft -= dt;
    this.run.elapsed += dt;
    this.tickTimer();

    const presses = this.input.pressCount('Space');
    if (presses > 0) {
      this.qte.fill += Q.fillPerPress * presses;
      sfx.struggle();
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
      // escape!
      this.cat.held = false;
      const fx = Math.sin(ch.yaw);
      const fz = Math.cos(ch.yaw);
      this.cat.pos.x = ch.pos.x + fx * 1.1;
      this.cat.pos.z = ch.pos.z + fz * 1.1;
      this.cat.yaw = ch.yaw;
      this.cat.knockback(fx, fz, Q.knockback);
      this.cat.resolveCollisions(this.cabbages);
      this.cat.invuln = CONFIG.player.invulnTime;
      ch.stun();
      sfx.escape();
      this.particles.burst(this.tmpV.set(ch.pos.x, 1, ch.pos.z), {
        count: 12,
        color: 0xffffff,
        speed: 2.5,
        up: 2,
        size: 0.07,
        life: 1,
        gravity: 2,
      });
      this.hud.setQte(false);
      this.hud.showToast('You wriggled free! RUN!', 1.4);
      this.setPhase('playing');
    } else if (this.qte.time <= 0) {
      ch.eat();
      this.cat.hiddenByScript = true;
      sfx.eaten();
      this.particles.burst(this.tmpV.set(beak.x, beak.y, beak.z), {
        count: 10,
        color: 0x7fd34e,
        speed: 1.5,
        up: 1.5,
        size: 0.06,
        life: 0.7,
      });
      this.hud.setQte(false);
      this.die('eaten');
    } else if (this.run.timeLeft <= 0) {
      this.run.timeLeft = 0;
      this.hud.setQte(false);
      this.cat.held = false;
      this.die('timeout');
    }
  }

  // ---- Losing ---------------------------------------------------------------
  private die(reason: LoseReason): void {
    this.run.loseReason = reason;
    this.targetCabbage = null;
    this.cat.speed = 0;
    this.setPhase('dying');
    this.hud.setStealth(false, false);
    if (reason === 'sprayed') {
      this.cat.held = true; // freeze pose so the curl-up animation isn't overridden
      this.hud.showToast('Pesticide!', 1.2);
    } else if (reason === 'timeout') {
      this.hud.showToast('Out of time…', 1.4);
    }
    this.syncHud();
  }

  private updateDying(dt: number): void {
    this.updateEnemies(dt);
    if (this.run.loseReason === 'sprayed') {
      // curl up and flip over
      const k = Math.min(1, this.phaseTime / 0.6);
      this.cat.object.rotation.z = k * Math.PI * 0.95;
      this.cat.object.position.y = Math.sin(k * Math.PI) * 0.3 + k * 0.3;
    }
    if (this.phaseTime >= CONFIG.deathDelay) {
      this.setPhase('gameover');
      sfx.lose();
      this.hud.setVisible(false);
      this.hideLabels();
      this.menus.showGameOver(LOSE_TEXT[this.run.loseReason ?? 'timeout'], this.run.score, this.run.elapsed, this.run.cabbagesEaten);
    }
  }

  // ---- Winning: evolution cinematic ----------------------------------------
  private startEvolving(): void {
    this.setPhase('evolving');
    this.targetCabbage = null;
    this.hud.setStealth(false, false);
    this.syncHud();
    sfx.sparkle();
    for (const ch of this.chickens) ch.stun();
    this.farmer.idle();
    this.chrysalis.position.set(this.cat.pos.x, 0, this.cat.pos.z);
    this.chrysalis.scale.setScalar(0.01);
    this.chrysalis.visible = true;
    this.hud.showToast('Evolving!', 1.8);
  }

  private updateEvolving(dt: number): void {
    const t = this.phaseTime;
    const D = CONFIG.evolve.duration;
    const popAt = 1.3;
    const cx = this.cat.pos.x;
    const cz = this.cat.pos.z;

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
      this.butterfly.root.visible = true;
      this.butterfly.root.position.set(cx, 0.6, cz);
      this.butterfly.root.scale.setScalar(2);
      sfx.win();
      const at = this.tmpV.set(cx, 0.6, cz);
      for (const color of [0xf7a440, 0xffe680, 0xf59ab0, 0xb58cf0]) {
        this.particles.burst(at, { count: 10, color, speed: 3, up: 3.5, size: 0.07, life: 1.2, gravity: 2 });
      }
    }
    if (t >= popAt) this.animateButterfly(dt, false);

    // camera: stay near, look up at the butterfly
    const bf = this.butterfly.root.visible ? this.butterfly.root.position : this.tmpV2.set(cx, 0.5, cz);
    const back = this.tmpV.set(cx - Math.sin(this.camYaw) * 5, 2.2 + Math.min(4, t * 0.8), cz - Math.cos(this.camYaw) * 5);
    this.camPos.lerp(back, 1 - Math.exp(-2 * dt));
    this.camLook.lerp(bf, 1 - Math.exp(-4 * dt));
    this.camera.position.copy(this.camPos);
    this.camera.lookAt(this.camLook);

    if (t >= D) {
      this.run.score += Math.ceil(this.run.timeLeft) * CONFIG.run.timeBonusPerSecond;
      this.setPhase('victory');
      this.hud.setVisible(false);
      this.hideLabels();
      this.menus.showVictory(this.run.score, this.run.elapsed, this.run.cabbagesEaten);
    }
  }

  private animateButterfly(dt: number, cruising: boolean): void {
    const b = this.butterfly;
    if (!b.root.visible) return;
    const flap = Math.sin(this.time * 22) * 0.9;
    b.wingL.rotation.z = flap;
    b.wingR.rotation.z = -flap;
    const tt = this.phaseTime;
    const r = 1.4;
    const ang = this.time * 1.6;
    const baseX = this.cat.pos.x;
    const baseZ = this.cat.pos.z;
    const y = cruising ? Math.min(40, b.root.position.y + dt * 1.5) : 0.6 + Math.pow(Math.max(0, tt - 1.3), 1.5) * 1.6;
    const prevX = b.root.position.x;
    const prevZ = b.root.position.z;
    b.root.position.set(baseX + Math.cos(ang) * r, y, baseZ + Math.sin(ang) * r);
    const yaw = Math.atan2(b.root.position.x - prevX, b.root.position.z - prevZ);
    b.root.rotation.set(-0.3, yaw, Math.sin(this.time * 3) * 0.15);
  }

  // -------------------------------------------------------------------------
  // Camera & labels
  // -------------------------------------------------------------------------
  private followCamera(dt: number): void {
    const C = CONFIG.camera;
    this.camYaw = dampAngle(this.camYaw, this.cat.yaw, C.yawLerp, dt);
    const fx = Math.sin(this.camYaw);
    const fz = Math.cos(this.camYaw);
    const desired = this.tmpV.set(this.cat.pos.x - fx * C.distance, C.height, this.cat.pos.z - fz * C.distance);
    this.camPos.x = damp(this.camPos.x, desired.x, C.followLerp, dt);
    this.camPos.y = damp(this.camPos.y, desired.y, C.followLerp, dt);
    this.camPos.z = damp(this.camPos.z, desired.z, C.followLerp, dt);
    const look = this.tmpV2.set(this.cat.pos.x + fx * C.lookAhead, 0.4, this.cat.pos.z + fz * C.lookAhead);
    this.camLook.lerp(look, 1 - Math.exp(-C.followLerp * 1.5 * dt));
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
    const active = this.phase === 'playing' || this.phase === 'grabbed' || this.phase === 'dying';
    if (!active) {
      this.hideLabels();
      return;
    }
    const w = window.innerWidth;
    const h = window.innerHeight;
    const v = this.tmpV;
    this.chickens.forEach((ch, i) => {
      const l = this.chickenLabels[i];
      if (ch.state === 'alert' || ch.state === 'chase' || ch.state === 'grabbing') {
        l.setHtml('!');
        l.el.classList.remove('calm');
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
      l.show(v.set(ch.pos.x, 1.9, ch.pos.z), this.camera, w, h);
    });
    const f = this.farmer;
    if (f.state === 'pursue' || f.state === 'windup' || f.state === 'spray') {
      this.farmerLabel.setHtml(f.state === 'pursue' ? '!' : '!!');
      this.farmerLabel.show(v.set(f.pos.x, 3.7, f.pos.z), this.camera, w, h);
    } else this.farmerLabel.hide();

    const c = this.phase === 'playing' ? this.targetCabbage : null;
    if (c) {
      const left = CONFIG.cabbage.bitesToEat - c.bitesTaken;
      this.chompLabel.setHtml(`Click to chomp! <span style="opacity:.6">(${left})</span>`);
      this.chompLabel.show(v.set(c.pos.x, 1.05 * c.scale + 0.25, c.pos.z), this.camera, w, h);
    } else this.chompLabel.hide();
  }

  private hideLabels(): void {
    for (const l of this.chickenLabels) l.hide();
    this.farmerLabel.hide();
    this.chompLabel.hide();
  }

  private onResize(): void {
    this.camera.aspect = window.innerWidth / window.innerHeight;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(window.innerWidth, window.innerHeight);
  }
}
