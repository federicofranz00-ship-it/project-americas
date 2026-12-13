import { h, render } from 'preact';
import { Game } from './game/Game';
import { App } from './ui/App';

const game = new Game();
await game.init(document.getElementById('game')!);
render(h(App, null), document.getElementById('ui')!);
document.getElementById('loading')?.remove();

// Handy for debugging from the browser console.
(window as unknown as { game: Game }).game = game;
// Dev server only: overhaulShots('<phase>') saves the city overhaul test-spot pictures (src/dev/shots.ts).
if (import.meta.env.DEV) (await import('./dev/shots')).installShots(game);
