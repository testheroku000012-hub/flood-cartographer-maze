// The Flood Cartographer — canvas rendering, input and screens.
// Logic lives in state.js so the Node playtest can prove the maze is fair.
import { LEVELS, createLevel, isFlooded, mulberry32, tick, tryMove, useSluice } from './state.js';

const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
const statusEl = document.getElementById('status');
const params = new URLSearchParams(location.search);
const seed = Number(params.get('seed') || 7);
const shot = params.get('shot');

let level = 0;
let totalScore = 0;
let state = createLevel(0, seed);
let screen = 'title'; // title | play | levelwon | gameover | victory
let paused = false;
let last = performance.now();
let shake = 0;
const rng = mulberry32(seed * 31 + 5);
const keys = {};
let moveCooldown = 0;

if (shot === 'play') { screen = 'play'; state.tide = 1; state.score = 320; state.chartsGot = 1; state.charts.splice(0, 1); }
if (shot === 'end') { screen = 'victory'; totalScore = 2840; state.score = 1240; state.charts = []; state.chartsGot = state.cfg.charts; }

function resize() {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  canvas.width = Math.floor(innerWidth * dpr);
  canvas.height = Math.floor(innerHeight * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}
addEventListener('resize', resize);
resize();

function startLevel(i) {
  level = i;
  state = createLevel(i, seed);
  screen = 'play';
  paused = false;
  announce(`${LEVELS[i].name}. Save ${state.cfg.charts} charts, then reach the boat.`);
}
function announce(t) { statusEl.textContent = t; }

const DIRS = {
  ArrowUp: [0, -1], KeyW: [0, -1], ArrowDown: [0, 1], KeyS: [0, 1],
  ArrowLeft: [-1, 0], KeyA: [-1, 0], ArrowRight: [1, 0], KeyD: [1, 0],
};
addEventListener('keydown', (e) => {
  if (DIRS[e.code] || e.code === 'Space') e.preventDefault();
  keys[e.code] = true;
  if (screen === 'title' && (e.code === 'Enter' || e.code === 'Space')) { totalScore = 0; startLevel(0); return; }
  if ((screen === 'gameover' || screen === 'victory') && (e.code === 'Enter' || e.code === 'KeyR')) { totalScore = 0; startLevel(0); return; }
  if (screen === 'levelwon' && e.code === 'Enter') { startLevel(level + 1); return; }
  if (screen !== 'play') return;
  if (e.code === 'KeyP') { paused = !paused; return; }
  if (e.code === 'KeyR') { startLevel(level); return; }
  if (e.code === 'Space' && !paused) { sfx(useSluice(state)); announce(state.message); }
});
addEventListener('keyup', (e) => { keys[e.code] = false; });

// Touch: swipe to step, tap = sluice / confirm, on-screen pad drawn in HUD.
let touchStart = null;
canvas.addEventListener('pointerdown', (e) => { touchStart = [e.clientX, e.clientY]; });
canvas.addEventListener('pointerup', (e) => {
  if (!touchStart) return;
  const dx = e.clientX - touchStart[0], dy = e.clientY - touchStart[1];
  touchStart = null;
  if (screen === 'title') { totalScore = 0; startLevel(0); return; }
  if (screen === 'levelwon') { startLevel(level + 1); return; }
  if (screen === 'gameover' || screen === 'victory') { totalScore = 0; startLevel(0); return; }
  if (screen !== 'play' || paused) return;
  if (Math.hypot(dx, dy) < 24) { sfx(useSluice(state)); announce(state.message); return; }
  const dir = Math.abs(dx) > Math.abs(dy) ? [Math.sign(dx), 0] : [0, Math.sign(dy)];
  sfx(tryMove(state, dir[0], dir[1]));
  announce(state.message);
});

function heldDir() {
  for (const code in DIRS) if (keys[code]) return DIRS[code];
  return null;
}

function update(dt) {
  if (screen !== 'play' || paused || shot) return;
  moveCooldown -= dt;
  const dir = heldDir();
  if (dir && moveCooldown <= 0) {
    const ev = tryMove(state, dir[0], dir[1]);
    sfx(ev);
    if (state.message) announce(state.message);
    // Wading through floodwater is slow; dry lanes are quick.
    moveCooldown = isFlooded(state, state.player.x, state.player.y) ? 0.34 : 0.16;
  }
  const ev = tick(state, dt, rng);
  if (ev === 'eel' || ev === 'tide-up') { shake = 0.35; sfx(ev); announce(state.message); }
  if (state.status === 'won') {
    totalScore += state.score;
    screen = level >= LEVELS.length - 1 ? 'victory' : 'levelwon';
    sfx('won');
  } else if (state.status === 'lost') {
    screen = 'gameover';
    sfx('lost');
  }
}

// ---------- drawing ----------
const ELEV_COLORS = ['#c9b083', '#b7a06e', '#9d9a68', '#7f9464'];
function draw(now) {
  const W = innerWidth, H = innerHeight;
  const grad = ctx.createLinearGradient(0, 0, 0, H);
  grad.addColorStop(0, '#0d2233'); grad.addColorStop(1, '#08131d');
  ctx.fillStyle = grad; ctx.fillRect(0, 0, W, H);
  if (screen === 'title') return drawTitle(W, H, now);
  drawBoard(W, H, now);
  drawHud(W, H);
  if (screen === 'levelwon') drawOverlay(W, H, 'District saved', `${state.cfg.name} is charted and dry-ish. Score ${totalScore}.`, 'Press ENTER for the next district');
  if (screen === 'victory') drawOverlay(W, H, 'The town, redrawn', `Every chart saved. Final score ${totalScore}. The river keeps its secrets — you kept the maps.`, 'Press ENTER to play again');
  if (screen === 'gameover') drawOverlay(W, H, 'Lost to the tide', state.message, 'Press ENTER to try again');
  if (paused && screen === 'play') drawOverlay(W, H, 'Paused', 'The tide waits for no one. Except now.', 'Press P to resume');
}

function boardGeom(W, H) {
  const hudH = 86;
  const cols = state.cfg.cols, rows = state.cfg.rows;
  const cell = Math.floor(Math.min((W - 24) / cols, (H - hudH - 24) / rows));
  return { cell, ox: Math.floor((W - cell * cols) / 2), oy: hudH + Math.floor((H - hudH - cell * rows) / 2) };
}

function drawBoard(W, H, now) {
  const { cell, ox, oy } = boardGeom(W, H);
  const sx = shake > 0 ? (Math.random() - 0.5) * 6 * shake : 0;
  ctx.save(); ctx.translate(sx, 0);
  for (let y = 0; y < state.cfg.rows; y++) {
    for (let x = 0; x < state.cfg.cols; x++) {
      const px = ox + x * cell, py = oy + y * cell;
      if (state.wall[y][x]) {
        ctx.fillStyle = '#2c3e50'; ctx.fillRect(px, py, cell, cell);
        ctx.fillStyle = '#3d5875'; ctx.fillRect(px, py, cell, Math.max(3, cell * 0.22));
        ctx.fillStyle = 'rgba(255,214,150,0.16)';
        if ((x * 7 + y * 13) % 5 === 0) ctx.fillRect(px + cell * 0.3, py + cell * 0.42, cell * 0.16, cell * 0.2);
        continue;
      }
      ctx.fillStyle = ELEV_COLORS[state.elev[y][x]];
      ctx.fillRect(px, py, cell, cell);
      // Elevation pips: read the land at a glance.
      ctx.fillStyle = 'rgba(60,45,20,0.55)';
      for (let i = 0; i < state.elev[y][x]; i++) ctx.fillRect(px + 3 + i * 5, py + cell - 6, 3, 3);
      if (isFlooded(state, x, y)) {
        const depth = state.tide - state.elev[y][x];
        ctx.fillStyle = `rgba(24,96,150,${0.45 + depth * 0.18})`;
        ctx.fillRect(px, py, cell, cell);
        ctx.strokeStyle = 'rgba(190,230,255,0.5)';
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        const wy = py + cell * (0.35 + 0.12 * Math.sin(now / 380 + x * 1.3 + y));
        ctx.moveTo(px + 2, wy);
        ctx.quadraticCurveTo(px + cell / 2, wy - 3, px + cell - 2, wy);
        ctx.stroke();
      }
    }
  }
  // Sluice wheels
  for (const [x, y] of state.sluices) {
    const cx = ox + (x + 0.5) * cell, cy = oy + (y + 0.5) * cell;
    ctx.strokeStyle = state.sluiceCd > 0 ? '#8a8a8a' : '#e8b64c';
    ctx.lineWidth = Math.max(2, cell * 0.09);
    ctx.beginPath(); ctx.arc(cx, cy, cell * 0.3, 0, Math.PI * 2); ctx.stroke();
    for (let i = 0; i < 4; i++) {
      const a = now / 1400 + i * Math.PI / 2;
      ctx.beginPath(); ctx.moveTo(cx, cy);
      ctx.lineTo(cx + Math.cos(a) * cell * 0.3, cy + Math.sin(a) * cell * 0.3); ctx.stroke();
    }
  }
  // Charts: little rolled scrolls with a red ribbon.
  for (const [x, y] of state.charts) {
    const cx = ox + (x + 0.5) * cell, cy = oy + (y + 0.5) * cell + Math.sin(now / 300 + x) * 2;
    ctx.fillStyle = '#f6ead2';
    ctx.beginPath(); ctx.ellipse(cx, cy, cell * 0.3, cell * 0.2, -0.5, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = '#b03a3a'; ctx.lineWidth = Math.max(2, cell * 0.08);
    ctx.beginPath(); ctx.moveTo(cx - cell * 0.12, cy - cell * 0.16); ctx.lineTo(cx + cell * 0.12, cy + cell * 0.16); ctx.stroke();
    ctx.fillStyle = '#fff3b0';
    ctx.beginPath(); ctx.arc(cx, cy - cell * 0.34, Math.max(2, cell * 0.07), 0, Math.PI * 2); ctx.fill();
  }
  // Boat
  {
    const [x, y] = state.boat;
    const cx = ox + (x + 0.5) * cell, cy = oy + (y + 0.55) * cell + Math.sin(now / 450) * 2;
    ctx.fillStyle = '#7a4a21';
    ctx.beginPath();
    ctx.moveTo(cx - cell * 0.42, cy); ctx.lineTo(cx + cell * 0.42, cy);
    ctx.lineTo(cx + cell * 0.26, cy + cell * 0.26); ctx.lineTo(cx - cell * 0.26, cy + cell * 0.26);
    ctx.closePath(); ctx.fill();
    ctx.strokeStyle = '#e8dcc0'; ctx.lineWidth = Math.max(2, cell * 0.07);
    ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(cx, cy - cell * 0.52); ctx.stroke();
    ctx.fillStyle = state.charts.length ? '#9db3c4' : '#f2c14e';
    ctx.beginPath();
    ctx.moveTo(cx, cy - cell * 0.52); ctx.lineTo(cx + cell * 0.34, cy - cell * 0.2); ctx.lineTo(cx, cy - cell * 0.2);
    ctx.closePath(); ctx.fill();
  }
  // Eels
  for (const eel of state.eels) {
    const cx = ox + (eel.x + 0.5) * cell, cy = oy + (eel.y + 0.5) * cell;
    ctx.strokeStyle = '#1d5c46'; ctx.lineWidth = Math.max(3, cell * 0.16); ctx.lineCap = 'round';
    ctx.beginPath();
    for (let i = 0; i <= 4; i++) {
      const t = i / 4;
      const ex = cx - cell * 0.34 + t * cell * 0.68;
      const ey = cy + Math.sin(now / 160 + t * 5 + eel.x) * cell * 0.12;
      if (i === 0) ctx.moveTo(ex, ey); else ctx.lineTo(ex, ey);
    }
    ctx.stroke();
    ctx.fillStyle = '#d8ffe9';
    ctx.beginPath(); ctx.arc(cx + cell * 0.3, cy - cell * 0.06, Math.max(1.6, cell * 0.05), 0, Math.PI * 2); ctx.fill();
  }
  // Cartographer (interpolated step)
  {
    const p = state.player;
    const t = Math.min(1, p.moveT);
    const gx = p.px + (p.x - p.px) * t, gy = p.py + (p.y - p.py) * t;
    const cx = ox + (gx + 0.5) * cell, cy = oy + (gy + 0.5) * cell;
    const wet = isFlooded(state, p.x, p.y);
    ctx.fillStyle = 'rgba(0,0,0,0.3)';
    ctx.beginPath(); ctx.ellipse(cx, cy + cell * 0.34, cell * 0.26, cell * 0.1, 0, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#c0392b'; // coat
    ctx.beginPath(); ctx.arc(cx, cy + cell * 0.08, cell * 0.26, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#f2c9a0'; // head
    ctx.beginPath(); ctx.arc(cx, cy - cell * 0.18, cell * 0.17, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#e8b64c'; // sou'wester hat
    ctx.beginPath(); ctx.ellipse(cx, cy - cell * 0.28, cell * 0.27, cell * 0.1, 0, 0, Math.PI * 2); ctx.fill();
    ctx.fillRect(cx - cell * 0.15, cy - cell * 0.44, cell * 0.3, cell * 0.16);
    ctx.fillStyle = '#f6ead2'; // satchel of charts
    ctx.fillRect(cx + cell * 0.16, cy + cell * 0.02, cell * 0.18, cell * 0.24);
    if (wet) {
      ctx.strokeStyle = 'rgba(200,235,255,0.8)'; ctx.lineWidth = 1.6;
      ctx.beginPath(); ctx.ellipse(cx, cy + cell * 0.3, cell * (0.3 + 0.08 * Math.sin(now / 200)), cell * 0.12, 0, 0, Math.PI * 2); ctx.stroke();
    }
  }
  ctx.restore();
}

function drawHud(W, H) {
  ctx.fillStyle = 'rgba(6,18,28,0.92)'; ctx.fillRect(0, 0, W, 78);
  ctx.fillStyle = '#f2c14e';
  ctx.font = '700 20px Georgia, serif'; ctx.textAlign = 'left';
  ctx.fillText(`The Flood Cartographer — ${state.cfg.name}`, 16, 28);
  ctx.font = '15px system-ui, sans-serif'; ctx.fillStyle = '#d9e8f2';
  const mm = Math.floor(state.timeLeft / 60), ss = String(Math.floor(state.timeLeft % 60)).padStart(2, '0');
  ctx.fillText(`Charts ${state.chartsGot}/${state.cfg.charts}   Score ${totalScore + state.score}   Time ${mm}:${ss}   Tide ${'▮'.repeat(state.tide)}${'▯'.repeat(3 - state.tide)}${state.drainTimer > 0 ? ' (drained!)' : ''}`, 16, 54);
  // Breath bar
  const bw = Math.min(240, W * 0.3);
  ctx.fillStyle = '#23404f'; ctx.fillRect(W - bw - 16, 16, bw, 14);
  ctx.fillStyle = state.breath > 35 ? '#57c7a3' : '#e4572e';
  ctx.fillRect(W - bw - 16, 16, bw * Math.max(0, state.breath) / 100, 14);
  ctx.fillStyle = '#d9e8f2'; ctx.font = '12px system-ui, sans-serif'; ctx.textAlign = 'right';
  ctx.fillText('BREATH', W - 16, 46);
  ctx.textAlign = 'left'; ctx.font = '13px system-ui, sans-serif'; ctx.fillStyle = '#a9c6d8';
  if (state.message) ctx.fillText(state.message, 16, 72);
  else ctx.fillText('Arrows/WASD move · SPACE sluice · P pause · R restart · swipe/tap on touch', 16, 72);
}

function drawTitle(W, H, now) {
  // Decorative flooded lanes behind the title.
  for (let i = 0; i < 26; i++) {
    const y = H * 0.62 + i * 9;
    ctx.strokeStyle = `rgba(70,150,200,${0.16 - i * 0.005})`;
    ctx.lineWidth = 2; ctx.beginPath();
    for (let x = 0; x <= W; x += 24) {
      const yy = y + Math.sin(now / 500 + x / 90 + i) * 5;
      if (x === 0) ctx.moveTo(x, yy); else ctx.lineTo(x, yy);
    }
    ctx.stroke();
  }
  ctx.textAlign = 'center';
  ctx.fillStyle = '#f2c14e'; ctx.font = '700 54px Georgia, serif';
  ctx.fillText('THE FLOOD', W / 2, H * 0.24);
  ctx.fillText('CARTOGRAPHER', W / 2, H * 0.24 + 58);
  ctx.fillStyle = '#d9e8f2'; ctx.font = '18px Georgia, serif';
  ctx.fillText('The river is redrawing the town. Save the charts before it finishes.', W / 2, H * 0.24 + 104);
  ctx.font = '16px system-ui, sans-serif'; ctx.fillStyle = '#a9c6d8';
  const lines = [
    'Move: arrow keys / WASD / swipe      Sluice wheel: SPACE (or tap)',
    'Pips on a lane = its elevation. The tide floods low lanes first.',
    'Wading drains your breath. Deep water and eels are worse.',
    'Collect every chart, then reach the boat. Three districts.',
  ];
  lines.forEach((l, i) => ctx.fillText(l, W / 2, H * 0.52 + i * 28));
  ctx.fillStyle = '#57c7a3'; ctx.font = '700 20px system-ui, sans-serif';
  ctx.fillText('Press ENTER to start', W / 2, H * 0.52 + 140);
}

function drawOverlay(W, H, title, body, hint) {
  ctx.fillStyle = 'rgba(4,12,20,0.78)'; ctx.fillRect(0, 0, W, H);
  ctx.textAlign = 'center';
  ctx.fillStyle = '#f2c14e'; ctx.font = '700 42px Georgia, serif';
  ctx.fillText(title, W / 2, H * 0.42);
  ctx.fillStyle = '#d9e8f2'; ctx.font = '18px Georgia, serif';
  wrap(body, W / 2, H * 0.42 + 44, Math.min(640, W - 60), 26);
  ctx.fillStyle = '#57c7a3'; ctx.font = '700 17px system-ui, sans-serif';
  ctx.fillText(hint, W / 2, H * 0.42 + 130);
}
function wrap(text, cx, y, maxW, lh) {
  const words = text.split(' ');
  let line = '', yy = y;
  for (const w of words) {
    if (ctx.measureText(line + w).width > maxW) { ctx.fillText(line, cx, yy); yy += lh; line = ''; }
    line += w + ' ';
  }
  ctx.fillText(line, cx, yy);
}

// Tiny WebAudio bleeps — no assets, created on first user-driven event.
let audio = null;
function tone(freq, dur, type = 'sine', gain = 0.06, slide = 0) {
  try {
    if (!audio) audio = new (window.AudioContext || window.webkitAudioContext)();
    const t = audio.currentTime;
    const osc = audio.createOscillator(), g = audio.createGain();
    osc.type = type; osc.frequency.setValueAtTime(freq, t);
    if (slide) osc.frequency.exponentialRampToValueAtTime(Math.max(40, freq + slide), t + dur);
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(g).connect(audio.destination);
    osc.start(t); osc.stop(t + dur);
  } catch { /* sound is optional */ }
}
function sfx(ev) {
  if (shot) return;
  if (ev === 'step') tone(220, 0.05, 'triangle', 0.02);
  else if (ev === 'splash') tone(340, 0.14, 'sine', 0.05, -180);
  else if (ev === 'bump' || ev === 'deep') tone(110, 0.09, 'square', 0.03);
  else if (ev === 'chart') { tone(660, 0.12, 'sine', 0.06); setTimeout(() => tone(990, 0.16, 'sine', 0.06), 90); }
  else if (ev === 'drained') tone(180, 0.5, 'sawtooth', 0.04, 260);
  else if (ev === 'tide-up') tone(140, 0.45, 'sine', 0.07, 120);
  else if (ev === 'eel') tone(520, 0.18, 'square', 0.05, -320);
  else if (ev === 'won') [523, 659, 784, 1046].forEach((f, i) => setTimeout(() => tone(f, 0.22, 'triangle', 0.07), i * 130));
  else if (ev === 'lost') tone(300, 0.7, 'sine', 0.07, -200);
}

function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  shake = Math.max(0, shake - dt);
  update(dt);
  draw(now);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
