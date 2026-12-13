// Lantern Labyrinth — maze generation, level table, BFS solver.
// Pure logic, no DOM: also loadable from Node for winnability checks.
(function (root) {
  'use strict';

  // Deterministic RNG so a level attempt can be reproduced / tested.
  function mulberry32(seed) {
    let a = seed >>> 0;
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // 12 hand-tuned levels: size grows, lantern shrinks, sentries multiply.
  // cols/rows are maze cells. par = seconds for the time star.
  const LEVELS = [
    { name: 'First Light',      cols: 11, rows: 9,  keys: 1, gems: 6,  sentries: 0, lantern: 4.6, braid: 0.10, par: 45 },
    { name: 'Dusty Corridors',  cols: 13, rows: 9,  keys: 1, gems: 8,  sentries: 1, lantern: 4.3, braid: 0.10, par: 55 },
    { name: 'The Cistern',      cols: 13, rows: 11, keys: 1, gems: 9,  sentries: 1, lantern: 4.0, braid: 0.12, par: 65 },
    { name: 'Two Locks',        cols: 15, rows: 11, keys: 2, gems: 10, sentries: 2, lantern: 3.9, braid: 0.12, par: 80 },
    { name: 'Moth Garden',      cols: 17, rows: 11, keys: 2, gems: 11, sentries: 2, lantern: 3.7, braid: 0.14, par: 90 },
    { name: 'The Undercroft',   cols: 17, rows: 13, keys: 2, gems: 12, sentries: 3, lantern: 3.5, braid: 0.14, par: 105 },
    { name: 'Sentry Row',       cols: 19, rows: 13, keys: 2, gems: 13, sentries: 3, lantern: 3.4, braid: 0.15, par: 115 },
    { name: 'Oil Running Low',  cols: 21, rows: 13, keys: 3, gems: 14, sentries: 3, lantern: 3.2, braid: 0.15, par: 130 },
    { name: 'The Long Dark',    cols: 21, rows: 15, keys: 3, gems: 15, sentries: 4, lantern: 3.0, braid: 0.16, par: 150 },
    { name: 'Whispering Walls', cols: 23, rows: 15, keys: 3, gems: 16, sentries: 4, lantern: 2.9, braid: 0.16, par: 165 },
    { name: 'Heart of Stone',   cols: 25, rows: 17, keys: 3, gems: 18, sentries: 5, lantern: 2.8, braid: 0.17, par: 190 },
    { name: 'The Last Lantern', cols: 27, rows: 17, keys: 4, gems: 20, sentries: 5, lantern: 2.7, braid: 0.18, par: 220 },
  ];

  const DIRS = [
    { dx: 0, dy: -1, wall: 'n', opp: 's' },
    { dx: 1, dy: 0, wall: 'e', opp: 'w' },
    { dx: 0, dy: 1, wall: 's', opp: 'n' },
    { dx: -1, dy: 0, wall: 'w', opp: 'e' },
  ];

  // Recursive-backtracker perfect maze, then "braiding": knock out a
  // fraction of remaining interior walls to create loops (escape routes
  // from sentries, fewer frustrating dead ends).
  function generate(cols, rows, braid, rng) {
    const cells = [];
    for (let y = 0; y < rows; y++) {
      for (let x = 0; x < cols; x++) {
        cells.push({ x, y, n: true, e: true, s: true, w: true, seen: false });
      }
    }
    const at = (x, y) => (x < 0 || y < 0 || x >= cols || y >= rows) ? null : cells[y * cols + x];
    const stack = [at(0, 0)];
    stack[0].seen = true;
    while (stack.length) {
      const cur = stack[stack.length - 1];
      const options = [];
      for (const d of DIRS) {
        const nb = at(cur.x + d.dx, cur.y + d.dy);
        if (nb && !nb.seen) options.push([d, nb]);
      }
      if (!options.length) { stack.pop(); continue; }
      const [d, nb] = options[Math.floor(rng() * options.length)];
      cur[d.wall] = false;
      nb[d.opp] = false;
      nb.seen = true;
      stack.push(nb);
    }
    // Braiding.
    for (const c of cells) {
      for (const d of [DIRS[1], DIRS[2]]) { // e, s only: each wall once
        const nb = at(c.x + d.dx, c.y + d.dy);
        if (nb && c[d.wall] && rng() < braid) {
          c[d.wall] = false;
          nb[d.opp] = false;
        }
      }
    }
    return { cols, rows, cells, at };
  }

  // BFS distances + parent map from a cell. Returns {dist, prev} keyed idx.
  function bfs(maze, sx, sy) {
    const { cols, rows, at } = maze;
    const dist = new Array(cols * rows).fill(-1);
    const prev = new Array(cols * rows).fill(-1);
    const queue = [sy * cols + sx];
    dist[sy * cols + sx] = 0;
    for (let head = 0; head < queue.length; head++) {
      const idx = queue[head];
      const cx = idx % cols, cy = Math.floor(idx / cols);
      const cell = at(cx, cy);
      for (const d of DIRS) {
        if (cell[d.wall]) continue;
        const nx = cx + d.dx, ny = cy + d.dy;
        if (nx < 0 || ny < 0 || nx >= cols || ny >= rows) continue;
        const nidx = ny * cols + nx;
        if (dist[nidx] !== -1) continue;
        dist[nidx] = dist[idx] + 1;
        prev[nidx] = idx;
        queue.push(nidx);
      }
    }
    return { dist, prev };
  }

  function pathTo(maze, bfsResult, tx, ty) {
    const { cols } = maze;
    let idx = ty * cols + tx;
    if (bfsResult.dist[idx] < 0) return null;
    const path = [];
    while (idx !== -1) {
      path.push({ x: idx % cols, y: Math.floor(idx / cols) });
      idx = bfsResult.prev[idx];
    }
    return path.reverse();
  }

  // Build a full level: maze + start/exit/keys/gems/sentry spawns.
  // Exit = farthest cell from start. Keys sit in far dead-end-ish cells
  // spread apart; gems scatter; sentries spawn far from the start.
  // Everything is placed on BFS-reachable cells, so levels are winnable
  // by construction (and re-verified by the solver in tests).
  function buildLevel(levelIndex, seed) {
    const cfg = LEVELS[levelIndex];
    const rng = mulberry32(seed);
    const maze = generate(cfg.cols, cfg.rows, cfg.braid, rng);
    const start = { x: 0, y: cfg.rows - 1 };
    const fromStart = bfs(maze, start.x, start.y);

    let exit = start, best = -1;
    for (let y = 0; y < cfg.rows; y++) {
      for (let x = 0; x < cfg.cols; x++) {
        const d = fromStart.dist[y * cfg.cols + x];
        if (d > best) { best = d; exit = { x, y }; }
      }
    }

    const taken = new Set([start.y * cfg.cols + start.x, exit.y * cfg.cols + exit.x]);
    const deadEnds = [], farCells = [], allCells = [];
    for (const c of maze.cells) {
      const idx = c.y * cfg.cols + c.x;
      if (taken.has(idx) || fromStart.dist[idx] < 0) continue;
      allCells.push(c);
      const walls = (c.n ? 1 : 0) + (c.e ? 1 : 0) + (c.s ? 1 : 0) + (c.w ? 1 : 0);
      if (walls === 3) deadEnds.push(c);
      if (fromStart.dist[idx] >= best * 0.45) farCells.push(c);
    }
    const shuffle = (arr) => {
      for (let i = arr.length - 1; i > 0; i--) {
        const j = Math.floor(rng() * (i + 1));
        [arr[i], arr[j]] = [arr[j], arr[i]];
      }
      return arr;
    };

    // Keys: prefer far dead ends, keep them spread from each other.
    const keyPool = shuffle(deadEnds.filter(c => fromStart.dist[c.y * cfg.cols + c.x] >= best * 0.35))
      .concat(shuffle(farCells.slice()));
    const keys = [];
    for (const c of keyPool) {
      if (keys.length >= cfg.keys) break;
      const idx = c.y * cfg.cols + c.x;
      if (taken.has(idx)) continue;
      if (keys.some(k => Math.abs(k.x - c.x) + Math.abs(k.y - c.y) < 5)) continue;
      keys.push({ x: c.x, y: c.y, taken: false });
      taken.add(idx);
    }
    for (const c of shuffle(allCells.slice())) { // fallback, never expected
      if (keys.length >= cfg.keys) break;
      const idx = c.y * cfg.cols + c.x;
      if (taken.has(idx)) continue;
      keys.push({ x: c.x, y: c.y, taken: false });
      taken.add(idx);
    }

    const gems = [];
    for (const c of shuffle(allCells.slice())) {
      if (gems.length >= cfg.gems) break;
      const idx = c.y * cfg.cols + c.x;
      if (taken.has(idx)) continue;
      gems.push({ x: c.x, y: c.y, taken: false, hue: Math.floor(rng() * 4) });
      taken.add(idx);
    }

    // Sentry spawns: far from start, spread out.
    const sentryPool = shuffle(farCells.slice())
      .sort((a, b) => fromStart.dist[b.y * cfg.cols + b.x] - fromStart.dist[a.y * cfg.cols + a.x]);
    const sentries = [];
    for (const c of sentryPool) {
      if (sentries.length >= cfg.sentries) break;
      if (sentries.some(s => Math.abs(s.x - c.x) + Math.abs(s.y - c.y) < 6)) continue;
      sentries.push({ x: c.x, y: c.y });
    }

    return { cfg, maze, start, exit, keys, gems, sentries, solutionLength: best, seed };
  }

  // Solver: start -> every key (greedy order) -> exit, all reachable.
  function verifyWinnable(level) {
    const { maze, start, exit, keys } = level;
    let cur = start;
    const remaining = keys.slice();
    let total = 0;
    while (remaining.length) {
      const b = bfs(maze, cur.x, cur.y);
      let nearest = null, nd = Infinity;
      for (const k of remaining) {
        const d = b.dist[k.y * maze.cols + k.x];
        if (d < 0) return { ok: false, reason: 'key unreachable' };
        if (d < nd) { nd = d; nearest = k; }
      }
      total += nd;
      cur = nearest;
      remaining.splice(remaining.indexOf(nearest), 1);
    }
    const b = bfs(maze, cur.x, cur.y);
    const dExit = b.dist[exit.y * maze.cols + exit.x];
    if (dExit < 0) return { ok: false, reason: 'exit unreachable' };
    total += dExit;
    for (const g of level.gems) {
      const bg = bfs(maze, start.x, start.y);
      if (bg.dist[g.y * maze.cols + g.x] < 0) return { ok: false, reason: 'gem unreachable' };
      break; // connectivity is all-or-nothing in a maze; one check + keys suffice
    }
    return { ok: true, routeLength: total };
  }

  const api = { LEVELS, DIRS, mulberry32, generate, bfs, pathTo, buildLevel, verifyWinnable };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.LLMaze = api;
})(typeof window !== 'undefined' ? window : globalThis);
