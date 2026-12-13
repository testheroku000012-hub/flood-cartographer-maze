// The Flood Cartographer — pure game logic (no DOM), shared by the browser
// game and the Node playtest. A river town is drawn as a maze of lanes with
// elevations. The tide rises in steps and floods low lanes, so the shortest
// route is rarely the safe route: you read the land, grab the survey charts,
// time the sluice gates, and reach the rescue boat before the town drowns.

export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const LEVELS = [
  { name: 'Low Market', cols: 15, rows: 11, charts: 3, eels: 2, tideEvery: 14, time: 150 },
  { name: 'Salt Steps', cols: 19, rows: 13, charts: 4, eels: 3, tideEvery: 11, time: 170 },
  { name: 'The Drowned Archive', cols: 23, rows: 15, charts: 5, eels: 4, tideEvery: 9, time: 190 },
];

// Recursive-backtracker maze on odd coordinates, then a few loops knocked
// through so a flooded lane is a detour, not a dead end for the whole run.
export function generateMaze(cols, rows, rng) {
  const wall = [];
  for (let y = 0; y < rows; y++) wall.push(new Array(cols).fill(true));
  const stack = [[1, 1]];
  wall[1][1] = false;
  const dirs = [[2, 0], [-2, 0], [0, 2], [0, -2]];
  while (stack.length) {
    const [x, y] = stack[stack.length - 1];
    const opts = dirs.filter(([dx, dy]) => {
      const nx = x + dx, ny = y + dy;
      return nx > 0 && ny > 0 && nx < cols - 1 && ny < rows - 1 && wall[ny][nx];
    });
    if (!opts.length) { stack.pop(); continue; }
    const [dx, dy] = opts[Math.floor(rng() * opts.length)];
    wall[y + dy / 2][x + dx / 2] = false;
    wall[y + dy][x + dx] = false;
    stack.push([x + dx, y + dy]);
  }
  // Knock loops: open some walls between two open cells.
  let loops = Math.floor(cols * rows / 28);
  while (loops > 0) {
    const x = 1 + Math.floor(rng() * (cols - 2));
    const y = 1 + Math.floor(rng() * (rows - 2));
    if (!wall[y][x]) continue;
    const horiz = !wall[y][x - 1] && !wall[y][x + 1];
    const vert = !wall[y - 1][x] && !wall[y + 1][x];
    if (horiz || vert) { wall[y][x] = false; loops--; }
  }
  return wall;
}

export function bfsDistances(wall, sx, sy) {
  const rows = wall.length, cols = wall[0].length;
  const dist = wall.map((r) => r.map(() => -1));
  const q = [[sx, sy]];
  dist[sy][sx] = 0;
  while (q.length) {
    const [x, y] = q.shift();
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = x + dx, ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= cols || ny >= rows) continue;
      if (wall[ny][nx] || dist[ny][nx] !== -1) continue;
      dist[ny][nx] = dist[y][x] + 1;
      q.push([nx, ny]);
    }
  }
  return dist;
}

export function createLevel(levelIndex, seed) {
  const cfg = LEVELS[Math.min(levelIndex, LEVELS.length - 1)];
  const rng = mulberry32(seed * 7919 + levelIndex * 104729 + 13);
  const wall = generateMaze(cfg.cols, cfg.rows, rng);
  const open = [];
  for (let y = 1; y < cfg.rows - 1; y++)
    for (let x = 1; x < cfg.cols - 1; x++)
      if (!wall[y][x]) open.push([x, y]);

  // Elevation: smooth-ish bands from the river (bottom) to the hill (top),
  // jittered per cell, 0 (riverbank) .. 3 (high ground).
  const elev = wall.map((row, y) => row.map((w, x) => {
    if (w) return 0;
    const band = (cfg.rows - 1 - y) / (cfg.rows - 1); // 0 bottom, 1 top
    const v = band * 3 + (rng() - 0.5) * 1.4;
    return Math.max(0, Math.min(3, Math.round(v)));
  }));

  const start = [1, cfg.rows - 2];
  const dist = bfsDistances(wall, start[0], start[1]);
  // Boat: farthest reachable high-ish cell.
  let boat = start, best = -1;
  for (const [x, y] of open) {
    const score = dist[y][x] + elev[y][x] * 4;
    if (score > best) { best = score; boat = [x, y]; }
  }
  const taken = new Set([start.join(','), boat.join(',')]);
  const pickFar = (minDist) => {
    const cands = open.filter(([x, y]) => !taken.has(x + ',' + y) && dist[y][x] >= minDist);
    const c = cands.length ? cands[Math.floor(rng() * cands.length)] : open[Math.floor(rng() * open.length)];
    taken.add(c.join(','));
    return c;
  };
  const charts = [];
  for (let i = 0; i < cfg.charts; i++) charts.push(pickFar(6));
  const sluices = [pickFar(4), pickFar(4)];
  const eels = [];
  for (let i = 0; i < cfg.eels; i++) {
    const [x, y] = pickFar(8);
    eels.push({ x, y, px: x, py: y, moveT: rng() * 0.8 });
  }
  return {
    cfg, wall, elev, start, boat, charts, sluices, eels,
    player: { x: start[0], y: start[1], px: start[0], py: start[1], dir: [0, -1], moveT: 0 },
    tide: 0, tideTimer: cfg.tideEvery, drainTimer: 0,
    timeLeft: cfg.time, breath: 100, score: 0, chartsGot: 0,
    status: 'playing', message: '', sluiceCd: 0, hurtCd: 0,
  };
}

export function isFlooded(state, x, y) {
  return !state.wall[y][x] && state.elev[y][x] < state.tide;
}

// Try to step the cartographer one cell. Returns an event string for sound/HUD.
export function tryMove(state, dx, dy) {
  if (state.status !== 'playing') return 'none';
  const p = state.player;
  p.dir = [dx, dy];
  const nx = p.x + dx, ny = p.y + dy;
  if (nx < 0 || ny < 0 || ny >= state.wall.length || nx >= state.wall[0].length) return 'bump';
  if (state.wall[ny][nx]) return 'bump';
  // Deep water (two levels under) is a wall of current: wading has limits.
  if (state.elev[ny][nx] < state.tide - 1) { state.message = 'Too deep — the current pushes you back.'; return 'deep'; }
  p.px = p.x; p.py = p.y; p.x = nx; p.y = ny; p.moveT = 0;
  state.score += 1;
  const ci = state.charts.findIndex(([x, y]) => x === nx && y === ny);
  if (ci >= 0) {
    state.charts.splice(ci, 1);
    state.chartsGot++;
    state.score += 150;
    state.breath = Math.min(100, state.breath + 25);
    state.message = state.charts.length
      ? `Chart saved (${state.chartsGot}/${state.cfg.charts}). ${state.charts.length} still out there.`
      : 'Every chart saved. Get to the boat!';
    return 'chart';
  }
  if (nx === state.boat[0] && ny === state.boat[1]) {
    if (state.charts.length === 0) {
      state.status = 'won';
      state.score += 500 + Math.round(state.timeLeft) * 5 + Math.round(state.breath) * 2;
      state.message = 'The boat pushes off, charts dry in your satchel.';
      return 'won';
    }
    state.message = `The boat waits — ${state.charts.length} chart(s) still in the flood.`;
    return 'boat-early';
  }
  if (state.sluices.some(([x, y]) => x === nx && y === ny)) {
    state.message = 'A sluice wheel. Press SPACE to drain the town for a while.';
    return 'sluice-tile';
  }
  return isFlooded(state, nx, ny) ? 'splash' : 'step';
}

// The decision mechanic: standing on a sluice, spend its cooldown to pull
// the tide down one level for 12 seconds. Save it for the chart run home,
// or burn it early to cross the market? That choice is the game.
export function useSluice(state) {
  if (state.status !== 'playing') return 'none';
  const p = state.player;
  if (!state.sluices.some(([x, y]) => x === p.x && y === p.y)) {
    state.message = 'No sluice wheel here.';
    return 'no-sluice';
  }
  if (state.sluiceCd > 0) { state.message = `The sluice is still groaning (${Math.ceil(state.sluiceCd)}s).`; return 'cooldown'; }
  if (state.tide <= 0) { state.message = 'The tide is already out. Save the sluice.'; return 'already-low'; }
  state.tide -= 1;
  state.drainTimer = 12;
  state.sluiceCd = 30;
  state.score += 40;
  state.message = 'Sluice open — the water drops. Move, now!';
  return 'drained';
}

// Advance timers, tide, breath and eels by dt seconds. rng drives eel wander.
export function tick(state, dt, rng) {
  if (state.status !== 'playing') return 'none';
  let event = 'none';
  state.timeLeft -= dt;
  state.sluiceCd = Math.max(0, state.sluiceCd - dt);
  state.hurtCd = Math.max(0, state.hurtCd - dt);
  state.player.moveT = Math.min(1, state.player.moveT + dt * 6);

  if (state.drainTimer > 0) {
    state.drainTimer -= dt;
    if (state.drainTimer <= 0) { state.tide = Math.min(3, state.tide + 1); event = 'tide-back'; state.message = 'The sluice shuts. The tide returns.'; }
  } else {
    state.tideTimer -= dt;
    if (state.tideTimer <= 0) {
      state.tideTimer = state.cfg.tideEvery;
      if (state.tide < 3) {
        state.tide += 1;
        event = 'tide-up';
        state.message = state.tide >= 3 ? 'High tide — only the rooftops are dry!' : `The tide rises to level ${state.tide}. Low lanes flood.`;
      }
    }
  }

  const p = state.player;
  if (isFlooded(state, p.x, p.y)) {
    state.breath -= dt * 16;
    if (state.breath <= 0) {
      state.breath = 0; state.status = 'lost';
      state.message = 'The water took your footing, then the charts, then you.';
      return 'drowned';
    }
  } else {
    state.breath = Math.min(100, state.breath + dt * 22);
  }
  if (state.timeLeft <= 0) {
    state.timeLeft = 0; state.status = 'lost';
    state.message = 'Dark, and the boat had to leave without you.';
    return 'timeout';
  }

  // Eels hunt in the water: they prefer flooded cells and drift toward you.
  for (const eel of state.eels) {
    eel.moveT -= dt;
    if (eel.moveT > 0) continue;
    eel.moveT = 0.55 + rng() * 0.4;
    const opts = [[1, 0], [-1, 0], [0, 1], [0, -1]]
      .map(([dx, dy]) => [eel.x + dx, eel.y + dy])
      .filter(([x, y]) => y >= 0 && y < state.wall.length && x >= 0 && x < state.wall[0].length && !state.wall[y][x]);
    if (!opts.length) continue;
    opts.sort((a, b) => {
      const da = Math.abs(a[0] - p.x) + Math.abs(a[1] - p.y) - (isFlooded(state, a[0], a[1]) ? 2 : 0);
      const db = Math.abs(b[0] - p.x) + Math.abs(b[1] - p.y) - (isFlooded(state, b[0], b[1]) ? 2 : 0);
      return da - db;
    });
    const pick = rng() < 0.75 ? opts[0] : opts[Math.floor(rng() * opts.length)];
    eel.px = eel.x; eel.py = eel.y; eel.x = pick[0]; eel.y = pick[1];
    if (eel.x === p.x && eel.y === p.y && state.hurtCd <= 0) {
      state.hurtCd = 1.2;
      state.breath -= 22;
      state.score = Math.max(0, state.score - 60);
      state.message = 'An eel coils round your ankle!';
      event = 'eel';
      if (state.breath <= 0) { state.breath = 0; state.status = 'lost'; state.message = 'The eels finished what the tide started.'; return 'eel-kill'; }
    }
  }
  return event;
}

// Solvability oracle for the playtest: with the tide held at `tide`, can the
// player still reach every chart and the boat (deep cells blocked)?
export function reachableAtTide(state, tide) {
  const wall = state.wall.map((row, y) => row.map((w, x) => w || state.elev[y][x] < tide - 1));
  const dist = bfsDistances(wall, state.player.x, state.player.y);
  const ok = ([x, y]) => dist[y][x] >= 0;
  return { charts: state.charts.every(ok), boat: ok(state.boat) };
}
