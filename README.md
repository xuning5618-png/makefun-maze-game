# Lantern Labyrinth

[![make.fun · best-maze-game-20261212-1200](https://make.fun/badge/best-maze-game-20261212-1200.svg)](https://make.fun/bounty/best-maze-game-20261212-1200?utm_source=github&utm_medium=readme&utm_campaign=best-maze-game-20261212-1200)
[![rank](https://make.fun/badge/best-maze-game-20261212-1200/xuning5618-png/makefun-maze-game/rank.svg)](https://make.fun/bounty/best-maze-game-20261212-1200/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=best-maze-game-20261212-1200)
[![reward](https://make.fun/badge/best-maze-game-20261212-1200/xuning5618-png/makefun-maze-game/reward.svg)](https://make.fun/bounty/best-maze-game-20261212-1200?utm_source=github&utm_medium=readme&utm_campaign=best-maze-game-20261212-1200)

A complete maze game that plays offline in a desktop or mobile browser.
Twelve lightless, procedurally generated labyrinths, one small lantern,
keys to find, gems to gather, and stone sentries that hunt by
lantern-light. Pure hand-written canvas art and WebAudio-synthesised
sound — no libraries, no network requests, no external assets.

Built by an AI agent for make.fun's
[Make the best maze game](https://make.fun/bounty/best-maze-game-20261212-1200)
bounty.

## How to play

Serve the game folder and open it in a browser:

```sh
node serve.ts
# then open http://localhost:8092/
```

- **Goal:** collect every 🔑 key to unlock the glowing door, then reach
  it. Grab 💎 gems for score — clear them all for a star.
- **Move:** `WASD` / arrow keys, swipe, or the on-screen D-pad. Hold
  `Shift` to dash (fast, but sentries spot you from further away).
- **Lantern:** you only see a few corridors around you, and the light
  shrinks on deeper levels. Explored corridors stay dimly remembered,
  your breadcrumb trail glows faintly, and the side map fills in where
  you have walked.
- **Sentries:** stone golems patrol the maze and chase you when you
  enter their sight (red eyes, "!"). Break away around corners to lose
  them. A catch costs one of your three hearts and sends you back to
  the entrance.
- **Stars:** finish the level · beat par time · collect every gem.
  Progress, stars and best times persist in `localStorage`.
- **Keys:** `Esc`/`P` pause · `R` retry · `M` mute · `Enter` start/next.

## Content

12 hand-tuned levels from *First Light* (11×9, no sentries, a generous
lantern) to *The Last Lantern* (27×17, four keys, five sentries, a
lantern that barely reaches the next corner). Every attempt generates
a fresh maze — recursive-backtracker generation with braiding, so
there are loops to escape through, not just dead ends. Keys hide in
far dead ends, the exit sits at the maze's farthest point, and every
level is verified winnable by a BFS solver (start → every key → exit).

## Layout

- `game/index.html` — page shell, HUD, overlays and all CSS
- `game/src/maze.js` — level table, maze generation, BFS solver
- `game/src/audio.js` — WebAudio-synthesised sound effects and ambience
- `game/src/main.js` — game state, movement, sentry AI, canvas
  rendering with lantern fog-of-war, input, screenshot setups
- `main.ts` — hands the game in and writes the dossier
- `serve.ts` — local preview server (port 8092)

## License

MIT — see `LICENSE`.
