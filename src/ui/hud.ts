import { ICONS } from './icons';

const $ = <T extends HTMLElement>(root: HTMLElement, sel: string): T => {
  const el = root.querySelector<T>(sel);
  if (!el) throw new Error(`HUD element missing: ${sel}`);
  return el;
};

/** In-game heads-up display (DOM overlay). */
export class Hud {
  readonly root: HTMLDivElement;
  private readonly score: HTMLElement;
  private readonly timer: HTMLElement;
  private readonly evoFill: HTMLElement;
  private readonly evoPct: HTMLElement;
  private readonly hpFill: HTMLElement;
  private readonly hearts: HTMLElement;
  private readonly hidden: HTMLElement;
  private readonly spotted: HTMLElement;
  private readonly qte: HTMLElement;
  private readonly qteFill: HTMLElement;
  private readonly qteTime: HTMLElement;
  private readonly pauseBtn: HTMLButtonElement;
  private readonly muteBtn: HTMLButtonElement;
  private readonly damage: HTMLElement;
  private readonly toast: HTMLElement;
  private toastTimer = 0;
  private lastScore = -1;
  private lastTime = '';

  constructor(parent: HTMLElement, onPause: () => void, onMute: () => void) {
    this.root = document.createElement('div');
    this.root.className = 'hud hidden';
    this.root.innerHTML = `
      <div class="damage-vignette"></div>
      <div class="hud-tl panel">
        <span class="icon">${ICONS.leaf}</span><span class="score">0</span>
      </div>
      <div class="hud-tc">
        <div class="timer panel">2:30</div>
        <div class="goal">Eat cabbages to evolve — hide behind them to stay safe!</div>
      </div>
      <div class="hud-tr">
        <button class="btn-icon pause" title="Pause (P / Esc)">${ICONS.pause}</button>
        <button class="btn-icon mute" title="Mute (M)">${ICONS.soundOn}</button>
      </div>
      <div class="hud-bl panel">
        <span class="cat-icon">${ICONS.caterpillar}</span>
        <div class="bars">
          <div class="bar-label">Evolution <span class="evo-pct">0%</span></div>
          <div class="bar evo"><div class="fill"></div></div>
          <div class="bar-label hp-label"><span class="hearts"></span></div>
          <div class="bar hp"><div class="fill"></div></div>
        </div>
      </div>
      <div class="badge hidden-badge"><span class="icon">${ICONS.leaf}</span>Hidden</div>
      <div class="badge spotted-badge">Spotted!</div>
      <div class="qte">
        <div class="qte-title">MASH <kbd>SPACE</kbd> TO ESCAPE!</div>
        <div class="bar qte-bar"><div class="fill"></div></div>
        <div class="qte-time"><div class="fill"></div></div>
      </div>
      <div class="toast"></div>
      <div class="hint">WASD move · Left-Click chomp · Hide behind cabbages</div>
    `;
    parent.appendChild(this.root);
    this.score = $(this.root, '.score');
    this.timer = $(this.root, '.timer');
    this.evoFill = $(this.root, '.evo .fill');
    this.evoPct = $(this.root, '.evo-pct');
    this.hpFill = $(this.root, '.hp .fill');
    this.hearts = $(this.root, '.hearts');
    this.hidden = $(this.root, '.hidden-badge');
    this.spotted = $(this.root, '.spotted-badge');
    this.qte = $(this.root, '.qte');
    this.qteFill = $(this.root, '.qte-bar .fill');
    this.qteTime = $(this.root, '.qte-time .fill');
    this.pauseBtn = $(this.root, '.pause');
    this.muteBtn = $(this.root, '.mute');
    this.damage = $(this.root, '.damage-vignette');
    this.toast = $(this.root, '.toast');
    this.pauseBtn.addEventListener('click', onPause);
    this.muteBtn.addEventListener('click', onMute);
  }

  setVisible(v: boolean): void {
    this.root.classList.toggle('hidden', !v);
  }

  setScore(n: number): void {
    if (n === this.lastScore) return;
    if (this.lastScore >= 0 && n > this.lastScore) {
      this.score.classList.remove('pop');
      void this.score.offsetWidth;
      this.score.classList.add('pop');
    }
    this.lastScore = n;
    this.score.textContent = String(n);
  }

  setTimer(seconds: number): void {
    const s = Math.max(0, Math.ceil(seconds));
    const txt = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
    if (txt !== this.lastTime) {
      this.lastTime = txt;
      this.timer.textContent = txt;
    }
    this.timer.classList.toggle('urgent', s <= 20);
  }

  setEvolution(frac: number): void {
    const p = Math.min(100, Math.floor(frac * 100));
    this.evoFill.style.width = `${Math.min(100, frac * 100)}%`;
    this.evoPct.textContent = `${p}%`;
  }

  setHp(hp: number, max: number): void {
    const f = Math.max(0, hp / max);
    this.hpFill.style.width = `${f * 100}%`;
    this.hpFill.classList.toggle('low', f < 0.35);
    const hearts = Math.ceil(f * 5);
    const html = Array.from({ length: 5 }, (_, i) => `<span class="heart ${i < hearts ? '' : 'empty'}">${ICONS.heart}</span>`).join('');
    if (this.hearts.dataset.n !== String(hearts)) {
      this.hearts.dataset.n = String(hearts);
      this.hearts.innerHTML = html;
    }
  }

  setStealth(hidden: boolean, spotted: boolean): void {
    this.hidden.classList.toggle('show', hidden && !spotted);
    this.spotted.classList.toggle('show', spotted);
  }

  setQte(visible: boolean, fill = 0, timeFrac = 1): void {
    this.qte.classList.toggle('show', visible);
    if (!visible) return;
    this.qteFill.style.width = `${Math.min(100, fill * 100)}%`;
    this.qteTime.style.width = `${Math.max(0, timeFrac * 100)}%`;
  }

  qtePulse(): void {
    this.qte.classList.remove('pulse');
    void this.qte.offsetWidth;
    this.qte.classList.add('pulse');
  }

  setPaused(paused: boolean): void {
    this.pauseBtn.innerHTML = paused ? ICONS.play : ICONS.pause;
  }

  setMuted(muted: boolean): void {
    this.muteBtn.innerHTML = muted ? ICONS.soundOff : ICONS.soundOn;
  }

  flashDamage(): void {
    this.damage.classList.remove('on');
    void this.damage.offsetWidth;
    this.damage.classList.add('on');
  }

  showToast(text: string, seconds = 1.6): void {
    this.toast.textContent = text;
    this.toast.classList.add('show');
    this.toastTimer = seconds;
  }

  update(dt: number): void {
    if (this.toastTimer > 0) {
      this.toastTimer -= dt;
      if (this.toastTimer <= 0) this.toast.classList.remove('show');
    }
  }

  reset(): void {
    this.lastScore = -1;
    this.setQte(false);
    this.setStealth(false, false);
    this.toast.classList.remove('show');
    this.toastTimer = 0;
    this.damage.classList.remove('on');
  }
}
