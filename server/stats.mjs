







import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const FILE = process.env.DUEL_STATS_FILE ? resolve(process.env.DUEL_STATS_FILE)
  : fileURLToPath(new URL('../var/leaderboard.json', import.meta.url));
const SORTS = ['wins', 'total', 'winRate', 'tokens', 'name'];
const UID_RE = /^[A-Za-z0-9_-]{1,64}$/;

const KEEP_MATCHES = 5000;

// eslint-disable-next-line no-control-regex -- display names lose control characters on purpose
const cleanText = (s) => String(s || '').replace(/[\u0000-\u001f\u007f<>]/g, '').trim();
const cleanName = (s) => cleanText(s).slice(0, 32);

const cleanAvatar = (v) => (typeof v === 'string' && v.length <= 512 && (/^https:\/\/[A-Za-z0-9._~:/?#[\]@!$&'()*+,;=%-]+$/.test(v) || /^[A-Za-z0-9_.-]{1,64}$/.test(v)) ? v : null);

const state = { v: 1, updatedAt: new Date().toISOString(), players: {}, matches: [] };

function load() {
  if (!existsSync(FILE)) return;
  try {
    const o = JSON.parse(readFileSync(FILE, 'utf8'));
    for (const [uid, p] of Object.entries((o && o.players) || {})) {
      if (!UID_RE.test(uid) || !p || typeof p !== 'object') continue;
      state.players[uid] = {
        userId: uid, name: cleanName(p.name) || '玩家', avatar: cleanAvatar(p.avatar),
        wins: Math.max(0, Math.floor(Number(p.wins) || 0)), total: Math.max(0, Math.floor(Number(p.total) || 0)),
        gifts: Math.max(0, Math.floor(Number(p.gifts) || 0)),
        tokens: Math.max(0, Math.floor(Number(p.tokens) || 0)),
        lastPlayedAt: typeof p.lastPlayedAt === 'string' ? p.lastPlayedAt : null,
      };
    }
    state.matches = (Array.isArray(o && o.matches) ? o.matches : []).filter((m) => typeof m === 'string').slice(-KEEP_MATCHES);
    if (typeof o.updatedAt === 'string') state.updatedAt = o.updatedAt;
  } catch (e) {
    
    console.error(`[stats] ${FILE} 读取失败，按空榜单开始：${e.message}`);
  }
}
load();


let timer = 0, dirty = false;
function write() {
  if (!dirty) return;
  dirty = false;
  try {
    mkdirSync(dirname(FILE), { recursive: true });
    const tmp = FILE + '.tmp';
    writeFileSync(tmp, JSON.stringify(state));
    renameSync(tmp, FILE);
  } catch (e) {
    dirty = true;
    console.error(`[stats] 写盘失败（${FILE}）：${e.message}`);
  }
}
function schedule() {
  dirty = true;
  if (timer) return;
  timer = setTimeout(() => { timer = 0; write(); }, 250);
}

export function flush() { if (timer) { clearTimeout(timer); timer = 0; } write(); }
process.on('exit', flush);





export function record({ matchId, mode, seats } = {}) {
  const id = typeof matchId === 'string' ? matchId.slice(0, 80) : '';
  if (!id) return { ok: false, code: 'invalid_request', message: 'matchId 缺失' };
  if (!Array.isArray(seats)) return { ok: false, code: 'invalid_request', message: 'seats 必须是数组' };
  if (state.matches.includes(id)) return { ok: true, duplicate: true, changed: 0 };
  const at = new Date().toISOString();
  let changed = 0;
  for (const seat of seats) {
    const uid = seat && typeof seat.uid === 'string' && UID_RE.test(seat.uid) ? seat.uid : '';
    if (!uid) continue;
    const p = state.players[uid] || (state.players[uid] = { userId: uid, name: '', avatar: null, wins: 0, total: 0, gifts: 0, tokens: 0, lastPlayedAt: null });
    p.total += 1;
    if (Number(seat.rank) === 1) p.wins += 1;
    
    const pts = Math.floor(Number(seat.pts));
    if (Number.isFinite(pts) && pts > 0) p.gifts += pts;
    const earned = Math.floor(Number(seat.tokens));
    if (Number.isFinite(earned) && earned > 0) p.tokens += earned;
    const name = cleanName(seat.name), avatar = cleanAvatar(seat.avatar);
    if (name) p.name = name;
    if (avatar) p.avatar = avatar;
    p.lastPlayedAt = at;
    changed++;
  }
  state.matches.push(id);
  if (state.matches.length > KEEP_MATCHES) state.matches.splice(0, state.matches.length - KEEP_MATCHES);
  if (changed) { state.updatedAt = at; schedule(); }
  return { ok: true, duplicate: false, changed, mode: typeof mode === 'string' ? mode : null };
}


const row = (p) => ({ userId: p.userId, name: p.name || '玩家', avatar: p.avatar || null, wins: p.wins, total: p.total, gifts: p.gifts || 0, tokens: p.tokens || 0,
  winRate: p.total ? Math.round((p.wins / p.total) * 1000) / 1000 : 0 });
const byName = (a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : a.userId < b.userId ? -1 : a.userId > b.userId ? 1 : 0);


const CMP = {
  wins: (a, b) => b.wins - a.wins || b.winRate - a.winRate || b.total - a.total || byName(a, b),
  total: (a, b) => b.total - a.total || b.wins - a.wins || byName(a, b),
  winRate: (a, b) => b.winRate - a.winRate || b.wins - a.wins || b.total - a.total || byName(a, b),
  tokens: (a, b) => b.tokens - a.tokens || b.wins - a.wins || b.winRate - a.winRate || b.total - a.total || byName(a, b),
  name: byName,
};
export const isSort = (s) => SORTS.includes(s);

export function ranked(sort = 'wins') {
  const rows = Object.values(state.players).map(row).sort(CMP[isSort(sort) ? sort : 'wins']);
  rows.forEach((r, i) => { r.rank = i + 1; });
  return rows;
}
export function leaderboard({ limit = 20, offset = 0, sort = 'wins' } = {}) {
  const all = ranked(sort);
  return { data: all.slice(offset, offset + limit), meta: { total: all.length, limit, offset, sort, updatedAt: state.updatedAt } };
}
export function player(uid) {
  const p = state.players[uid];
  return p ? { ...row(p), lastPlayedAt: p.lastPlayedAt } : null;
}







export const TOKENS_MAX = 1e9;
const whole = (v) => (typeof v === 'number' && Number.isInteger(v) ? v : null);
const clampTokens = (n) => Math.max(0, Math.min(TOKENS_MAX, n));

export function tokensOf(uid) {
  const p = typeof uid === 'string' ? state.players[uid] : null;
  return p ? { userId: p.userId, tokens: p.tokens, wins: p.wins, total: p.total } : null;
}

export function balances(uid) {
  const p = typeof uid === 'string' ? state.players[uid] : null;
  if (!p) return null;
  return { userId: p.userId, name: p.name || '玩家', gifts: p.gifts || 0, tokens: p.tokens || 0, wins: p.wins, total: p.total, lastPlayedAt: p.lastPlayedAt };
}


export function adjustBalance(uid, field, { delta, set } = {}) {
  const id = typeof uid === 'string' ? uid : '';
  if (field !== 'gifts' && field !== 'tokens') return { ok: false, code: 'invalid_request', message: 'field 只能是 gifts 或 tokens' };
  if (!UID_RE.test(id)) return { ok: false, code: 'not_found', message: '玩家 id 是 1..64 个 [A-Za-z0-9_-]' };
  const d = delta === undefined ? null : whole(delta), s = set === undefined ? null : whole(set);
  if (d === null && s === null) return { ok: false, code: 'invalid_request', message: 'delta 或 set 之一必须是整数' };
  if (d !== null && s !== null) return { ok: false, code: 'invalid_request', message: 'delta 与 set 只能给一个' };
  if (d !== null && (d < -TOKENS_MAX || d > TOKENS_MAX)) return { ok: false, code: 'invalid_request', message: `delta 超出 ±${TOKENS_MAX}` };
  if (s !== null && (s < 0 || s > TOKENS_MAX)) return { ok: false, code: 'invalid_request', message: `set 必须在 0..${TOKENS_MAX} 之间` };
  const now = new Date().toISOString();
  let p = state.players[id];
  const created = !p, before = p ? (p[field] || 0) : 0;
  if (!p) p = state.players[id] = { userId: id, name: '', avatar: null, wins: 0, total: 0, gifts: 0, tokens: 0, lastPlayedAt: null };
  const after = s !== null ? clampTokens(s) : clampTokens(before + d);
  p[field] = after;
  state.updatedAt = now;
  schedule();
  
  return { ok: true, userId: id, field, value: after, gifts: p.gifts || 0, tokens: p.tokens || 0, delta: s !== null ? after - before : d, applied: after - before, created };
}

export function adjustTokens(uid, opts) { return adjustBalance(uid, 'tokens', opts); }

export function clearAll() {
  const players = Object.keys(state.players).length, matches = state.matches.length;
  state.players = {};
  state.matches = [];
  state.updatedAt = new Date().toISOString();
  schedule();
  return { players, matches };
}

export function removePlayer(uid) {
  const id = typeof uid === 'string' ? uid : '';
  if (!UID_RE.test(id)) return { ok: false, code: 'not_found', message: '玩家 id 是 1..64 个 [A-Za-z0-9_-]' };
  if (!state.players[id]) return { ok: false, code: 'not_found', message: '没有这个玩家' };
  delete state.players[id];
  state.updatedAt = new Date().toISOString();
  schedule();
  return { ok: true, userId: id };
}

export function me(user) {
  const p = state.players[user.id];
  if (!p) return { rank: null, userId: user.id, name: user.name || '', avatar: user.avatar || null, wins: 0, total: 0, gifts: 0, tokens: 0, winRate: 0 };
  const r = row(p);
  const at = ranked('wins').findIndex((x) => x.userId === user.id);
  return { rank: at >= 0 ? at + 1 : null, ...r, name: user.name || r.name, avatar: user.avatar || r.avatar };
}
export const count = () => Object.keys(state.players).length;
