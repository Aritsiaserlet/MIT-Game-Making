import { ICONS } from './icons';

export const TAGLINE = 'Surviving to fly free is saving your own world.';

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

  constructor(parent: HTMLElement, h: MenuHandlers) {
    this.title = this.overlay(
      parent,
      'title-screen',
      `
      <div class="card">
        <div class="logo">${ICONS.caterpillar}</div>
        <h1>Save My World</h1>
        <p class="tagline">${TAGLINE}</p>
        <p class="story">You are a tiny caterpillar on a big farm. Eat cabbages to grow into a butterfly —
        but every cabbage you eat is one less place to hide.</p>
        <ul class="controls">
          <li><kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd> Crawl &amp; turn</li>
          <li><kbd>Left-Click</kbd> rapidly to chomp a nearby cabbage</li>
          <li>Hide <b>behind</b> cabbages to block the chicken’s and farmer’s view</li>
          <li>Grabbed by the chicken? Mash <kbd>Space</kbd>!</li>
          <li>Dodge the farmer’s pesticide mist after his <b>!</b> warning</li>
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
        <div class="logo">${ICONS.butterfly}</div>
        <h2>You Flew Free!</h2>
        <p class="tagline">${TAGLINE}</p>
        <div class="stats"></div>
        <button class="btn primary restart">Play Again</button></div>`,
    );
    this.gameover = this.overlay(
      parent,
      'gameover-screen',
      `<div class="card small">
        <h2>Game Over</h2>
        <p class="reason"></p>
        <div class="stats"></div>
        <p class="tagline">Every caterpillar deserves another try.</p>
        <button class="btn primary restart">Play Again</button></div>`,
    );
    this.title.querySelector('.play')!.addEventListener('click', h.onPlay);
    this.pause.querySelector('.resume')!.addEventListener('click', h.onResume);
    for (const o of [this.pause, this.victory, this.gameover]) {
      o.querySelector('.restart')!.addEventListener('click', h.onRestart);
    }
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

  showVictory(score: number, time: number, cabbages: number): void {
    this.hideAll();
    this.victory.querySelector('.stats')!.innerHTML = statsHtml(score, time, cabbages);
    this.victory.classList.add('show');
  }

  showGameOver(reason: string, score: number, time: number, cabbages: number): void {
    this.hideAll();
    this.gameover.querySelector('.reason')!.textContent = reason;
    this.gameover.querySelector('.stats')!.innerHTML = statsHtml(score, time, cabbages);
    this.gameover.classList.add('show');
  }
}

function fmt(t: number): string {
  const s = Math.floor(t);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

function statsHtml(score: number, time: number, cabbages: number): string {
  return `<div><span>Score</span><b>${score}</b></div>
    <div><span>Time</span><b>${fmt(time)}</b></div>
    <div><span>Cabbages eaten</span><b>${cabbages}</b></div>`;
}
