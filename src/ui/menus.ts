import { sfx } from '../audio/sfx';
import { ICONS } from './icons';

export const TAGLINE = 'Survive. Evolve. Save the world.';

export interface MenuHandlers {
  onPlay: () => void;
  onResume: () => void;
  onRestart: () => void;
  /** Called after the title-screen mute button toggled sound (keeps the HUD button in sync). */
  onMuteChanged?: (muted: boolean) => void;
}

/** Title, pause, victory and game-over overlays. */
export class Menus {
  private readonly title: HTMLDivElement;
  private readonly pause: HTMLDivElement;
  private readonly victory: HTMLDivElement;
  private readonly gameover: HTMLDivElement;
  private readonly parent: HTMLElement;
  private readonly playBtn: HTMLButtonElement;
  private readonly muteBtns: HTMLButtonElement[];
  private readonly load: HTMLDivElement;
  private readonly loadFill: HTMLElement;
  private readonly loadText: HTMLElement;
  /** Bound later by the Game (menus exist before the game so the title can show while models load). */
  private h: MenuHandlers | null = null;

  constructor(parent: HTMLElement, h?: MenuHandlers) {
    this.parent = parent;
    this.h = h ?? null;
    this.title = this.overlay(
      parent,
      'title-screen',
      `
      <button class="btn-round title-mute" title="Mute (M)" aria-label="Mute">${ICONS.soundOn}</button>
      <div class="card">
        <div class="logo float">${ICONS.caterpillar}</div>
        <h1 class="cozy-title cozy-stroke-lg">Save Me Plz</h1>
        <p class="tagline">${TAGLINE}</p>
        <p class="story">A rogue <b>AI Farmer</b> shrank you into a caterpillar — evolve, cure the chickens and punch him offline!</p>
        <ul class="phase-strip">
          <li><i class="dot p1"></i><b>1. Caterpillar</b><em>sneak &amp; eat</em></li>
          <li><i class="dot p2"></i><b>2. Butterfly</b><em>bonk chickens 3×</em></li>
          <li><i class="dot p3"></i><b>3. Human</b><em>punch the AI</em></li>
        </ul>
        <div class="keys">
          <span><kbd>WASD</kbd> Move</span><span class="sep">·</span>
          <span><kbd>Left-Click</kbd> Eat / Bonk / Punch</span><span class="sep">·</span>
          <span><kbd>Space</kbd> Escape / Dodge</span>
        </div>
        <p class="tip">Hide <b>behind</b> cabbages · one peck K.O.s a butterfly · dodge anything glowing <b class="red">red</b></p>
        <div class="load" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0">
          <div class="load-bar"><i></i></div>
          <span class="load-text">Loading 3D Farm... 0%</span>
        </div>
        <button class="btn primary play">PLAY</button>
      </div>`,
    );
    this.pause = this.overlay(
      parent,
      'pause-screen',
      `<button class="btn-round title-mute" title="Mute (M)" aria-label="Mute">${ICONS.soundOn}</button>
      <div class="card small">
        <div class="logo medal pause-medal">${ICONS.pause}</div>
        <h2 class="cozy-title cozy-stroke-lg">Paused</h2>
        <p class="tagline">${TAGLINE}</p>
        <div class="btn-row">
          <button class="btn primary resume">RESUME</button>
          <button class="btn wood restart">RESTART</button>
        </div>
        <p class="pause-hint">Press <kbd>P</kbd> or <kbd>Esc</kbd> to continue</p>
      </div>`,
    );
    this.victory = this.overlay(
      parent,
      'victory-screen',
      `<div class="card small">
        <div class="logo trophy float">${ICONS.trophy}</div>
        <h2 class="cozy-title gold cozy-stroke-lg">WORLD SAVED!</h2>
        <p class="tagline">The AI Farmer is offline. The chickens are free. Humanity lives on.</p>
        <div class="stats"></div>
        <div class="phase-summary"></div>
        <button class="btn primary restart">PLAY AGAIN</button></div>`,
    );
    this.gameover = this.overlay(
      parent,
      'gameover-screen',
      `<div class="card small">
        <div class="logo medal"></div>
        <h2 class="cozy-title coral cozy-stroke-lg">Game Over</h2>
        <p class="reason"></p>
        <div class="stats"></div>
        <div class="phase-summary"></div>
        <p class="tagline">Humanity is counting on you — try again!</p>
        <button class="btn primary restart">PLAY AGAIN</button></div>`,
    );
    this.muteBtns = [
      this.title.querySelector<HTMLButtonElement>('.title-mute')!,
      this.pause.querySelector<HTMLButtonElement>('.title-mute')!,
    ];
    this.setMuted(sfx.muted);
    for (const btn of this.muteBtns) {
      btn.addEventListener('click', () => {
        sfx.unlock();
        const m = sfx.toggleMute();
        this.setMuted(m);
        this.h?.onMuteChanged?.(m);
      });
    }
    this.playBtn = this.title.querySelector<HTMLButtonElement>('.play')!;
    this.load = this.title.querySelector<HTMLDivElement>('.load')!;
    this.loadFill = this.load.querySelector<HTMLElement>('.load-bar i')!;
    this.loadText = this.load.querySelector<HTMLElement>('.load-text')!;
    this.playBtn.addEventListener('click', () => {
      if (!this.playBtn.disabled) this.h?.onPlay();
    });
    this.pause.querySelector('.resume')!.addEventListener('click', () => this.h?.onResume());
    for (const o of [this.pause, this.victory, this.gameover]) {
      o.querySelector('.restart')!.addEventListener('click', () => this.h?.onRestart());
    }
  }

  bind(h: MenuHandlers): void {
    this.h = h;
  }

  setMuted(muted: boolean): void {
    const icon = muted ? ICONS.soundOff : ICONS.soundOn;
    for (const btn of this.muteBtns) btn.innerHTML = icon;
  }

  /**
   * Title-screen loading progress for the .glb models (0..1): fills the bar + "Loading 3D Farm... 75%" and keeps
   * PLAY disabled. At 1 it reads "Preparing the farm..." while the scene is built; `null` hides it and enables PLAY.
   */
  setLoading(progress: number | null): void {
    const loading = progress !== null;
    // Session 15: clearly locked while loading — disabled, greyed out, no pointer events, reads "LOADING..."
    this.playBtn.disabled = loading;
    this.playBtn.classList.toggle('loading', loading);
    this.playBtn.setAttribute('aria-disabled', String(loading));
    this.playBtn.textContent = loading ? 'LOADING...' : 'PLAY';
    this.load.classList.toggle('done', !loading);
    if (!loading) return;
    const pct = Math.max(0, Math.min(100, Math.floor(progress * 100)));
    this.loadFill.style.width = `${pct}%`;
    this.loadText.textContent = pct >= 100 ? 'Preparing the farm...' : `Loading 3D Farm... ${pct}%`;
    this.load.setAttribute('aria-valuenow', String(pct));
  }

  /** Re-append overlays so they stack above UI created after them (e.g. the HUD). */
  bringToFront(): void {
    for (const o of [this.title, this.pause, this.victory, this.gameover]) this.parent.appendChild(o);
  }

  private overlay(parent: HTMLElement, cls: string, html: string): HTMLDivElement {
    const d = document.createElement('div');
    d.className = `overlay ${cls}`;
    d.innerHTML = html;
    parent.appendChild(d);
    return d;
  }

  hideAll(): void {
    for (const o of [this.title, this.pause, this.victory, this.gameover]) o.classList.remove('show');
  }

  showTitle(): void {
    this.hideAll();
    this.title.classList.add('show');
  }

  showPause(v: boolean): void {
    this.pause.classList.toggle('show', v);
  }

  showVictory(s: RunSummary): void {
    this.hideAll();
    this.victory.querySelector('.stats')!.innerHTML = statsHtml(s);
    this.victory.querySelector('.phase-summary')!.innerHTML = summaryHtml(s, true);
    this.victory.classList.add('show');
  }

  showGameOver(reason: string, s: RunSummary): void {
    this.hideAll();
    this.gameover.querySelector('.reason')!.textContent = reason;
    this.gameover.querySelector('.medal')!.innerHTML = ICONS[FORM_ICON[s.stage]];
    this.gameover.querySelector('.stats')!.innerHTML = statsHtml(s);
    this.gameover.querySelector('.phase-summary')!.innerHTML = summaryHtml(s, false);
    this.gameover.classList.add('show');
  }
}

export interface RunSummary {
  score: number;
  time: number;
  stage: 1 | 2 | 3;
  cabbages: number;
  cured: number;
  chickens: number;
  salts: number;
  weapons: number;
}

function fmt(t: number): string {
  const s = Math.floor(t);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

const FORM_ICON = { 1: 'caterpillar', 2: 'butterfly', 3: 'human' } as const;

/** Clean 3-column typographic stat strip (zero nested boxes). */
function statsHtml(s: RunSummary): string {
  return `<div class="stat"><span class="stat-k">Score</span><b class="stat-v">${s.score.toLocaleString('en-US')}</b></div>
    <i class="stat-div" aria-hidden="true"></i>
    <div class="stat"><span class="stat-k">Time</span><b class="stat-v">${fmt(s.time)}</b></div>
    <i class="stat-div" aria-hidden="true"></i>
    <div class="stat"><span class="stat-k">Phase</span><b class="stat-v">${s.stage}<small>/3</small></b></div>`;
}

/** Open 3-phase summary row (✔ done · ✖ failed here · locked). */
function summaryHtml(s: RunSummary, won: boolean): string {
  const item = (n: number, name: string, detail: string) => {
    const cls = n < s.stage || won ? 'done' : n === s.stage ? 'current' : 'locked';
    const mark = cls === 'done' ? '✔' : cls === 'current' ? '✖' : '○';
    return `<li class="${cls}"><span class="mark">${mark}</span><b>${name}</b>${detail ? `<em>${detail}</em>` : ''}</li>`;
  };
  return `<ul>
    ${item(1, 'Caterpillar', `${s.cabbages} cabbages`)}
    ${item(2, 'Butterfly', s.stage >= 2 ? `${s.cured}/${s.chickens} cured · ${s.weapons} ${s.weapons === 1 ? 'bat' : 'bats'} · ${s.salts} salt` : '')}
    ${item(3, 'Human', won ? 'AI defeated' : s.stage === 3 ? 'AI still standing' : '')}
  </ul>`;
}
