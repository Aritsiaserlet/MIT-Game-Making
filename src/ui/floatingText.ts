import * as THREE from 'three';

interface Popup {
  el: HTMLDivElement;
  pos: THREE.Vector3;
  life: number;
  maxLife: number;
  rise: number;
}

/** Pooled HTML popups that float up from a world position and fade (damage numbers, gacha results). */
export class FloatingText {
  private readonly active: Popup[] = [];
  private readonly pool: HTMLDivElement[] = [];
  private readonly v = new THREE.Vector3();

  constructor(private readonly parent: HTMLElement) {}

  spawn(at: THREE.Vector3, html: string, cls = '', life = 1.2, rise = 1.4): void {
    const el = this.pool.pop() ?? document.createElement('div');
    el.className = `float-text ${cls}`;
    el.innerHTML = html;
    el.style.opacity = '1';
    if (!el.parentElement) this.parent.appendChild(el);
    el.style.display = 'block';
    this.active.push({ el, pos: at.clone(), life, maxLife: life, rise });
  }

  update(dt: number, camera: THREE.Camera): void {
    const w = window.innerWidth;
    const h = window.innerHeight;
    for (let i = this.active.length - 1; i >= 0; i--) {
      const p = this.active[i];
      p.life -= dt;
      if (p.life <= 0) {
        p.el.style.display = 'none';
        this.pool.push(p.el);
        this.active.splice(i, 1);
        continue;
      }
      const t = 1 - p.life / p.maxLife;
      this.v.copy(p.pos);
      this.v.y += p.rise * (1 - (1 - t) * (1 - t));
      this.v.project(camera);
      if (this.v.z > 1) {
        p.el.style.opacity = '0';
        continue;
      }
      const x = (this.v.x * 0.5 + 0.5) * w;
      const y = (-this.v.y * 0.5 + 0.5) * h;
      const pop = t < 0.15 ? 0.6 + (t / 0.15) * 0.6 : 1.2 - Math.min(0.2, (t - 0.15) * 0.6);
      p.el.style.opacity = String(t > 0.7 ? 1 - (t - 0.7) / 0.3 : 1);
      p.el.style.transform = `translate(-50%, -50%) translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) scale(${pop.toFixed(2)})`;
    }
  }

  clear(): void {
    for (const p of this.active) {
      p.el.style.display = 'none';
      this.pool.push(p.el);
    }
    this.active.length = 0;
  }
}
