import './ui/styles.css';
import { preloadModels } from './assets/glbModels';
import { Game } from './game/loop';
import { Menus } from './ui/menus';

const app = document.getElementById('app');
const ui = document.getElementById('ui');
if (!app || !ui) throw new Error('Missing #app or #ui root element');
const appEl = app;
const uiEl = ui;

// Show the title right away; Play stays disabled until the .glb characters are ready
// (models that fail to load fall back to the procedural versions, so this always resolves).
const menus = new Menus(uiEl);
menus.showTitle();
menus.setLoading(0);
let shown = 0;
void preloadModels((p) => {
  // never let the bar step backwards (per-file progress events can arrive out of order)
  shown = Math.max(shown, Math.min(0.99, p));
  menus.setLoading(shown);
})
  .then(async () => {
    menus.setLoading(1); // "Preparing the farm..." while the scene + shaders are built
    // give the browser one frame to paint 100% before the (blocking) scene construction
    await new Promise<void>((r) => requestAnimationFrame(() => setTimeout(r, 0)));
  })
  .then(() => {
    const game = new Game(appEl, uiEl, menus);
    menus.setLoading(null);
    // Dev-only handle for console debugging / automated smoke tests (stripped from production builds).
    if (import.meta.env.DEV) (window as unknown as { __game: Game }).__game = game;
  });
