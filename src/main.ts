import './ui/styles.css';
import { Game } from './game/loop';

const app = document.getElementById('app');
const ui = document.getElementById('ui');
if (!app || !ui) throw new Error('Missing #app or #ui root element');

const game = new Game(app, ui);
// Dev-only handle for console debugging / automated smoke tests (stripped from production builds).
if (import.meta.env.DEV) (window as unknown as { __game: Game }).__game = game;
