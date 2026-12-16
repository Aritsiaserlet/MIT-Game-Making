import { ICONS } from './icons';

export const TAGLINE = 'Survive. Evolve. Save the world.';

export interface MenuHandlers {
  onPlay: () => void;
  onResume: () => void;
  onRestart: () => void;
}

/** Title, pause, victory and game-over overlays. */
export class Menus {
  private readonly title: HTMLDivElement;
  private readonly pause: HTMLDivElement;
  private readonly victory: HTMLDivElement;
  private readonly gameover: HTMLDivElement;
  private readonly parent: HTMLElement;
  private readonly playBtn: HTMLButtonElement;
  /** Bound later by the Game (menus exist before the game so the title can show while models load). */
  private h: MenuHandlers | null = null;

  constructor(parent: HTMLElement, h?: MenuHandlers) {
    this.parent = parent;
    this.h = h ?? null;
    this.title = this.overlay(
      parent,
      'title-screen',
      `
      <div class="card">
        <div class="logo">${ICONS.caterpillar}</div>
        <h1>Save My World</h1>
        <p class="tagline">${TAGLINE}</p>
        <p class="story">A rogue <b>AI Farmer</b> turned you — a scientist — into a caterpillar and mind-controlled the chickens.
        Eat to evolve into a butterfly, cure the chickens, then become human again and punch the AI out!</p>
        <ol class="phases">
          <li><b>Caterpillar</b> — sneak &amp; eat cabbages</li>
          <li><b>Butterfly</b> — find weapons, hit each chicken 3× to cure it (one peck = K.O.!)</li>
          <li><b>Human</b> — fistfight the AI Farmer</li>
        </ol>
        <ul class="controls">
          <li><kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd> Move · <kbd>Left-Click</kbd> Eat / Cure / Punch</li>
          <li>Grabbed by a chicken? Mash <kbd>Space</kbd>!</li>
          <li>Hide <b>behind</b> cabbages · dodge anything glowing <b style="color:#d0301f">red</b></li>
        </ul>
        <button class="btn primary play">Play</button>
      </div>`,
    );
    this.pause = this.overlay(
      parent,
      'pause-screen',
      `<div class="card small"><h2>Paused</h2><p class="tagline">${TAGLINE}</p>
        <button class="btn primary resume">Resume</button>
        <button class="btn restart">Restart</button></div>`,
    );
    this.victory = this.overlay(
      parent,
      'victory-screen',
      `<div class="card small">
        <div class="logo">${ICONS.human}</div>
        <h2>WORLD SAVED!</h2>
        <p class="tagline">The AI Farmer is offline. The chickens are free. Humanity lives on.</p>
        <div class="stats"></div>
        <div class="phase-summary"></div>
        <button class="btn primary restart">Play Again</button></div>`,
    );
    this.gameover = this.overlay(
      parent,
      'gameover-screen',
      `<div class="card small">
        <h2>Game Over</h2>
        <p class="reason"></p>
        <div class="stats"></div>
        <div class="phase-summary"></div>
        <p class="tagline">Humanity is counting on you — try again!</p>
        <button class="btn primary restart">Play Again</button></div>`,
    );
    this.playBtn = this.title.querySelector<HTMLButtonElement>('.play')!;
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

  /** Show a loading message on (and disable) the Play button; `null` restores "Play". */
  setLoading(text: string | null): void {
    this.playBtn.disabled = text !== null;
    this.playBtn.textContent = text ?? 'Play';
    this.playBtn.classList.toggle('loading', text !== null);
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

function statsHtml(s: RunSummary): string {
  return `<div><span>Score</span><b>${s.score}</b></div>
    <div><span>Time</span><b>${fmt(s.time)}</b></div>
    <div><span>Phase reached</span><b>${s.stage} / 3</b></div>`;
}

function summaryHtml(s: RunSummary, won: boolean): string {
  const row = (n: number, name: string, detail: string) => {
    const cls = n < s.stage || won ? 'done' : n === s.stage ? 'current' : 'locked';
    const mark = cls === 'done' ? '✔' : cls === 'current' ? '✖' : '·';
    return `<li class="${cls}"><span>${mark}</span><b>Phase ${n}: ${name}</b><em>${detail}</em></li>`;
  };
  return `<ul>
    ${row(1, 'Caterpillar', `${s.cabbages} cabbages eaten`)}
    ${row(2, 'Butterfly', s.stage >= 2 ? `${s.cured}/${s.chickens} chickens cured · ${s.weapons} weapons · ${s.salts} salt` : '—')}
    ${row(3, 'Human', won ? 'AI Farmer defeated!' : s.stage === 3 ? 'AI Farmer still standing' : '—')}
  </ul>`;
}
