/** Keyboard + mouse input with per-frame "pressed this frame" tracking. */
export class Input {
  private down = new Set<string>();
  private pressed = new Map<string, number>();
  private clicks = 0;

  constructor(canvas: HTMLElement) {
    window.addEventListener('keydown', (e) => {
      if (e.code === 'Space' || e.code.startsWith('Arrow')) e.preventDefault();
      if (!e.repeat) this.pressed.set(e.code, (this.pressed.get(e.code) ?? 0) + 1);
      this.down.add(e.code);
    });
    window.addEventListener('keyup', (e) => this.down.delete(e.code));
    window.addEventListener('blur', () => this.down.clear());
    canvas.addEventListener('pointerdown', (e) => {
      if (e.button === 0) this.clicks++;
    });
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  isDown(code: string): boolean {
    return this.down.has(code);
  }

  wasPressed(code: string): boolean {
    return this.pressed.has(code);
  }

  /** Number of distinct presses this frame (so fast mashing isn't lost at low FPS). */
  pressCount(code: string): number {
    return this.pressed.get(code) ?? 0;
  }

  /** Left clicks since last frame. */
  consumeClicks(): number {
    const c = this.clicks;
    this.clicks = 0;
    return c;
  }

  /** Call at the end of every frame. */
  endFrame(): void {
    this.pressed.clear();
    this.clicks = 0;
  }
}
