







const C = DCFG.consts;
const ROUNDS = C.modeOperationRoundNumber || 10;
const pad2 = (n) => String(n).padStart(2, '0');
const mmss = (s) => `${pad2(Math.floor(s / 60))}:${pad2(Math.floor(s % 60))}`;
const fmt = (n) => Math.round(n).toLocaleString('en-US');
const fmtW = (n) => (n >= 100000 ? (n / 10000).toFixed(n % 10000 ? 1 : 0) + '万' : String(Math.round(n)));
const sgn = (n) => (n > 0 ? '+' : n < 0 ? '-' : '+') + Math.abs(Math.round(n));

const esc = (t) => String(t == null ? '' : t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const shuffle = (a) => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
function modeOf(id) {
  const m = DCFG.modes[id];
  return { id, key: id === 'soloOperation' ? 'solo' : m.modeType === 'STAND' ? 'stand' : 'gift', name: m.modeShortName, en: m.modeEnName,
    multi: m.isMultiPlayer, room: m.isRoom, n: m.maxPlayer, channel: m.modeAvatarName, subs: m.modeAvatarText, desc1: m.modeTarget,
    desc2: m.modeDesc, record: m.modeRecordDesc, bonus: id === 'multiOperationMatch', type: m.modeType, locked: null };
}
const byOrder = (a, b) => a.innerSortId - b.innerSortId;
const MODES_MATCH = Object.values(DCFG.modes).filter((m) => !m.isRoom).sort(byOrder).map((m) => modeOf(m.modeId));
const MODES_ROOM = Object.values(DCFG.modes).filter((m) => m.isRoom).sort(byOrder).map((m) => modeOf(m.modeId));
const MODES = [...MODES_MATCH, ...MODES_ROOM];

const roundsOf = (mode) => roundTable(mode.id);
const isSolo = () => G.mode.id === 'soloOperation';
let ME_NAME = '博士', ME_TAG = '#' + (1000 + Math.floor(Math.random() * 9000));
let players = [], me = null;


const G = { round: 0, mode: MODES_MATCH.find((m) => m.id === 'multiOperationMatch'), log: [], records: {} };
const standMode = () => isStand(G.mode.id);

function newPlayers() {
  const icons = shuffle(POOL.filter((f) => f.icon).map(iconUri)), stand = standMode();
  const mk = (id, name, tag, avatar, npc) => ({ id, name, tag, avatar, me: !npc, human: !npc, npc, pts: C.modeOperationInitialScore || 10000, out: false, outRound: 0,
    streak: 0, stats: { all: 0, normal: 0, skip: 0, forced: 0 }, choice: null, change: 0, played: 0, left: false, ...(stand ? standSeat() : {}) });
  
  const who = AUTH.user;
  me = mk('me', (who && who.name) || ME_NAME, ME_TAG, who ? avatarUri(who.avatar) : icons[0], null);
  
  
  const pool = Object.values(DCFG.npcs), chosen = [];
  while (chosen.length < Math.min(stand ? G.mode.n - 1 : 7, pool.length)) chosen.push(pickWeighted(pool.filter((x) => !chosen.includes(x)), (x) => x.npcProb || 1, Math.random));
  players = [me, ...chosen.map((n, i) => mk('n' + (i + 1), n.name, '#' + (1000 + Math.floor(Math.random() * 9000)), icons[(i + 1) % icons.length], n))];
}
const ranked = () => players.slice().sort((a, b) => (a.out !== b.out ? (a.out ? 1 : -1) : a.out ? b.outRound - a.outRound || b.pts - a.pts : b.pts - a.pts));
const rankOf = (p) => ranked().indexOf(p) + 1;


function toast(msg, sec = 2.2) {
  REPORT.note('toast', msg);
  const el = $('toast');
  el.textContent = msg; el.classList.add('on');
  clearTimeout(toast.h); toast.h = setTimeout(() => el.classList.remove('on'), sec * 1000);
}
function phase(txt) { $('phase').textContent = txt; REPORT.note('phase', txt); }
const spinners = [];
function spin(s, degPerSec) { if (s) spinners.push({ s, v: degPerSec }); }
function tickSpinners(dt) { for (const x of spinners) if (!x.s.scr.dead) x.s.rt.rotz += x.v * dt; for (let i = spinners.length - 1; i >= 0; i--) if (spinners[i].s.scr.dead) spinners.splice(i, 1); }

function injectImg(s, uri, cls = 'inj') {
  if (!s) return null;
  let d = s.el.querySelector(':scope > .' + cls);
  if (!d) { d = document.createElement('div'); d.className = cls; s.el.appendChild(d); }
  d.style.backgroundImage = uri ? `url(${uri})` : 'none';
  return d;
}

function stack(items, h, gap = 4, ax = 0.5) {
  items.forEach((s, i) => { s.rt.amin = [ax, 1]; s.rt.amax = [ax, 1]; s.rt.pivot = [ax, 1]; s.rt.pos = [0, -i * (h + gap)]; });
}



function scrollable(viewport, content, total) {
  const el = viewport.el, lim = (y) => clamp(y, 0, Math.max(0, (typeof total === 'function' ? total() : total) - (viewport.h || 0)));
  el.classList.add('hot'); el.style.cursor = 'grab'; el.style.touchAction = 'none';
  el.addEventListener('wheel', (e) => { e.preventDefault(); content.rt.pos[1] = lim(content.rt.pos[1] + e.deltaY * 0.5); }, { passive: false });
  let drag = null;
  el.onpointerdown = (e) => { drag = { x: e.clientX, y: e.clientY, p: content.rt.pos[1], id: e.pointerId, moved: false }; };
  el.onpointermove = (e) => {
    if (!drag) return;
    
    const dy = FRAME.delta(e.clientX - drag.x, e.clientY - drag.y)[1];
    if (!drag.moved && Math.abs(dy) * stageK > 6) { drag.moved = true; el.setPointerCapture(drag.id); }
    if (drag.moved) content.rt.pos[1] = lim(drag.p - dy);
  };
  el.onpointerup = el.onpointercancel = () => { drag = null; };
  return (y) => { content.rt.pos[1] = lim(y); };
}
async function fadeOut(scr, sec = 0.25) {
  const r = scr.root, a0 = r.alpha;
  for (let t = 0; t < sec; t += 1 / 60) { r.alpha = a0 * (1 - t / sec); await wait(1 / 60); }
  scr.close();
}





const WIPE = { cell: 40, cols: 32, rows: 18, thr: null, ink: '#161616', yellow: '#f6e033' };

function wipeSize(cv) {
  const W = FRAME.sw, H = FRAME.sh, cols = Math.ceil(W / WIPE.cell), rows = Math.ceil(H / WIPE.cell);
  if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H; }
  if (cols !== WIPE.cols || rows !== WIPE.rows) Object.assign(WIPE, { cols, rows, thr: null });
}
function wipeThresholds() {
  if (WIPE.thr) return WIPE.thr;
  const { cols, rows } = WIPE, thr = new Float32Array(cols * rows);
  let noise = null;
  try {
    const im = wipeImg, c = document.createElement('canvas'); c.width = c.height = 64;
    const x = c.getContext('2d'); x.drawImage(im, 0, 0, 64, 64); noise = x.getImageData(0, 0, 64, 64).data;
  } catch (e) {  }
  const rnd = mulberry32(7741);
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    
    const nx = Math.floor((c / cols * 4.36 % 1) * 64), ny = Math.floor((r / rows * 4 % 1) * 64);
    const n = noise ? (noise[(ny * 64 + nx) * 4] / 255 - 0.33) / 0.62 : rnd();
    const ramp = c / (cols - 1) * 0.86 + (1 - r / (rows - 1)) * 0.14;
    thr[r * cols + c] = ramp * 0.72 + clamp(n, 0, 1) * 0.22 + rnd() * 0.06;
  }
  return (WIPE.thr = thr);
}
let wipeImg = null;
function wipeDraw(x, p, out, label, hold) {
  const { cell, cols, rows } = WIPE, thr = wipeThresholds(), W = x.canvas.width, H = x.canvas.height, span = 0.24, front = 0.1;
  x.clearRect(0, 0, W, H);
  const k = p * (1 + span + front);                       
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    const u = (k - thr[r * cols + c]) / span;           
    let cov = clamp(u, 0, 1), yellow = u > 0 && u < 1 + front / span;
    if (out) { cov = 1 - cov; yellow = cov > 0 && u > -front / span && u < 1; }
    if (cov <= 0) continue;
    const s = cell * (cov < 1 ? 0.25 + 0.75 * (1 - (1 - cov) ** 2) : 1) + 0.6, cx = c * cell + cell / 2, cy = r * cell + cell / 2;
    x.fillStyle = yellow && cov < 1 ? WIPE.yellow : yellow ? '#e3cc2c' : WIPE.ink;
    x.fillRect(cx - s / 2, cy - s / 2, s, s);
  }
  
  if (hold > 0) {
    x.save(); x.globalAlpha = clamp(hold, 0, 1);
    const cx = W / 2, cy = H / 2 - 18;
    x.fillStyle = WIPE.yellow;
    x.beginPath(); x.arc(cx, cy - 74, 30, 0, Math.PI * 2); x.fill();
    x.strokeStyle = WIPE.ink; x.lineWidth = 4.5; x.lineJoin = 'miter';
    x.beginPath(); x.moveTo(cx - 19, cy - 88); x.lineTo(cx - 6, cy - 74); x.lineTo(cx - 19, cy - 60); x.stroke();
    x.beginPath(); x.moveTo(cx + 19, cy - 88); x.lineTo(cx + 6, cy - 74); x.lineTo(cx + 19, cy - 60); x.stroke();
    x.lineWidth = 3.5; x.beginPath(); x.moveTo(cx, cy - 96); x.lineTo(cx, cy - 52); x.stroke();
    x.font = '700 64px Novecento, Bahnschrift, sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle';
    x.fillText('DUEL CHANNEL', cx, cy + 6);
    x.fillRect(cx - 150, cy + 50, 300, 3);
    if (label) { x.fillStyle = '#f2f0e4'; x.font = '700 24px "Noto Sans SC", "Microsoft YaHei", sans-serif'; x.fillText(label, cx, cy + 86); }
    x.restore();
  }
}



async function wipe(fn, label = '', settle = 0) {
  const cv = $('wipe'), x = cv.getContext('2d');
  wipeSize(cv);
  const W = cv.width, H = cv.height;
  if (!wipeImg && FXTEX.dissolve) { wipeImg = new Image(); wipeImg.src = FXTEX.dissolve; await wipeImg.decode().catch(() => {}); }
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  cv.style.display = 'block';
  const run = (sec, f) => new Promise((res) => { const t0 = performance.now(); const step = (now) => { const u = Math.min(1, (now - t0) / 1000 / sec); f(u); if (u < 1) requestAnimationFrame(step); else res(); }; requestAnimationFrame(step); });
  const ease = (u) => (u < 0.5 ? 2 * u * u : 1 - (-2 * u + 2) ** 2 / 2);
  if (reduce) { await run(0.18, (u) => { x.fillStyle = WIPE.ink; x.globalAlpha = u; x.clearRect(0, 0, W, H); x.fillRect(0, 0, W, H); x.globalAlpha = 1; }); }
  else await run(0.46, (u) => wipeDraw(x, ease(u), false, label, 0));
  sfx('g_ui_tabswitch');
  const holdStart = performance.now();
  let holding = true;
  const holdLoop = () => { if (!holding) return; wipeDraw(x, 1, false, label, (performance.now() - holdStart) / 140); requestAnimationFrame(holdLoop); };
  if (!reduce) requestAnimationFrame(holdLoop);
  await fn();
  await wait(Math.max(0.05, Math.max(0.34, settle) - (performance.now() - holdStart) / 1000));
  holding = false;
  if (reduce) await run(0.18, (u) => { x.clearRect(0, 0, W, H); x.globalAlpha = 1 - u; x.fillStyle = WIPE.ink; x.fillRect(0, 0, W, H); x.globalAlpha = 1; });
  else await run(0.46, (u) => wipeDraw(x, ease(u), true, label, 1 - u * 4));
  x.clearRect(0, 0, W, H);
  cv.style.display = 'none';
}
function whenTapped(scr, map) {
  return new Promise((res) => { for (const [suf, val] of Object.entries(map)) scr.tap(suf, () => res(typeof val === 'function' ? val() : val)); });
}



const ART = {};
const loadImg = (uri) => new Promise((res) => { const im = new Image(); im.onload = () => res(im); im.onerror = () => res(null); im.src = uri; });
async function buildArt() {
  const pal = { stand: ['#4a1416', '#123a66'], gift: ['#5a3c06', '#6a2208'], solo: ['#0f3a2c', '#14283c'] };
  const picks = { stand: ['enemy_5032_dqmon', 'enemy_5034_dqield', 'enemy_15007_dqbear', 'enemy_5039_dqgint'],
    gift: ['enemy_15012_dqbsli', 'enemy_5036_dqger_2', 'enemy_5053_dqllme', 'enemy_5055_dqkill', 'enemy_15011_dqnhst'], solo: ['enemy_15013_dqsnsl', 'enemy_15022_dqhvys', 'enemy_15012_dqbsli'] };
  for (const m of MODES.filter((x, i, a) => a.findIndex((y) => y.key === x.key) === i)) {
    const ims = (await Promise.all(picks[m.key].map((k) => byKey(k)).filter(Boolean).map((f) => loadImg(iconUri(f))))).filter(Boolean);
    const draw = (w, h, dim) => {
      const c = document.createElement('canvas'); c.width = w; c.height = h;
      const x = c.getContext('2d'), [a, b] = pal[m.key];
      const g = x.createLinearGradient(0, 0, w, h); g.addColorStop(0, a); g.addColorStop(1, b);
      x.fillStyle = g; x.fillRect(0, 0, w, h);
      x.strokeStyle = 'rgba(255,255,255,.05)'; x.lineWidth = Math.max(2, h / 40);
      for (let i = -h; i < w; i += h / 6) { x.beginPath(); x.moveTo(i, h); x.lineTo(i + h, 0); x.stroke(); }
      const sz = h * 0.62, n = ims.length, span = Math.min(w * 0.62, n * sz * 0.72);
      ims.forEach((im, i) => {
        const cx = w * 0.62 - span / 2 + (n > 1 ? i * span / (n - 1) : span / 2), cy = h * 0.5 + (i % 2 ? h * 0.06 : -h * 0.04);
        x.save(); x.translate(cx, cy); x.rotate((i - (n - 1) / 2) * 0.06);
        x.fillStyle = 'rgba(0,0,0,.45)'; x.fillRect(-sz / 2 + 6, -sz / 2 + 8, sz, sz);
        x.drawImage(im, -sz / 2, -sz / 2, sz, sz);
        x.strokeStyle = i % 2 ? '#2f86e8' : '#e8473d'; x.lineWidth = Math.max(2, sz / 30); x.strokeRect(-sz / 2, -sz / 2, sz, sz);
        x.restore();
      });
      x.fillStyle = 'rgba(255,255,255,.16)'; x.font = `700 ${Math.round(h * 0.2)}px Novecento, Bahnschrift, sans-serif`;
      x.textBaseline = 'bottom'; x.fillText(m.en, h * 0.08, h * 0.97);
      if (dim) { x.fillStyle = `rgba(0,0,0,${dim})`; x.fillRect(0, 0, w, h); }
      return c.toDataURL('image/jpeg', 0.86);
    };
    ART[m.key] = { banner: draw(1280, 420, 0.25), card: draw(660, 296, 0), bg: draw(1280, 720, 0.72) };
  }
}









const TL = { span: 24, step: 1 / 30, acc: 0, ph: 0, pass: -1, x: -1, txt: '', scr: null, g: null, lay: null, mark: null, ticks: [], trace: null, nums: [], cell: 0, spread: -1 };
const TL_INK = [0.1922, 0.1922, 0.1922, 1], TL_PASS = [0.98, 0.91, 0.16, 1];

const TL_STILL = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
const TL_BASE = 'canvas_main_UI/root/state_engine/panel_entry_state/entry_state/panel_bg/group_timeline';
function timeline(scr) {
  const n = (p) => scr.one(TL_BASE + (p ? '/' + p : ''));
  const g = n(''), lay = n('timeline_frame_layout'), mark = n('timeline_current_mark');
  if (!g || !lay || !mark) return;
  
  Object.assign(g.rt, { size: [0, 80], pos: [0, 0] });
  g.rt.amin[0] = 0; g.rt.amax[0] = 1;
  
  stopAnims(g);
  
  Object.assign(lay.rt, { size: [0, 28], pos: [0, 1.02] });
  lay.rt.amin[0] = 0; lay.rt.amax[0] = 1; lay.rt.amin[1] = 0.5; lay.rt.amax[1] = 0.5;
  
  Object.assign(mark.rt, { amin: [0, 0.5], amax: [0, 0.5], pos: [0, 14.54], size: [54, 80], pivot: [0.5, 1], scale: [1, 1], rotz: 0 });
  
  
  let trace = g.el.querySelector(':scope > .tl-trail');
  if (!trace) {
    trace = document.createElement('div');
    trace.className = 'tl-trail';
    Object.assign(trace.style, { position: 'absolute', left: '0px', top: '48px', height: '3px', width: '0px',
      borderRadius: '2px', background: 'rgba(249,232,45,.95)', pointerEvents: 'none' });
    g.el.insertBefore(trace, lay.el);
  }
  
  
  const ctrl = n('timeline_ctrl');
  if (ctrl && ctrl.g) {
    ctrl.imgOverride = true;                        
    Object.assign(ctrl.g.style, { backgroundImage: 'repeating-linear-gradient(90deg, rgba(0,0,0,.30) 0 2px, transparent 2px 16px)',
      backgroundColor: 'rgba(152,145,39,.28)', backgroundSize: 'auto', backgroundPosition: '0 0', borderRadius: '9px' });
  }
  Object.assign(TL, { scr, g, lay, mark, ticks: lay.kids.slice(), trace, nums: scr.q('frame_current', g), cell: 0, spread: -1, ph: 0, acc: 0, pass: -1, x: -1, txt: '' });
  tlSpread(g.w || FRAME.sw);
  tlPaint();
}

function tlSpread(W) {
  const cell = W / TL.ticks.length;
  for (const t of TL.ticks) t.rt.size[0] = cell;
  TL.cell = cell; TL.spread = W; TL.x = -1; TL.pass = -1;
  TL.trace.style.left = (cell / 2).toFixed(1) + 'px';
}

function tlPaint() {
  const S = TL;
  if (!S.g || !S.mark || !S.cell) return;
  
  
  S.mark.rt.amin[0] = 0; S.mark.rt.amax[0] = 0; S.mark.rt.pivot[0] = 0.5;
  const v = TL_STILL ? 140 : 1 + 279 * S.ph;
  const x = S.cell / 2 + (v - 1) / 279 * S.cell * (S.ticks.length - 1);
  if (S.x < 0 || Math.abs(S.x - x) > 0.15) {
    S.x = x;
    S.mark.rt.pos[0] = x;
    S.trace.style.width = Math.max(0, x - S.cell / 2).toFixed(1) + 'px';
  }
  const pass = Math.max(1, Math.min(S.ticks.length, Math.floor((v - 1) / 20) + 1));
  if (pass !== S.pass) { S.pass = pass; S.ticks.forEach((t, i) => { t.color = i < pass ? TL_PASS : TL_INK; }); }
  const txt = String(Math.round(v));
  if (txt !== S.txt) { S.txt = txt; for (const s of S.nums) setText(s, txt); }
}

function tickTimeline(dt) {
  const S = TL;
  if (!S.scr) return;
  if (S.scr.dead) { S.scr = null; return; }
  S.acc += dt;
  if (S.acc < S.step) return;
  const step = S.acc;
  S.acc = 0;
  const W = S.g.w;
  if (W > 0 && Math.abs(S.spread - W) > 0.5) tlSpread(W);
  if (TL_STILL) S.ph = 139 / 279;                    
  else {
    const p = S.ph + step / S.span;
    if (p < 1) S.ph = p;
    
    
    else { S.ph = 0; S.txt = ''; }
  }
  tlPaint();
}






function trimEntry(scr) {
  scr.show('panel_left_bar', false);
  scr.show('group_milestone_daily', false);
  scr.show('panel_browser_content/group_time', false);   
  scr.show('panel_fun_show', false);          
  const n = (p) => scr.one(p);
  timeline(scr);                                    
  const br = n('entry_state/panel_browser');
  if (br) {
    
    
    
    
    const SW = FRAME.sw, end = br.rt.size[0], x1 = br.rt.pos[0], to1 = -(SW + end) / 2;
    br.rt.pos[0] = to1;
    
    const mp = n('entry_state/group_music_player');
    if (mp) mp.rt.pos[0] = to1 + end - 16 - mp.rt.size[0] / 2;
    
    const dy = (FRAME.sh - 720) / 2;
    br.rt.pos[1] += dy; if (mp) mp.rt.pos[1] += dy;
    const curve = (name, attr) => { const c = D.clips[name] && D.clips[name].curves.find((k) => k.path === '' && k.attr === attr); if (c && !c.orig) c.orig = c.keys; return c; };
    const cx = curve('act1enemyduel_entry_browser_open', 'm_AnchoredPosition.x'), cw = curve('act1enemyduel_entry_browser_open', 'm_SizeDelta.x');
    if (cx && cw && trimEntry.size !== `${SW}x${FRAME.sh}`) {
      trimEntry.size = `${SW}x${FRAME.sh}`;
      const x0 = cx.orig[0][1], w0 = cw.orig[0][1], to0 = -(SW + w0) / 2, B = (to1 - to0) / (x1 - x0), A = to1 - B * x1;
      for (const name of ['act1enemyduel_entry_browser_open', 'act1enemyduel_entry_browser_close']) {
        const c = curve(name, 'm_AnchoredPosition.x');
        if (c) c.keys = c.orig.map(([t, v, i, o]) => [t, A + B * v, Math.abs(i) >= 1e29 ? i : B * i, Math.abs(o) >= 1e29 ? o : B * o]);
      }
      for (const name of ['act1enemyduel_entry_browser_open', 'act1enemyduel_entry_browser_close', 'act1enemyduel_entry_music_open', 'act1enemyduel_entry_music_close']) {
        const c = curve(name, 'm_AnchoredPosition.y');
        if (c) c.keys = c.orig.map(([t, v, i, o]) => [t, v + dy, i, o]);
      }
    }
  }
  const vid = n('panel_browser_content/group_video'), col = n('panel_browser_content/group_milestone_daily');
  if (!vid || !col) return;
  const left = vid.rt.pos[0] - vid.rt.size[0] / 2, right = col.rt.pos[0] + col.rt.size[0] / 2, W = right - left, dx = (W - vid.rt.size[0]) / 2;
  vid.rt.pos[0] = (left + right) / 2;
  for (const k of ['video_holder', 'img_act_end']) { const x = n(`group_video/${k}`); if (x) x.rt.size[0] = W; }
  const tlv = n('group_lower_dec/viedo_timeline'); if (tlv) tlv.rt.size[0] += 2 * dx;
  for (const k of ['group_lower_dec/pause', 'group_lower_dec/streaming', 'group_video/video_tuber']) { const x = n(k); if (x) x.rt.pos[0] -= dx; }
}
async function stEntry(ctx) {
  phase('入口 · 登录');
  const scr = new Screen('enemy_duel_entry_page', { z: 5 });
  
  
  AUTH.refresh().then((u) => {
    if (!u || scr.dead) return;
    applyAccount(); paintAuth(); settings.paintAccount();
  }).catch(() => {  });
  scr.nameText('name_layout/text_name', me.name, null, '', 15);
  
  
  requestAnimationFrame(() => {
    if (scr.dead) return;
    const n = scr.one('name_layout/text_name');
    if (n && n.t && n.t.offsetWidth > n.rt.size[0]) n.rt.size[0] = n.t.offsetWidth;
  });
  scr.image('group_avatar/avatar_loader', me.avatar, null, 'cover');
  scr.text('group_top_bar/text_tab_name', C.entryTabText || '争锋频道');
  scr.text('btn_medal/text_medal_progress', '<color=#f9e828>1</color>/2');
  
  
  
  requestAnimationFrame(() => { if (!scr.dead) playLoops(scr, scr.root, /fake_timeline_loop/); });
  sfx('g_ui_dqinterfaceload');
  startBgm();
  scr.text('panel_name/text_music_name', SND.track || '（声音未开启）');
  ctx.entryScr = scr;
  let playerOpen = true;
  const togglePlayer = () => { playerOpen = !playerOpen; scr.play('group_music_player', playerOpen ? 'act1enemyduel_entry_music_open' : 'act1enemyduel_entry_music_close'); };
  scr.tap('group_music_player/hide_hotspot', togglePlayer);
  trimEntry(scr);
  const video = new MiniShow(scr.one('video_holder'));
  ctx.video = video;
  
  
  
  
  
  const stageClip = D.clips.act1enemyduel_entry_stage_entry;
  const turnedOn = !ctx.loggedIn && stageClip && stageClip.curves.find((k) => k.attr === 'm_IsActive' && k.path === 'panel_browser');
  const openAt = turnedOn && turnedOn.keys.length ? turnedOn.keys[turnedOn.keys.length - 1][0] : 0;
  scr.show('panel_browser', true);
  scr.play('panel_browser', 'act1enemyduel_entry_browser_open', { delay: openAt });
  if (!ctx.loggedIn) {
    scr.show('panel_entry_anim', true);
    await scr.play('entry_state', 'act1enemyduel_entry_stage_entry');
    scr.show('panel_entry_anim', false);
    ctx.loggedIn = true;
  } else scr.show('panel_entry_anim', false);
  phase('入口 · 浏览器（点“加入赛事”或“创建群组”）');
  const later = (what) => () => toast(`${what}：本演示未实现`);
  if (!NET.on) scr.tap('btn_search/hotspot', later('加入群组（联机模式下可用）'));
  if (NET.match) { NET.match.close(); NET.match = null; }
  G.online = false;
  let r;
  for (;;) {
    r = await whenTapped(scr, { 'btn_join/hotspot': 'join', 'btn_create/hotspot': 'create', ...(NET.on ? { 'btn_search/hotspot': 'search' } : {}) });
    if (r !== 'search') break;
    const code = await searchDialog();
    if (code) { ctx.joinCode = code; G.mode = MODES_ROOM.find((m) => m.type === 'OPERATION') || G.mode; break; }
  }
  if (r === 'search') {
    await scr.play('panel_browser', 'act1enemyduel_entry_browser_close');
    ctx.entry = 'create';
    video.destroy(); scr.close(); ctx.entryScr = null;
    return 'room';
  }
  await scr.play('panel_browser', 'act1enemyduel_entry_browser_close');
  ctx.entry = r;
  ctx.pending = () => { video.destroy(); scr.close(); ctx.entryScr = null; };
  return 'prepare';
}


function fillCard(scr, c, m) {
  scr.show('panel_entry', false, c); scr.show('panel_empty', false, c); scr.show('panel_card', true, c);
  scr.show('tag_bonus', !!m.bonus, c);
  scr.show('root_bottom/icon_double', m.multi, c); scr.show('root_bottom/icon_single', !m.multi, c);
  scr.show('root_bottom/text', m.multi, c); scr.show('root_bottom/text_single', !m.multi, c);
  scr.text('root_bottom/text', String(m.n), c); scr.text('root_bottom/text_single', String(m.n), c);
  scr.text('ver_layout/name', m.name, c); scr.text('ver_layout/en_name', m.en, c);
  const best = G.records[m.id] || 0, rec = m.record && best > 0;
  scr.show('record_toggle/root_max', rec, c); scr.show('record_toggle/text_norecord', !rec, c);
  scr.text('root_max/text_num', String(best), c); if (m.record) scr.text('root_max/text_desc', m.record, c);
  scr.show('group_lock', !!m.locked, c); scr.text('group_lock/root_title/text', m.locked || '', c);
  if (ART[m.key]) scr.image('root_mask/map', ART[m.key].card, c, 'cover');
  for (const g of ['name_layout_select', 'name_layout_unselect']) { scr.text(g + '/name', m.channel, c); scr.text(g + '/desc', m.subs, c); }
  setSel(scr, c, false, true);
}
function setSel(scr, c, on, instant) {
  scr.show('bg_select', true, c);
  if (instant) { play(c, 'switch_mode_card', { reverse: !on, rate: 100 }); return; }
  play(c, 'switch_mode_card', { reverse: !on });
}
async function stPrepare(ctx) {
  const create = ctx.entry === 'create';
  phase(create ? '创建群组 · 选择模式' : '选择赛事');
  
  
  
  
  const scr = new Screen('enemy_duel_prepare_page', { z: 6 });
  scr.wrap.style.visibility = 'hidden';
  scr.play('view', 'in_mode');
  ctx.prep = scr;
  scr.show('group_default_title/root_match', !create); scr.show('group_default_title/root_create', create);
  scr.show('group_default_title', true); scr.show('group_default_bg', true); scr.show('group_mode', false);
  scr.show('panel_mode/group_matching', false);
  scr.show('button_match/root_mode_choose', true); scr.show('button_match/root_mode_start', false); scr.show('button_match/root_mode_cancel', false);
  scr.show('root_top/left_live', true); scr.show('root_top/left_forum', false);
  playLoops(scr);
  const content = scr.one('panel_main/viewport/content');
  const LIST = create ? MODES_ROOM : MODES_MATCH;
  const cards = LIST.map((m, i) => {
    const c = instantiate(scr, content, 'mode_card');
    fillCard(scr, c, m);
    play(c, 'in_mode_card', { delay: 0.1 + i * 0.08 });
    return c;
  });
  let sel = -1;
  const choose = (i) => {
    const m = LIST[i];
    if (m.locked) { toast(m.locked); return; }
    if (sel === i) return;
    if (sel >= 0) setSel(scr, cards[sel], false);
    sel = i; setSel(scr, cards[i], true);
    G.mode = m;
    scr.show('group_default_title', false); scr.show('group_default_bg', false); scr.show('group_mode', true);
    scr.show('icon_join', !create); scr.show('icon_create', create);
    scr.show('icon_solo', !m.multi); scr.show('icon_multi', m.multi);
    scr.show('root_main/create_prefix', create); scr.text('root_main/text_title', m.name);
    scr.text('layout/player_num', String(m.n));
    scr.text('root_desc/text_desc1', m.desc1); scr.text('root_desc/text_desc2', m.desc2);
    scr.show('group_desc/root_bonus', !!m.bonus);
    if (ART[m.key]) scr.image('root_trans/banner', ART[m.key].banner, null, 'cover');
    scr.play('root_banner/root_trans', 'banner_in');
    scr.show('button_match/root_mode_choose', false); scr.show('button_match/root_mode_start', true);
    scr.show('text_start_match', m.multi); scr.show('text_start_solo', !m.multi);
    scr.play('button_match/root_mode_start', 'btn_certain_active');
    phase(`选择赛事 · ${m.name}（点右侧按钮开始）`);
  };
  cards.forEach((c, i) => scr.tap('hotspot', () => choose(i), c));
  scr.tap('root_mode_choose/button_start', () => toast('先在左侧选择一种模式'));
  await wipe(async () => {
    if (ctx.pending) { ctx.pending(); ctx.pending = null; }
    scr.wrap.style.visibility = '';                 
  }, '选择赛事', 0.6);                                
  const r = await whenTapped(scr, { 'root_top/button_back/hotspot': 'back', 'root_mode_start/button_start': 'start' });
  if (r === 'back') { scr.close(); ctx.prep = null; return 'entry'; }
  newPlayers();
  G.online = false;
  if (!G.mode.multi) { await scr.play('view', 'trans_choose_mode'); scr.close(); ctx.prep = null; return 'show'; }
  return create ? 'room' : 'match';
}


async function stMatch(ctx) {
  phase('匹配中');
  if (!ctx.prep) { newPlayers(); ctx.prep = new Screen('enemy_duel_prepare_page', { z: 6 }); ctx.prep.show('group_default_title', false); ctx.prep.show('panel_mode/group_matching', false); }
  const prep = ctx.prep;
  prep.show('panel_mode/button_match', false); prep.show('panel_mode/bg_button', false);
  const scr = new Screen('enemy_duel_match_state', { z: 8 });
  scr.show('button_match/root_mode_cancel', true); scr.show('button_match/root_mode_succ', false);
  scr.show('text_toggle/text_wait', true); scr.show('text_toggle/text_connecting', false);
  scr.text('num_layout/text_num_max', String(players.length));
  
  scr.play('group_matching', 'in_matching').then(() => { if (!scr.dead) scr.play('group_matching', 'mode_matching_loop', { loop: true }); });
  let cancelled = false;
  scr.tap('root_mode_cancel/button_start', () => { cancelled = true; });
  scr.tap('root_top/button_back/hotspot', () => { cancelled = true; });
  let n = 1, t = 0;
  const joins = [0.9, 1.7, 2.2, 3.6].map((x) => x + Math.random() * 0.8);
  scr.text('num_layout/text_num', '1');
  while (n < players.length && !cancelled) {
    await wait(0.1); t += 0.1;
    scr.text('root_count/text', `${Math.floor(t)}S`);
    if (joins.length && t >= joins[0]) { joins.shift(); n++; }
    if (t > 5.2) {
      scr.show('text_toggle/text_wait', false); scr.show('text_toggle/text_connecting', true);
      phase('匹配中 · 人数不足，NPC 补位');
      if (t > 6 && Math.round(t * 10) % 3 === 0) n += Math.max(1, Math.round(players.length / 8));
    }
    scr.text('num_layout/text_num', String(Math.min(n, players.length)));
  }
  if (cancelled) { sfx('cancel'); scr.close(); prep.close(); ctx.prep = null; return 'prepare'; }
  scr.show('button_match/root_mode_cancel', false); scr.show('button_match/root_mode_succ', true);
  phase('匹配成功');
  sfx('match');
  await wait(1.3);
  scr.close(); prep.close(); ctx.prep = null;
  return 'show';
}




const ROOM_GRID = { cell: [148, 188], gap: [14, 14] };
function roomGrid(scr, content, cards) {
  const { cell, gap } = ROOM_GRID, vp = content.parent, W = vp.w || 900;
  const cols = Math.max(1, Math.floor((W + gap[0]) / (cell[0] + gap[0])));
  cards.forEach((c, i) => {
    
    
    c.rt.scale = [0.9, 0.9];
    
    
    
    const mine = scr.one('state_bg_player', c);
    c.el.style.backgroundColor = mine && mine.active ? '#f6e033' : '#ececec';
    c.el.style.borderRadius = '10px';
    
    
    const box = scr.one('avatar_container', c), img = scr.one('avatar_container/avatar_img', c);
    if (box && img) { img.rt.size = [box.rt.size[0] + 1, box.rt.size[1] + 1]; img.rt.pos = [0, 0]; }
    Object.assign(c.rt, { amin: [0, 1], amax: [0, 1], pivot: [0, 1], pos: [(i % cols) * (cell[0] + gap[0]), -Math.floor(i / cols) * (cell[1] + gap[1])] });
  });
  const rows = Math.ceil(cards.length / cols);
  content.gridTotal = rows * cell[1] + Math.max(0, rows - 1) * gap[1];
  if (!content.scrollTo) content.scrollTo = scrollable(vp, content, () => content.gridTotal);
  content.scrollTo(content.rt.pos[1]);
}


async function stRoom(ctx) {
  phase('群组房间（勾选 NPC 补位后开始）');
  if (ctx.prep) { ctx.prep.close(); ctx.prep = null; }
  const scr = new Screen('enemy_duel_room_state', { z: 8 });
  scr.text('root_title/prefix', '创建'); scr.text('root_title/text_title', G.mode.name);
  scr.text('layout_num/text_num', String(players.length));
  scr.text('root_desc/text_desc1', G.mode.desc1); scr.text('root_desc/text_desc2', G.mode.desc2);
  scr.text('root_roomid/text_id', String(100000 + Math.floor(Math.random() * 899999)));
  watchPing(scr, 'delay_layout/text_delay', null, (t) => `当前延迟  ${t}`, '单机 · 无网络延迟');
  for (const s of scr.q('ping')) s.active = false;
  for (const s of scr.q('btnStartBattle')) s.active = false;
  let npc = false, t = 900;
  const members = [me];
  const content = scr.one('scroll_view/viewport/content');
  
  
  const cards = new Map();
  const redraw = (anim = true) => {
    const list = npc ? players : members, shown = [];
    for (const p of list) {
      let c = cards.get(p.id);
      if (!c) {
        c = instantiate(scr, content, 'room_player_card');
        cards.set(p.id, c);
        scr.show('root_empty', false, c); scr.show('root_wait', false, c); scr.show('root_main', true, c);
        scr.show('text_toggle/text_wait', false, c); scr.show('text_toggle/text_name', true, c);
        scr.show('state_host', p.me, c); scr.show('state_bg_player', p.me, c);
        
        const opts = scr.one('group_options', c);
        opts.active = false;
        scr.show('group_options/group_host', false, c); scr.show('group_options/group_guest', true, c);
        let open = false;
        scr.tap('btn_check', () => {
          open = !open; opts.active = true;
          play(opts, open ? 'room_card_option_in' : 'room_card_option_out').then(() => { if (!open) opts.active = false; });
        }, c);
        for (const b of ['button_card/hotspot', 'button_friend/text_friend/hotspot', 'button_kick/hotspot']) scr.tap(`group_guest/${b}`, () => toast('名片 / 好友 / 移除：本演示未实现'), c);
        
        if (anim) play(c, 'room_card_join');
      }
      scr.nameText('text_toggle/text_name', p.name, c, p.me ? '' : '  NPC');
      scr.image('avatar_container/avatar_img', p.avatar, c);
      shown.push(c);
    }
    for (const [id, c] of cards) if (!list.some((p) => p.id === id)) { removeNode(c); cards.delete(id); }
    if (shown.some((c, i) => content.kids[i] !== c)) {
      content.kids.length = 0; content.kids.push(...shown);
      for (const c of shown) content.el.appendChild(c.el);
    }
    roomGrid(scr, content, shown);
    scr.text('root_text/text_num1', String(list.length)); scr.text('root_text/text_num2', String(players.length));
    scr.show('button_room_host/root_host_lack', !npc); scr.show('button_room_host/root_host_start', npc); scr.show('button_room_host/root_back', false);
    scr.text('root_host_lack/text_start', `至少再邀请\n${players.length - 1}名玩家`);
    scr.show('button_npc/root_normal', !npc); scr.show('button_npc/root_select', npc);
  };
  scr.show('button_room_guest', false);
  redraw(false);
  playLoops(scr);
  scr.play('duel_room', 'in_room');
  scr.tap('button_npc', () => { npc = !npc; redraw(); });
  scr.tap('root_roomid/button', () => toast('邀请码已复制（演示）'));
  const tick = setInterval(() => { t = Math.max(0, t - 1); scr.text('time_layout/text_time', mmss(t)); }, 1000);
  const r = await new Promise((res) => {
    scr.tap('panel_top/button_back', () => res('back'));
    scr.tap('button_room_host', () => { if (npc) res('start'); else toast('人数不足：勾选“开局时添加NPC进行补位”'); });
  });
  clearInterval(tick);
  scr.close();
  return r === 'back' ? 'prepare' : 'show';
}


async function stShow(ctx) {
  phase('即将开始');
  const scr = new Screen('enemy_duel_entrance_show_dialog', { z: 30 });
  scr.text('root_num/text_num', `${players.length} 名观众已进入直播间`);
  scr.text('root_toggle1/text_main', C.matchTabText || '直播主赛场');
  
  
  
  const icons = shuffle(POOL.filter((f) => f.icon).map(iconUri));
  const slots = scr.all.filter((x) => /^playerhead_\d+$/.test(x.n.name));
  const order = shuffle(slots.map((_, i) => i));
  slots.forEach((ph, i) => {
    const v = instantiate(scr, ph, 'enemy_duel_entrance_show_player_view');
    v.rt = JSON.parse(JSON.stringify(FULL_RT));
    const k = order.indexOf(i);
    const uri = (k < players.length && players[k].avatar) || icons[i % icons.length], filled = !!uri;
    scr.show('empty', !filled, v); scr.show('assit_bg', false, v); scr.show('head', filled, v);
    if (filled) scr.image('head', uri, v);
  });
  playLoops(scr);
  sfx('g_ui_dqstartsign');
  await scr.play('view', 'start_in_10');
  await wait(1.0);
  await scr.play('view', 'start_out');
  ctx.pending = () => scr.close();
  return 'loading';
}


async function stLoading(ctx) {
  phase('等待加载');
  sfx('g_ui_dqload');
  let scr;
  await wipe(async () => { if (ctx.pending) { ctx.pending(); ctx.pending = null; } scr = new Screen('enemy_duel_ui_battle_start_panel', { z: 30 }); }, '进入直播间');
  scr.text('panel_text/text_stage_name', `${G.mode.name} · ${C.matchTabText || '直播主赛场'}`);
  playLoops(scr);
  
  await wait(2.2);
  if (G.online) {
    NET.match.send({ t: 'ready' });
    const m = await NET.match.next(['round', 'finish']);
    NET.match.q.unshift(m);
  }
  scr.text('panel_text/text_tip', '全部玩家已完成加载');
  await wait(0.5);
  await fadeOut(scr);
  return 'game';
}




function npcDecide(p, rd, lineups, winner, seen) {
  const sup = seen || [0, 1].map((sd) => players.filter((q) => q.choice && !q.choice.skip && q.choice.side === sd).length);
  if (standMode()) return npcStandPick(p.npc, { lineups, winner, sup, rnd: Math.random, pass: p.pass, informed: p.informed });
  return npcPick(p.npc, { pts: p.pts, rd, lineups, winner, sup, rnd: Math.random, informed: p.informed });
}

function fillPlate(scr, c, p) {
  const all = p.choice && p.choice.kind === 'all';
  scr.show('container_name_mine', p.me, c); scr.show('container_name_other', !p.me, c);
  for (const g of ['container_name_mine', 'container_name_other']) { scr.show(g + '/normal', !all, c); scr.show(g + '/allin', all, c); }
  
  scr.nameText('text_name', p.name, c, p.me ? ' 支持了这边' : '');
  for (const s of scr.q('img_avatar', c)) setImage(s, p.avatar);
  scr.show('container_winning', p.streak >= (C.winStreakRoundNum || 3), c);
  scr.text('container_winning/text_turn', String(p.streak), c);
}
function plateFor(scr, list, p, side) {
  const tpl = side === 0 ? 'panel_act1duelenemy_nameplate_left' : 'panel_act1duelenemy_nameplate_right';
  const c = instantiate(scr, list, tpl);
  fillPlate(scr, c, p);
  play(c, 'panel_act1duelenemy_nameplate_in');
  return c;
}
function fillLists(scr, listSuffix, supportSuffix) {
  for (const side of [0, 1]) {
    const pref = side === 0 ? 'panel_list_left' : 'panel_list_right';
    const list = scr.one(`${pref}/list_holder/group_list/${listSuffix}`);
    const sup = players.filter((p) => !p.out && p.choice && !p.choice.skip && p.choice.side === side);
    sup.sort((a, b) => (b.me - a.me));
    
    
    
    const now = sup.slice(0, 6), key = `${pref}/${listSuffix}`;
    if (!scr.plates) scr.plates = {};
    const have = scr.plates[key] || (scr.plates[key] = new Map());
    const keep = new Map();
    for (const p of now) {
      let c = have.get(p.id);
      if (c) fillPlate(scr, c, p);                      
      else c = plateFor(scr, list, p, side);            
      keep.set(p.id, c);
    }
    for (const [id, c] of have) if (!keep.has(id)) removeNode(c);
    scr.plates[key] = keep;
    stack(now.map((p) => keep.get(p.id)), 64, 2, listSuffix === 'content' ? side : 0.5);
    
    const order = now.map((p) => keep.get(p.id));
    if (order.some((c, i) => list.kids[i] !== c)) {
      list.kids.length = 0; list.kids.push(...order);
      for (const c of order) list.el.appendChild(c.el);
    }
    const t = side === 0 ? `等共${sup.length}人支持此队伍……` : `……等共${sup.length}人支持此队伍`;
    scr.text(`${pref}/list_holder/group_support/layout_max/layout_min/${supportSuffix}`, sup.length ? t : '暂无观众支持此队伍');
  }
}


function enemyInfo(g) {
  const f = g.f, dim = (s) => `<color=#a3aaa6>${s}</color>`;
  const way = { MELEE: '近战', RANGED: '远程', ALL: '近战 / 远程' }[f.way] || f.way, rank = { ELITE: '精英', BOSS: '领袖' }[f.levelType || f.rank];
  const kind = [way, f.dmg === 'arts' ? '法术伤害' : '物理伤害', f.fly ? '空中' : '地面', rank].filter(Boolean).join(' · ');
  const lines = [
    `<color=#f3d23a><b>${f.name}</b></color>  ×${g.n}`,
    dim(kind),
    `生命 <b>${Math.round(f.hp * ENV.hpMul)}</b>   攻击 <b>${Math.round(f.atk * ENV.atkMul)}</b>`,
    `防御 <b>${f.def}</b>   法术抗性 <b>${f.res}</b>`,
    `攻击间隔 <b>${(f.bat * 100 / f.aspd).toFixed(1)}s</b>   移速 <b>${+(f.ms * ENV.moveMultiplier).toFixed(2)}</b>   范围 <b>${f.range}</b>`,
    
    `分值 <b>${f.score}</b>${f.scoreAdd ? dim(`（每多一名 +${f.scoreAdd}）`) : ''} × ${g.n} = <b>${+groupCost(g).toFixed(1)}</b>`,
  ];
  
  if (f.group) lines.push(`<color=#f3d23a>协同</color> 与${f.group.map((k) => FIGHTER[k].name).join('、')}一同出场，只占一个兵种`);
  if (SURPRISE.has(f.key)) lines.push(`<color=#f3d23a>奇袭</color> 有队友掩护时不随队入场，比赛中空降到对手身后`);
  if (GIANT.has(f.key)) lines.push(`<color=#f3d23a>巨型</color> 站在红门右侧、占据多格，不移动，攻击遍及全场`);
  const ab = f.abilities || [];
  if (ab.length) {
    lines.push(`<color=#f3d23a>能力</color>${f.origName && f.origName !== f.name ? dim(`（图鉴原型：${f.origName}）`) : ''}`);
    for (const a of ab) lines.push(a.title ? `<b>${a.text}</b>` : `· ${a.text}`);
  }
  if (f.desc) lines.push(`<size=15>${dim(f.desc)}</size>`);
  return lines.join('\n');
}

function lineupRow(scr, side, groups) {
  const host = scr.one(side === 0 ? 'group_staff_info_left' : 'group_staff_info_right');
  let row = host.el.querySelector(':scope > .lineup');
  if (!row) { row = document.createElement('div'); row.className = 'lineup ' + (side ? 'r' : 'l'); host.el.appendChild(row); }
  row.innerHTML = groups.map((g) => `<div class="card" title="${g.f.name} ×${g.n}" style="background-image:url(${iconUri(g.f)})"><b>×${g.n}</b></div>`).join('');
  const content = scr.one((side === 0 ? 'group_staff_info_left' : 'group_staff_info_right') + '/panel_info/main/scrollrect/viewport/content');
  clearKids(content);
  for (const g of groups) {
    const e = instantiate(scr, content, 'enemy_detail_element'), t = scr.one('text_info_01', e);
    wrapText(t, t.rt.size[0]);
    setText(t, enemyInfo(g));
  }
  
  const vp = scr.one((side === 0 ? 'group_staff_info_left' : 'group_staff_info_right') + '/panel_info/main/scrollrect/viewport');
  const total = prefSize(content, 1);
  content.rt.size[1] = total; content.rt.pos[1] = 0;
  if (vp) { vp.rt.size[1] = Math.min(total, 380); scrollable(vp, content, total); }
}


function topBar(scr, holder, r, onBack) {
  const top = instantiate(scr, scr.one(holder), 'panel_top_menu');
  scr.text('group_topleft/text_title', `${G.mode.name} · 第 ${r} 轮`, top);
  watchPing(scr, 'panel_lag/text_num', top);
  scr.tap('group_topleft/btn_back/hotspot', onBack || (() => toast('比赛进行中，可在计分板“离开比赛”')), top);
  EMO.bar(scr, top);
  return top;
}







const ALLIN_CSS = '@keyframes duel-allin-flow{0%{background-position:0% 50%}100%{background-position:200% 50%}}' +
  '.allin-rainbow{background-image:linear-gradient(90deg,#ff5a4e,#ffb03a,#f6e033,#5ee08a,#4aa8ff,#b98cff,#ff5a4e);' +
  'background-size:200% 100%;-webkit-background-clip:text;background-clip:text;-webkit-text-fill-color:transparent;' +
  'animation:duel-allin-flow 7s linear infinite}' +
  '@media (prefers-reduced-motion:reduce){.allin-rainbow{animation:none;background-position:60% 50%}}';
function allinStyle() {
  if (document.getElementById('duel-allin')) return;
  const st = document.createElement('style');
  st.id = 'duel-allin';
  st.textContent = ALLIN_CSS;
  document.head.appendChild(st);
}
const SUPPORT_YELLOW = [0.965, 0.851, 0.29, 0.88];        


const SUPPORT_INK = [0.1294, 0.1294, 0.1294, 1];          
function supportLine(scr, allin) {
  
  
  const on = !!allin;
  scr.show('panel_battle_holder/group_support/layout_max/layout_min/color', on);
  for (const s of scr.q('panel_battle_holder/group_support/layout_max/layout_min/text')) {
    s.color = on ? SUPPORT_YELLOW : SUPPORT_INK;
    if (!s.t) continue;
    if (on && /全力/.test(s.txt || '')) {
      allinStyle(); s.t.classList.add('allin-rainbow');
    } else {
      s.t.classList.remove('allin-rainbow');
      s.t.style.backgroundImage = '';
      s.t.style.webkitBackgroundClip = '';
      s.t.style.backgroundClip = '';
      s.t.style.webkitTextFillColor = '';
    }
  }
}



function subNodeOf(screenName, name) {
  const walk = (n) => {
    if (!n) return null;
    if (n.name === name) return n;
    for (const k of n.children || []) { const r = walk(k); if (r) return r; }
    return null;
  };
  return walk(D.screens[screenName]);
}
function prefabInto(scr, parent, screenName, name) {
  const data = subNodeOf(screenName, name);
  if (!data || !parent) return null;
  const s = build(data, parent, parent.path + '/' + name, scr);
  stencilScan(s);
  parent.kids.push(s);
  parent.el.appendChild(s.el);
  return s;
}



function quitConfirm(scr, parent, question, onYes) {
  const dlg = prefabInto(scr, parent, 'operation_rank_state', 'panel_second_confirm');
  if (!dlg) return null;
  dlg.active = false;
  scr.text('confirm_again/bg/text_state', question, dlg);
  const btn = scr.one('confirm_again/btn_confirm/img_btn', dlg);
  if (btn) { btn.color = [0.914, 0.278, 0.239, 1]; btn.lastTint = ''; }
  const floor = scr.one('graphic', dlg);
  let open = false;
  const shut = () => {
    open = false;
    if (floor) { floor.el.classList.remove('hot'); floor.el.onclick = null; }
    scr.play('panel_second_confirm', 'second_confirm_window_switch', { reverse: true }, dlg).then(() => { dlg.active = false; });
  };
  scr.tap('confirm_again/btn_cancel/hotspot', shut, dlg);
  scr.tap('confirm_again/btn_confirm/hotspot', () => { shut(); if (onYes) onYes(); }, dlg);
  return { show() { if (open) return; open = true; dlg.active = true; if (floor) { floor.el.classList.add('hot'); floor.el.onclick = (e) => e.stopPropagation(); } scr.play('panel_second_confirm', 'second_confirm_window_switch', null, dlg); } };
}

async function betPhase(r, rd, lineups, winner, net = null) {
  phase(`第 ${r} 轮 · 押注（选择支持的队伍）`);
  const stake = rd.roundScore, solo = !net && isSolo(), stand = standMode();
  
  
  
  const soloBet = Math.min(C.modeSoloOperationSelectTime || 20, C.modeOperationSelectTime || 20, 20);
  const BET_TIME = net ? net.betMs / 1000 : solo ? soloBet : ((stand ? C.modeStandSelectTime : C.modeOperationSelectTime) || 20);
  const RED = (stand ? C.modeStandSelectTimeLast : C.modeOperationSelectTimeLast) || 7;
  const MUL = C.modeOperationRewardMultiplier || 1, MUL_ALL = C.modeOperationRewardMultiplierAllin || 2;
  for (const p of players) p.choice = null;
  const scr = new Screen('bet_state', { z: 20 });
  
  
  scr.play('manager_mode_view', 'battle_ui_bet_in');
  const init = { 'panel_contdown_middle/text_time_out': false, 'panel_contdown_middle/text_info_private': false, 'panel_top_group/group_info': true,
    'panel_top_group/group_info_turn': false, 'group_bet_btn_turn': false, 'left_btn/btn_normal_bet': false, 'right_btn/btn_normal_bet': false,
    'group_turn/ui_particle_boom': false, 'group_turn/turn_info/img_sword': false, 'group_assess': false };
  for (const [k, v] of Object.entries(init)) scr.show(k, v);
  
  
  
  for (const side of ['left_btn', 'right_btn']) { const gl = scr.one(`${side}/btn_ex_bet/btn_bet/select/normal_bet_select_glow`); if (gl) gl.rt.scale[0] = -Math.abs(gl.rt.scale[0]); }
  
  
  for (const [k, dy] of [['text_time', 5], ['text_time_out', 5], ['text_info', -5], ['text_info_private', -5]]) { const t = scr.one(`panel_contdown_middle/${k}`); if (t) t.rt.pos[1] += dy; }
  
  scr.show('panel_contdown_middle/group_clock', false);
  scr.text('turn_info/text_turn', pad2(r));
  scr.text('panel_assets/text_assets', String(me.pts).padStart(8, '0'));
  scr.text('panel_rank/content/text_rank', String(rankOf(me)));
  const out = me.out;
  
  
  
  scr.show('panel_top_group/group_info', !stand); scr.show('panel_top_group/group_info_turn', stand);
  scr.show('panel_contdown_middle/group_tips', stand && !out);
  if (stand) {
    scr.text('pnl_player_num/text_least', String(players.filter((p) => !p.out).length));
    scr.text('pnl_player_num/text_playernum', '/' + players.length);
    const turn = C.modeStandShieldTurn ?? 5, kind = r > turn ? 'allfall' : me.shield ? 'protect' : 'disable';
    for (const k of ['protect', 'disable', 'allfall']) scr.show(`group_tips/panel_protect${k === 'protect' ? '' : '_' + k}`, k === kind);
    if (kind === 'protect') scr.text('panel_protect/layout_max/layout_min/text_info', `${turn - r + 1}轮内可免受一次淘汰惩罚`);
  }
  const short = me.pts < stake, canAll = rd.canAllIn || short;
  for (const side of ['left_btn', 'right_btn']) {
    scr.show(`${side}/btn_ex_bet/btn_assets_notenough`, short);
    scr.show(`${side}/btn_ex_bet/btn_bet`, !short);
    scr.show(`${side}/btn_ex_bet/btn_bet_allin`, canAll);
    scr.text(`${side}/btn_ex_bet/btn_bet/btn_info/num_layout_max/layout_min/text_num`, fmtW(stake));
    scr.text(`${side}/btn_ex_bet/btn_assets_notenough/btn_info/num_layout_max/layout_min/text_num`, fmtW(stake));
  }
  scr.show('group_bet_btn', !out && !stand); scr.show('pnl_skip', !out && rd.canSkip); scr.show('panel_contdown_middle/group_out', out);
  scr.show('group_bet_btn_turn', !out && stand);
  for (const side of ['left_btn', 'right_btn']) scr.show(`group_bet_btn_turn/${side}/btn_normal_bet`, stand);
  
  const tips = DCFG.tips.filter((x) => (stand ? !/礼物|赠|全投|观望/.test(x) : !/观众保护|竞猜对决/.test(x))), tip = tips[Math.floor(Math.random() * tips.length)];
  scr.text('panel_contdown_middle/text_info', out ? '你已被淘汰，正在观战……' : solo ? '选择后即开赛 · ' + tip : tip);
  lineupRow(scr, 0, lineups[0]); lineupRow(scr, 1, lineups[1]);
  
  
  let quitting = false;
  const askQuit = quitConfirm(scr, scr.root, '确认退出本局比赛？', () => {
    quitting = true; G.left = true; me.left = true;
    if (NET.match) NET.match.send({ t: 'leave' });
    if (arena && arena.running) arena.ff = 40;
    toast('已退出本局比赛', 2);
  });
  topBar(scr, 'manager_mode_view/top_menu_holder', r, askQuit && askQuit.show);
  scr.show('group_staff_info_left/panel_info', false); scr.show('group_staff_info_right/panel_info', false);
  const opened = {};
  
  
  const tipLines = () => {
    const panel = opened.group_staff_info_left || opened.group_staff_info_right;
    const tip = scr.one('panel_contdown_middle/text_info'), priv = scr.one('panel_contdown_middle/text_info_private');
    if (tip) tip.alpha = panel || secret ? 0 : 1;
    if (priv) priv.alpha = panel ? 0 : 1;
  };
  for (const side of ['group_staff_info_left', 'group_staff_info_right']) {
    let open = false;
    const toggle = () => {
      open = !open; scr.show(`${side}/panel_info`, true);
      opened[side] = open; tipLines();
      scr.play(`${side}/panel_info`, 'battle_ui_staff_panel_info', { reverse: !open }).then(() => { if (!open) scr.show(`${side}/panel_info`, false); });
    };
    scr.tap(`${side}/check_info/hotspot`, toggle);
    const row = scr.one(side).el.querySelector(':scope > .lineup');
    if (row) { row.onclick = toggle; row.title = '查看敌人信息'; }
    scr.tap(`${side}/panel_info/main/staff_info_top/hotspot`, toggle);
  }
  playLoops(scr, scr.root, /countdown_red|clock_loop/);
  
  scr.show('group_turn/ui_particle_boom', true);
  wait(0.8).then(() => { if (!scr.dead) scr.show('group_turn/ui_particle_boom', false); });
  const refresh = () => {
    const c = me.choice;
    if (stand) {
      for (const [i, side] of [[0, 'left_btn'], [1, 'right_btn']]) {
        scr.show(`group_bet_btn_turn/${side}/btn_normal_bet/select`, !!c && c.side === i);
        scr.show(`group_bet_btn_turn/${side}/btn_normal_bet/dark`, !!c && c.side !== i);
      }
      scr.show('group_assess', false);
      fillLists(scr, 'container', 'text_num');
      return;
    }
    for (const [i, side] of [[0, 'left_btn'], [1, 'right_btn']]) {
      const selN = c && !c.skip && c.side === i && c.kind === 'normal', selA = c && !c.skip && c.side === i && c.kind === 'all';
      scr.show(`${side}/btn_ex_bet/btn_bet/select`, selN); scr.show(`${side}/btn_ex_bet/btn_bet_allin/select`, selA);
      scr.show(`${side}/btn_ex_bet/btn_bet/dark`, !!c && !selN); scr.show(`${side}/btn_ex_bet/btn_bet_allin/dark`, !!c && !selA);
    }
    scr.show('btn_skip/select', !!(c && c.skip));
    const gain = c && !c.skip ? (c.kind === 'all' ? MUL_ALL * stake : MUL * stake) : 0;
    scr.show('group_assess', !!gain);
    scr.text('assess_layout_min/text_assess', '+' + gain);
    fillLists(scr, 'container', 'text_num');
  };
  const choose = (ch) => {
    if (stand) {
      if (me.out) return;
      me.choice = { side: ch.side };
      if (net) NET.match.send({ t: 'bet', side: ch.side });
      sfx('click');
      refresh();
      phase(`第 ${r} 轮 · 选边 · 支持${ch.side ? '右' : '左'}队`);
      return;
    }
    const was = me.choice;
    me.choice = ch.skip ? ch : { ...ch, forced: ch.kind === 'all' && short && !rd.canAllIn };
    if (net) NET.match.send(ch.skip ? { t: 'bet', skip: true } : { t: 'bet', side: ch.side, kind: ch.kind });
    if (ch && !ch.skip && (!was || was.skip)) scr.play('group_assess', 'battle_ui_assess_in');
    if (ch && !ch.skip) sfx(ch.kind === 'all' ? 'b_ui_dqcoinall' : 'b_ui_dqcoin');
    if (ch && ch.skip) scr.play('btn_skip', 'battle_ui_skip_select');
    refresh();
    phase(`第 ${r} 轮 · 押注 · ${ch.skip ? '本轮观望' : `${ch.kind === 'all' ? '全力支持' : '支持'} ${ch.side ? '右' : '左'}队`}`);
  };
  for (const [i, side] of [[0, 'left_btn'], [1, 'right_btn']]) {
    scr.tap(`${side}/btn_ex_bet/btn_bet/hotspot`, () => choose({ side: i, kind: 'normal' }));
    scr.tap(`${side}/btn_ex_bet/btn_bet_allin/hotspot`, () => choose({ side: i, kind: 'all' }));
  }
  scr.tap('btn_skip/hotspot', () => choose({ skip: true }));
  for (const [i, side] of [[0, 'left_btn'], [1, 'right_btn']]) scr.tap(`group_bet_btn_turn/${side}/btn_normal_bet/hotspot`, () => choose({ side: i }));
  refresh();
  
  
  const W8 = solo ? 6 : BET_TIME;
  const npcs = net ? [] : players.filter((p) => !p.me && !p.out).map((p) => {
    p.informed = npcInformed(p.npc, { stand, pass: p.pass, rnd: Math.random });
    return { p, at: p.informed ? Infinity : p.npc.priority > 0 ? lerp(W8 * 0.65, W8 - 1.5, Math.random()) : lerp(1, W8 * 0.6, Math.random()) };
  });
  
  
  let secret = false, seen = null;
  const list = scr.one('manager_mode_view/panel_list');
  const goSecret = () => {
    if (secret || out) return;
    secret = true;
    seen = [0, 1].map((sd) => players.filter((q) => q.choice && !q.choice.skip && q.choice.side === sd).length);
    scr.show('panel_contdown_middle/text_info_private', true);
    tipLines();
    if (list) list.alpha = 0;
  };
  let t = 0, red = false, lastTick = 0;
  
  
  
  
  const handle = scr.one('slidingarea/handle');
  const track = scr.one('slidingarea');
  const trackW = (track && track.rt.size[0]) || 643;
  if (handle) { handle.rt.size[0] = 51; handle.rt.size[1] = 7; handle.color[3] = 0.92; }
  const markAt = (left) => {                        
    if (!handle) return;
    const inset = (handle.rt.size[0] / 2) / trackW;
    handle.rt.amin[0] = handle.rt.amax[0] = inset + clamp(left, 0, 1) * (1 - 2 * inset);
  };
  markAt(1);
  const t0 = net && net.at ? net.at : performance.now();
  while (net ? !net.final : t < BET_TIME) {
    if (quitting) break;
    if (solo && (me.choice || me.out) && t >= W8) break;
    await wait(0.1);
    if (net) {
      
      t = (performance.now() - t0) / 1000;
      let upd = false;
      for (const m of NET.match.drain('bets')) for (const [id, ch] of Object.entries(m.choices)) { const p = players.find((x) => x.id === id); if (p && !p.me) { p.choice = ch; upd = true; } }
      for (const m of NET.match.drain('error')) toast(m.msg);
      if (NET.match.drain('secret').length) goSecret();
      const fin = NET.match.take('battle');
      
      if (fin) { for (const p of players) p.choice = fin.choices[p.id] || null; net.final = true; upd = true; G.battleAt = fin._at; G.battleSeed = fin.seed; G.battleSalt = fin.salt; }
      if (NET.match.closed || t > BET_TIME + 15) net.final = true;
      if (upd) refresh();
    } else t += 0.1;
    const left = Math.max(0, BET_TIME - t);
    scr.text('panel_contdown_middle/text_time', mmss(Math.ceil(left)));
    if (handle) markAt(1 - t / BET_TIME);            
    if (!red && left <= RED) {
      red = true; scr.play('panel_contdown_middle', 'battle_ui_countdown_red', { loop: true });
      scr.show('panel_contdown_middle/group_clock', true); scr.play('panel_contdown_middle/group_clock', 'battle_ui_clock_loop', { loop: true });
    }
    if (left <= (net && net.secretMs ? net.secretMs / 1000 : RED) && !solo) goSecret();
    if (left <= RED && left > 0 && Math.ceil(left) !== lastTick) { lastTick = Math.ceil(left); sfx('b_ui_dqcountdown'); }
    let changed = false;
    for (const x of npcs) if (!x.done && t >= x.at) { x.done = true; x.p.choice = npcDecide(x.p, rd, lineups, winner, secret ? seen : null); changed = true; if (!secret) EMO.npc('bet', x.p, null, 0.2 + Math.random() * 0.8); }
    if (changed) refresh();
  }
  for (const x of npcs) if (!x.done) x.p.choice = npcDecide(x.p, rd, lineups, winner, seen);
  
  if (!net && !me.out && !me.choice) {
    me.choice = stand ? { side: Math.random() < 0.5 ? 0 : 1 } : rd.canSkip ? { skip: true } : { side: Math.random() < 0.5 ? 0 : 1, kind: short ? 'all' : 'normal', forced: short };
  }
  refresh();
  scr.text('panel_contdown_middle/text_time', '00:00');
  
  if (secret) {
    scr.show('panel_contdown_middle/text_info_private', false);
    if (list) list.alpha = 1;
    scr.play('manager_mode_view/panel_list', 'battle_ui_secretbet_list_out');
    await wait(0.5);
  }
  await wait(0.6);
  await fadeOut(scr, 0.3);
}
async function battlePhase(r, online = false) {
  phase(`第 ${r} 轮 · 比赛中`);
  const scr = new Screen('battle_state', { z: 20 });
  
  scr.play('root', 'battle_ui_battle_in');
  scr.show('panel_waiting', false);
  scr.text('pnl_round/text_round', pad2(r)); scr.text('pnl_allround/text_allround', '/' + pad2(ROUNDS));
  
  scr.show('panel_round/pnl_allround', !standMode());
  
  
  let quit = false;
  const ask = quitConfirm(scr, scr.root, '确认退出本局比赛？', () => {
    quit = true; G.left = true; me.left = true;
    if (NET.match) NET.match.send({ t: 'leave' });
    if (arena && arena.running) arena.ff = 40;
    toast('已退出本局比赛', 2);
  });
  topBar(scr, 'root/top_container', r, ask && ask.show);
  fillLists(scr, 'content', 'text');
  const c = me.choice;
  scr.show('root/panel_battle_holder/group_support', !!(c && !c.skip));
  if (c && !c.skip) {
    scr.text('panel_battle_holder/group_support/layout_max/layout_min/text', `你${c.kind === 'all' ? '全力' : ''}支持了${c.side ? '右侧（蓝）' : '左侧（红）'}队伍`);
    
    for (const f of scr.q('panel_battle_holder/group_support/layout_max/layout_min/support_finger')) f.rt.scale[0] = c.side ? -1 : 1;
    
    supportLine(scr, !!(c && c.kind === 'all'));  }
  playLoops(scr);
  sfx('b_ui_dqstartbanner');
  await scr.play('enemyduel_round_start', 'battle_ui_round_start_in');
  await wait(0.4);
  scr.show('enemyduel_round_start', false);
  let result;
  if (online) {
    
    const done = startBattle();
    
    if (G.battleAt && performance.now() - G.battleAt > 6000) arena.ff = 8;
    const res = NET.match.next(['result', 'finish']).then((m) => { G.serverResult = m; if (arena.running) arena.ff = 40; return m; });
    result = await done;
    NET.match.send({ t: 'watched' });
    if (!G.serverResult) { scr.show('panel_waiting', true); phase(`第 ${r} 轮 · 正在等待其他玩家结束观赛……`); }
    await res;
    scr.show('panel_waiting', false);
  } else {
    
    for (const p of players) EMO.npc('battle', p, null, 1 + Math.random() * 7);
    result = await startBattle();
    for (const p of players) EMO.npc('result', p, !!(p.choice && !p.choice.skip && (result === 'draw' || p.choice.side === result)), 0.1 + Math.random() * 0.7);
  }
  phase(`第 ${r} 轮 · ${result === 'draw' ? '平局' : result === 0 ? '左队（红）胜' : '右队（蓝）胜'}`);
  await wait(1.6);
  await fadeOut(scr, 0.25);
  return result;
}
function settle(r, rd, w) {
  if (standMode()) { for (const p of players) { settleStand(p, p.choice, r, w); p.shieldHit = p.saved; } standRankAll(); return; }
  for (const p of players) { p.shieldHit = false; settleOne(p, p.choice, rd, w); }
}

function standRankAll() { const rk = standRanks(players); for (const p of players) p.rank = rk[p.id]; }
async function roundEnd(r, w) {
  const scr = new Screen('round_end_state', { z: 22 });
  scr.show('group_left_win', w === 0); scr.show('group_right_win', w === 1); scr.show('group_draw', w === 'draw');
  const c = me.choice, played = c && !c.skip && !(me.out && me.outRound < r);
  const all = played && c.kind === 'all';
  scr.show('group_state/right', played && me.right);
  scr.show('group_state/lose', played && !me.right);
  scr.show('group_state/sorry', !played);
  scr.text('sorry_lower/text_tie_game', me.out && me.outRound < r ? '观战中' : '本轮观望');
  
  const stand = standMode();
  scr.show('right/right_lower', !stand); scr.show('lose/error/error_lower', !stand);
  if (played && me.right) {
    scr.show('right/group_allin', all); scr.show('right/spine_container_allin', all); scr.show('right/spine_container_1', !all);
    scr.show('right_lower/bubble/dec_text/text', !all); scr.show('right_lower/bubble/dec_text/text_allin', all);
    scr.text('right_lower/bubble/text_count', sgn(me.change));
    scr.text('group_state/right/text_right', w === 'draw' ? '平局，算猜对！' : '猜对了！');
  }
  if (played && !me.right) {
    scr.show('lose/error', !me.shieldHit); scr.show('lose/shield', me.shieldHit);
    scr.show('text_toggle/text_error', !me.out); scr.show('text_toggle/text_out', me.out);
    scr.show('error_lower/bubble/dec_text/text', !all); scr.show('error_lower/bubble/dec_text/text_allin', all);
    scr.text('error_lower/bubble/text_count', sgn(me.change));
  }
  for (const [i, side] of [[0, 'left'], [1, 'right']]) {
    const mine = played && c.side === i, won = w === 'draw' || w === i;
    scr.show(`group_avatar/${side}`, mine);
    scr.show(`group_avatar/${side}/win`, won); scr.show(`group_avatar/${side}/lose`, !won);
    scr.nameText(`group_avatar/${side}/win/text_name`, me.name); scr.nameText(`group_avatar/${side}/lose/text_name`, me.name);
    scr.text(`group_avatar/${side}/win/text_id`, me.tag); scr.text(`group_avatar/${side}/lose/text_id`, me.tag);
    scr.image(`group_avatar/${side}/avatar_bg/container_avatar/img_avatar`, me.avatar);
  }
  sfx(!played ? 'b_ui_dqonlooker' : me.right ? (all ? 'b_ui_dqearncoinh' : 'b_ui_dqearncoin')
    : me.shieldHit ? 'b_ui_dqdefeatshield' : me.out ? 'b_ui_dqdefeat' : all ? 'b_ui_dqlosecoinh' : 'b_ui_dqlosecoin');
  phase(`第 ${r} 轮 · 结算 · ${!played ? (me.out ? '观战' : '观望') : stand ? (me.right ? '猜对' : me.shieldHit ? '猜错，观众保护抵消' : '猜错，已淘汰')
    : me.right ? `猜对 ${sgn(me.change)}` : me.shieldHit ? '观众保护抵消' : `猜错 ${sgn(me.change)}`}`);
  playLoops(scr);
  
  
  await scr.play('panel_round_end', 'battle_round_end_anim', { rate: 0.6 });
  scr.close();
}
async function scoreboard(r) {
  phase(`第 ${r} 轮 · 计分板`);
  const scr = new Screen('operation_rank_state', { z: 22 });
  scr.show('panel_second_confirm', false);
  scr.text('group_text/text_bg/text_title_name', r < ROUNDS ? `第 ${r} / ${ROUNDS} 轮` : '最终排名');
  const rk = ranked();
  for (let i = 1; i <= 10; i++) {
    const item = scr.one(`content/item_${i}`), p = rk[i - 1];
    if (!item) continue;
    item.active = !!p;
    if (!p) continue;
    const kind = p.out ? 'out' : p.me ? 'self' : '';
    scr.show('bg_part/group_normal', !kind, item); scr.show('bg_part/group_self', kind === 'self', item); scr.show('bg_part/group_out', kind === 'out', item);
    scr.show('rank_toggle/text_rank', !p.out, item); scr.show('rank_toggle/text_out', p.out, item);
    scr.text('rank_toggle/text_rank', String(i), item);
    scr.nameText('group_content/text_name', p.name, item, p.me ? '（我）' : '');
    scr.text('group_content/text_money', fmt(p.pts), item);
    scr.text('group_content/text_money_change', p.out && p.outRound < r ? '—' : sgn(p.change), item);
    const ch = scr.one('group_content/text_money_change', item);
    if (ch && ch.color) { const col = p.change > 0 ? [1, 0.82, 0.25, 1] : p.change < 0 ? [1, 0.45, 0.4, 1] : [0.8, 0.8, 0.8, 1]; ch.color = col; }
    scr.show('group_content/winning_streak', p.streak >= (C.winStreakRoundNum || 3), item);
    scr.text('img_bg/text_count', String(p.streak), item);
    scr.image('container_avatar/img_avatar', p.avatar, item);
  }
  playLoops(scr);
  scr.play('panel_round_rank', 'scoreboard_enter');
  let leave = false;
  const confirm = scr.one('panel_second_confirm');
  scr.tap('group_bottom/btn_exit/hotspot', () => { confirm.active = true; scr.play('panel_second_confirm', 'second_confirm_window_switch'); });
  scr.text('confirm_again/bg/text_state', '确定要离开比赛吗？');
  scr.tap('confirm_again/btn_cancel/hotspot', () => { scr.play('panel_second_confirm', 'second_confirm_window_switch', { reverse: true }).then(() => { confirm.active = false; }); });
  scr.tap('confirm_again/btn_confirm/hotspot', () => { leave = true; });
  scr.text('btn_exit/text_layout/text_exit', '离开比赛');
  let n = isSolo() ? (C.modeSoloOperationRankTime || 3) : (C.modeOperationRankTime || 8);
  while (n > 0 && !leave) {
    scr.text('group_countdown/text_count', String(n));
    scr.text('group_countdown/text_state', r < ROUNDS ? '秒后进入下一轮比赛' : '秒后公布最终结果');
    for (let k = 0; k < 10 && !leave; k++) await wait(0.1);
    if (!confirm.active) n--;
  }
  await fadeOut(scr, 0.25);
  return leave;
}









const STAND_GRID = { cell: [115, 152], gap: [10.5, 12], cols: 10 };
async function standBoard(r, list, { last = false, seats = list.length } = {}) {
  phase(last ? '竞猜对决 · 最终排名' : `第 ${r} 轮 · 竞猜结算`);
  const scr = new Screen('stand_rank_state', { z: 22 });
  const protectedRound = r <= (C.modeStandShieldTurn ?? 5);
  scr.text('group_text/text_bg/text_title_name', last ? '最终排名' : `第 ${r} 轮`);
  scr.text('player_num/title_layout_max/title_layout_min/text_left', String(list.filter((p) => !p.out).length));
  scr.text('player_num/title_layout_max/title_layout_min/text_total', '/' + seats);
  const order = list.slice().sort((a, b) => (a.rank || 0) - (b.rank || 0));
  const box = scr.one('list_content'), { cell, gap, cols } = STAND_GRID;
  const nx = Math.min(cols, order.length), ny = Math.ceil(order.length / cols);
  
  
  const fullW = cols * cell[0] + (cols - 1) * gap[0], blockW = nx * cell[0] + (nx - 1) * gap[0];
  box.rt.size = [fullW, ny * cell[1] + Math.max(0, ny - 1) * gap[1]];
  order.forEach((p, i) => {
    const c = instantiate(scr, box, 'panel_enemyduel_turn_settlement_player');
    const x = (fullW - blockW) / 2 + (i % cols) * (cell[0] + gap[0]), y = Math.floor(i / cols) * (cell[1] + gap[1]);
    Object.assign(c.rt, { amin: [0, 1], amax: [0, 1], pivot: [0.5, 0.5], pos: [x + cell[0] / 2, -(y + cell[1] / 2)] });
    const broken = protectedRound && p.shieldAt > 0, base = p.me ? 'mine' : broken ? 'other_shieldbroken' : 'other_normal';
    for (const k of ['mine', 'other_normal', 'other_shieldbroken']) scr.show(k, k === base, c);
    scr.image(`${base}/avatar_stencil/img_avarar`, p.avatar, c);
    scr.nameText(`${base}/text_name`, p.out ? '' : p.name, c);
    scr.nameText('out/text_name', p.name, c);
    scr.show('out', p.out, c);
    scr.show('shield', protectedRound && !p.out && p.shield, c);
    scr.show('shieldbroken', broken && !p.out, c);
    scr.show('win', !p.out && p.right === true, c);
    const champ = last && p.rank === 1 && !p.out;
    scr.show('champion', champ, c);
    if (p.out) {
      
      if (p.outRound === r) play(c, 'panel_enemyduel_turn_settlement_out_once', { delay: 0.3 + i * 0.01 });
      else for (const k of ['other_normal/bg', 'other_shieldbroken/bg']) { const g = scr.one(k, c); if (g && g.color) g.color[3] = 0; }
    }
    if (broken && !p.out && p.shieldAt === r) play(scr.one('shieldbroken', c), 'panel_enemyduel_turn_settlement_shieldbroken_once', { delay: 0.3 });
    if (champ) play(scr.one('champion', c), 'panel_enemyduel_turn_settlement_champion_once', { delay: 0.3 });
  });
  playLoops(scr);
  scr.play('enemyduel_turn_settlement', 'enemyduel_turn_settlement_in');
  
  let leave = false;
  const popup = scr.one('popup_window');
  popup.active = false;
  scr.text('popup/bg/text_info', '确定要离开比赛吗？');
  scr.tap('btn_leavegame/hotspot', () => { popup.active = true; scr.play('popup', 'enemyduel_turn_settlement_popup_in'); });
  scr.tap('popup/btn_no/hotspot', () => { popup.active = false; });
  scr.tap('popup/btn_yes/hotspot', () => { leave = true; });
  let n = C.modeStandRankTime || 8;
  while (n > 0 && !leave) {
    scr.text('group_countdown/text_count', String(n));
    scr.text('group_countdown/text_state', last ? '秒后公布最终结果' : '秒后进入下一轮比赛');
    for (let k = 0; k < 10 && !leave; k++) await wait(0.1);
    if (!popup.active) n--;
  }
  await fadeOut(scr, 0.25);
  return leave;
}
async function stGame() {
  let left = false;
  const rounds = roundsOf(G.mode), stand = standMode();
  
  
  const total = stand ? STAND.cap : rounds.length;
  G.log = [];
  EMO.begin();
  if (stand) standRankAll();
  for (let r = 1; r <= total && !left; r++) {
    if (stand && standOver(players)) break;
    const rd = pickRound(stand ? standRow(rounds, r) : rounds[r - 1], Math.random);
    G.round = r;
    if (stand) standShields(players, r);
    const seed = (Math.random() * 2 ** 31) | 0;
    const lrng = mulberry32(seed ^ 0x5bd1e995), lineups = makeLineups(rd, lrng), traps = makeTraps(rd, lrng);
    const pred = predict(lineups, seed, traps);
    G.log.push({ r, seed, lineups: lineups.map((x) => x.map((g) => `${g.f.name}×${g.n}`).join(' + ')), traps, cost: lineups.map(sideScore), pred: pred.winner, len: pred.time });
    setupRound(lineups, seed, traps);
    await betPhase(r, rd, lineups, pred.winner);
    const w = await battlePhase(r);
    
    if (G.left) { left = true; break; }
    if (w !== pred.winner) console.warn('replay differs from the prediction', r, w, pred.winner);
    settle(r, rd, w);
    G.log[G.log.length - 1].w = w;
    await roundEnd(r, w);
    if (stand) {
      left = await standBoard(r, players, { last: standOver(players) || r === total });
      if (left) { standLeave(me, r + 1); me.left = true; standRankAll(); }
      continue;
    }
    left = await scoreboard(r);
    if (players.filter((p) => !p.out).length <= 1) break;
  }
  EMO.end();
  G.left = left;
  return 'finish';
}





function finishComment(rank, newRecord) {
  const list = Object.values(DCFG.comments.OPERATION).sort((a, b) => a.priority - b.priority);
  const ok = (c) => {
    const n = Number(c.param[0]);
    switch (c.template) {
      case 'act1enemyduelCommentRank': return rank === n;
      case 'act1enemyduelCommentNewRecord': return newRecord;
      case 'act1enemyduelCommentNoChoice': return n === 1 ? (me.stats.forced > 0 && !me.out) : (me.out && me.lastForced);
      case 'act1enemyduelCommentScoreGT': return me.pts > n;
      case 'act1enemyduelCommentMultiChoice': return me.out && !me.lastForced;
      case 'act1enemyduelCommentScoreLE': return me.pts <= n;
      default: return false;
    }
  };
  return (list.find(ok) || list[list.length - 1]).commentText;
}


function finishCommentStand(rank) {
  const list = Object.values(DCFG.comments.STAND).sort((a, b) => a.priority - b.priority);
  const stayed = me.out ? me.outRound - 1 : G.round;
  const ok = (c) => {
    const n = Number(c.param[0]);
    switch (c.template) {
      case 'act1enemyduelCommentRank': return rank === n;
      case 'act1enemyduelCommentPass': return stayed >= n;
      case 'act1enemyduelCommentScoreGT': return me.pass > n;
      case 'act1enemyduelCommentScoreLE': return me.pass <= n;
      default: return false;
    }
  };
  return (list.find(ok) || list[list.length - 1]).commentText;
}
function finishReward(rank) {
  const basic = DCFG.basicScores[clamp(me.played, 1, DCFG.basicScores.length) - 1] || 0;
  const ex = DCFG.extraScore[G.mode.id], row = ex && ex.data.find((x) => rank >= x.rankMin && rank <= x.rankMax);
  return basic + (row ? row.tokenNum : 0);
}
async function stFinish() {
  phase('最终结算');
  
  
  
  
  const scr = new Screen('enemy_duel_battle_finish_view', { z: 40 });
  scr.wrap.style.visibility = 'hidden';
  const panelIn = scr.play('panel', 'panel_enemyduel_settlement_in');
  await wipe(async () => {
    clearArena();
    scr.wrap.style.visibility = '';                 
  }, '比赛结束', 0.6);                                
  const stand = standMode();
  if (stand && !G.online) standRankAll();
  
  const rk = stand ? players.slice().sort((a, b) => a.rank - b.rank) : ranked(), myRank = stand ? me.rank : rk.indexOf(me) + 1;
  scr.text('title_part/text_title', G.left ? '已离开比赛' : '比赛结束');
  if (ART[G.mode.key]) scr.image('panel_bg/img_bg', ART[G.mode.key].bg, null, 'cover');
  scr.show('state_toggle/leave', !!G.left); scr.show('state_toggle/finish', !G.left);
  const content = scr.one('rank_list/scroll_list/viewport/content');
  clearKids(content);
  const items = rk.map((p, i) => {
    const it = instantiate(scr, content, 'enemy_duel_battle_finish_rank_item');
    scr.show('no_info', false, it); scr.show('normal_info', true, it); scr.show('mine', p.me, it);
    scr.nameText('normal_info/text_name', p.name, it); scr.text('normal_info/text_id', p.tag, it);
    scr.text('normal_info/text_num', stand ? String(p.pass) : fmt(p.pts), it); scr.text('normal_info/text_rank', String(stand ? p.rank : i + 1), it);
    scr.show('icon_toggle/icon_stand', stand, it); scr.show('icon_toggle/icon_op', !stand, it);
    scr.image('npc/img_avatar', p.avatar, it);
    if (p.me) play(it, 'panel_enemyduel_settlement_rank_mine_loop', { loop: true });
    return it;
  });
  stack(items, 81, 6);
  const scrollTo = scrollable(scr.one('rank_list/scroll_list/viewport'), content, items.length * 87);
  wait(0.05).then(() => scrollTo((myRank - 1) * 87 - 200));
  scr.nameText('name_layout_min/text_name', `Dr.${me.name}`);
  
  const was = G.records[G.mode.id], best = !!G.mode.record && (stand ? !was || myRank < was : me.pts > (was || 0));
  scr.text('title_layout_min/text_comment', stand ? finishCommentStand(myRank) : finishComment(myRank, best));
  scr.show('panel_assets/title_operation', !stand); scr.show('panel_assets/title_stand', stand);
  scr.text('assets_layout_min/text_num', stand ? String(me.pass) : fmt(me.pts)); scr.show('assets_layout_min/text_turn', stand);
  
  
  scr.show('assets_layout_min/group_best', best && !stand);
  scr.show('group_left/group_betting', !stand);
  if (best) G.records[G.mode.id] = stand ? myRank : me.pts;
  scr.text('group_rank/text_rank', String(myRank));
  scr.show('group_rank/rank_top3', myRank <= 3);
  injectImg(scr.one('panel_avatar/container_avatar_img'), me.avatar, 'inj avatar');
  const bl = 'betting_01_layout_max/betting_01_layout_min';
  scr.text(`${bl}/info/layout_max/layout_min/text_num`, String(me.stats.all));
  scr.text(`${bl}/group_betting_02/betting_02_layout_max/betting_02_layout_min/info/layout_max/layout_min/text_num`, String(me.stats.normal));
  scr.text(`${bl}/group_betting_02/betting_02_layout_max/betting_02_layout_min/group_betting_03/betting_03_layout_max/betting_03_layout_min/info/layout_max/layout_min/text_num`, String(me.stats.skip));
  scr.show('group_down/group_1_btn', false); scr.show('group_down/group_2_btn', true);
  scr.show('btn_next/panel_continue', true); scr.show('btn_next/panel_room', false);
  scr.text('panel_achieve/text_num', '×' + finishReward(myRank));
  
  
  scr.show('panel_layout/container_daily', false); scr.show('panel_layout/container_level', false);
  
  
  const assetsTitle = scr.one('title_operation/text_assets_title');
  if (assetsTitle && assetsTitle.t) assetsTitle.t.style.fontSize = '18px';
  playLoops(scr);
  sfx('g_ui_dqwinsettlement');
  
  if (myRank <= 3 && panelIn) panelIn.then(() => {
    if (scr.dead) return;
    scr.play('group_rank/rank_top3', 'enemyduel_settlement_rank_top3_in').then(() => { if (!scr.dead) scr.play('group_rank/rank_top3', 'enemyduel_settlement_rank_top3_loop', { loop: true }); });
  });
  phase(`最终结算 · 第 ${myRank} 名 · ${stand ? `竞猜 ${me.pass} 轮` : `${fmt(me.pts)} 礼物点数`}（继续匹配 / 返回主页）`);
  const r = await whenTapped(scr, { 'btn_next/hotspot': 'match', 'btn_backhome/hotspot': 'entry' });
  await fadeOut(scr, 0.3);
  
  if (G.online && NET.match) { NET.match.close(); NET.match = null; if (G.matchOver || G.left) forgetSeat(); }
  
  if (G.online && WS_HOST !== location.host) { try { await moveLobby(location.host); } catch (e) { toast('与大厅的连接已断开', 3); } }
  if (r !== 'match') return 'entry';
  const wasOnline = G.online;
  G.online = false;
  newPlayers();
  if (wasOnline) return G.mode.room ? 'prepare' : 'match';
  return !G.mode.multi ? 'show' : G.mode.room ? 'room' : 'match';
}






const rotHint = {
  key: 'duel.rotHint.off', off: false,
  
  said() { if (this.off) return true; try { return sessionStorage.getItem(this.key) === '1'; } catch (e) { return false; } },
  paint() {
    const el = $('rotHint'); if (!el) return;
    const said = this.said();
    
    if (!FRAME.rot) {
      this.off = false;
      if (said) { try { sessionStorage.removeItem(this.key); } catch (e) {  } }
      el.classList.remove('on'); el.classList.add('off');
      return;
    }
    el.classList.toggle('on', !said);
    el.classList.toggle('off', said);
  },
  init() {
    
    
    const card = $('rotHintOff');
    if (card) card.addEventListener('click', () => {
      this.off = true;
      try { sessionStorage.setItem(this.key, '1'); } catch (e) {  }
      this.paint();
    });
  },
};
let stageK = 1;
function fit() {
  
  const k = FRAME.fit();
  stageK = k;
  
  
  const rs = document.documentElement.style;
  rs.setProperty('--gear', Math.round(clamp(38 * k, FRAME.touch ? 40 : 30, 56)) + 'px'); rs.setProperty('--gear-in', Math.max(4, Math.round(7 * k)) + 'px');
  const res = Math.min(2, k * (window.devicePixelRatio || 1));
  
  const { sw, sh } = FRAME;
  for (const app of [arenaApp]) if (app) { app.renderer.resolution = res; app.renderer.resize(sw, sh); app.view.style.width = sw + 'px'; app.view.style.height = sh + 'px'; }
  if (arena) arenaFit(sw, sh);
  
  rotHint.paint();
}
let last = performance.now(), video = null;
function frame(now) {
  const rdt = Math.min(0.1, (now - last) / 1000); last = now;
  const dt = rdt * CLOCK.scale;
  CLOCK.t += dt;
  tickTimers();
  tickAnims(dt);
  tickSpinners(dt);
  tickTimeline(dt);
  EMO.tick(dt);
  for (const scr of screens.slice()) layout(scr.root, FRAME.sw, FRAME.sh, [0.5, 0.5], true);
  tickParticles(dt, stageK);
  arenaFrame(dt);
  if (FLOW.ctx.video && FLOW.ctx.video.app && FLOW.ctx.video.cv.isConnected) FLOW.ctx.video.frame(dt);
  renderUiSpines(dt, stageK);
  if (arena) arena.blurWant = screens.some((scr) => scr.blurs.some((s) => s.shown));
  requestAnimationFrame(frame);
}
const FLOW = { ctx: {} };


function onTrackChange(title) {
  const e = FLOW.ctx.entryScr; if (e && !e.dead) e.text('panel_name/text_music_name', title);
  for (const b of $('tracks').children) b.setAttribute('aria-pressed', String(!!SND.bgm && b.dataset.k === SND.bgm.key));
  $('trackName').textContent = title ? `正在播放：${title}` : '';
}
const STATES = { entry: stEntry, prepare: stPrepare, show: stShow, loading: stLoading, finish: stFinish,
  match: (ctx) => (NET.on ? stMatchOnline(ctx) : stMatch(ctx)), room: (ctx) => (NET.on ? stRoomOnline(ctx) : stRoom(ctx)),
  game: (ctx) => (G.online ? stGameOnline(ctx) : stGame(ctx)) };




const AVATAR_RE = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+=*$/;
const AVATAR_URL = /^https:\/\/[^\s"'()<>\\]+$/;
function avatarUri(v) {
  if (typeof v === 'string' && ((AVATAR_RE.test(v) && v.length <= 16000) || (AVATAR_URL.test(v) && v.length <= 512))) return v;
  return iconUri(byKey(v)) || iconUri(POOL[0]);
}

const settings = {
  open: false,
  init() {
    const gear = $('gear'), box = $('settings');
    gear.onclick = () => this.toggle();
    addEventListener('keydown', (e) => { if (e.key === 'Escape' && this.open) { this.toggle(false); gear.focus(); } });
    addEventListener('pointerdown', (e) => { if (this.open && !box.contains(e.target) && !gear.contains(e.target) && !$('logbox').contains(e.target)) this.toggle(false); });
    
    $('acOut').onclick = (e) => logoutAccount(e.currentTarget);
    $('acRank').onclick = () => leaderboard.show($('acRank'));
    this.paintAccount();
  },
  paintAccount() {
    const u = AUTH.user, uri = u ? avatarUri(u.avatar) : '';
    $('acAv').hidden = !u;
    $('acAv').style.backgroundImage = uri ? `url("${uri}")` : 'none';
    $('acName').textContent = u ? (u.name || '已登录') : '未登录';
    
    $('acOut').hidden = !u;
  },
  toggle(on = !this.open) {
    this.open = on;
    $('settings').classList.toggle('open', on);
    $('gear').setAttribute('aria-expanded', String(on));
    if (on) { this.paintAccount(); $('trackName').textContent = SND.track ? `正在播放：${SND.track}` : '声音尚未开启'; }
    else $('logbox').hidden = true;
  },
};




const RANK_SORTS = [{ k: 'wins', t: '胜场' }, { k: 'total', t: '总场次' }, { k: 'winRate', t: '胜率' }];
const RANK_PAGE = 10;
function rankCell(cls, text) { const td = document.createElement('td'); td.className = cls; td.textContent = text; return td; }
const leaderboard = {
  open: false, sort: 'wins', offset: 0, rows: [], total: 0, seq: 0, back: null,
  init() {
    const seg = $('rkSort'), sort = this.sort;
    seg.innerHTML = RANK_SORTS.map((s) => `<button type="button" data-k="${s.k}" aria-pressed="${s.k === sort}" aria-label="按${s.t}排序">${s.t}</button>`).join('');
    seg.onclick = (e) => {
      const b = e.target.closest('button[data-k]');
      if (!b || b.dataset.k === this.sort) return;
      this.sort = b.dataset.k; this.offset = 0;
      for (const x of seg.children) x.setAttribute('aria-pressed', String(x === b));
      this.load();
    };
    $('rkPrev').onclick = () => this.page(-1);
    $('rkNext').onclick = () => this.page(1);
    $('rkClose').onclick = () => this.close();
    
    $('rank').onclick = (e) => { if (!e.target.closest('.rp')) this.close(); };
    addEventListener('keydown', (e) => { if (e.key === 'Escape' && this.open) this.close(); });
  },
  show(back) {
    this.back = back || document.activeElement;
    $('rank').hidden = false;
    this.open = true;
    $('rkClose').focus();
    this.load();
  },
  close() {
    if (!this.open) return;
    this.open = false; $('rank').hidden = true;
    const b = this.back; this.back = null;
    if (b && typeof b.focus === 'function' && document.contains(b)) b.focus();
  },
  page(d) {
    const at = this.offset + d * RANK_PAGE;
    if (at < 0 || (d > 0 && at >= this.total)) return;
    this.offset = at; this.load();
  },
  note(text, bad) { const n = $('rkNote'); n.textContent = text; n.classList.toggle('bad', !!bad); },
  pager() { $('rkPrev').disabled = this.offset <= 0; $('rkNext').disabled = this.offset + RANK_PAGE >= this.total; },
  paint() {
    const body = $('rkRows'), mine = AUTH.user ? AUTH.user.id : '';
    body.textContent = '';
    for (const r of this.rows) {
      const tr = document.createElement('tr');
      if (mine && r.userId != null && String(r.userId) === mine) tr.className = 'me';
      tr.appendChild(rankCell('rk-n', r.rank == null ? '—' : String(r.rank)));
      const who = document.createElement('td'), box = document.createElement('div');
      
      const pic = typeof r.avatar === 'string' && ((AVATAR_URL.test(r.avatar) && r.avatar.length <= 512) || AVATAR_RE.test(r.avatar)) ? r.avatar : '';
      box.className = 'rk-who';
      if (pic) {
        const i = document.createElement('i');
        i.className = 'rk-av'; i.setAttribute('role', 'img'); i.setAttribute('aria-label', (r.name || '玩家') + '的头像');
        i.style.backgroundImage = `url("${pic}")`;
        box.appendChild(i);
      }
      const nm = document.createElement('b');
      nm.textContent = r.name || '未命名玩家';
      box.appendChild(nm); who.appendChild(box); tr.appendChild(who);
      tr.appendChild(rankCell('rk-sum', String(r.wins ?? 0)));
      tr.appendChild(rankCell('rk-sum', String(r.total ?? 0)));
      tr.appendChild(rankCell('rk-sum', Number.isFinite(r.winRate) ? (r.winRate * 100).toFixed(1) + '%' : '—'));
      body.appendChild(tr);
    }
  },
  async load() {
    const mine = ++this.seq;
    this.note('正在加载……');
    $('rkPrev').disabled = $('rkNext').disabled = true;
    try {
      const { data, meta } = await AUTH.leaderboard({ limit: RANK_PAGE, offset: this.offset, sort: this.sort });
      if (mine !== this.seq) return;
      this.rows = data;
      this.total = meta && Number.isFinite(meta.total) ? meta.total : data.length;
      this.paint();
      this.note(!data.length
        ? this.offset > 0 ? '这一页没有玩家了，回到上一页看看。' : '还没有人上过榜：联机打一场，结算后就会出现在这里。'
        : `第 ${this.offset + 1}–${this.offset + data.length} 名 · 共 ${this.total} 位玩家`);
    } catch (e) {
      if (mine !== this.seq) return;
      this.rows = []; this.total = 0; this.paint();
      this.note('排行榜加载失败：' + ((e && e.message) || '请稍后重试'), true);
    } finally {
      if (mine === this.seq) this.pager();
    }
  },
};
function controls() {
  settings.init();
  leaderboard.init();
  $('lbOpen').onclick = () => leaderboard.show($('lbOpen'));
  $('authSwitch').onclick = (e) => switchAccount(e.currentTarget);
  $('authOut').onclick = (e) => logoutAccount(e.currentTarget);
  
  $('mus').onclick = (e) => { setMusicOn(!SND.musicOn); e.currentTarget.setAttribute('aria-pressed', SND.musicOn); };
  $('snd').onclick = (e) => { SND.sfxOn = !SND.sfxOn; e.currentTarget.setAttribute('aria-pressed', SND.sfxOn); sfx('click'); };
  
  const tr = $('tracks');
  tr.innerHTML = BGM_TRACKS.map((t) => `<button type="button" data-k="${t.key}" aria-pressed="false">${t.title}</button>`).join('');
  tr.onclick = (e) => {
    const b = e.target.closest('button'); if (!b) return;
    if (!playTrack(b.dataset.k)) { toast(SND.ctx ? '这首曲子不在素材包里' : '声音开启后播放这首'); for (const x of tr.children) x.setAttribute('aria-pressed', String(x === b)); return; }
    toast('正在播放：' + SND.track);
  };
  $('pick').onclick = () => $('file').click();
  $('file').onchange = async (e) => { const f = e.target.files[0]; if (!f) return; try { await loadMusicFile(f); toast('正在播放：' + SND.track); } catch (err) { toast('无法解码这个文件：' + f.name); } e.target.value = ''; };
  $('log').onclick = () => {
    const box = $('logbox');
    box.hidden = !box.hidden;
    if (box.hidden) return;
    
    
    const rk = ranked().map((p, i) => [p, i + 1]);
    const humans = rk.filter(([p]) => !p.npc), npcs = rk.filter(([p]) => p.npc);
    const row = ([p, i]) => `<div>${i}. ${esc(p.name)}${p.me ? '（我）' : ''} ${fmt(p.pts)}${p.out ? ' 已淘汰' : ''}</div>`;
    const rounds = G.log.length
      ? G.log.map((x) => `<div>第${x.r}轮：<span class="l">${esc(x.lineups[0])}（${x.cost[0]}）</span> vs <span class="r">${esc(x.lineups[1])}（${x.cost[1]}）</span> → ${x.w === undefined ? '进行中' : (x.w === 'draw' ? '平局' : x.w === 0 ? '左胜' : '右胜') + ` · ${x.len.toFixed(0)}s`}</div>`).join('')
      : '<div>还没有回合</div>';
    box.innerHTML = '<b>回合记录</b>' + rounds
      + '<b>玩家</b>' + (humans.length ? humans.map(row).join('') : '<div>还没有真人玩家</div>')
      + '<b>NPC 观众</b>' + (npcs.length
        ? `<div class="npcs">${npcs.map(([p, i]) => `${i}. ${esc(p.name)} ${fmtW(p.pts)}`).join(' · ')}</div>`
        : '<div class="npcs">这一局没有 NPC 观众</div>');
  };
  fullScreen();
}



function fullScreen() {
  const btn = $('fs'), doc = document, root = doc.documentElement;
  const request = root.requestFullscreen || root.webkitRequestFullscreen, exit = doc.exitFullscreen || doc.webkitExitFullscreen;
  if (!(doc.fullscreenEnabled || doc.webkitFullscreenEnabled) || !request) { $('fsSec').style.display = 'none'; return; }
  const on = () => !!(doc.fullscreenElement || doc.webkitFullscreenElement);
  const sync = () => btn.setAttribute('aria-pressed', String(on()));
  btn.onclick = async () => {
    try {
      if (on()) { await exit.call(doc); return; }
      await request.call(root, { navigationUI: 'hide' });
      try { await screen.orientation.lock('landscape'); } catch (e) {  }
    } catch (e) { toast('无法切换全屏：' + e.message, 3); }
  };
  doc.addEventListener('fullscreenchange', sync); doc.addEventListener('webkitfullscreenchange', sync);
  sync();
}

function startScreen() {
  const st = $('start'), spr = (k) => (SPR[k] ? `url(${SPR[k].uri})` : 'none');
  st.querySelector('.sb-livebadge').style.backgroundImage = spr('loading_atlas/img_live');
  st.querySelector('.sb-crumb').style.backgroundImage = spr('atlas_inroom/deco_live');
  st.querySelector('.sb-art').style.backgroundImage = `url(${FXTEX.keyart})`;
  const t0 = performance.now(), clk = $('sbClock');
  const tick = () => {
    if (st.hidden) return;
    const n = Math.floor((performance.now() - t0) / 1000);
    clk.textContent = [n / 3600, (n / 60) % 60, n % 60].map((v) => String(Math.floor(v)).padStart(2, '0')).join(':');
    setTimeout(tick, 250);
  };
  tick();
}
const startStatus = (t) => { $('startStatus').textContent = t; $('go').setAttribute('aria-busy', 'true'); };



function paintAuth() {
  const u = AUTH.user, uri = u ? avatarUri(u.avatar) : '', av = $('authAv'), gate = AUTH.on && !u;
  av.hidden = !uri;
  av.style.backgroundImage = uri ? `url("${uri}")` : 'none';
  $('authName').textContent = u ? (u.name || '已登录') : AUTH.on ? '未登录' : '单机版';
  
  const note = u ? '已登录 BuildDreams 账号' : '';
  $('authNote').textContent = note;
  $('authNote').hidden = !note;
  $('authSwitch').hidden = !u; $('authOut').hidden = !u;
  $('go').textContent = gate ? '登录后进入频道' : '进入频道';
  $('go').classList.toggle('long', gate);
  $('go').removeAttribute('aria-busy');
  $('startStatus').textContent = '点击画面任意处进入';
  settings.paintAccount();
}

function applyAccount() {
  const u = AUTH.user;
  if (!u) return;
  ME_NAME = u.name || ME_NAME;
  if (me) { me.name = ME_NAME; me.avatar = avatarUri(u.avatar); }
}

async function switchAccount(btn) {
  if (!AUTH.on) return;
  if (btn) btn.disabled = true;
  startStatus('正在登录……');
  try { await AUTH.login(); applyAccount(); toast(`已切换到 ${AUTH.user.name || '另一个账号'}`); }
  catch (e) { if (!e || e.code !== 'user_cancelled') toast('切换账号没有完成：' + ((e && e.message) || '请稍后重试'), 3); }
  if (btn) btn.disabled = false;
  paintAuth();
}



async function logoutAccount(btn) {
  if (!AUTH.on) { toast('单机版不需要登录'); return; }
  if (btn) btn.disabled = true;
  try { await AUTH.logout(); } catch (e) { toast('退出登录没有完成：' + ((e && e.message) || '请稍后重试'), 3); }
  if (btn) btn.disabled = false;
  paintAuth();
  
  if (NET.match) { try { NET.match.close(); } catch (e) {  } NET.match = null; }
  if (NET.lobby) { try { NET.lobby.close(); } catch (e) {  } NET.lobby = null; }
  G.online = false;
  location.reload();
}



async function waitStart() {
  for (;;) {
    await new Promise((res) => { $('start').onclick = (e) => { if (!e.target.closest('a, #lbOpen, #authrow button')) res(); }; });
    $('start').onclick = null;
    if (!AUTH.on || AUTH.user) return;
    startStatus('正在登录……');
    try { await AUTH.login(); }
    catch (e) {
      paintAuth();
      const why = e && e.code === 'user_cancelled' ? '已取消登录' : (e && e.message) || '请稍后重试';
      $('startStatus').textContent = `登录后进入频道\n${why}`;
      if (!e || e.code !== 'user_cancelled') toast('登录没有完成：' + why, 4);
      continue;
    }
    applyAccount();
    paintAuth();
    return;
  }
}


async function connect() {
  let retry = 1;
  for (;;) {
    startStatus('正在连接服务器……');
    try { await connectLobby(); newPlayers(); toast(`已连接 · ${NET.me.name}${NET.me.tag || ''}`); return true; }
    catch (e) {
      if (e && e.code === 'unauthenticated') {
        toast('登录状态已失效，请重新登录', 4);
        await AUTH.refresh();
        paintAuth();
        $('start').hidden = false;
        $('startStatus').textContent = '登录状态已失效，请重新登录';
        try { await AUTH.login(); }
        catch (err) {
          $('start').hidden = true;
          toast(err && err.code === 'user_cancelled' ? '已取消登录，以单机模式继续' : '登录没有完成，以单机模式继续：' + ((err && err.message) || ''), 4);
          NET.on = false;
          return false;
        }
        applyAccount();
        paintAuth();
        if (retry-- > 0) continue;
        toast('登录后服务器仍然拒绝了连接，以单机模式继续', 4);
        NET.on = false;
        return false;
      }
      toast('连接服务器失败，以单机模式继续：' + ((e && e.message) || '请稍后重试'), 4);
      NET.on = false;
      return false;
    }
  }
}
async function boot() {
  REPORT.init();
  rotHint.init();
  try {
    
    await AUTH.ready;
    fit();
    installVfs();
    arenaApp || initArena();
    uiApp = new PIXI.Application({ view: $('uispine'), width: 1280, height: 720, backgroundAlpha: 0, antialias: true, autoStart: false });
    fit();
    FRAME.watch(fit);
    controls();
    phase('加载素材……');
    await Promise.all([preloadSprites(), preloadPtex(), document.fonts ? document.fonts.ready : null]);
    await buildArt();
    buildStage();
    newPlayers();
    requestAnimationFrame(frame);
    phase(NET.on ? '联机模式 · 登录后进入频道' : '点击“进入频道”开始');
    $('start').hidden = false;
    
    
    
    $('start').classList.remove('boot');
    startScreen();
    paintAuth();
    
    
    
    const seat = NET.on ? savedSeat() : null;
    if (seat) {
      $('start').hidden = true;
      startStatus('正在回到比赛……');
      if (!SND.ctx) addEventListener('pointerdown', () => { initSound().catch(() => {}); }, { once: true });
    } else {
      await waitStart();
      startStatus('正在载入声音……');
      try { await initSound(); } catch (e) { console.warn('sound', e); }
    }
    if (NET.on) await connect();
    
    const back = NET.on ? await rejoinMatch() : null;
    $('start').hidden = true;
    let st = back || 'entry';
    for (;;) st = await STATES[st](FLOW.ctx);
  } catch (e) { REPORT.fatal(e); }
}
window.__flow = { SND, DCFG, NET, AUTH, EMO, REPORT, dbg: !PAGE_DEBUG ? null : { STATES, FLOW, EFX, efxPlay, get playing() { return playing; }, POOL, startBattle, clearArena, Screen, roundEnd, scoreboard, settle, setupRound, makeLineups, predict, makeWorld, simStep, mulberry32, roundsOf, betPhase, battlePhase, stFinish, stShow, play, standBoard, avatarUri, get me() { return me; } }, G, get players() { return players; }, CLOCK, screens, arena: () => arena, phase: () => $('phase').textContent,
  
  tap: (suf) => { for (const scr of screens.slice().reverse()) { const s = scr.q(suf).find((x) => x.shown && x.el.onclick); if (s) { s.el.click(); return true; } } return false; } };
boot();