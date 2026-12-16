import * as THREE from 'three';

/** HTML labels pinned to 3D positions (alert "!", chomp prompt). */
export class WorldLabel {
  readonly el: HTMLDivElement;
  private readonly v = new THREE.Vector3();

  constructor(parent: HTMLElement, className: string, html: string) {
    this.el = document.createElement('div');
    this.el.className = `world-label ${className}`;
    this.el.innerHTML = html;
    this.el.style.display = 'none';
    parent.appendChild(this.el);
  }

  setHtml(html: string): void {
    if (this.el.innerHTML !== html) this.el.innerHTML = html;
  }

  /** Show at a world position (hidden when behind the camera). */
  show(pos: THREE.Vector3, camera: THREE.Camera, w: number, h: number): void {
    this.v.copy(pos).project(camera);
    if (this.v.z > 1) {
      this.hide();
      return;
    }
    const x = (this.v.x * 0.5 + 0.5) * w;
    const y = (-this.v.y * 0.5 + 0.5) * h;
    this.el.style.display = 'block';
    this.el.style.transform = `translate(-50%, -100%) translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`;
  }

  hide(): void {
    if (this.el.style.display !== 'none') this.el.style.display = 'none';
  }
}
