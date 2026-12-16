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
menus.setLoading('Loading 3D models...');
void preloadModels((p) => menus.setLoading(`Loading 3D models... ${Math.round(p * 100)}%`)).then(() => {
  const game = new Game(appEl, uiEl, menus);
  menus.setLoading(null);
  // Dev-only handle for console debugging / automated smoke tests (stripped from production builds).
  if (import.meta.env.DEV) (window as unknown as { __game: Game }).__game = game;
});
