/* =====================================================
   SWEET MATCH SAGA — game.js
   Full game logic: canvas rendering, match-3, specials,
   powerups, levels, sound, touch/mouse controls
===================================================== */

'use strict';

/* ─── CONSTANTS ──────────────────────────── */
const COLS = 8, ROWS = 8;
const CANDY_TYPES = 6;
const SPECIAL_NONE   = 0;
const SPECIAL_HSTRIPE = 1;  // horizontal stripe
const SPECIAL_VSTRIPE = 2;  // vertical stripe
const SPECIAL_WRAP    = 3;  // wrapped (bomb)
const SPECIAL_COLOR   = 4;  // color bomb

const COLORS = [
  '#FF3860', // red
  '#FF8C00', // orange
  '#FFD700', // yellow
  '#00D68F', // green
  '#2979FF', // blue
  '#A259FF', // purple
];

const EMOJI = ['🍒','🍊','🍋','🍏','🫐','🍇'];

/* ─── LEVEL DEFINITIONS ──────────────────── */
const LEVELS = Array.from({length: 30}, (_, i) => {
  const n = i + 1;
  return {
    level:    n,
    moves:    Math.max(8, 24 - Math.floor(n * 0.5)),
    goal:     200 + n * 150,
    cols:     COLS,
    rows:     ROWS,
    powerups: { bomb: Math.max(0,2-Math.floor(n/8)), lightning: Math.max(0,2-Math.floor(n/10)), color: 1 },
  };
});

/* ─── SOUND ENGINE (Web Audio) ───────────── */
const SFX = (() => {
  let ctx = null;
  let enabled = true;

  function getCtx() {
    if (!ctx) ctx = new (window.AudioContext || window.webkitAudioContext)();
    return ctx;
  }

  function tone(freq, type, duration, gain=0.18, delay=0) {
    if (!enabled) return;
    try {
      const c = getCtx();
      const o = c.createOscillator();
      const g = c.createGain();
      o.connect(g); g.connect(c.destination);
      o.type = type;
      o.frequency.setValueAtTime(freq, c.currentTime + delay);
      o.frequency.exponentialRampToValueAtTime(freq * 0.5, c.currentTime + delay + duration);
      g.gain.setValueAtTime(gain, c.currentTime + delay);
      g.gain.exponentialRampToValueAtTime(0.001, c.currentTime + delay + duration);
      o.start(c.currentTime + delay);
      o.stop(c.currentTime + delay + duration);
    } catch(e){}
  }

  return {
    toggle(v) { enabled = v; },
    match(combo=1) {
      const base = 440 + combo * 60;
      tone(base,      'sine',     0.12, 0.18);
      tone(base*1.25, 'sine',     0.10, 0.14, 0.08);
      tone(base*1.5,  'sine',     0.08, 0.10, 0.16);
    },
    special() {
      tone(880, 'sawtooth', 0.05, 0.2);
      tone(1320,'sawtooth', 0.05, 0.15, 0.06);
      tone(1760,'sawtooth', 0.05, 0.12, 0.12);
    },
    swap() { tone(300, 'square', 0.04, 0.06); },
    noMatch() { tone(150, 'square', 0.15, 0.05); },
    win() {
      [523,659,784,1047].forEach((f,i)=> tone(f,'sine',0.3,0.2,i*0.12));
    },
    lose() { tone(200, 'sawtooth', 0.5, 0.15); tone(150,'sawtooth',0.5,0.1,0.2); },
    powerup() { tone(600,'triangle',0.15,0.2); tone(900,'triangle',0.15,0.15,0.1); },
  };
})();

/* ─── GAME STATE ─────────────────────────── */
let state = {
  board: [],
  score: 0,
  moves: 0,
  goal: 0,
  level: 1,
  powerups: { bomb:2, lightning:2, color:1 },
  selectedPowerup: null,
  selected: null,      // {r, c} first candy for swap
  animating: false,
  savedLevels: [],
};

/* ─── CANVAS SETUP ───────────────────────── */
let canvas, ctx2d, cellSize, boardOffX, boardOffY;

function initCanvas() {
  canvas = document.getElementById('gameCanvas');
  ctx2d  = canvas.getContext('2d');
  resizeCanvas();
  window.addEventListener('resize', resizeCanvas);
}

function resizeCanvas() {
  const wrap = document.querySelector('.board-wrap');
  const maxW  = wrap.clientWidth;
  const maxH  = wrap.clientHeight || window.innerHeight * 0.55;
  const size  = Math.floor(Math.min(maxW, maxH, 480) / COLS) * COLS;
  canvas.width  = size;
  canvas.height = size;
  cellSize = size / COLS;
  boardOffX = 0;
  boardOffY = 0;
  drawBoard();
}

/* ─── BOARD INIT ─────────────────────────── */
function newBoard() {
  state.board = [];
  for (let r = 0; r < ROWS; r++) {
    state.board[r] = [];
    for (let c = 0; c < COLS; c++) {
      state.board[r][c] = randCandy();
    }
  }
  // Remove initial matches
  for (let iter = 0; iter < 10; iter++) {
    const matches = findMatches();
    if (matches.length === 0) break;
    matches.forEach(({r,c}) => { state.board[r][c].type = randomType(); });
  }
}

function randCandy(type=null) {
  return { type: type !== null ? type : randomType(), special: SPECIAL_NONE, scale: 1, alpha: 1 };
}

function randomType() { return Math.floor(Math.random() * CANDY_TYPES); }

/* ─── DRAWING ────────────────────────────── */
const GLOW_COLORS = [...COLORS];

function drawBoard() {
  if (!ctx2d) return;
  ctx2d.clearRect(0,0,canvas.width,canvas.height);

  // Board background
  const bg = ctx2d.createLinearGradient(0,0,0,canvas.height);
  bg.addColorStop(0, '#1A1040');
  bg.addColorStop(1, '#0D0820');
  ctx2d.fillStyle = bg;
  roundRect(ctx2d, 0, 0, canvas.width, canvas.height, 20);
  ctx2d.fill();

  // Grid lines
  ctx2d.strokeStyle = 'rgba(255,255,255,0.04)';
  ctx2d.lineWidth = 1;
  for (let r = 1; r < ROWS; r++) {
    ctx2d.beginPath();
    ctx2d.moveTo(0, r*cellSize);
    ctx2d.lineTo(canvas.width, r*cellSize);
    ctx2d.stroke();
  }
  for (let c = 1; c < COLS; c++) {
    ctx2d.beginPath();
    ctx2d.moveTo(c*cellSize, 0);
    ctx2d.lineTo(c*cellSize, canvas.height);
    ctx2d.stroke();
  }

  // Candies
  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      const candy = state.board[r][c];
      if (!candy) continue;
      drawCandy(c, r, candy);
    }
  }

  // Selection highlight
  if (state.selected) {
    const {r, c} = state.selected;
    const x = c * cellSize, y = r * cellSize;
    ctx2d.save();
    ctx2d.strokeStyle = '#FFD700';
    ctx2d.lineWidth = 3;
    ctx2d.shadowColor = '#FFD700';
    ctx2d.shadowBlur = 12;
    roundRect(ctx2d, x+3, y+3, cellSize-6, cellSize-6, 10);
    ctx2d.stroke();
    ctx2d.restore();
  }
}

function drawCandy(c, r, candy) {
  const x = c * cellSize + cellSize/2;
  const y = r * cellSize + cellSize/2;
  const radius = (cellSize * 0.38) * (candy.scale || 1);
  const alpha = candy.alpha !== undefined ? candy.alpha : 1;

  ctx2d.save();
  ctx2d.globalAlpha = alpha;
  ctx2d.translate(x, y);

  const color = COLORS[candy.type];
  const lighter = lighten(color, 40);
  const darker  = darken(color, 30);

  // Glow for specials
  if (candy.special !== SPECIAL_NONE) {
    ctx2d.shadowColor = color;
    ctx2d.shadowBlur = 18;
  }

  // Circle body
  const grad = ctx2d.createRadialGradient(-radius*0.3,-radius*0.3,radius*0.1, 0,0,radius);
  grad.addColorStop(0, lighter);
  grad.addColorStop(0.6, color);
  grad.addColorStop(1, darker);
  ctx2d.beginPath();
  ctx2d.arc(0, 0, radius, 0, Math.PI*2);
  ctx2d.fillStyle = grad;
  ctx2d.fill();

  // Shine
  ctx2d.beginPath();
  ctx2d.arc(-radius*0.28, -radius*0.28, radius*0.22, 0, Math.PI*2);
  ctx2d.fillStyle = 'rgba(255,255,255,0.55)';
  ctx2d.fill();

  // Special decorators
  if (candy.special === SPECIAL_HSTRIPE) {
    ctx2d.strokeStyle = 'rgba(255,255,255,0.75)';
    ctx2d.lineWidth = 3;
    for (let i = -1; i <= 1; i++) {
      ctx2d.beginPath();
      ctx2d.moveTo(-radius, i*4);
      ctx2d.lineTo( radius, i*4);
      ctx2d.stroke();
    }
  } else if (candy.special === SPECIAL_VSTRIPE) {
    ctx2d.strokeStyle = 'rgba(255,255,255,0.75)';
    ctx2d.lineWidth = 3;
    for (let i = -1; i <= 1; i++) {
      ctx2d.beginPath();
      ctx2d.moveTo(i*4, -radius);
      ctx2d.lineTo(i*4,  radius);
      ctx2d.stroke();
    }
  } else if (candy.special === SPECIAL_WRAP) {
    ctx2d.strokeStyle = 'rgba(255,255,255,0.8)';
    ctx2d.lineWidth = 2.5;
    ctx2d.beginPath();
    ctx2d.arc(0, 0, radius*0.6, 0, Math.PI*2);
    ctx2d.stroke();
    ctx2d.beginPath();
    ctx2d.moveTo(-radius*0.55, 0);
    ctx2d.lineTo( radius*0.55, 0);
    ctx2d.moveTo(0, -radius*0.55);
    ctx2d.lineTo(0,  radius*0.55);
    ctx2d.stroke();
  } else if (candy.special === SPECIAL_COLOR) {
    // Rainbow ring
    for (let i = 0; i < 6; i++) {
      ctx2d.beginPath();
      ctx2d.arc(0, 0, radius*0.65, i*Math.PI/3, (i+1)*Math.PI/3);
      ctx2d.strokeStyle = COLORS[i];
      ctx2d.lineWidth = 5;
      ctx2d.stroke();
    }
  }

  // Emoji
  const fontSize = Math.max(10, cellSize * 0.34);
  ctx2d.font = `${fontSize}px serif`;
  ctx2d.textAlign = 'center';
  ctx2d.textBaseline = 'middle';
  ctx2d.shadowBlur = 0;
  ctx2d.fillText(EMOJI[candy.type], 0, 2);

  ctx2d.restore();
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x+r, y);
  ctx.lineTo(x+w-r, y);
  ctx.quadraticCurveTo(x+w, y, x+w, y+r);
  ctx.lineTo(x+w, y+h-r);
  ctx.quadraticCurveTo(x+w, y+h, x+w-r, y+h);
  ctx.lineTo(x+r, y+h);
  ctx.quadraticCurveTo(x, y+h, x, y+h-r);
  ctx.lineTo(x, y+r);
  ctx.quadraticCurveTo(x, y, x+r, y);
  ctx.closePath();
}

function lighten(hex, amt) {
  const [r,g,b] = hexToRgb(hex);
  return `rgb(${Math.min(255,r+amt)},${Math.min(255,g+amt)},${Math.min(255,b+amt)})`;
}
function darken(hex, amt) {
  const [r,g,b] = hexToRgb(hex);
  return `rgb(${Math.max(0,r-amt)},${Math.max(0,g-amt)},${Math.max(0,b-amt)})`;
}
function hexToRgb(hex) {
  const h = hex.replace('#','');
  return [parseInt(h.slice(0,2),16),parseInt(h.slice(2,4),16),parseInt(h.slice(4,6),16)];
}

/* ─── MATCH FINDING ──────────────────────── */
function findMatches() {
  const matched = new Set();
  // Horizontal
  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS-2; c++) {
      const t = state.board[r][c].type;
      if (t === state.board[r][c+1].type && t === state.board[r][c+2].type) {
        let end = c+2;
        while (end+1 < COLS && state.board[r][end+1].type === t) end++;
        for (let k = c; k <= end; k++) matched.add(`${r},${k}`);
        c = end;
      }
    }
  }
  // Vertical
  for (let c = 0; c < COLS; c++) {
    for (let r = 0; r < ROWS-2; r++) {
      const t = state.board[r][c].type;
      if (t === state.board[r+1][c].type && t === state.board[r+2][c].type) {
        let end = r+2;
        while (end+1 < ROWS && state.board[end+1][c].type === t) end++;
        for (let k = r; k <= end; k++) matched.add(`${k},${c}`);
        r = end;
      }
    }
  }
  return [...matched].map(s => { const [r,c]=s.split(','); return {r:+r,c:+c}; });
}

/* ─── MATCH GROUPS ───────────────────────── */
function findMatchGroups() {
  const visited = new Set();
  const groups = [];

  function expand(r, c, type, group) {
    const key = `${r},${c}`;
    if (visited.has(key)) return;
    if (r<0||r>=ROWS||c<0||c>=COLS) return;
    if (state.board[r][c].type !== type) return;
    visited.add(key);
    group.push({r,c});
    expand(r-1,c,type,group);
    expand(r+1,c,type,group);
    expand(r,c-1,type,group);
    expand(r,c+1,type,group);
  }

  const matched = findMatches();
  matched.forEach(({r,c}) => {
    const key = `${r},${c}`;
    if (!visited.has(key)) {
      const group = [];
      expand(r, c, state.board[r][c].type, group);
      if (group.length >= 3) groups.push(group);
    }
  });

  return groups;
}

/* ─── SWAP ───────────────────────────────── */
function trySwap(r1,c1,r2,c2) {
  SFX.swap();
  // Swap
  [state.board[r1][c1], state.board[r2][c2]] = [state.board[r2][c2], state.board[r1][c1]];
  const groups = findMatchGroups();
  if (groups.length === 0) {
    // Swap back
    [state.board[r1][c1], state.board[r2][c2]] = [state.board[r2][c2], state.board[r1][c1]];
    SFX.noMatch();
    shakeCanvas();
    return false;
  }
  state.moves--;
  updateHUD();
  state.animating = true;
  processMatches(groups, 0, () => {
    state.animating = false;
    updateHUD();
    checkWinLose();
  });
  return true;
}

/* ─── MATCH PROCESSING ───────────────────── */
function processMatches(groups, comboCount, done) {
  if (groups.length === 0) { done(); return; }

  const points = groups.reduce((sum,g) => sum + scoreForGroup(g, comboCount), 0);
  state.score += points;
  SFX.match(comboCount+1);

  // Determine specials to create
  const specialsToCreate = [];
  groups.forEach(group => {
    const len = group.length;
    if (len === 5) {
      const center = group[2];
      specialsToCreate.push({ r:center.r, c:center.c, special: SPECIAL_COLOR, type: state.board[center.r][center.c].type });
    } else if (len === 4) {
      const center = group[1];
      // Check if horizontal or vertical
      const isH = group[0].r === group[1].r;
      specialsToCreate.push({ r:center.r, c:center.c, special: isH ? SPECIAL_HSTRIPE : SPECIAL_VSTRIPE, type: state.board[center.r][center.c].type });
    } else if (len >= 7) {
      const center = group[Math.floor(len/2)];
      specialsToCreate.push({ r:center.r, c:center.c, special: SPECIAL_WRAP, type: state.board[center.r][center.c].type });
    }
  });

  // Collect all cells to remove
  const toRemove = new Set();
  const specialExplosions = [];

  groups.forEach(group => {
    group.forEach(({r,c}) => {
      const candy = state.board[r][c];
      if (candy.special === SPECIAL_HSTRIPE) {
        for (let cc=0; cc<COLS; cc++) toRemove.add(`${r},${cc}`);
        SFX.special();
      } else if (candy.special === SPECIAL_VSTRIPE) {
        for (let rr=0; rr<ROWS; rr++) toRemove.add(`${rr},${c}`);
        SFX.special();
      } else if (candy.special === SPECIAL_WRAP) {
        for (let dr=-1; dr<=1; dr++) for (let dc=-1; dc<=1; dc++) {
          if (r+dr>=0&&r+dr<ROWS&&c+dc>=0&&c+dc<COLS) toRemove.add(`${r+dr},${c+dc}`);
        }
        SFX.special();
      } else if (candy.special === SPECIAL_COLOR) {
        // Explode all of one type — pick the most common
        const typeCounts = Array(CANDY_TYPES).fill(0);
        for (let rr=0; rr<ROWS; rr++) for (let cc=0; cc<COLS; cc++) typeCounts[state.board[rr][cc].type]++;
        const targetType = typeCounts.indexOf(Math.max(...typeCounts));
        for (let rr=0; rr<ROWS; rr++) for (let cc=0; cc<COLS; cc++) {
          if (state.board[rr][cc].type === targetType) toRemove.add(`${rr},${cc}`);
        }
        SFX.special();
      } else {
        toRemove.add(`${r},${c}`);
      }
    });
  });

  // Animate removal
  animateRemoval([...toRemove].map(s=>{const[r,c]=s.split(',');return{r:+r,c:+c};}), () => {
    // Remove cells
    toRemove.forEach(key => {
      const [r,c] = key.split(',').map(Number);
      state.board[r][c] = null;
    });

    // Place specials
    specialsToCreate.forEach(({r,c,special,type}) => {
      if (!toRemove.has(`${r},${c}`)) return;
      state.board[r][c] = { type, special, scale:1, alpha:1 };
    });

    showFloatingScore(points, comboCount);
    gravity(() => {
      fillBoard(() => {
        const nextGroups = findMatchGroups();
        if (nextGroups.length > 0) {
          processMatches(nextGroups, comboCount+1, done);
        } else {
          done();
        }
      });
    });
  });
}

function scoreForGroup(group, combo) {
  return group.length * 30 * (combo+1) * (group.length >= 5 ? 5 : group.length >= 4 ? 2 : 1);
}

/* ─── ANIMATIONS ─────────────────────────── */
function animateRemoval(cells, done) {
  let frame = 0;
  const FRAMES = 12;
  function tick() {
    cells.forEach(({r,c}) => {
      if (state.board[r][c]) {
        state.board[r][c].scale = 1 - (frame/FRAMES)*0.9;
        state.board[r][c].alpha = 1 - (frame/FRAMES);
      }
    });
    drawBoard();
    frame++;
    if (frame <= FRAMES) requestAnimationFrame(tick);
    else done();
  }
  requestAnimationFrame(tick);
}

function gravity(done) {
  // Drop candies down
  for (let c = 0; c < COLS; c++) {
    let empty = ROWS-1;
    for (let r = ROWS-1; r >= 0; r--) {
      if (state.board[r][c] !== null) {
        state.board[empty][c] = state.board[r][c];
        if (empty !== r) state.board[r][c] = null;
        empty--;
      }
    }
  }
  animateFall(done);
}

function animateFall(done) {
  let frame = 0;
  const FRAMES = 10;
  function tick() {
    drawBoard();
    frame++;
    if (frame <= FRAMES) requestAnimationFrame(tick);
    else done();
  }
  requestAnimationFrame(tick);
}

function fillBoard(done) {
  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      if (!state.board[r][c]) {
        state.board[r][c] = randCandy();
      }
    }
  }
  animateFall(done);
}

/* ─── FLOATING TEXT ──────────────────────── */
function showFloatingScore(pts, combo) {
  const el = document.createElement('div');
  el.className = 'float-text';
  const colors = ['#FFD700','#00D68F','#FF61AB','#A259FF','#2979FF'];
  el.style.color = colors[Math.min(combo, colors.length-1)];
  el.textContent = (combo > 0 ? `x${combo+1} ` : '') + `+${pts}`;
  el.style.left = Math.random() * 60 + 20 + '%';
  el.style.top  = Math.random() * 40 + 20 + '%';
  document.getElementById('floatingTexts').appendChild(el);
  setTimeout(() => el.remove(), 900);
}

/* ─── POWERUPS ───────────────────────────── */
function activatePowerup(type) {
  if (state.animating) return;
  if (state.powerups[type] <= 0) return;
  if (state.selectedPowerup === type) {
    state.selectedPowerup = null;
    updatePowerupUI();
    return;
  }
  state.selectedPowerup = type;
  updatePowerupUI();
}

function usePowerupAt(r, c) {
  const type = state.selectedPowerup;
  state.selectedPowerup = null;

  if (type === 'bomb') {
    state.powerups.bomb--;
    SFX.powerup();
    const toRemove = [];
    for (let dr=-1; dr<=1; dr++) for (let dc=-1; dc<=1; dc++) {
      const nr=r+dr, nc=c+dc;
      if (nr>=0&&nr<ROWS&&nc>=0&&nc<COLS) toRemove.push({r:nr,c:nc});
    }
    animateRemoval(toRemove, () => {
      toRemove.forEach(({r,c}) => { state.board[r][c] = null; });
      state.score += toRemove.length * 40;
      gravity(() => fillBoard(() => {
        const groups = findMatchGroups();
        if (groups.length) processMatches(groups, 0, () => { state.animating=false; updateHUD(); checkWinLose(); });
        else { state.animating=false; updateHUD(); checkWinLose(); }
      }));
    });
  } else if (type === 'lightning') {
    state.powerups.lightning--;
    SFX.powerup();
    const toRemove = [];
    for (let cc=0; cc<COLS; cc++) toRemove.push({r,c:cc});
    for (let rr=0; rr<ROWS; rr++) if (rr!==r) toRemove.push({r:rr,c});
    animateRemoval(toRemove, () => {
      toRemove.forEach(({r,c}) => { state.board[r][c] = null; });
      state.score += toRemove.length * 40;
      gravity(() => fillBoard(() => {
        const groups = findMatchGroups();
        if (groups.length) processMatches(groups, 0, () => { state.animating=false; updateHUD(); checkWinLose(); });
        else { state.animating=false; updateHUD(); checkWinLose(); }
      }));
    });
  } else if (type === 'color') {
    state.powerups.color--;
    SFX.powerup();
    const targetType = state.board[r][c].type;
    const toRemove = [];
    for (let rr=0; rr<ROWS; rr++) for (let cc=0; cc<COLS; cc++) {
      if (state.board[rr][cc] && state.board[rr][cc].type === targetType) toRemove.push({r:rr,c:cc});
    }
    animateRemoval(toRemove, () => {
      toRemove.forEach(({r,c}) => { state.board[r][c] = null; });
      state.score += toRemove.length * 60;
      gravity(() => fillBoard(() => {
        const groups = findMatchGroups();
        if (groups.length) processMatches(groups, 0, () => { state.animating=false; updateHUD(); checkWinLose(); });
        else { state.animating=false; updateHUD(); checkWinLose(); }
      }));
    });
  }

  state.moves--;
  updateHUD();
  updatePowerupUI();
}

function updatePowerupUI() {
  ['bomb','lightning','color'].forEach(type => {
    const btn = document.getElementById(type==='bomb'?'puBomb':type==='lightning'?'puLightning':'puColorBomb');
    btn.classList.toggle('selected', state.selectedPowerup === type);
  });
  document.getElementById('puBombCount').textContent = state.powerups.bomb;
  document.getElementById('puLightCount').textContent = state.powerups.lightning;
  document.getElementById('puColorCount').textContent = state.powerups.color;
  document.getElementById('puBomb').disabled = state.powerups.bomb <= 0;
  document.getElementById('puLightning').disabled = state.powerups.lightning <= 0;
  document.getElementById('puColorBomb').disabled = state.powerups.color <= 0;
}

/* ─── HUD ────────────────────────────────── */
function updateHUD() {
  document.getElementById('hudLevel').textContent = state.level;
  document.getElementById('hudScore').textContent = state.score.toLocaleString();
  document.getElementById('hudMoves').textContent = state.moves;
  document.getElementById('hudGoal').textContent  = state.goal.toLocaleString();
  const pct = Math.min(100, Math.round(state.score/state.goal*100));
  document.getElementById('progressBar').style.width = pct + '%';
  document.getElementById('progressLabel').textContent = pct + '%';
}

/* ─── WIN / LOSE ─────────────────────────── */
function checkWinLose() {
  if (state.score >= state.goal) {
    setTimeout(showWin, 300);
  } else if (state.moves <= 0) {
    setTimeout(showLose, 300);
  }
}

function showWin() {
  SFX.win();
  const stars = state.score >= state.goal * 1.5 ? 3 : state.score >= state.goal * 1.2 ? 2 : 1;

  // Save progress
  const saved = getSavedLevels();
  const prev = saved[state.level-1] || {stars:0, score:0};
  saved[state.level-1] = { stars: Math.max(prev.stars,stars), score: Math.max(prev.score, state.score), unlocked: true };
  if (state.level < LEVELS.length && !saved[state.level]) saved[state.level] = {stars:0, score:0, unlocked:true};
  saveLevels(saved);

  document.getElementById('winStars').textContent = '⭐'.repeat(stars) + '☆'.repeat(3-stars);
  document.getElementById('winScore').textContent = state.score.toLocaleString();
  document.getElementById('winMoves').textContent = state.moves;
  showScreen('screen-win');
}

function showLose() {
  SFX.lose();
  document.getElementById('loseScore').textContent = state.score.toLocaleString();
  document.getElementById('loseGoal').textContent  = state.goal.toLocaleString();
  showScreen('screen-lose');
}

/* ─── CANVAS INPUT ───────────────────────── */
function getCellFromEvent(e) {
  const rect = canvas.getBoundingClientRect();
  let x, y;
  if (e.touches) {
    x = e.touches[0].clientX - rect.left;
    y = e.touches[0].clientY - rect.top;
  } else {
    x = e.clientX - rect.left;
    y = e.clientY - rect.top;
  }
  // Scale to canvas coords
  const scaleX = canvas.width / rect.width;
  const scaleY = canvas.height / rect.height;
  x *= scaleX; y *= scaleY;
  const c = Math.floor(x / cellSize);
  const r = Math.floor(y / cellSize);
  if (r<0||r>=ROWS||c<0||c>=COLS) return null;
  return {r, c};
}

let touchStart = null;

function handleDown(e) {
  e.preventDefault();
  if (state.animating) return;
  const cell = getCellFromEvent(e);
  if (!cell) return;

  if (state.selectedPowerup) {
    usePowerupAt(cell.r, cell.c);
    return;
  }

  touchStart = { ...cell, x: e.touches?.[0]?.clientX ?? e.clientX, y: e.touches?.[0]?.clientY ?? e.clientY };
  state.selected = cell;
  drawBoard();
}

function handleMove(e) {
  e.preventDefault();
}

function handleUp(e) {
  e.preventDefault();
  if (!touchStart || state.animating) return;

  const endX = e.changedTouches?.[0]?.clientX ?? e.clientX;
  const endY = e.changedTouches?.[0]?.clientY ?? e.clientY;
  const dx = endX - touchStart.x;
  const dy = endY - touchStart.y;
  const minSwipe = 20;

  let dr=0, dc=0;
  if (Math.abs(dx) > Math.abs(dy) && Math.abs(dx) > minSwipe) {
    dc = dx > 0 ? 1 : -1;
  } else if (Math.abs(dy) > Math.abs(dx) && Math.abs(dy) > minSwipe) {
    dr = dy > 0 ? 1 : -1;
  }

  const {r, c} = touchStart;
  const nr = r+dr, nc = c+dc;

  if ((dr !== 0 || dc !== 0) && nr>=0 && nr<ROWS && nc>=0 && nc<COLS) {
    state.selected = null;
    trySwap(r,c,nr,nc);
  } else {
    // Tap — if same cell selected, deselect; else try swap
    if (state.selected && (state.selected.r !== r || state.selected.c !== c)) {
      const prev = state.selected;
      if (Math.abs(prev.r-r)+Math.abs(prev.c-c) === 1) {
        state.selected = null;
        trySwap(prev.r, prev.c, r, c);
      } else {
        state.selected = {r, c};
        drawBoard();
      }
    }
  }

  touchStart = null;
}

function shakeCanvas() {
  canvas.classList.add('shake');
  setTimeout(() => canvas.classList.remove('shake'), 400);
}

/* ─── SCREEN MANAGEMENT ──────────────────── */
function showScreen(id) {
  document.querySelectorAll('.screen').forEach(s => s.classList.remove('active'));
  document.getElementById(id).classList.add('active');
}

/* ─── LEVELS SCREEN ──────────────────────── */
function buildLevelsGrid() {
  const grid = document.getElementById('levelsGrid');
  grid.innerHTML = '';
  const saved = getSavedLevels();

  LEVELS.forEach((lv, i) => {
    const btn = document.createElement('button');
    btn.className = 'level-btn';
    const data = saved[i];
    const unlocked = i === 0 || (saved[i-1] && saved[i-1].unlocked);
    const stars = data?.stars || 0;
    const completed = stars > 0;

    if (!unlocked) btn.classList.add('locked');
    if (completed) btn.classList.add('completed');

    btn.innerHTML = `<span class="lv-num">${lv.level}</span><span class="lv-stars">${'⭐'.repeat(stars)}${'☆'.repeat(3-stars)}</span>`;

    if (unlocked) {
      btn.addEventListener('click', () => startLevel(i));
    }
    grid.appendChild(btn);
  });
}

function getSavedLevels() {
  try { return JSON.parse(localStorage.getItem('sms_levels') || '[]'); }
  catch { return []; }
}
function saveLevels(data) {
  try { localStorage.setItem('sms_levels', JSON.stringify(data)); }
  catch {}
}

/* ─── START LEVEL ────────────────────────── */
function startLevel(idx) {
  const lv = LEVELS[idx];
  state.level   = lv.level;
  state.moves   = lv.moves;
  state.goal    = lv.goal;
  state.score   = 0;
  state.selected = null;
  state.selectedPowerup = null;
  state.animating = false;
  state.powerups = { ...lv.powerups };
  newBoard();
  updateHUD();
  updatePowerupUI();
  showScreen('screen-game');
  resizeCanvas();
  drawBoard();
}

/* ─── CANDY RAIN (MENU) ──────────────────── */
function buildCandyRain() {
  const container = document.getElementById('candyRain');
  container.innerHTML = '';
  const items = ['🍒','🍊','🍋','🍏','🫐','🍇','⭐','💎','🍭','🍬','🌈','✨'];
  for (let i = 0; i < 24; i++) {
    const el = document.createElement('div');
    el.className = 'candy-drop';
    el.textContent = items[Math.floor(Math.random()*items.length)];
    el.style.left = Math.random()*100 + '%';
    el.style.fontSize = (20+Math.random()*20) + 'px';
    const dur = 4 + Math.random() * 6;
    const delay = -Math.random() * 8;
    el.style.animationDuration = dur + 's';
    el.style.animationDelay = delay + 's';
    el.style.opacity = 0.4 + Math.random()*0.5;
    container.appendChild(el);
  }
}

/* ─── INIT ───────────────────────────────── */
function init() {
  initCanvas();
  buildCandyRain();

  // Sound toggle
  document.getElementById('soundToggle').addEventListener('change', e => {
    SFX.toggle(e.target.checked);
  });

  // Menu buttons
  document.getElementById('btnPlay').addEventListener('click', () => {
    const saved = getSavedLevels();
    let idx = 0;
    for (let i = saved.length-1; i >= 0; i--) {
      if (saved[i]?.stars > 0) { idx = Math.min(i+1, LEVELS.length-1); break; }
    }
    startLevel(idx);
  });

  document.getElementById('btnLevels').addEventListener('click', () => {
    buildLevelsGrid();
    showScreen('screen-levels');
  });

  document.getElementById('backFromLevels').addEventListener('click', () => showScreen('screen-menu'));
  document.getElementById('backFromGame').addEventListener('click', () => showScreen('screen-menu'));

  // Win/Lose buttons
  document.getElementById('btnNextLevel').addEventListener('click', () => {
    const idx = Math.min(state.level, LEVELS.length-1);
    startLevel(idx);
  });
  document.getElementById('btnBackLevels').addEventListener('click', () => { buildLevelsGrid(); showScreen('screen-levels'); });
  document.getElementById('btnRetry').addEventListener('click', () => startLevel(state.level-1));
  document.getElementById('btnBackLevels2').addEventListener('click', () => { buildLevelsGrid(); showScreen('screen-levels'); });

  // Powerup buttons
  document.getElementById('puBomb').addEventListener('click', () => activatePowerup('bomb'));
  document.getElementById('puLightning').addEventListener('click', () => activatePowerup('lightning'));
  document.getElementById('puColorBomb').addEventListener('click', () => activatePowerup('color'));

  // Canvas events
  canvas.addEventListener('mousedown',  handleDown,  { passive: false });
  canvas.addEventListener('mousemove',  handleMove,  { passive: false });
  canvas.addEventListener('mouseup',    handleUp,    { passive: false });
  canvas.addEventListener('touchstart', handleDown,  { passive: false });
  canvas.addEventListener('touchmove',  handleMove,  { passive: false });
  canvas.addEventListener('touchend',   handleUp,    { passive: false });

  // Show menu
  showScreen('screen-menu');

  // Unlock level 1 if fresh
  const saved = getSavedLevels();
  if (!saved[0]) { saved[0] = { stars:0, score:0, unlocked:true }; saveLevels(saved); }
}

window.addEventListener('DOMContentLoaded', init);