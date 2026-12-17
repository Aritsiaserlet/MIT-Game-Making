import { ICONS } from './icons';

const $ = <T extends HTMLElement>(root: HTMLElement, sel: string): T => {
  const el = root.querySelector<T>(sel);
  if (!el) throw new Error(`HUD element missing: ${sel}`);
  return el;
};

export type FormIcon = 'caterpillar' | 'butterfly' | 'human';

/** In-game heads-up display (DOM overlay). */
export class Hud {
  readonly root: HTMLDivElement;
  private readonly score: HTMLElement;
  private readonly timer: HTMLElement;
  private readonly phaseLabel: HTMLElement;
  private readonly goal: HTMLElement;
  private readonly formIcon: HTMLElement;
  private readonly progRow: HTMLElement;
  private readonly progLabel: HTMLElement;
  private readonly progValue: HTMLElement;
  private readonly progFill: HTMLElement;
  private readonly weapon: HTMLElement;
  private readonly dodge: HTMLElement;
  private readonly dodgeFill: HTMLElement;
  private lastDodge = -2;
  private readonly hearts: HTMLElement;
  private readonly hidden: HTMLElement;
  private readonly spotted: HTMLElement;
  private readonly qte: HTMLElement;
  private readonly qteFill: HTMLElement;
  private readonly qteTime: HTMLElement;
  private readonly pauseBtn: HTMLButtonElement;
  private readonly muteBtn: HTMLButtonElement;
  private readonly damage: HTMLElement;
  private readonly spottedVig: HTMLElement;
  private readonly spottedFlash: HTMLElement;
  private readonly spottedPop: HTMLElement;
  private spottedPhase = 0;
  private readonly danger: HTMLElement;
  private readonly flash: HTMLElement;
  private readonly toast: HTMLElement;
  private readonly banner: HTMLElement;
  private readonly gacha: HTMLElement;
  private readonly boss: HTMLElement;
  private readonly bossFill: HTMLElement;
  private readonly bossLag: HTMLElement;
  private readonly hint: HTMLElement;
  private readonly eat: HTMLElement;
  private readonly eatTitle: HTMLElement;
  private readonly bites: HTMLElement;
  private readonly biteCount: HTMLElement;
  private readonly bannerMedal: HTMLElement;
  private lastBites = '';
  private toastTimer = 0;
  private bannerTimer = 0;
  private gachaTimer = 0;
  private lastScore = -1;
  private lastTime = '';
  private lastHearts = '';
  private lastWeapon = -1;
  private bossLagFrac = 1;
  private dangerPhase = 0;

  constructor(parent: HTMLElement, onPause: () => void, onMute: () => void) {
    this.root = document.createElement('div');
    this.root.className = 'hud hidden';
    this.root.innerHTML = `
      <div class="danger-vignette"></div>
      <div class="spotted-vignette"></div>
      <div class="spotted-flash"></div>
      <div class="damage-vignette"></div>
      <div class="spotted-pop cozy-stroke-lg">SPOTTED!</div>
      <div class="flash-overlay"></div>
      <div class="hud-tl score-pill">
        <span class="icon">${ICONS.leaf}</span><span class="score">0</span>
      </div>
      <div class="hud-tc">
        <div class="phase-label">Phase 1: Caterpillar</div>
        <div class="timer cozy-stroke-md">0:00</div>
        <div class="goal cozy-stroke-sm"></div>
        <div class="boss-bar">
          <div class="boss-name cozy-stroke-sm">AI FARMER — PROTOCOL: EXTINCTION</div>
          <div class="boss-track"><div class="boss-lag"></div><div class="boss-fill"></div></div>
        </div>
      </div>
      <div class="hud-tr">
        <button class="btn-round pause" title="Pause (P / Esc)" aria-label="Pause">${ICONS.pause}</button>
        <button class="btn-round mute" title="Mute (M)" aria-label="Mute">${ICONS.soundOn}</button>
      </div>
      <div class="hud-bl">
        <span class="avatar cat-icon">${ICONS.caterpillar}</span>
        <div class="bars">
          <div class="prog-row">
            <div class="prog-label cozy-stroke-sm">Evolution</div>
            <div class="bar-line">
              <div class="bar evo"><div class="fill"></div></div>
              <span class="prog-value cozy-stroke-sm">0%</span>
            </div>
          </div>
          <div class="status-row">
            <span class="hearts"></span>
            <div class="weapon-row"></div>
            <div class="dodge-chip" title="Flutter Dodge (Space)"><span class="dodge-fill"></span><kbd>SPACE</kbd><span class="dodge-label">Dodge</span></div>
          </div>
        </div>
      </div>
      <div class="badge hidden-badge"><span class="icon">${ICONS.leaf}</span>HIDDEN</div>
      <div class="badge spotted-badge"><span class="icon">${ICONS.alert}</span>SPOTTED!</div>
      <div class="eat-prompt">
        <div class="eat-row1">
          <span class="eat-mouse">${ICONS.mouseClick}</span>
          <span class="eat-title cozy-stroke-md">Click to Chomp!</span>
        </div>
        <div class="eat-row2"><span class="bites"></span><span class="bite-count cozy-stroke-sm"></span></div>
        <div class="eat-row3 cozy-stroke-sm"><kbd>WASD</kbd> to flee</div>
      </div>
      <div class="qte">
        <span class="qte-medal">${ICONS.chickenAlert}</span>
        <div class="qte-main">
          <div class="qte-title cozy-stroke-md">MASH <kbd>SPACE</kbd> TO ESCAPE!</div>
          <div class="bar qte-bar"><div class="fill"></div></div>
          <div class="qte-time"><div class="fill"></div></div>
        </div>
      </div>
      <div class="banner">
        <div class="banner-medal"></div>
        <div class="banner-title cozy-stroke-lg"></div>
        <div class="banner-sub"></div>
      </div>
      <div class="gacha"></div>
      <div class="toast cozy-stroke-md"></div>
      <div class="hint cozy-stroke-sm"></div>
    `;
    parent.appendChild(this.root);
    this.score = $(this.root, '.score');
    this.timer = $(this.root, '.timer');
    this.phaseLabel = $(this.root, '.phase-label');
    this.goal = $(this.root, '.goal');
    this.formIcon = $(this.root, '.cat-icon');
    this.progRow = $(this.root, '.prog-row');
    this.progLabel = $(this.root, '.prog-label');
    this.progValue = $(this.root, '.prog-value');
    this.progFill = $(this.root, '.evo .fill');
    this.weapon = $(this.root, '.weapon-row');
    this.dodge = $(this.root, '.dodge-chip');
    this.dodgeFill = $(this.root, '.dodge-fill');
    this.hearts = $(this.root, '.hearts');
    this.hidden = $(this.root, '.hidden-badge');
    this.spotted = $(this.root, '.spotted-badge');
    this.qte = $(this.root, '.qte');
    this.qteFill = $(this.root, '.qte-bar .fill');
    this.qteTime = $(this.root, '.qte-time .fill');
    this.pauseBtn = $(this.root, '.pause');
    this.muteBtn = $(this.root, '.mute');
    this.damage = $(this.root, '.damage-vignette');
    this.spottedVig = $(this.root, '.spotted-vignette');
    this.spottedFlash = $(this.root, '.spotted-flash');
    this.spottedPop = $(this.root, '.spotted-pop');
    this.danger = $(this.root, '.danger-vignette');
    this.flash = $(this.root, '.flash-overlay');
    this.toast = $(this.root, '.toast');
    this.banner = $(this.root, '.banner');
    this.gacha = $(this.root, '.gacha');
    this.boss = $(this.root, '.boss-bar');
    this.bossFill = $(this.root, '.boss-fill');
    this.bossLag = $(this.root, '.boss-lag');
    this.hint = $(this.root, '.hint');
    this.eat = $(this.root, '.eat-prompt');
    this.eatTitle = $(this.root, '.eat-title');
    this.bites = $(this.root, '.bites');
    this.biteCount = $(this.root, '.bite-count');
    this.bannerMedal = $(this.root, '.banner-medal');
    this.pauseBtn.addEventListener('click', onPause);
    this.muteBtn.addEventListener('click', onMute);
  }

  setVisible(v: boolean): void {
    this.root.classList.toggle('hidden', !v);
  }

  /** Phase name, form icon, objective and controls hint. */
  setStage(label: string, icon: FormIcon, objective: string, hint: string, stage = 1): void {
    this.root.classList.remove('stage-1', 'stage-2', 'stage-3');
    this.root.classList.add(`stage-${stage}`);
    this.phaseLabel.textContent = label;
    this.formIcon.innerHTML = ICONS[icon];
    this.goal.textContent = objective;
    this.hint.innerHTML = formatHintHtml(hint);
  }

  setObjective(text: string): void {
    if (this.goal.textContent !== text) this.goal.textContent = text;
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

  /** Elapsed run time (counts up). */
  setTimer(seconds: number): void {
    const s = Math.max(0, Math.floor(seconds));
    const txt = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
    if (txt !== this.lastTime) {
      this.lastTime = txt;
      this.timer.textContent = txt;
    }
  }

  /** Main progress bar (Evolution % or Chickens Cured X / N). Pass null to hide. */
  setProgress(label: string | null, value = '', frac = 0): void {
    this.progRow.style.display = label === null ? 'none' : '';
    if (label === null) return;
    if (this.progLabel.textContent !== label) this.progLabel.textContent = label;
    if (this.progValue.textContent !== value) this.progValue.textContent = value;
    this.progFill.style.width = `${Math.min(100, Math.max(0, frac * 100))}%`;
  }

  /** Weapon charges (Phase 2). Pass -1 to hide. */
  setWeapon(charges: number): void {
    if (charges === this.lastWeapon) return;
    const gained = charges > this.lastWeapon && this.lastWeapon >= 0;
    this.lastWeapon = charges;
    if (charges < 0) {
      this.weapon.style.display = 'none';
      return;
    }
    this.weapon.style.display = '';
    this.weapon.innerHTML =
      charges > 0
        ? `<span class="bat-icon">${ICONS.bat}</span><b>×${charges}</b>`
        : `<span class="bat-icon empty">${ICONS.bat}</span><span class="sub">No bat — eat cabbages</span>`;
    this.weapon.classList.toggle('armed', charges > 0);
    if (gained) {
      this.weapon.classList.remove('pop');
      void this.weapon.offsetWidth;
      this.weapon.classList.add('pop');
    }
  }

  /** Phase 2 Flutter Dodge readiness 0..1 (1 = ready). Pass -1 to hide. */
  setDodge(ready: number): void {
    const q = ready < 0 ? -1 : Math.round(Math.min(1, ready) * 40) / 40;
    if (q === this.lastDodge) return;
    const becameReady = q >= 1 && this.lastDodge >= 0 && this.lastDodge < 1;
    this.lastDodge = q;
    if (q < 0) {
      this.dodge.style.display = 'none';
      return;
    }
    this.dodge.style.display = '';
    this.dodgeFill.style.width = `${q * 100}%`;
    this.dodge.classList.toggle('ready', q >= 1);
    if (becameReady) {
      this.dodge.classList.remove('pop');
      void this.dodge.offsetWidth;
      this.dodge.classList.add('pop');
    }
  }

  setHearts(n: number, max: number): void {
    const key = `${n}/${max}`;
    if (key === this.lastHearts) return;
    const prev = this.lastHearts ? Number(this.lastHearts.split('/')[0]) : n;
    this.lastHearts = key;
    this.hearts.innerHTML = Array.from({ length: max }, (_, i) => {
      const cls = i < n ? '' : i < prev ? 'empty lost' : 'empty';
      return `<span class="heart ${cls}">${ICONS.heart}</span>`;
    }).join('');
  }

  setStealth(hidden: boolean, spotted: boolean): void {
    this.hidden.classList.toggle('show', hidden && !spotted);
    this.spotted.classList.toggle('show', spotted);
  }

  /** Close-up eating prompt (bottom-centre): click hint, bite dots, flee hint. */
  setEatingPrompt(visible: boolean, bitesDone = 0, bitesTotal = 8): void {
    this.eat.classList.toggle('show', visible);
    this.root.classList.toggle('eating', visible);
    if (!visible) {
      this.lastBites = '';
      return;
    }
    const key = `${bitesDone}/${bitesTotal}`;
    if (key === this.lastBites) return;
    const prev = this.lastBites ? Number(this.lastBites.split('/')[0]) : bitesDone;
    this.lastBites = key;
    this.bites.innerHTML = Array.from({ length: bitesTotal }, (_, i) => `<i class="${i < bitesDone ? 'on' : ''}"></i>`).join('');
    this.biteCount.textContent = key;
    if (bitesDone > prev) {
      this.eatTitle.classList.remove('chomp');
      void this.eatTitle.offsetWidth;
      this.eatTitle.classList.add('chomp');
    }
  }

  setQte(visible: boolean, fill = 0, timeFrac = 1): void {
    this.qte.classList.toggle('show', visible);
    this.root.classList.toggle('qte-on', visible);
    if (!visible) return;
    this.qteFill.style.width = `${Math.min(100, fill * 100)}%`;
    this.qteTime.style.width = `${Math.max(0, timeFrac * 100)}%`;
    this.qte.classList.toggle('urgent', timeFrac < 0.35);
  }

  qtePulse(): void {
    this.qte.classList.remove('pulse');
    void this.qte.offsetWidth;
    this.qte.classList.add('pulse');
  }

  /** Boss HP bar (Phase 3). */
  setBoss(visible: boolean, hpFrac = 1, vulnerable = false): void {
    this.boss.classList.toggle('show', visible);
    if (!visible) {
      this.bossLagFrac = 1;
      return;
    }
    this.bossFill.style.width = `${Math.max(0, hpFrac * 100)}%`;
    this.boss.classList.toggle('vulnerable', vulnerable);
    // trailing "damage taken" bar
    if (hpFrac > this.bossLagFrac) this.bossLagFrac = hpFrac;
    this.bossLagFrac += (hpFrac - this.bossLagFrac) * 0.04;
    this.bossLag.style.width = `${Math.max(0, this.bossLagFrac * 100)}%`;
  }

  bossHitShake(): void {
    this.boss.classList.remove('hit');
    void this.boss.offsetWidth;
    this.boss.classList.add('hit');
  }

  /** Red pulsing screen-edge warning; level 0..1 (pulse speeds up with level). */
  setDanger(level: number, dt: number): void {
    if (level <= 0.001) {
      this.danger.style.opacity = '0';
      return;
    }
    this.dangerPhase += dt * (3 + level * 11);
    const pulse = 0.55 + 0.45 * Math.sin(this.dangerPhase);
    this.danger.style.opacity = (Math.min(1, level) * pulse).toFixed(3);
  }

  setPaused(paused: boolean): void {
    this.pauseBtn.innerHTML = paused ? ICONS.play : ICONS.pause;
    this.root.classList.toggle('paused', paused);
    this.root.parentElement?.classList.toggle('is-paused', paused);
  }

  setMuted(muted: boolean): void {
    this.muteBtn.innerHTML = muted ? ICONS.soundOff : ICONS.soundOn;
  }

  /** Red damage flash: 'heavy' = lost a heart / grabbed, 'light' = a peck while held. */
  flashDamage(strength: 'heavy' | 'light' = 'heavy'): void {
    this.damage.classList.remove('on', 'light');
    void this.damage.offsetWidth;
    this.damage.classList.add('on');
    if (strength === 'light') this.damage.classList.add('light');
  }

  /** Enemy just noticed you: red edge flash + a quick "SPOTTED!" pop in the upper middle. */
  spottedAlert(): void {
    for (const el of [this.spottedFlash, this.spottedPop]) {
      el.classList.remove('on');
      void el.offsetWidth;
      el.classList.add('on');
    }
  }

  /** Soft red edge that lingers while you're being hunted (0..1, slow pulse) and fades as you slip away. */
  setSpottedLevel(level: number, dt: number): void {
    if (level <= 0.002) {
      this.spottedVig.style.opacity = '0';
      return;
    }
    this.spottedPhase += dt * 4.2;
    const pulse = 0.75 + 0.25 * Math.sin(this.spottedPhase);
    this.spottedVig.style.opacity = (Math.min(1, level) * pulse).toFixed(3);
  }

  /** Full-screen colour flash (transformations). */
  flashScreen(color: string): void {
    this.flash.style.background = color;
    this.flash.classList.remove('on');
    void this.flash.offsetWidth;
    this.flash.classList.add('on');
  }

  showToast(text: string, seconds = 1.6): void {
    this.toast.textContent = text;
    this.toast.classList.add('show');
    this.toastTimer = seconds;
  }

  /** Upper-centre celebration: golden medallion (optional), storybook title and a slim sub pill. */
  showBanner(title: string, sub: string, seconds = 3.5, icon?: FormIcon | 'trophy'): void {
    this.bannerMedal.innerHTML = icon ? ICONS[icon] : '';
    this.bannerMedal.style.display = icon ? '' : 'none';
    $(this.banner, '.banner-title').textContent = title;
    const subEl = $(this.banner, '.banner-sub');
    subEl.textContent = sub;
    subEl.style.display = sub ? '' : 'none';
    this.banner.classList.add('show');
    this.root.classList.add('banner-on');
    this.bannerTimer = seconds;
  }

  /** Centre-screen gacha popup (frameless; caller supplies icon/title/pill HTML). `cls` = rolling | salt | weapon. */
  showGacha(html: string, cls: string, seconds = 1.4): void {
    this.banner.classList.remove('show');
    this.root.classList.remove('banner-on');
    this.bannerTimer = 0;
    this.gacha.className = `gacha show ${cls}`;
    this.gacha.innerHTML = html;
    this.gachaTimer = seconds;
  }

  update(dt: number): void {
    if (this.toastTimer > 0) {
      this.toastTimer -= dt;
      if (this.toastTimer <= 0) this.toast.classList.remove('show');
    }
    if (this.bannerTimer > 0) {
      this.bannerTimer -= dt;
      if (this.bannerTimer <= 0) {
        this.banner.classList.remove('show');
        this.root.classList.remove('banner-on');
      }
    }
    if (this.gachaTimer > 0) {
      this.gachaTimer -= dt;
      if (this.gachaTimer <= 0) this.gacha.classList.remove('show');
    }
  }

  reset(): void {
    this.lastScore = -1;
    this.lastHearts = '';
    this.lastWeapon = -2;
    this.lastDodge = -2;
    this.setQte(false);
    this.setEatingPrompt(false);
    this.setStealth(false, false);
    this.setBoss(false);
    this.setWeapon(-1);
    this.setDodge(-1);
    this.danger.style.opacity = '0';
    for (const el of [this.toast, this.banner, this.gacha]) el.classList.remove('show');
    this.root.classList.remove('banner-on', 'paused', 'qte-on');
    this.root.parentElement?.classList.remove('is-paused');
    this.toastTimer = this.bannerTimer = this.gachaTimer = 0;
    this.damage.classList.remove('on', 'light');
    this.flash.classList.remove('on');
    this.spottedVig.style.opacity = '0';
    this.spottedFlash.classList.remove('on');
    this.spottedPop.classList.remove('on');
  }
}

/** Formats a "WASD Move · Click Eat · Space Escape" hint string with crisp inline <kbd> chips. */
function formatHintHtml(hint: string): string {
  return hint
    .split(' · ')
    .map((part) => {
      const m = part.match(/^(WASD|W\/S|A\/D|Click|Left-Click|Space)\s+(.+)$/);
      return m ? `<span class="hint-item"><kbd>${m[1]}</kbd> ${m[2]}</span>` : `<span class="hint-item">${part}</span>`;
    })
    .join('<span class="hint-sep">·</span>');
}
