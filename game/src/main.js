// Lantern Labyrinth — game state, movement, sentry AI, rendering, input.
// Zero dependencies, zero network, zero external assets: everything is
// drawn on canvas and every sound is synthesised (see audio.js).
(function () {
  'use strict';
  const { LEVELS, buildLevel, bfs, pathTo } = window.LLMaze;
  const { SFX } = window.LLAudio;
  const $ = (id) => document.getElementById(id);
  const canvas = $('game'), ctx = canvas.getContext('2d');
  const mini = $('minimap'), mctx = mini.getContext('2d');
  const fog = document.createElement('canvas'), fctx = fog.getContext('2d');

  // ---------------- progress (localStorage) ----------------
  const SAVE_KEY = 'lantern-labyrinth-v1';
  let save = { unlocked: 1, stars: {}, best: {}, totalScore: 0, muted: false };
  try {
    const raw = localStorage.getItem(SAVE_KEY);
    if (raw) save = Object.assign(save, JSON.parse(raw));
  } catch (e) { /* private mode: play without saving */ }
  function persist() {
    try { localStorage.setItem(SAVE_KEY, JSON.stringify(save)); } catch (e) { /* ignore */ }
  }
  window.LLAudio.setMuted(save.muted);

  // ---------------- state ----------------
  const G = {
    screen: 'title',        // title | playing | paused | complete | over | victory
    levelIndex: 0,
    level: null,            // buildLevel() result
    player: { x: 0.5, y: 0.5, face: 1, moving: false, dashing: false, invuln: 0, stepAcc: 0 },
    sentries: [],
    keysGot: 0, gemsGot: 0, score: 0, hearts: 3, time: 0,
    explored: new Set(), trail: [], particles: [], floaters: [],
    cell: 40, shake: 0, lockedToastAt: -9, alarmAt: -9, attract: null,
    input: { x: 0, y: 0 }, keysDown: new Set(), dpadDir: null, swipeDir: null,
  };
  window.__game = G;

  const fmtTime = (s) => {
    s = Math.max(0, Math.floor(s));
    return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
  };
  let toastTimer = null;
  function toast(msg, ms) {
    const el = $('toast');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), ms || 2400);
  }

  // ---------------- level setup ----------------
  function startLevel(index, seed) {
    G.levelIndex = index;
    G.level = buildLevel(index, seed != null ? seed : (Date.now() % 2147483647));
    const L = G.level;
    G.player.x = L.start.x + 0.5;
    G.player.y = L.start.y + 0.5;
    G.player.invuln = 0;
    G.sentries = L.sentries.map((s, i) => ({
      x: s.x + 0.5, y: s.y + 0.5, home: { x: s.x, y: s.y },
      path: null, pathIdx: 0, repath: i * 0.13, alert: false, wobble: Math.random() * 6.28,
    }));
    G.keysGot = 0; G.gemsGot = 0; G.score = 0; G.hearts = 3; G.time = 0;
    G.explored = new Set(); G.trail = []; G.particles = []; G.floaters = [];
    G.shake = 0; G.lockedToastAt = -9;
    markExplored();
    fitCanvas();
    updateHUD(true);
    $('level-name').textContent = 'Level ' + (index + 1) + ' — ' + L.cfg.name;
    $('stat-par').textContent = fmtTime(L.cfg.par);
  }

  function fitCanvas() {
    if (!G.level) return;
    const stage = $('stage').getBoundingClientRect();
    const { cols, rows } = G.level.maze;
    const cell = Math.max(18, Math.floor(Math.min((stage.width - 28) / cols, (stage.height - 28) / rows)));
    G.cell = cell;
    canvas.width = cols * cell;
    canvas.height = rows * cell;
    fog.width = canvas.width;
    fog.height = canvas.height;
  }
  window.addEventListener('resize', fitCanvas);

  function markExplored() {
    const px = Math.floor(G.player.x), py = Math.floor(G.player.y);
    const { cols, rows } = G.level.maze;
    for (let dy = -2; dy <= 2; dy++) {
      for (let dx = -2; dx <= 2; dx++) {
        const x = px + dx, y = py + dy;
        if (x < 0 || y < 0 || x >= cols || y >= rows) continue;
        if (dx * dx + dy * dy <= 5) G.explored.add(y * cols + x);
      }
    }
  }

  // ---------------- collision ----------------
  // Walls are unit segments on cell borders. Push the player circle out
  // of every wall segment of the 3x3 cells around them.
  function collide(p, radius) {
    const maze = G.level.maze;
    const cx = Math.floor(p.x), cy = Math.floor(p.y);
    for (let y = cy - 1; y <= cy + 1; y++) {
      for (let x = cx - 1; x <= cx + 1; x++) {
        const c = maze.at(x, y);
        if (!c) continue;
        const segs = [];
        if (c.n) segs.push([x, y, x + 1, y]);
        if (c.s) segs.push([x, y + 1, x + 1, y + 1]);
        if (c.w) segs.push([x, y, x, y + 1]);
        if (c.e) segs.push([x + 1, y, x + 1, y + 1]);
        for (const [x1, y1, x2, y2] of segs) {
          const vx = x2 - x1, vy = y2 - y1;
          const t = Math.max(0, Math.min(1, ((p.x - x1) * vx + (p.y - y1) * vy) / (vx * vx + vy * vy)));
          const qx = x1 + vx * t, qy = y1 + vy * t;
          let dx = p.x - qx, dy = p.y - qy;
          const d2 = dx * dx + dy * dy;
          const min = radius + 0.055; // wall half-thickness
          if (d2 < min * min) {
            const d = Math.sqrt(d2) || 0.0001;
            if (d < 0.0001) { dx = 0; dy = -1; }
            p.x = qx + (dx / d) * min;
            p.y = qy + (dy / d) * min;
          }
        }
      }
    }
    p.x = Math.max(radius, Math.min(maze.cols - radius, p.x));
    p.y = Math.max(radius, Math.min(maze.rows - radius, p.y));
  }

  // ---------------- sentries ----------------
  function sentryThink(s, dt) {
    const L = G.level, maze = L.maze;
    s.repath -= dt;
    const pcx = Math.floor(G.player.x), pcy = Math.floor(G.player.y);
    const scx = Math.floor(s.x), scy = Math.floor(s.y);
    if (s.repath <= 0) {
      s.repath = 0.45;
      const fromSentry = bfs(maze, scx, scy);
      const distToPlayer = fromSentry.dist[pcy * maze.cols + pcx];
      const sight = G.player.dashing ? 7 : 5;
      const wasAlert = s.alert;
      s.alert = distToPlayer >= 0 && distToPlayer <= sight && G.player.invuln <= 0;
      if (s.alert && !wasAlert && G.time - G.alarmAt > 2.5) {
        G.alarmAt = G.time;
        SFX.alarm();
        toast('🗿 A sentry has your scent — break away!', 1600);
      }
      let target = null;
      if (s.alert) {
        target = { x: pcx, y: pcy };
      } else if (!s.path || s.pathIdx >= s.path.length) {
        // Patrol: wander to a random reachable cell a few steps away.
        for (let tries = 0; tries < 12 && !target; tries++) {
          const x = Math.floor(Math.random() * maze.cols);
          const y = Math.floor(Math.random() * maze.rows);
          const d = fromSentry.dist[y * maze.cols + x];
          if (d >= 4 && d <= 14) target = { x, y };
        }
        if (!target) target = s.home;
      }
      if (target) {
        const path = pathTo(maze, fromSentry, target.x, target.y);
        if (path && path.length > 1) { s.path = path; s.pathIdx = 1; }
      }
    }
    if (!s.path || s.pathIdx >= s.path.length) return;
    const node = s.path[s.pathIdx];
    const tx = node.x + 0.5, ty = node.y + 0.5;
    const dx = tx - s.x, dy = ty - s.y;
    const d = Math.hypot(dx, dy);
    const speed = (s.alert ? 3.35 : 1.95) + G.levelIndex * 0.055;
    if (d < 0.06) { s.pathIdx++; return; }
    const step = Math.min(d, speed * dt);
    s.x += (dx / d) * step;
    s.y += (dy / d) * step;
    s.wobble += dt * (s.alert ? 11 : 6);
  }

  // ---------------- update ----------------
  function readInput() {
    let x = 0, y = 0;
    const k = G.keysDown;
    if (k.has('a') || k.has('arrowleft')) x -= 1;
    if (k.has('d') || k.has('arrowright')) x += 1;
    if (k.has('w') || k.has('arrowup')) y -= 1;
    if (k.has('s') || k.has('arrowdown')) y += 1;
    if (x === 0 && y === 0) {
      const dir = G.dpadDir || G.swipeDir;
      if (dir === 'left') x = -1;
      if (dir === 'right') x = 1;
      if (dir === 'up') y = -1;
      if (dir === 'down') y = 1;
    }
    const len = Math.hypot(x, y);
    G.input.x = len ? x / len : 0;
    G.input.y = len ? y / len : 0;
    G.player.dashing = k.has('shift');
  }

  function burst(x, y, color, n, speed) {
    for (let i = 0; i < (n || 14); i++) {
      const a = Math.random() * Math.PI * 2;
      const v = (speed || 1.6) * (0.35 + Math.random());
      G.particles.push({
        x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 0.5,
        life: 0.55 + Math.random() * 0.45, t: 0, color, r: 0.035 + Math.random() * 0.05,
      });
    }
  }
  function floater(x, y, text, color) {
    G.floaters.push({ x, y, text, color: color || '#f5c451', t: 0 });
  }

  function update(dt) {
    const L = G.level, p = G.player;
    G.time += dt;
    if (p.invuln > 0) p.invuln -= dt;
    if (G.shake > 0) G.shake = Math.max(0, G.shake - dt * 2.2);

    readInput();
    const speed = p.dashing ? 6.3 : 4.05;
    p.moving = (G.input.x !== 0 || G.input.y !== 0);
    if (p.moving) {
      if (G.input.x !== 0) p.face = G.input.x > 0 ? 1 : -1;
      p.x += G.input.x * speed * dt;
      p.y += G.input.y * speed * dt;
      collide(p, 0.29);
      p.stepAcc += speed * dt;
      if (p.stepAcc > 0.55) { p.stepAcc = 0; SFX.step(); }
      const last = G.trail[G.trail.length - 1];
      if (!last || Math.hypot(p.x - last.x, p.y - last.y) > 0.22) {
        G.trail.push({ x: p.x, y: p.y });
        if (G.trail.length > 260) G.trail.shift();
      }
      markExplored();
    }

    for (const s of G.sentries) sentryThink(s, dt);

    // Pickups.
    for (const key of L.keys) {
      if (!key.taken && Math.hypot(p.x - key.x - 0.5, p.y - key.y - 0.5) < 0.52) {
        key.taken = true;
        G.keysGot++;
        G.score += 250;
        SFX.key();
        burst(key.x + 0.5, key.y + 0.5, '#f5c451', 20, 2);
        floater(key.x + 0.5, key.y + 0.2, '+250 🔑');
        if (G.keysGot >= L.cfg.keys) {
          SFX.unlock();
          toast('🔓 The door is unlocked — follow the glow!', 3000);
        } else {
          toast('🔑 Key ' + G.keysGot + ' of ' + L.cfg.keys + ' — keep searching', 2400);
        }
        updateHUD(true);
      }
    }
    for (const gem of L.gems) {
      if (!gem.taken && Math.hypot(p.x - gem.x - 0.5, p.y - gem.y - 0.5) < 0.5) {
        gem.taken = true;
        G.gemsGot++;
        G.score += 100;
        SFX.gem(G.gemsGot);
        burst(gem.x + 0.5, gem.y + 0.5, GEM_COLORS[gem.hue], 12, 1.5);
        floater(gem.x + 0.5, gem.y + 0.2, '+100', GEM_COLORS[gem.hue]);
        if (G.gemsGot >= L.cfg.gems) toast('💎 Every gem found — gem star secured!', 2600);
        updateHUD(true);
      }
    }

    // Exit.
    const ex = L.exit.x + 0.5, ey = L.exit.y + 0.5;
    if (Math.hypot(p.x - ex, p.y - ey) < 0.48) {
      if (G.keysGot >= L.cfg.keys) { finishLevel(); return; }
      if (G.time - G.lockedToastAt > 3) {
        G.lockedToastAt = G.time;
        SFX.locked();
        toast('🔒 Locked — ' + (L.cfg.keys - G.keysGot) + ' more key(s) needed', 2200);
      }
    }

    // Sentry catch.
    if (p.invuln <= 0) {
      for (const s of G.sentries) {
        if (Math.hypot(p.x - s.x, p.y - s.y) < 0.46) {
          G.hearts--;
          G.shake = 1;
          SFX.hurt();
          burst(p.x, p.y, '#ff6b5e', 24, 2.4);
          updateHUD(true);
          if (G.hearts <= 0) { gameOver(); return; }
          toast('🗿 Caught! Back to the entrance — ' + G.hearts + ' heart(s) left', 2600);
          p.x = L.start.x + 0.5;
          p.y = L.start.y + 0.5;
          p.invuln = 2.2;
          G.swipeDir = null;
          markExplored();
          break;
        }
      }
    }

    // Particles & floaters.
    for (const pt of G.particles) {
      pt.t += dt;
      pt.x += pt.vx * dt; pt.y += pt.vy * dt;
      pt.vy += 2.4 * dt;
    }
    G.particles = G.particles.filter(pt => pt.t < pt.life);
    for (const f of G.floaters) { f.t += dt; f.y -= dt * 0.55; }
    G.floaters = G.floaters.filter(f => f.t < 1.15);

    updateHUD(false);
  }

  const GEM_COLORS = ['#5ee0c8', '#7ec8ff', '#ff9ad5', '#c8ff7e'];

  // ---------------- rendering ----------------
  function render(now) {
    const L = G.level;
    if (!L) return;
    const { cols, rows } = L.maze;
    const cell = G.cell;
    const t = now / 1000;
    ctx.save();
    if (G.shake > 0) {
      ctx.translate((Math.random() - 0.5) * G.shake * 12, (Math.random() - 0.5) * G.shake * 12);
    }

    // Stone floor: chequered slabs with a warm centre pool of light.
    for (let y = 0; y < rows; y++) {
      for (let x = 0; x < cols; x++) {
        ctx.fillStyle = (x + y) % 2 ? '#2d2214' : '#342818';
        ctx.fillRect(x * cell, y * cell, cell, cell);
      }
    }
    // Entrance marker.
    ctx.fillStyle = 'rgba(94,224,200,0.16)';
    ctx.beginPath();
    ctx.arc((L.start.x + 0.5) * cell, (L.start.y + 0.5) * cell, cell * 0.34, 0, 6.29);
    ctx.fill();
    ctx.fillStyle = 'rgba(94,224,200,0.75)';
    ctx.font = Math.round(cell * 0.4) + 'px Georgia';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText('⌂', (L.start.x + 0.5) * cell, (L.start.y + 0.54) * cell);

    drawExit(t);
    for (const gem of L.gems) if (!gem.taken) drawGem(gem, t);
    for (const key of L.keys) if (!key.taken) drawKey(key, t);
    drawWalls();
    for (const s of G.sentries) drawSentry(s, t);
    drawPlayer(t);

    // Particles (under fog, so bursts outside the lantern stay hidden).
    for (const pt of G.particles) {
      ctx.globalAlpha = Math.max(0, 1 - pt.t / pt.life);
      ctx.fillStyle = pt.color;
      ctx.beginPath();
      ctx.arc(pt.x * cell, pt.y * cell, pt.r * cell, 0, 6.29);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
    ctx.restore();

    drawFog(t);

    // Breadcrumb trail + floaters ride above the fog, faintly.
    ctx.fillStyle = 'rgba(245,196,81,0.4)';
    for (let i = 0; i < G.trail.length; i++) {
      const a = 0.06 + 0.34 * (i / Math.max(1, G.trail.length));
      ctx.globalAlpha = a;
      ctx.beginPath();
      ctx.arc(G.trail[i].x * cell, G.trail[i].y * cell, Math.max(1.6, cell * 0.045), 0, 6.29);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
    ctx.font = 'bold ' + Math.max(13, Math.round(cell * 0.42)) + 'px Georgia';
    ctx.textAlign = 'center';
    for (const f of G.floaters) {
      ctx.globalAlpha = Math.max(0, 1 - f.t / 1.15);
      ctx.fillStyle = f.color;
      ctx.fillText(f.text, f.x * cell, f.y * cell);
    }
    ctx.globalAlpha = 1;

    drawMinimap();
  }

  function drawWalls() {
    const { cols, rows, cells } = G.level.maze;
    const cell = G.cell;
    const w = Math.max(4, cell * 0.14);
    ctx.lineCap = 'round';
    // Shadow pass, then stone pass, then a lit top edge.
    const passes = [
      { style: 'rgba(0,0,0,0.55)', width: w + 3, dy: 2.5 },
      { style: '#5d472a', width: w, dy: 0 },
      { style: '#8a6a40', width: Math.max(2, w * 0.45), dy: -w * 0.22 },
    ];
    for (const pass of passes) {
      ctx.strokeStyle = pass.style;
      ctx.lineWidth = pass.width;
      ctx.beginPath();
      for (const c of cells) {
        const x0 = c.x * cell, y0 = c.y * cell + pass.dy;
        if (c.n) { ctx.moveTo(x0, y0); ctx.lineTo(x0 + cell, y0); }
        if (c.w) { ctx.moveTo(x0, y0); ctx.lineTo(x0, y0 + cell); }
        if (c.x === cols - 1 && c.e) { ctx.moveTo(x0 + cell, y0); ctx.lineTo(x0 + cell, y0 + cell); }
        if (c.y === rows - 1 && c.s) { ctx.moveTo(x0, y0 + cell); ctx.lineTo(x0 + cell, y0 + cell); }
      }
      ctx.stroke();
    }
  }

  function drawExit(t) {
    const L = G.level, cell = G.cell;
    const x = (L.exit.x + 0.5) * cell, y = (L.exit.y + 0.5) * cell;
    const unlocked = G.keysGot >= L.cfg.keys;
    const pulse = 0.5 + 0.5 * Math.sin(t * 3);
    const glow = ctx.createRadialGradient(x, y, 2, x, y, cell * (unlocked ? 1.5 : 0.9));
    glow.addColorStop(0, unlocked ? 'rgba(255,214,110,' + (0.55 + pulse * 0.3) + ')' : 'rgba(120,110,90,0.28)');
    glow.addColorStop(1, 'rgba(255,214,110,0)');
    ctx.fillStyle = glow;
    ctx.fillRect(x - cell * 1.6, y - cell * 1.6, cell * 3.2, cell * 3.2);
    // Door slab.
    const dw = cell * 0.58, dh = cell * 0.78;
    ctx.fillStyle = unlocked ? '#7a5518' : '#3a3128';
    ctx.strokeStyle = unlocked ? '#f5c451' : '#6b5f4c';
    ctx.lineWidth = Math.max(2, cell * 0.05);
    ctx.beginPath();
    ctx.moveTo(x - dw / 2, y + dh / 2);
    ctx.lineTo(x - dw / 2, y - dh * 0.18);
    ctx.quadraticCurveTo(x, y - dh * 0.72, x + dw / 2, y - dh * 0.18);
    ctx.lineTo(x + dw / 2, y + dh / 2);
    ctx.closePath();
    ctx.fill(); ctx.stroke();
    ctx.font = Math.round(cell * 0.42) + 'px Georgia';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(unlocked ? '✨' : '🔒', x, y + cell * 0.04);
  }

  function drawKey(key, t) {
    const cell = G.cell;
    const x = (key.x + 0.5) * cell;
    const y = (key.y + 0.5) * cell + Math.sin(t * 2.6 + key.x) * cell * 0.07;
    const glow = ctx.createRadialGradient(x, y, 1, x, y, cell * 0.62);
    glow.addColorStop(0, 'rgba(245,196,81,0.5)');
    glow.addColorStop(1, 'rgba(245,196,81,0)');
    ctx.fillStyle = glow;
    ctx.fillRect(x - cell * 0.65, y - cell * 0.65, cell * 1.3, cell * 1.3);
    ctx.font = Math.round(cell * 0.62) + 'px Georgia';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText('🔑', x, y);
  }

  function drawGem(gem, t) {
    const cell = G.cell;
    const x = (gem.x + 0.5) * cell;
    const y = (gem.y + 0.5) * cell + Math.sin(t * 3 + gem.x * 1.7 + gem.y) * cell * 0.05;
    const r = cell * 0.21;
    const color = GEM_COLORS[gem.hue];
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(Math.sin(t * 2 + gem.x) * 0.25);
    ctx.fillStyle = color;
    ctx.strokeStyle = 'rgba(255,255,255,0.85)';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(0, -r * 1.25); ctx.lineTo(r, 0); ctx.lineTo(0, r * 1.25); ctx.lineTo(-r, 0);
    ctx.closePath(); ctx.fill(); ctx.stroke();
    ctx.fillStyle = 'rgba(255,255,255,0.75)';
    ctx.beginPath();
    ctx.moveTo(0, -r * 1.25); ctx.lineTo(r * 0.55, -r * 0.2); ctx.lineTo(-r * 0.55, -r * 0.2);
    ctx.closePath(); ctx.fill();
    ctx.restore();
    if (Math.sin(t * 4 + gem.x * 3 + gem.y * 5) > 0.86) {
      ctx.fillStyle = 'rgba(255,255,255,0.95)';
      ctx.font = Math.round(cell * 0.34) + 'px Georgia';
      ctx.fillText('✦', x + r, y - r);
    }
  }

  function drawSentry(s, t) {
    const cell = G.cell;
    const x = s.x * cell, y = s.y * cell + Math.abs(Math.sin(s.wobble)) * -cell * 0.045;
    const r = cell * 0.34;
    // Shadow + stone body.
    ctx.fillStyle = 'rgba(0,0,0,0.45)';
    ctx.beginPath(); ctx.ellipse(x, y + r * 0.95, r * 0.95, r * 0.32, 0, 0, 6.29); ctx.fill();
    const body = ctx.createRadialGradient(x - r * 0.35, y - r * 0.4, r * 0.2, x, y, r * 1.25);
    body.addColorStop(0, s.alert ? '#8a6a52' : '#77685a');
    body.addColorStop(1, '#3d332a');
    ctx.fillStyle = body;
    ctx.strokeStyle = '#241c14';
    ctx.lineWidth = Math.max(1.5, cell * 0.04);
    ctx.beginPath(); ctx.arc(x, y, r, 0, 6.29); ctx.fill(); ctx.stroke();
    // Horns.
    ctx.fillStyle = '#2e251b';
    for (const side of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(x + side * r * 0.55, y - r * 0.72);
      ctx.lineTo(x + side * r * 1.02, y - r * 1.28);
      ctx.lineTo(x + side * r * 0.95, y - r * 0.38);
      ctx.closePath(); ctx.fill();
    }
    // Eyes: amber on patrol, burning red when hunting.
    const eye = s.alert ? '#ff3b2e' : '#ffb84d';
    if (s.alert) {
      const g = ctx.createRadialGradient(x, y - r * 0.12, 1, x, y - r * 0.12, r * 1.15);
      g.addColorStop(0, 'rgba(255,59,46,0.4)'); g.addColorStop(1, 'rgba(255,59,46,0)');
      ctx.fillStyle = g;
      ctx.fillRect(x - r * 1.2, y - r * 1.3, r * 2.4, r * 2.4);
    }
    ctx.fillStyle = eye;
    for (const side of [-1, 1]) {
      ctx.beginPath();
      ctx.arc(x + side * r * 0.36, y - r * 0.14, r * (s.alert ? 0.17 : 0.13), 0, 6.29);
      ctx.fill();
    }
    // Jagged mouth.
    ctx.strokeStyle = '#1d1610';
    ctx.lineWidth = Math.max(1.5, cell * 0.045);
    ctx.beginPath();
    const mw = r * 0.52, my = y + r * 0.42;
    ctx.moveTo(x - mw, my);
    for (let i = 1; i <= 4; i++) {
      ctx.lineTo(x - mw + (2 * mw * i) / 4, my + (i % 2 ? r * 0.17 : -r * 0.05));
    }
    ctx.stroke();
    if (s.alert) {
      ctx.fillStyle = '#ff6b5e';
      ctx.font = 'bold ' + Math.round(cell * 0.5) + 'px Georgia';
      ctx.textAlign = 'center';
      ctx.fillText('!', x, y - r * 1.55 + Math.sin(t * 8) * 2);
    }
  }

  function drawPlayer(t) {
    const p = G.player, cell = G.cell;
    const x = p.x * cell, y = p.y * cell;
    const r = cell * 0.3;
    if (p.invuln > 0 && p.invuln < 3 && Math.floor(t * 9) % 2 === 0) ctx.globalAlpha = 0.35;
    // Shadow.
    ctx.fillStyle = 'rgba(0,0,0,0.5)';
    ctx.beginPath(); ctx.ellipse(x, y + r * 1.05, r * 0.9, r * 0.3, 0, 0, 6.29); ctx.fill();
    // Cloak.
    const bob = p.moving ? Math.sin(t * (p.dashing ? 17 : 12)) * cell * 0.03 : Math.sin(t * 2.2) * cell * 0.012;
    const cloak = ctx.createRadialGradient(x - r * 0.3, y - r * 0.5 + bob, r * 0.2, x, y + bob, r * 1.5);
    cloak.addColorStop(0, '#3f7d8c');
    cloak.addColorStop(1, '#17323b');
    ctx.fillStyle = cloak;
    ctx.strokeStyle = '#0d1f26';
    ctx.lineWidth = Math.max(1.5, cell * 0.04);
    ctx.beginPath();
    ctx.moveTo(x, y - r * 1.25 + bob);
    ctx.quadraticCurveTo(x + r * 1.05, y - r * 0.55 + bob, x + r * 0.92, y + r * 1.05);
    ctx.quadraticCurveTo(x, y + r * 0.72, x - r * 0.92, y + r * 1.05);
    ctx.quadraticCurveTo(x - r * 1.05, y - r * 0.55 + bob, x, y - r * 1.25 + bob);
    ctx.fill(); ctx.stroke();
    // Hood + face.
    ctx.fillStyle = '#f2d5ae';
    ctx.beginPath(); ctx.arc(x, y - r * 0.62 + bob, r * 0.52, 0, 6.29); ctx.fill();
    ctx.fillStyle = '#2a5a68';
    ctx.beginPath(); ctx.arc(x, y - r * 0.78 + bob, r * 0.58, Math.PI * 1.02, Math.PI * 1.98); ctx.fill();
    ctx.fillStyle = '#241a10';
    for (const side of [-1, 1]) {
      ctx.beginPath();
      ctx.arc(x + side * r * 0.2 + p.face * r * 0.08, y - r * 0.58 + bob, r * 0.075, 0, 6.29);
      ctx.fill();
    }
    // Lantern in hand, swinging as they walk.
    const swing = p.moving ? Math.sin(t * (p.dashing ? 17 : 12)) * cell * 0.07 : Math.sin(t * 2.2) * cell * 0.02;
    const lx = x + p.face * r * 1.18, ly = y + r * 0.28 + swing;
    ctx.strokeStyle = '#0d1f26';
    ctx.lineWidth = Math.max(2, cell * 0.07);
    ctx.beginPath(); ctx.moveTo(x + p.face * r * 0.55, y + bob); ctx.lineTo(lx, ly - r * 0.42); ctx.stroke();
    const flame = 0.85 + 0.15 * Math.sin(t * 11) + 0.08 * Math.sin(t * 23);
    const lg = ctx.createRadialGradient(lx, ly, 1, lx, ly, cell * 0.85 * flame);
    lg.addColorStop(0, 'rgba(255,220,140,0.85)');
    lg.addColorStop(0.35, 'rgba(255,170,70,0.38)');
    lg.addColorStop(1, 'rgba(255,150,50,0)');
    ctx.fillStyle = lg;
    ctx.fillRect(lx - cell, ly - cell, cell * 2, cell * 2);
    ctx.fillStyle = '#5a3d14';
    ctx.strokeStyle = '#f5c451';
    ctx.lineWidth = 1.4;
    const lw = r * 0.52, lh = r * 0.72;
    ctx.beginPath(); ctx.rect(lx - lw / 2, ly - lh / 2, lw, lh); ctx.fill(); ctx.stroke();
    ctx.fillStyle = '#ffe9a8';
    ctx.beginPath(); ctx.ellipse(lx, ly, lw * 0.26, lh * 0.32 * flame, 0, 0, 6.29); ctx.fill();
    ctx.globalAlpha = 1;
  }

  function drawFog(t) {
    const L = G.level, cell = G.cell;
    const w = canvas.width, h = canvas.height;
    fctx.clearRect(0, 0, w, h);
    fctx.globalCompositeOperation = 'source-over';
    fctx.fillStyle = 'rgba(5,4,9,0.94)';
    fctx.fillRect(0, 0, w, h);
    fctx.globalCompositeOperation = 'destination-out';
    // Explored cells stay dimly remembered (soft radial memory).
    for (const idx of G.explored) {
      const x = (idx % L.maze.cols + 0.5) * cell;
      const y = (Math.floor(idx / L.maze.cols) + 0.5) * cell;
      const mg = fctx.createRadialGradient(x, y, 1, x, y, cell * 0.95);
      mg.addColorStop(0, 'rgba(0,0,0,0.42)');
      mg.addColorStop(1, 'rgba(0,0,0,0)');
      fctx.fillStyle = mg;
      fctx.beginPath(); fctx.arc(x, y, cell * 0.95, 0, 6.29); fctx.fill();
    }
    // Lantern light: flickering radial cut-out around the player.
    const flicker = 1 + 0.035 * Math.sin(t * 9.3) + 0.025 * Math.sin(t * 23.7);
    const radius = L.cfg.lantern * cell * flicker * (G.player.dashing ? 1.08 : 1);
    const px = G.player.x * cell, py = G.player.y * cell;
    const grad = fctx.createRadialGradient(px, py, radius * 0.12, px, py, radius);
    grad.addColorStop(0, 'rgba(0,0,0,1)');
    grad.addColorStop(0.55, 'rgba(0,0,0,0.96)');
    grad.addColorStop(0.82, 'rgba(0,0,0,0.55)');
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    fctx.fillStyle = grad;
    fctx.beginPath(); fctx.arc(px, py, radius, 0, 6.29); fctx.fill();
    // The unlocked door shines through the dark; keys glimmer faintly.
    if (G.keysGot >= L.cfg.keys) {
      const ex = (L.exit.x + 0.5) * cell, ey = (L.exit.y + 0.5) * cell;
      const pulse = cell * (1.05 + 0.22 * Math.sin(t * 3));
      const g2 = fctx.createRadialGradient(ex, ey, 1, ex, ey, pulse);
      g2.addColorStop(0, 'rgba(0,0,0,0.95)');
      g2.addColorStop(1, 'rgba(0,0,0,0)');
      fctx.fillStyle = g2;
      fctx.beginPath(); fctx.arc(ex, ey, pulse, 0, 6.29); fctx.fill();
    }
    for (const key of L.keys) {
      if (key.taken) continue;
      const kx = (key.x + 0.5) * cell, ky = (key.y + 0.5) * cell;
      const g3 = fctx.createRadialGradient(kx, ky, 1, kx, ky, cell * 0.55);
      g3.addColorStop(0, 'rgba(0,0,0,0.4)');
      g3.addColorStop(1, 'rgba(0,0,0,0)');
      fctx.fillStyle = g3;
      fctx.beginPath(); fctx.arc(kx, ky, cell * 0.55, 0, 6.29); fctx.fill();
    }
    ctx.drawImage(fog, 0, 0);
    // Warm tint inside the lantern radius.
    const warm = ctx.createRadialGradient(px, py, 1, px, py, radius);
    warm.addColorStop(0, 'rgba(255,190,90,0.13)');
    warm.addColorStop(1, 'rgba(255,150,50,0)');
    ctx.fillStyle = warm;
    ctx.beginPath(); ctx.arc(px, py, radius, 0, 6.29); ctx.fill();
  }

  function drawMinimap() {
    const L = G.level;
    if (!L) return;
    const { cols, rows } = L.maze;
    const w = mini.width, h = mini.height;
    const s = Math.min(w / cols, h / rows);
    const ox = (w - cols * s) / 2, oy = (h - rows * s) / 2;
    mctx.clearRect(0, 0, w, h);
    mctx.fillStyle = '#171008';
    mctx.fillRect(ox, oy, cols * s, rows * s);
    mctx.fillStyle = '#3a2c18';
    for (const idx of G.explored) {
      const x = idx % cols, y = Math.floor(idx / cols);
      mctx.fillRect(ox + x * s, oy + y * s, s, s);
    }
    mctx.strokeStyle = '#8a6c3c';
    mctx.lineWidth = 1;
    mctx.beginPath();
    for (const idx of G.explored) {
      const x = idx % cols, y = Math.floor(idx / cols);
      const c = L.maze.at(x, y);
      if (c.n) { mctx.moveTo(ox + x * s, oy + y * s); mctx.lineTo(ox + (x + 1) * s, oy + y * s); }
      if (c.w) { mctx.moveTo(ox + x * s, oy + y * s); mctx.lineTo(ox + x * s, oy + (y + 1) * s); }
      if (c.s) { mctx.moveTo(ox + x * s, oy + (y + 1) * s); mctx.lineTo(ox + (x + 1) * s, oy + (y + 1) * s); }
      if (c.e) { mctx.moveTo(ox + (x + 1) * s, oy + y * s); mctx.lineTo(ox + (x + 1) * s, oy + (y + 1) * s); }
    }
    mctx.stroke();
    const dot = (cx, cy, color, r) => {
      mctx.fillStyle = color;
      mctx.beginPath(); mctx.arc(ox + cx * s, oy + cy * s, r, 0, 6.29); mctx.fill();
    };
    for (const key of L.keys) {
      if (!key.taken && G.explored.has(key.y * cols + key.x)) dot(key.x + 0.5, key.y + 0.5, '#f5c451', 2.6);
    }
    if (G.keysGot >= L.cfg.keys || G.explored.has(L.exit.y * cols + L.exit.x)) {
      dot(L.exit.x + 0.5, L.exit.y + 0.5, '#ffe9a8', 3.2);
    }
    dot(G.player.x, G.player.y, '#5ee0c8', 3);
  }

  // ---------------- HUD ----------------
  const hudCache = {};
  function setText(id, value) {
    if (hudCache[id] !== value) { hudCache[id] = value; $(id).textContent = value; }
  }
  function updateHUD(force) {
    const L = G.level;
    if (!L) return;
    setText('stat-time', fmtTime(G.time));
    $('stat-time').className = G.time > L.cfg.par ? 'over' : '';
    setText('stat-keys', G.keysGot + ' / ' + L.cfg.keys);
    setText('stat-gems', G.gemsGot + ' / ' + L.cfg.gems);
    setText('stat-score', String(G.score));
    const hearts = '❤️'.repeat(Math.max(0, G.hearts)) +
      '<span class="lost">' + '❤️'.repeat(Math.max(0, 3 - G.hearts)) + '</span>';
    if (force || hudCache.hearts !== hearts) { hudCache.hearts = hearts; $('hearts').innerHTML = hearts; }
    const obj = G.keysGot >= L.cfg.keys
      ? '<span class="done">🔓 Door unlocked!</span> Reach the glowing exit' +
        (G.gemsGot < L.cfg.gems ? ' — or hunt the last ' + (L.cfg.gems - G.gemsGot) + ' gem(s) first.' : '.')
      : 'Find <b>' + (L.cfg.keys - G.keysGot) + ' more key(s)</b> 🔑, gather gems 💎, avoid the sentries 🗿.';
    if (force || hudCache.obj !== obj) { hudCache.obj = obj; $('objective').innerHTML = obj; }
  }

  // ---------------- screens / flow ----------------
  const OVERLAYS = ['ov-title', 'ov-how', 'ov-levels', 'ov-pause', 'ov-complete', 'ov-over', 'ov-victory'];
  function showOverlay(id) {
    for (const o of OVERLAYS) $(o).classList.toggle('hidden', o !== id);
  }
  function totalStars() {
    return Object.values(save.stars).reduce((a, b) => a + b, 0);
  }
  function refreshCareer() {
    const done = Object.keys(save.stars).length;
    $('career').textContent = done
      ? 'Progress: ' + done + ' / ' + LEVELS.length + ' levels · ⭐ ' + totalStars() +
        ' / ' + LEVELS.length * 3 + ' · best score total ' + save.totalScore
      : 'A fresh lantern. Level 1 is waiting.';
    $('btn-start').innerHTML = done && done < LEVELS.length
      ? '▶ &nbsp;Continue — level ' + Math.min(save.unlocked, LEVELS.length)
      : '▶ &nbsp;Enter the labyrinth';
  }
  function buildLevelGrid() {
    const grid = $('level-grid');
    grid.innerHTML = '';
    LEVELS.forEach((cfg, i) => {
      const locked = i + 1 > save.unlocked;
      const stars = save.stars[i] || 0;
      const btn = document.createElement('button');
      btn.className = 'lvl' + (locked ? ' locked' : '');
      btn.innerHTML = (locked ? '🔒' : (i + 1)) +
        '<span class="st">' + '★'.repeat(stars) + '☆'.repeat(3 - stars) + '</span>' +
        '<small>' + cfg.name + (save.best[i] ? ' · ' + fmtTime(save.best[i]) : '') + '</small>';
      if (!locked) {
        btn.addEventListener('click', () => { SFX.click(); playLevel(i); });
      }
      grid.appendChild(btn);
    });
  }

  function playLevel(index, seed) {
    window.LLAudio.unlockAudio();
    window.LLAudio.startAmbient();
    startLevel(index, seed);
    G.screen = 'playing';
    G.attract = null;
    showOverlay(null);
    toast('🏮 Level ' + (index + 1) + ': ' + G.level.cfg.name, 2000);
  }

  function finishLevel() {
    const L = G.level;
    const timeBonus = Math.max(0, Math.round((L.cfg.par - G.time) * 10));
    const heartBonus = G.hearts * 150;
    G.score += 500 + timeBonus + heartBonus;
    let stars = 1;
    if (G.time <= L.cfg.par) stars++;
    if (G.gemsGot >= L.cfg.gems) stars++;
    const i = G.levelIndex;
    save.stars[i] = Math.max(save.stars[i] || 0, stars);
    if (!save.best[i] || G.time < save.best[i]) save.best[i] = Math.round(G.time * 10) / 10;
    save.unlocked = Math.max(save.unlocked, Math.min(LEVELS.length, i + 2));
    save.totalScore += G.score;
    persist();
    SFX.win();
    burst(G.player.x, G.player.y, '#f5c451', 42, 2.6);
    G.screen = 'complete';
    const last = i === LEVELS.length - 1;
    $('complete-title').textContent = last ? '🌅 The final door opens!' : '✨ Level ' + (i + 1) + ' complete!';
    $('c-time').textContent = fmtTime(G.time);
    $('c-gems').textContent = G.gemsGot + ' / ' + L.cfg.gems;
    $('c-score').textContent = G.score;
    $('c-best').textContent = fmtTime(save.best[i]);
    $('complete-note').textContent =
      'Door +500' + (timeBonus ? ' · time bonus +' + timeBonus : ' · par was ' + fmtTime(L.cfg.par)) +
      ' · hearts +' + heartBonus +
      (stars < 3 ? ' — ' + (G.time > L.cfg.par ? 'beat par' : 'find every gem') + ' for another star.' : ' — a perfect run!');
    $('btn-next').textContent = last ? '🌅 See the dawn ▶' : 'Next level ▶';
    const starEl = $('stars');
    starEl.innerHTML = '☆☆☆';
    showOverlay('ov-complete');
    for (let sIdx = 0; sIdx < stars; sIdx++) {
      setTimeout(() => {
        starEl.innerHTML = '<span class="lit">' + '★'.repeat(sIdx + 1) + '</span>' + '☆'.repeat(2 - sIdx);
        SFX.star(sIdx);
      }, 350 + sIdx * 380);
    }
    updateHUD(true);
  }

  function gameOver() {
    G.screen = 'over';
    SFX.lose();
    $('over-note').textContent =
      'The sentries caught you on level ' + (G.levelIndex + 1) + ' (' + G.level.cfg.name + ') ' +
      'after ' + fmtTime(G.time) + ' with ' + G.gemsGot + ' gem(s) in your pocket. ' +
      'Tip: dash only in open corridors — it widens their sight.';
    showOverlay('ov-over');
  }

  function showVictory() {
    G.screen = 'victory';
    $('victory-note').textContent =
      'All twelve labyrinths crossed. The lantern still burns — replay any ' +
      'level to chase the stars you left in the dark.';
    $('v-stars').textContent = totalStars() + ' / ' + LEVELS.length * 3;
    $('v-score').textContent = save.totalScore;
    showOverlay('ov-victory');
  }

  function toTitle() {
    G.screen = 'title';
    refreshCareer();
    showOverlay('ov-title');
    startAttract();
  }

  // Attract mode behind the title: the keeper wanders a demo maze.
  function startAttract() {
    startLevel(4, 20261213);
    const L = G.level;
    const route = pathTo(L.maze, bfs(L.maze, L.start.x, L.start.y), L.exit.x, L.exit.y) || [];
    G.attract = { route, idx: 1 };
    G.keysGot = L.cfg.keys; // door glows in the demo
    $('level-name').textContent = '—';
    updateHUD(true);
  }
  function updateAttract(dt) {
    const a = G.attract;
    if (!a || !a.route.length) return;
    if (a.idx >= a.route.length) { startAttract(); return; }
    const node = a.route[a.idx];
    const tx = node.x + 0.5, ty = node.y + 0.5;
    const dx = tx - G.player.x, dy = ty - G.player.y;
    const d = Math.hypot(dx, dy);
    if (d < 0.08) { a.idx++; return; }
    G.player.moving = true;
    G.player.face = dx >= 0 ? 1 : -1;
    G.player.x += (dx / d) * 2.1 * dt;
    G.player.y += (dy / d) * 2.1 * dt;
    const last = G.trail[G.trail.length - 1];
    if (!last || Math.hypot(G.player.x - last.x, G.player.y - last.y) > 0.22) {
      G.trail.push({ x: G.player.x, y: G.player.y });
      if (G.trail.length > 260) G.trail.shift();
    }
    markExplored();
    for (const s of G.sentries) sentryThink(s, dt);
    for (const pt of G.particles) { pt.t += dt; pt.x += pt.vx * dt; pt.y += pt.vy * dt; }
    G.particles = G.particles.filter(pt => pt.t < pt.life);
  }

  // ---------------- input ----------------
  const MOVE_KEYS = ['w', 'a', 's', 'd', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright', 'shift', ' '];
  window.addEventListener('keydown', (e) => {
    const key = e.key.toLowerCase();
    if (MOVE_KEYS.includes(key)) e.preventDefault();
    G.keysDown.add(key);
    if (key === 'm') toggleMute();
    if (key === 'escape' || key === 'p') {
      if (G.screen === 'playing') pauseGame();
      else if (G.screen === 'paused') resumeGame();
    }
    if (key === 'r' && (G.screen === 'playing' || G.screen === 'paused' || G.screen === 'over')) {
      playLevel(G.levelIndex);
    }
    if (key === 'enter' || key === ' ') {
      if (G.screen === 'title') playLevel(Math.min(save.unlocked, LEVELS.length) - 1);
      else if (G.screen === 'complete') nextLevel();
      else if (G.screen === 'over') playLevel(G.levelIndex);
    }
  });
  window.addEventListener('keyup', (e) => G.keysDown.delete(e.key.toLowerCase()));
  window.addEventListener('blur', () => G.keysDown.clear());

  function pauseGame() { G.screen = 'paused'; showOverlay('ov-pause'); SFX.click(); }
  function resumeGame() { G.screen = 'playing'; showOverlay(null); SFX.click(); }
  function nextLevel() {
    if (G.levelIndex >= LEVELS.length - 1) showVictory();
    else playLevel(G.levelIndex + 1);
  }
  function toggleMute() {
    save.muted = !save.muted;
    window.LLAudio.setMuted(save.muted);
    $('btn-mute').textContent = save.muted ? '🔇' : '🔊';
    persist();
  }
  $('btn-mute').textContent = save.muted ? '🔇' : '🔊';

  $('btn-start').addEventListener('click', () => { SFX.click(); playLevel(Math.min(save.unlocked, LEVELS.length) - 1); });
  $('btn-levels').addEventListener('click', () => { SFX.click(); buildLevelGrid(); showOverlay('ov-levels'); });
  $('btn-how').addEventListener('click', () => { SFX.click(); showOverlay('ov-how'); });
  $('btn-how-back').addEventListener('click', () => { SFX.click(); showOverlay('ov-title'); });
  $('btn-levels-back').addEventListener('click', () => {
    SFX.click();
    if (G.screen === 'playing' || G.screen === 'paused') resumeGame();
    else showOverlay('ov-title');
  });
  $('btn-pause').addEventListener('click', () => {
    if (G.screen === 'playing') pauseGame();
    else if (G.screen === 'paused') resumeGame();
  });
  $('btn-restart').addEventListener('click', () => { if (G.screen !== 'title') playLevel(G.levelIndex); });
  $('btn-mute').addEventListener('click', toggleMute);
  $('btn-resume').addEventListener('click', resumeGame);
  $('btn-pause-restart').addEventListener('click', () => playLevel(G.levelIndex));
  $('btn-pause-levels').addEventListener('click', () => { buildLevelGrid(); showOverlay('ov-levels'); });
  $('btn-pause-title').addEventListener('click', toTitle);
  $('btn-next').addEventListener('click', nextLevel);
  $('btn-replay').addEventListener('click', () => playLevel(G.levelIndex));
  $('btn-complete-levels').addEventListener('click', () => { buildLevelGrid(); showOverlay('ov-levels'); });
  $('btn-retry').addEventListener('click', () => playLevel(G.levelIndex));
  $('btn-over-levels').addEventListener('click', () => { buildLevelGrid(); showOverlay('ov-levels'); });
  $('btn-over-title').addEventListener('click', toTitle);
  $('btn-victory-levels').addEventListener('click', () => { buildLevelGrid(); showOverlay('ov-levels'); });
  $('btn-victory-title').addEventListener('click', toTitle);

  // Touch: D-pad hold + swipe-to-steer on the canvas.
  if ('ontouchstart' in window) document.body.classList.add('touch');
  document.querySelectorAll('#dpad button').forEach((btn) => {
    const dir = btn.dataset.dir;
    const on = (e) => { e.preventDefault(); G.dpadDir = dir; G.swipeDir = null; };
    const off = (e) => { e.preventDefault(); if (G.dpadDir === dir) G.dpadDir = null; };
    btn.addEventListener('pointerdown', on);
    btn.addEventListener('pointerup', off);
    btn.addEventListener('pointerleave', off);
    btn.addEventListener('pointercancel', off);
  });
  let touchStart = null;
  canvas.addEventListener('pointerdown', (e) => { touchStart = { x: e.clientX, y: e.clientY }; });
  canvas.addEventListener('pointermove', (e) => {
    if (!touchStart) return;
    const dx = e.clientX - touchStart.x, dy = e.clientY - touchStart.y;
    if (Math.hypot(dx, dy) < 24) return;
    G.swipeDir = Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'right' : 'left') : (dy > 0 ? 'down' : 'up');
    touchStart = { x: e.clientX, y: e.clientY };
  });
  canvas.addEventListener('pointerup', () => { touchStart = null; });

  // ---------------- main loop ----------------
  let lastTs = 0;
  function frame(ts) {
    const dt = Math.min(0.05, lastTs ? (ts - lastTs) / 1000 : 0.016);
    lastTs = ts;
    if (G.screen === 'playing') update(dt);
    else if (G.screen === 'title' || G.screen === 'complete' || G.screen === 'victory') updateAttractOrIdle(dt);
    render(ts);
    requestAnimationFrame(frame);
  }
  function updateAttractOrIdle(dt) {
    if (G.screen === 'title') { updateAttract(dt); return; }
    for (const pt of G.particles) {
      pt.t += dt; pt.x += pt.vx * dt; pt.y += pt.vy * dt; pt.vy += 2.4 * dt;
    }
    G.particles = G.particles.filter(pt => pt.t < pt.life);
    for (const f of G.floaters) { f.t += dt; f.y -= dt * 0.55; }
    G.floaters = G.floaters.filter(f => f.t < 1.15);
  }

  // ---------------- boot + screenshot setups ----------------
  // ?setup=title|game|fog|complete stages a deterministic scene (used for
  // the entry screenshots; harmless in normal play).
  function stageScene(name) {
    if (name === 'game' || name === 'fog') {
      const idx = name === 'game' ? 3 : 8;
      playLevel(idx, name === 'game' ? 424242 : 987654);
      const L = G.level;
      const route = pathTo(L.maze, bfs(L.maze, L.start.x, L.start.y), L.exit.x, L.exit.y) || [];
      const at = route[Math.floor(route.length * (name === 'game' ? 0.42 : 0.55))] || L.start;
      // Walk the trail/explored along the route so the map looks lived-in.
      G.trail = [];
      for (const node of route.slice(0, route.indexOf(at) + 1)) {
        G.player.x = node.x + 0.5; G.player.y = node.y + 0.5;
        G.trail.push({ x: G.player.x, y: G.player.y });
        markExplored();
      }
      G.player.x = at.x + 0.5; G.player.y = at.y + 0.5;
      G.player.invuln = 999; // staged scene: sentries pose, never catch
      G.time = name === 'game' ? 38 : 96;
      G.score = name === 'game' ? 750 : 1450;
      const gemCount = name === 'game' ? 5 : 9;
      L.gems.slice(0, gemCount).forEach(g => { g.taken = true; });
      G.gemsGot = gemCount;
      if (name === 'game') { L.keys[0].taken = true; G.keysGot = 1; }
      // Park a sentry a few cells away, alert, for drama.
      if (G.sentries.length) {
        const near = route[Math.min(route.length - 1, route.indexOf(at) + 4)];
        if (near) {
          G.sentries[0].x = near.x + 0.5;
          G.sentries[0].y = near.y + 0.5;
          G.sentries[0].alert = true;
          G.sentries[0].path = null;
          G.sentries[0].repath = 999;
        }
      }
      updateHUD(true);
    } else if (name === 'complete') {
      playLevel(0, 13579);
      G.time = 31; G.gemsGot = G.level.cfg.gems; G.keysGot = G.level.cfg.keys;
      G.level.gems.forEach(g => { g.taken = true; });
      G.level.keys.forEach(k => { k.taken = true; });
      G.score = 1450;
      finishLevel();
    } else {
      toTitle();
    }
  }

  const setup = new URLSearchParams(location.search).get('setup');
  if (setup) stageScene(setup);
  else toTitle();
  requestAnimationFrame(frame);

  // Hooks for automated playtests.
  G.playLevel = playLevel;
  G.finishLevel = finishLevel;
  G.stageScene = stageScene;
})();
