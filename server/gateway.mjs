


































import http from 'node:http';
import https from 'node:https';
import { connect } from 'node:net';
import { readFileSync, existsSync, statSync, createReadStream } from 'node:fs';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { SIM } from './game.mjs';
import { installCrashLog, recordError, recentErrors, saveReport, reportCount, recentReports } from './errors.mjs';
import { currentUser, corsHeaders, handleAuth } from './auth.mjs';
import { renderAdmin } from './admin.mjs';
import * as stats from './stats.mjs';
import { certificate } from './tls.mjs';

const PORT = Number(process.env.PORT || 8600), HOST = process.env.HOST || '127.0.0.1';
const INSTANCES = (process.env.INSTANCES || '8611,8612,8613').split(',').map(Number);
const QUEUE_FILL_MS = Number(process.env.QUEUE_FILL_MS || 10000);
const MIN_ROOM = SIM.DCFG.consts.minRoomNum || 2;

const QUEUE_MODES = ['multiOperationMatch', 'multiStandMatch'], ROOM_MODES = ['multiOperationRoom', 'multiStandRoom'];
const seatsOf = (mode) => (SIM.DCFG.modes[mode] || {}).maxPlayer || 8;
const PUBLIC = process.env.DUEL_PUBLIC || fileURLToPath(new URL('../public', import.meta.url));
const SHELL = join(PUBLIC, 'index.html'), SINGLE = join(PUBLIC, 'duel-flow.html'), CHECK = join(PUBLIC, 'sim-check.html');
const hasPage = () => existsSync(SHELL) || existsSync(SINGLE);
const log = (s) => console.log(`[gateway] ${s}`);
installCrashLog('gateway');
const TRUST_PROXY = process.env.TRUST_PROXY === '1', SAME_IP_OK = process.env.QUEUE_SAME_IP === '1';


const AUTH_ON = process.env.DUEL_AUTH !== 'off';
const TLS_ON = process.env.DUEL_TLS === '1' || process.argv.includes('--tls');


function nodeOf(env) {
  const d = (env.NCN_GAME_DIGIT || '').trim(), list = (env.NCN_GAME_PEERS || '').trim(), peers = {};
  if (!d && !list) return null;
  if (!/^[1-9]$/.test(d)) { console.log(`[gateway] NCN_GAME_DIGIT is not a digit from 1 to 9: "${d}" — a node of its own`); return null; }
  for (const part of list.split(',').map((x) => x.trim()).filter(Boolean)) {
    const m = /^([1-9])=([a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+)$/.exec(part.toLowerCase());
    if (!m || peers[m[1]]) { console.log(`[gateway] NCN_GAME_PEERS has a bad entry "${part}" — a node of its own`); return null; }
    peers[m[1]] = m[2];
  }
  return { digit: Number(d), peers };
}
const NODE = nodeOf(process.env);

const elsewhere = (code) => (NODE && /^\d{6}$/.test(code) && code[0] !== String(NODE.digit) && NODE.peers[code[0]]) || null;
const newCode = () => (NODE ? `${NODE.digit}${String(Math.floor(Math.random() * 1e5)).padStart(5, '0')}` : String(100000 + Math.floor(Math.random() * 900000)));


const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
function clientIp(req) {
  let ip = req.socket.remoteAddress || '';
  if (TRUST_PROXY) { const f = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim(); if (f) ip = f; }
  return !ip || LOOPBACK.has(ip) ? null : ip.replace(/^::ffff:/, '');
}



const ADMIN_TOKEN = String(process.env.DUEL_ADMIN_TOKEN || '');
function adminAllowed(req, u) {
  if (ADMIN_TOKEN) {
    const given = String(req.headers.authorization || '');
    if (given === `Bearer ${ADMIN_TOKEN}` || u.searchParams.get('token') === ADMIN_TOKEN) return true;
  }
  return clientIp(req) === null;
}




const INTERNAL_TOKEN = String(process.env.DUEL_INTERNAL_TOKEN || '');

const INTERNAL_PER_MIN = 60;

const VERSION = (() => {
  try { return String(JSON.parse(readFileSync(fileURLToPath(new URL('../package.json', import.meta.url)), 'utf8')).version || ''); } catch (e) { return ''; }
})();
const COMMIT = String(process.env.DUEL_COMMIT || '');








const lim = (k, d) => (process.env[k] != null && process.env[k] !== '' ? Number(process.env[k]) : d);
const LIMIT = {
  sessionsPerNet: lim('MAX_SESSIONS_PER_IP', 16), roomsPerNet: lim('MAX_ROOMS_PER_IP', 2), roomCreatesPerMin: lim('ROOM_CREATES_PER_MIN', 6),
  rooms: lim('MAX_ROOMS', 200), matchesPerNet: lim('MAX_MATCHES_PER_IP', 3), matches: lim('MAX_MATCHES', 60),
};

function netOf(ip) {
  if (!ip || !ip.includes(':')) return ip;
  const [head, tail] = ip.split('::'), h = head ? head.split(':') : [], t = tail ? tail.split(':') : [];
  const g = ip.includes('::') ? [...h, ...Array(Math.max(0, 8 - h.length - t.length)).fill('0'), ...t] : h;
  return g.slice(0, 4).map((x) => parseInt(x || '0', 16).toString(16)).join(':') + '::/64';
}

function lastMinute(map, key) {
  const now = Date.now(), times = (map.get(key) || []).filter((t) => now - t < 60000);
  map.set(key, times);
  return times;
}

const refusedLogged = new Map();
function logRefused(net, why) {
  const k = net + '|' + why, now = Date.now();
  if (now - (refusedLogged.get(k) || 0) < 60000) return;
  refusedLogged.set(k, now); log(`limit: ${why} (${net})`);
}

function allow(s) {
  const now = Date.now(), b = s.bucket;
  b.n = Math.min(20, b.n + (now - b.at) / 100); b.at = now;
  if (b.n < 1) { s.dropped++; return false; }
  b.n -= 1;
  return true;
}

const joinFails = new Map(), roomCreates = new Map();
const joinBlocked = (who) => (joinFails.get(who) || []).filter((t) => Date.now() - t < 60000).length >= 10;
const joinFailed = (who) => joinFails.set(who, (joinFails.get(who) || []).filter((t) => Date.now() - t < 60000).concat(Date.now()));


const inst = new Map(INSTANCES.map((p) => [p, { port: p, up: false, matches: 0, players: 0, list: [] }]));


const justSeated = new Map();
function seatedCids() {
  const out = new Set();
  for (const i of inst.values()) for (const m of i.list || []) for (const c of m.cids || []) out.add(c);
  for (const [c, t] of justSeated) if (Date.now() - t < 6000) out.add(c); else justSeated.delete(c);
  return out;
}
async function poll() {
  for (const i of inst.values()) {
    try { const r = await fetch(`http://127.0.0.1:${i.port}/status`, { signal: AbortSignal.timeout(1500) }); Object.assign(i, await r.json(), { up: true }); }
    catch (e) { i.up = false; }
  }
  
  const live = new Set();
  for (const i of inst.values()) for (const m of i.list || []) live.add(m.id);
  for (const [id, x] of playing) if (!live.has(id) && Date.now() - x.at > 6000) playing.delete(id);
}

const playing = new Map();
const matchesOf = (net) => { let n = 0; for (const x of playing.values()) if (x.nets.has(net)) n++; return n; };

function matchRefused(members) {
  if (LIMIT.matches && playing.size >= LIMIT.matches) return '服务器正忙，请稍后再开局';
  if (LIMIT.matchesPerNet) for (const s of members) if (s.net && matchesOf(s.net) >= LIMIT.matchesPerNet) return '同一网络正在进行的比赛已达上限，请等其中一场结束后再开局';
  return null;
}
setInterval(poll, 2000); poll();
async function createMatch(mode, members, npcFill) {
  await poll();
  const live = [...inst.values()].filter((i) => i.up).sort((a, b) => a.matches - b.matches);
  if (!live.length) throw new Error('没有可用的对战实例');
  const r = await fetch(`http://127.0.0.1:${live[0].port}/create`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ mode, npcFill, humans: members.map((s) => ({ name: s.name, tag: s.tag, avatar: s.avatar, cid: s.cid, uid: s.uid })) }) });
  const o = await r.json();
  if (!r.ok) throw new Error(o.error || 'create failed');
  live[0].matches++;
  playing.set(o.matchId, { nets: new Set(members.map((s) => s.net).filter(Boolean)), at: Date.now() });
  for (const s of members) if (s.cid) justSeated.set(s.cid, Date.now());
  members.forEach((s, i) => { s.state = 'idle'; s.room = null; send(s, { t: 'matched', port: o.port, matchId: o.matchId, token: o.seats[i].token, mode }); });
  log(`match ${o.matchId} → instance ${o.port}: ${members.map((s) => s.name).join(', ')}${npcFill ? ' + NPC' : ''}`);
}





const sessions = new Set();
let sid = 0;
const GRACE = (SIM.DCFG.consts.maxRetryTimeInTeamRoom || 45) * 1000;
const send = (s, m) => {
  if (s.ws && s.ws.readyState === 1) s.ws.send(JSON.stringify(m));
  else if (m.t === 'matched') s.held = m;
};
function newSession(ws, ip, user) {
  
  const s = { id: 'u' + (++sid), key: randomBytes(12).toString('hex'), ws, user: user || null, uid: user ? user.id : null,
    name: user && user.name ? cleanName(user.name) : '', tag: '#' + (1000 + Math.floor(Math.random() * 9000)),
    avatar: (user && cleanAvatar(user.avatar)) || nextAvatar(), state: 'idle', room: null, held: null, awayTimer: 0, ip, net: netOf(ip), cid: null,
    bucket: { n: 20, at: Date.now() }, dropped: 0 };
  sessions.add(s);
  return s;
}
function away(s) {
  s.ws = null;
  const r = s.room && rooms.get(s.room);
  if (r) pushRoom(r);
  s.awayTimer = setTimeout(() => { leaveQueue(s); leaveRoom(s); sessions.delete(s); }, GRACE);
}
function resume(cx, ws, key) {
  const s = [...sessions].find((x) => x.key === key && x !== cx.s);
  if (!s) { send(cx.s, { t: 'resume.fail' }); return; }
  sessions.delete(cx.s);
  clearTimeout(s.awayTimer);
  if (s.ws && s.ws !== ws) try { s.ws.close(4002, 'replaced'); } catch (e) {  }
  s.ws = ws; cx.s = s;
  send(s, { t: 'welcome', id: s.id, name: s.name, tag: s.tag, avatar: s.avatar, key: s.key, resumed: true });
  const r = s.room && rooms.get(s.room);
  if (r) pushRoom(r);
  if (s.held) { const m = s.held; s.held = null; send(s, m); }
}

const avatars = SIM.POOL.map((f) => f.key).sort(() => Math.random() - 0.5);
let avatarNext = 0;
const nextAvatar = () => avatars[avatarNext++ % avatars.length];
// eslint-disable-next-line no-control-regex -- names lose control characters on purpose
const cleanName = (n) => String(n || '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 16) || `博士${1000 + Math.floor(Math.random() * 9000)}`;



const AVATAR_KEYS = new Set(SIM.POOL.map((f) => f.key));
const AVATAR_RE = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+=*$/;
const AVATAR_URL_RE = /^https:\/\/[A-Za-z0-9._~:/?#[\]@!$&'()*+,;=%-]+$/;
const cleanAvatar = (v) => (typeof v === 'string' && (AVATAR_KEYS.has(v) || (v.length <= 16000 && AVATAR_RE.test(v)) || (v.length <= 512 && AVATAR_URL_RE.test(v))) ? v : null);


const queues = Object.fromEntries(QUEUE_MODES.map((m) => [m, []]));
function leaveQueue(s) { for (const m of QUEUE_MODES) queues[m] = queues[m].filter((x) => x !== s); if (s.state === 'queue') s.state = 'idle'; }
async function matchQueue(mode) {
  const max = seatsOf(mode);
  queues[mode] = queues[mode].filter((s) => s.state === 'queue' && sessions.has(s));
  
  const here = queues[mode].filter((s) => s.ws);
  if (!here.length) return;
  const waited = Date.now() - here[0].queuedAt;
  for (const s of here) send(s, { t: 'queue', mode, n: here.length, max, waited: (Date.now() - s.queuedAt) / 1000, filling: waited > QUEUE_FILL_MS * 0.6 });
  
  
  if (LIMIT.matches && playing.size >= LIMIT.matches) { logRefused('*', 'queue held: server at its match limit'); return; }
  const group = [], ips = new Set();
  for (const s of here) {
    if (group.length >= max) break;
    if (!SAME_IP_OK && s.ip && ips.has(s.ip)) continue;
    if (s.net && LIMIT.matchesPerNet && matchesOf(s.net) >= LIMIT.matchesPerNet) { logRefused(s.net, 'queue: network at its match limit'); continue; }
    group.push(s); if (s.ip) ips.add(s.ip);
  }
  if (!group.length) return;
  if (group.length >= max || waited >= QUEUE_FILL_MS) {
    queues[mode] = queues[mode].filter((s) => !group.includes(s));
    try { await createMatch(mode, group, group.length < max); }
    catch (e) { recordError('gateway', 'create match (queue)', e); for (const s of group) { s.state = 'idle'; send(s, { t: 'error', msg: '匹配失败：' + e.message }); } }
  }
}
setInterval(() => { for (const m of QUEUE_MODES) matchQueue(m); }, 500);


const rooms = new Map();
function roomState(r) {
  return { t: 'room', code: r.code, mode: r.mode, npc: r.npc, max: seatsOf(r.mode), host: r.host.id, members: r.members.map((m) => ({ id: m.id, name: m.name, tag: m.tag, avatar: m.avatar, away: !m.ws })) };
}
function pushRoom(r) { const st = roomState(r); for (const m of r.members) send(m, st); }
function leaveRoom(s) {
  const r = s.room && rooms.get(s.room);
  s.room = null; if (s.state === 'room') s.state = 'idle';
  if (!r) return;
  r.members = r.members.filter((m) => m !== s);
  if (!r.members.length) { rooms.delete(r.code); return; }
  if (r.host === s) r.host = r.members[0];
  pushRoom(r);
}

function onMessage(s, m) {
  switch (m.t) {
    case 'hello':
      
      if (typeof m.cid === 'string' && /^[0-9a-f]{32}$/.test(m.cid)) s.cid = m.cid;
      
      if (s.user) {
        s.name = s.name || cleanName('');
        s.avatar = cleanAvatar(s.user.avatar) || s.avatar;
      } else {
        s.name = cleanName(m.name);
        s.avatar = cleanAvatar(m.avatar) || s.avatar;
      }
      send(s, { t: 'welcome', id: s.id, name: s.name, tag: s.tag, avatar: s.avatar, key: s.key });
      break;
    case 'queue': {
      const mode = QUEUE_MODES.includes(m.mode) ? m.mode : 'multiOperationMatch';
      if (s.cid && ([...sessions].some((x) => x !== s && x.cid === s.cid && x.state === 'queue') || seatedCids().has(s.cid))) {
        send(s, { t: 'error', msg: '这个浏览器已经在匹配队列或比赛中：同一浏览器只能占一个座位' });
        break;
      }
      leaveRoom(s); leaveQueue(s);
      s.state = 'queue'; s.queuedAt = Date.now(); queues[mode].push(s);
      break;
    }
    case 'cancel': leaveQueue(s); break;
    case 'ping': if (Number.isFinite(m.c)) send(s, { t: 'pong', c: m.c }); break;   
    case 'avatar': { if (s.user) break; const a = cleanAvatar(m.avatar); if (a) { s.avatar = a; const r = s.room && rooms.get(s.room); if (r) pushRoom(r); } break; }
    case 'room.create': {
      
      if (s.net && LIMIT.roomCreatesPerMin && lastMinute(roomCreates, s.net).length >= LIMIT.roomCreatesPerMin) { logRefused(s.net, 'room creates per minute'); send(s, { t: 'error', msg: '创建房间过于频繁，请稍后再试' }); break; }
      if (s.net && LIMIT.roomsPerNet && [...rooms.values()].filter((r) => r.host !== s && r.host.net === s.net).length >= LIMIT.roomsPerNet) {
        logRefused(s.net, 'rooms per network'); send(s, { t: 'error', msg: '同一网络创建的房间已达上限，请先关闭其他房间' }); break;
      }
      if (LIMIT.rooms && rooms.size >= LIMIT.rooms && !(s.room && rooms.get(s.room) && rooms.get(s.room).host === s)) { logRefused('*', 'rooms in all'); send(s, { t: 'error', msg: '服务器房间已满，请稍后再试' }); break; }
      leaveQueue(s); leaveRoom(s);
      let code; do code = newCode(); while (rooms.has(code));
      const r = { code, mode: ROOM_MODES.includes(m.mode) ? m.mode : 'multiOperationRoom', host: s, members: [s], npc: false };
      rooms.set(code, r); s.room = code; s.state = 'room';
      if (s.net) lastMinute(roomCreates, s.net).push(Date.now());
      pushRoom(r);
      break;
    }
    case 'room.join': {
      const who = s.ip || s.id;
      if (joinBlocked(who)) { send(s, { t: 'error', msg: '尝试过于频繁，请稍后再试' }); break; }
      const code = String(m.code || '').trim(), r = rooms.get(code), host = r ? null : elsewhere(code);
      if (host) { send(s, { t: 'elsewhere', code, host }); break; }
      if (!r) { joinFailed(who); send(s, { t: 'error', msg: '房间不存在或已无法加入' }); break; }
      if (r.members.length >= seatsOf(r.mode)) { send(s, { t: 'error', msg: '房间已满' }); break; }
      leaveQueue(s); leaveRoom(s);
      r.members.push(s); s.room = r.code; s.state = 'room';
      pushRoom(r);
      break;
    }
    case 'room.npc': { const r = rooms.get(s.room); if (r && r.host === s) { r.npc = !!m.on; pushRoom(r); } break; }
    case 'room.leave': leaveRoom(s); break;
    case 'room.start': {
      const r = rooms.get(s.room);
      if (!r || r.host !== s) break;
      if (r.members.length < MIN_ROOM && !r.npc) { send(s, { t: 'error', msg: `至少需要 ${MIN_ROOM} 名玩家，或勾选“开局时添加NPC进行补位”` }); break; }
      const refused = matchRefused(r.members);
      if (refused) { logRefused(s.net || '*', 'room start: ' + refused); send(s, { t: 'error', msg: refused }); break; }
      rooms.delete(r.code);
      createMatch(r.mode, r.members, r.npc).catch((e) => { recordError('gateway', 'create match (room)', e); for (const x of r.members) send(x, { t: 'error', msg: '开局失败：' + e.message }); });
      break;
    }
    default:
  }
}




const tags = new Map();
function tagOf(path, st) {
  const k = path + '|' + st.mtimeMs + '|' + st.size;
  if (!tags.has(k)) tags.set(k, createHash('sha256').update(readFileSync(path)).digest('hex').slice(0, 20));
  return tags.get(k);
}
function sendFile(req, res, path, type, cache) {
  let st;
  try { st = statSync(path); } catch (e) { res.writeHead(404); res.end('not found'); return; }
  const accept = String(req.headers['accept-encoding'] || '').split(',').map((x) => x.trim().split(';')[0]);
  let file = path, enc = null;
  for (const [e, ext] of [['br', '.br'], ['gzip', '.gz']]) {
    if (!accept.includes(e)) continue;
    try { const c = statSync(path + ext); if (c.mtimeMs >= st.mtimeMs) { file = path + ext; enc = e; break; } } catch (err) {  }
  }
  const etag = `"${tagOf(path, st)}${enc ? '-' + enc : ''}"`;
  const head = { 'Content-Type': type, 'Cache-Control': cache, ETag: etag, Vary: 'Accept-Encoding', 'X-Content-Type-Options': 'nosniff' };
  if (String(req.headers['if-none-match'] || '').split(/\s*,\s*/).includes(etag)) { res.writeHead(304, head); res.end(); return; }
  if (enc) head['Content-Encoding'] = enc;
  head['Content-Length'] = statSync(file).size;
  res.writeHead(200, head);
  if (req.method === 'HEAD') { res.end(); return; }
  createReadStream(file).on('error', () => res.destroy()).pipe(res);
}




const REPORT_MAX = 64 * 1024, reportsBy = new Map();
function takeReport(req, res) {
  
  
  const user = AUTH_ON ? currentUser(req) : null;
  if (AUTH_ON && !user) { req.resume(); apiError(req, res, 401, 'unauthenticated', 'unauthenticated'); return; }
  const from = req.socket.remoteAddress || '?', now = Date.now();
  const times = (reportsBy.get(from) || []).filter((t) => now - t < 3600e3);
  if (times.filter((t) => now - t < 60e3).length >= 5 || times.length >= 30) { res.writeHead(429, { 'Content-Type': 'application/json' }); res.end('{"error":"too many reports"}'); return; }
  let body = '', over = false;
  req.on('data', (c) => { if (over) return; body += c; if (body.length > REPORT_MAX) { over = true; res.writeHead(413, { 'Content-Type': 'application/json' }); res.end('{"error":"too large"}'); req.destroy(); } });
  req.on('end', () => {
    if (over) return;
    let o;
    try { o = JSON.parse(body); } catch (e) { o = null; }
    
    
    // eslint-disable-next-line no-control-regex -- the report loses control characters on purpose
    const text = o && typeof o.text === 'string' ? o.text.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').trim() : '';
    if (!text) { res.writeHead(400, { 'Content-Type': 'application/json' }); res.end('{"error":"empty report"}'); return; }
    times.push(now); reportsBy.set(from, times);
    const name = user && user.name ? cleanName(user.name) : typeof o.name === 'string' ? cleanName(o.name) : '';
    let id;
    try { id = saveReport(text, { from, name }); } catch (e) { recordError('gateway', 'save report', e); res.writeHead(500, { 'Content-Type': 'application/json' }); res.end('{"error":"could not save"}'); return; }
    log(`error report #${id} from ${name || from} → logs/reports/`);
    res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ id }));
  });
}






const isInternal = (req) => String(req.url || '').startsWith('/internal/');
const apiJson = (req, res, status, body, headers = {}) => {
  const data = JSON.stringify(body);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(data), ...(isInternal(req) ? { 'Cache-Control': 'no-store' } : corsHeaders(req)), ...headers });
  res.end(data);
};
const apiError = (req, res, status, code, message, headers = {}) => apiJson(req, res, status, { error: { code, message } }, headers);

function bodyJson(req, res, limit, then) {
  let b = '', over = false;
  req.on('data', (c) => { if (over) return; if (b.length + c.length > limit) { over = true; b = ''; return; } b += c; });
  req.on('end', () => {
    if (over) { apiError(req, res, 413, 'invalid_request', '请求体过大'); return; }
    let o;
    try { o = b ? JSON.parse(b) : {}; } catch (e) { apiError(req, res, 400, 'invalid_request', '请求体不是合法 JSON'); return; }
    then(o);
  });
  req.on('error', () => { try { res.destroy(); } catch (e) {  } });
}
const queryInt = (u, name, def, min, max) => {
  const raw = u.searchParams.get(name);
  if (raw === null || raw === '') return def;
  if (!/^\d{1,10}$/.test(raw)) return NaN;
  const n = Number(raw);
  return n >= min && n <= max ? n : NaN;
};

function leaderboardApi(req, res, u) {
  const limit = queryInt(u, 'limit', 20, 1, 100);
  if (!Number.isFinite(limit)) return apiError(req, res, 400, 'invalid_query', 'limit 必须是 1..100 的整数');
  const offset = queryInt(u, 'offset', 0, 0, 1000000000);
  if (!Number.isFinite(offset)) return apiError(req, res, 400, 'invalid_query', 'offset 必须是不小于 0 的整数');
  const sort = u.searchParams.get('sort') || 'wins';
  if (!stats.isSort(sort)) return apiError(req, res, 400, 'invalid_query', 'sort 必须是 wins、total、winRate、tokens 或 name');
  apiJson(req, res, 200, stats.leaderboard({ limit, offset, sort }), { 'Cache-Control': 'public, max-age=5' });
}
function playerApi(req, res, id) {
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) return apiError(req, res, 404, 'not_found', '玩家 id 是 1..64 个 [A-Za-z0-9_-]');
  const p = stats.player(id);
  if (!p) return apiError(req, res, 404, 'not_found', `没有玩家 ${id} 的战绩`);
  apiJson(req, res, 200, { data: p }, { 'Cache-Control': 'no-store' });
}


function matchResultApi(req, res) {
  if (!LOOPBACK.has(req.socket.remoteAddress)) return apiError(req, res, 403, 'forbidden', '只接受本机回环地址的回报');
  bodyJson(req, res, 256 * 1024, (o) => {
    const r = stats.record(o);
    if (!r.ok) return apiError(req, res, 400, r.code, r.message);
    if (!r.duplicate) log(`match ${o.matchId} recorded for ${r.changed} seat${r.changed === 1 ? '' : 's'}`);
    res.writeHead(204); res.end();
  });
}





function internalTokenOk(req) {
  if (!INTERNAL_TOKEN) return false;
  const m = /^Bearer +(\S+)$/i.exec(String(req.headers.authorization || ''));
  if (!m) return false;
  const given = Buffer.from(m[1], 'utf8'), want = Buffer.from(INTERNAL_TOKEN, 'utf8');
  return given.length === want.length && timingSafeEqual(given, want);
}
const tokenCalls = new Map();





function internalTokensApi(req, res, uid) {
  if (req.method !== 'GET' && req.method !== 'POST') { apiError(req, res, 405, 'method_not_allowed', '这个接口只接受 GET 与 POST', { Allow: 'GET, POST' }); return; }
  
  const who = clientIp(req) || 'local', times = lastMinute(tokenCalls, who);
  if (times.length >= INTERNAL_PER_MIN) {
    const wait = Math.max(1, Math.ceil((60000 - (Date.now() - times[0])) / 1000));
    apiError(req, res, 429, 'rate_limited', 'rate_limited', { 'Retry-After': String(wait) });
    return;
  }
  times.push(Date.now());
  if (req.method === 'GET') {
    const t = stats.tokensOf(uid);
    if (!t) { apiError(req, res, 404, 'not_found', 'not_found'); return; }
    apiJson(req, res, 200, { data: t }, { 'Cache-Control': 'no-store' });
    return;
  }
  bodyJson(req, res, 4096, (o) => {
    if (!o || typeof o !== 'object' || Array.isArray(o)) return apiError(req, res, 400, 'invalid_request', '请求体必须是一个对象');
    // eslint-disable-next-line no-control-regex -- the reason is a log line: no control characters, no markup
    const reason = o.reason === undefined || o.reason === '' ? '' : typeof o.reason === 'string' ? o.reason.replace(/[\u0000-\u001f\u007f<>]/g, '').trim() : null;
    if (reason === null) return apiError(req, res, 400, 'invalid_request', 'reason 必须是字符串');
    if (reason.length > 200) return apiError(req, res, 400, 'invalid_request', 'reason 最多 200 个字符');
    const r = stats.adjustTokens(uid, { delta: o.delta, set: o.set });
    if (!r.ok) return apiError(req, res, r.code === 'not_found' ? 404 : 400, r.code, r.message);
    const why = reason ? `（${reason}）` : '';
    console.log(`[internal] tokens uid=${r.userId} delta=${r.delta} → ${r.tokens}${why}`);
    apiJson(req, res, 200, { data: { userId: r.userId, tokens: r.tokens, delta: r.delta, applied: r.applied } });
  });
}

function internalRoute(req, res, p) {
  if (p === '/internal/matches/result') {
    if (!LOOPBACK.has(req.socket.remoteAddress)) { apiError(req, res, 403, 'forbidden', '只接受本机回环地址的回报'); return; }
    if (req.method !== 'POST') { apiError(req, res, 405, 'method_not_allowed', '这个接口只接受 POST', { Allow: 'POST' }); return; }
    matchResultApi(req, res);
    return;
  }
  const m = /^\/internal\/players\/([^/]+)\/tokens$/.exec(p);
  if (m) {
    
    
    if (!INTERNAL_TOKEN || !internalTokenOk(req) || clientIp(req) !== null) { apiError(req, res, 404, 'not_found', 'not_found'); return; }
    let uid = m[1];
    try { uid = decodeURIComponent(uid); } catch (e) {  }
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(uid)) { apiError(req, res, 404, 'not_found', 'not_found'); return; }
    internalTokensApi(req, res, uid);
    return;
  }
  apiError(req, res, 404, 'not_found', '未知的接口');
}





const API_KEY = String(process.env.DUEL_API_KEY || '');
const API_PER_MIN = Math.max(1, Number(process.env.DUEL_API_PER_MIN || 120));

const BUILD_VERSION = (() => { try { return JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version || '0'; } catch (e) { return '0'; } })();
function apiKeyOk(req) {
  if (!API_KEY) return false;
  const bearer = /^Bearer +(\S+)$/i.exec(String(req.headers.authorization || ''));
  const given = String(req.headers['x-api-key'] || (bearer ? bearer[1] : ''));
  const a = Buffer.from(given, 'utf8'), b = Buffer.from(API_KEY, 'utf8');
  return a.length > 0 && a.length === b.length && timingSafeEqual(a, b);
}
const adminJson = (res, status, body) => {
  const data = JSON.stringify(body);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(data),
    'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  res.end(data);
};
const adminCalls = new Map();
function adminRoute(req, res, u) {
  const p = u.pathname;
  if (!API_KEY) return adminJson(res, 404, { error: { code: 'not_found', message: 'not_found' } });
  if (!apiKeyOk(req)) return adminJson(res, 401, { error: { code: 'unauthenticated', message: 'unauthenticated' } });
  const who = clientIp(req) || 'local', times = lastMinute(adminCalls, who);
  if (times.length >= API_PER_MIN) {
    const wait = Math.max(1, Math.ceil((60000 - (Date.now() - times[0])) / 1000));
    res.setHeader('Retry-After', String(wait));
    return adminJson(res, 429, { error: { code: 'rate_limited', message: 'rate_limited' } });
  }
  times.push(Date.now());
  const allow = (...m) => (m.includes(req.method) ? true : (res.setHeader('Allow', m.join(', ')), adminJson(res, 405, { error: { code: 'method_not_allowed', message: 'method_not_allowed' } }), false));
  const one = /^\/api\/admin\/players\/([^/]+)$/.exec(p);
  const bal = /^\/api\/admin\/players\/([^/]+)\/(gifts|tokens)$/.exec(p);
  let uid = one ? one[1] : bal ? bal[1] : '';
  try { uid = uid ? decodeURIComponent(uid) : ''; } catch (e) {  }

  if (p === '/api/admin/ping') {
    if (!allow('GET')) return;
    return adminJson(res, 200, { data: { ok: true, version: BUILD_VERSION, players: stats.count() } });
  }
  if (p === '/api/admin/players') {
    if (!allow('GET')) return;
    const limit = queryInt(u, 'limit', 50, 1, 200);
    if (!Number.isFinite(limit)) return adminJson(res, 400, { error: { code: 'invalid_query', message: 'limit 必须是 1..200 的整数' } });
    const offset = queryInt(u, 'offset', 0, 0, 1e9);
    if (!Number.isFinite(offset)) return adminJson(res, 400, { error: { code: 'invalid_query', message: 'offset 必须是不小于 0 的整数' } });
    const sort = u.searchParams.get('sort') || 'wins';
    if (!stats.isSort(sort)) return adminJson(res, 400, { error: { code: 'invalid_query', message: 'sort 必须是 wins、total、winRate、tokens 或 name' } });
    return adminJson(res, 200, stats.leaderboard({ limit, offset, sort }));
  }
  if (p === '/api/admin/leaderboard') {
    if (!allow('DELETE')) return;
    const r = stats.clearAll();
    log(`board cleared by the management API: ${r.players} players, ${r.matches} match ids`);
    return adminJson(res, 200, { data: { cleared: r.players, matches: r.matches } });
  }
  if (one) {
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(uid)) return adminJson(res, 404, { error: { code: 'not_found', message: 'not_found' } });
    if (req.method === 'GET') {
      const b = stats.balances(uid);
      if (!b) return adminJson(res, 404, { error: { code: 'not_found', message: 'not_found' } });
      return adminJson(res, 200, { data: b });
    }
    if (req.method === 'DELETE') {
      const r = stats.removePlayer(uid);
      if (!r.ok) return adminJson(res, 404, { error: { code: r.code, message: r.code } });
      log(`player ${uid} removed by the management API`);
      return adminJson(res, 200, { data: { userId: uid } });
    }
    return allow('GET', 'DELETE');
  }
  if (bal) {
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(uid)) return adminJson(res, 404, { error: { code: 'not_found', message: 'not_found' } });
    if (req.method === 'GET') {
      const b = stats.balances(uid);
      if (!b) return adminJson(res, 404, { error: { code: 'not_found', message: 'not_found' } });
      return adminJson(res, 200, { data: b });
    }
    if (req.method !== 'POST') return allow('GET', 'POST');
    bodyJson(req, res, 4096, (o) => {
      if (!o || typeof o !== 'object' || Array.isArray(o)) return adminJson(res, 400, { error: { code: 'invalid_request', message: '请求体必须是一个对象' } });
      const r = stats.adjustBalance(uid, bal[2], { delta: o.delta, set: o.set });
      if (!r.ok) return adminJson(res, r.code === 'not_found' ? 404 : 400, { error: { code: r.code, message: r.code } });
      // eslint-disable-next-line no-control-regex -- the log line must keep to one row
      const why = typeof o.reason === 'string' ? o.reason.replace(/[\u0000-\u001f\u007f<>]/g, '').slice(0, 120) : '';
      log(`management API: ${bal[2]} uid=${r.userId} delta=${r.delta} → ${r.value}${why ? '（' + why + '）' : ''}`);
      return adminJson(res, 200, { data: { userId: r.userId, field: r.field, value: r.value, gifts: r.gifts, tokens: r.tokens, applied: r.applied, created: r.created } });
    });
    return;
  }
  return adminJson(res, 404, { error: { code: 'not_found', message: 'not_found' } });
}

function apiRoute(req, res, u) {
  const p = u.pathname;
  if (!p.startsWith('/api/') && !p.startsWith('/internal/')) return false;
  if (handleAuth(req, res, u)) return true;
  if (p.startsWith('/internal/')) { internalRoute(req, res, p); return true; }
  if (p.startsWith('/api/admin/')) { adminRoute(req, res, u); return true; }
  if (req.method === 'OPTIONS') {
    res.writeHead(204, { ...corsHeaders(req), 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type', 'Access-Control-Max-Age': '600' });
    res.end();
    return true;
  }
  const players = /^\/api\/players\/([^/]+)$/.exec(p);
  if (p === '/api/leaderboard' || p === '/api/leaderboard/me' || players) {
    if (req.method !== 'GET') { apiError(req, res, 405, 'method_not_allowed', '这个接口只接受 GET', { Allow: 'GET' }); return true; }
    if (p === '/api/leaderboard') leaderboardApi(req, res, u);
    else if (p === '/api/leaderboard/me') {
      const user = currentUser(req);
      if (!user) { apiError(req, res, 401, 'unauthenticated', '请先登录'); return true; }
      apiJson(req, res, 200, { data: stats.me(user) }, { 'Cache-Control': 'no-store' });
    } else {
      let id = players[1];
      try { id = decodeURIComponent(id); } catch (e) {  }
      playerApi(req, res, id);
    }
    return true;
  }
  apiError(req, res, 404, 'not_found', '未知的接口');
  return true;
}


function onRequest(req, res) {
  const u = new URL(req.url, 'http://x');
  if (apiRoute(req, res, u)) return;
  if (u.pathname === '/' || u.pathname === '/index.html') {
    if (existsSync(SHELL)) { sendFile(req, res, SHELL, 'text/html; charset=utf-8', 'no-cache'); return; }
    if (existsSync(SINGLE)) { sendFile(req, res, SINGLE, 'text/html; charset=utf-8', 'no-cache'); return; }
    res.writeHead(503, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('页面尚未构建：运行 npm run build，或用 start.cmd / start.sh 一键启动');
    return;
  }
  
  const pk = /^\/pack\/(duel-pack\.[0-9a-f]{16}\.json)$/.exec(u.pathname);
  if (pk) { sendFile(req, res, join(PUBLIC, 'pack', pk[1]), 'application/json; charset=utf-8', 'public, max-age=31536000, immutable'); return; }
  
  const md = /^\/models\/(enemy_[0-9a-z_]+\.[0-9a-f]{16}\.json)$/.exec(u.pathname);
  if (md) { sendFile(req, res, join(PUBLIC, 'models', md[1]), 'application/json; charset=utf-8', 'public, max-age=31536000, immutable'); return; }
  
  const ef = /^\/fx\/(enemyfx\.[0-9a-f]{16}\.json)$/.exec(u.pathname);
  if (ef) { sendFile(req, res, join(PUBLIC, 'fx', ef[1]), 'application/json; charset=utf-8', 'public, max-age=31536000, immutable'); return; }
  
  if (u.pathname === '/sim-check' || u.pathname === '/sim-check.html') {
    if (existsSync(CHECK)) { sendFile(req, res, CHECK, 'text/html; charset=utf-8', 'no-cache'); return; }
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('模拟一致性检查页面尚未生成：运行 npm run simcheck');
    return;
  }
  if (u.pathname === '/report' && req.method === 'POST') { takeReport(req, res); return; }
  if (u.pathname === '/favicon.ico') { res.writeHead(204); res.end(); return; }
  
  if (u.pathname === '/healthz') { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ ok: true, instances: [...inst.values()].filter((i) => i.up).length, page: hasPage() })); return; }
  if (u.pathname === '/status') {
    
    
    if (!adminAllowed(req, u)) { res.writeHead(404); res.end('not found'); return; }
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ gateway: { port: PORT, pid: process.pid, tls: proto === 'https', auth: AUTH_ON, sessions: sessions.size, relays, limits: LIMIT, playing: playing.size, players: stats.count(), queues: Object.fromEntries(QUEUE_MODES.map((m) => [m, queues[m].map((s) => s.name)])), errors: recentErrors(), reports: reportCount() },
      
      rooms: [...rooms.values()].map((r) => ({ ...(LOOPBACK.has(req.socket.remoteAddress) ? { code: r.code } : {}), mode: r.mode, host: r.host.name, members: r.members.map((m) => m.name), npc: r.npc })),
      instances: [...inst.values()].map((i) => ({ port: i.port, up: i.up, matches: i.matches, players: i.players, list: i.list })) }, null, 1));
    return;
  }
  
  
  if (u.pathname === '/admin' || u.pathname === '/admin/') {
    if (!adminAllowed(req, u)) { res.writeHead(404); res.end('not found'); return; }
    const html = renderAdmin({
      version: VERSION, commit: COMMIT, port: PORT, uptime: process.uptime(), tls: proto === 'https', auth: AUTH_ON,
      sessions: sessions.size, playing: playing.size, players: stats.count(), internal: !!INTERNAL_TOKEN,
      instances: [...inst.values()].map((i) => ({ port: i.port, up: i.up, matches: i.matches, players: i.players })),
      queues: QUEUE_MODES.map((m) => ({ mode: m, names: queues[m].map((s) => s.name) })),
      
      rooms: [...rooms.values()].map((r) => ({ code: LOOPBACK.has(req.socket.remoteAddress) ? r.code : null, mode: r.mode, host: r.host.name, members: r.members.map((m) => m.name), npc: r.npc })),
      errors: recentErrors(), board: stats.ranked('wins').slice(0, 20), reports: reportCount(), reportList: recentReports(10),
    });
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Content-Length': Buffer.byteLength(html), 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' });
    res.end(html);
    return;
  }
  res.writeHead(404); res.end('not found');
}


let server, proto = 'http';
if (TLS_ON) {
  try {
    const c = certificate();
    server = https.createServer({ cert: c.cert, key: c.key }, onRequest);
    proto = 'https';
    log(`TLS：${c.source === 'env' ? 'DUEL_TLS_CERT 指定的证书' : c.source === 'cache' ? '缓存的自签证书' : '新生成的自签证书'}（${c.file}）`);
  } catch (e) {
    log(`TLS 启动失败：${e.message} — 回落到 HTTP`);
    server = http.createServer(onRequest);
  }
} else server = http.createServer(onRequest);





let relays = 0;
function relayMatch(req, socket, head, u) {
  const q = u.searchParams, port = Number(q.get('port')), m = q.get('m') || '', k = q.get('k') || '', since = q.get('since');
  
  
  if (!INSTANCES.includes(port) || !/^\d+-[0-9a-f]{2,16}-\d+$/.test(m) || !/^[0-9a-f]{24}$/.test(k) || (since !== null && !/^\d+$/.test(since))) { socket.destroy(); return; }
  const up = connect(port, '127.0.0.1');
  let open = true;
  const end = () => { if (!open) return; open = false; relays--; up.destroy(); socket.destroy(); };
  relays++;
  up.on('connect', () => {
    const head1 = [`GET /match?m=${m}&k=${k}${since !== null ? `&since=${since}` : ''} HTTP/1.1`];
    for (let i = 0; i < req.rawHeaders.length; i += 2) head1.push(`${req.rawHeaders[i]}: ${req.rawHeaders[i + 1]}`);
    up.write(head1.join('\r\n') + '\r\n\r\n');
    if (head && head.length) up.write(head);
    socket.setNoDelay(true); up.setNoDelay(true);
    up.pipe(socket); socket.pipe(up);
  });
  up.on('error', end); socket.on('error', end); up.on('close', end); socket.on('close', end);
}

const wss = new WebSocketServer({ noServer: true, maxPayload: 32768 });


function refuseUpgrade(socket, status, body) {
  const data = JSON.stringify(body);
  socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\nContent-Type: application/json; charset=utf-8\r\nContent-Length: ${Buffer.byteLength(data)}\r\n\r\n${data}`);
}
const UNAUTHENTICATED = { error: { code: 'unauthenticated', message: 'unauthenticated' } };
server.on('upgrade', (req, socket, head) => {
  const u = new URL(req.url, 'http://x');
  if (u.pathname !== '/match' && u.pathname !== '/lobby') { socket.destroy(); return; }
  
  
  
  const user = AUTH_ON ? currentUser(req) : null;
  if (AUTH_ON && !user) { refuseUpgrade(socket, '401 Unauthorized', UNAUTHENTICATED); return; }
  if (u.pathname === '/match') { relayMatch(req, socket, head, u); return; }
  const ip = clientIp(req), net = netOf(ip);
  if (net && LIMIT.sessionsPerNet) {
    let n = 0; for (const x of sessions) if (x.net === net) n++;
    if (n >= LIMIT.sessionsPerNet) { logRefused(net, 'lobby connections per network'); socket.end('HTTP/1.1 429 Too Many Requests\r\nConnection: close\r\nContent-Length: 0\r\n\r\n'); return; }
  }
  wss.handleUpgrade(req, socket, head, (ws) => {
    const cx = { s: newSession(ws, ip, user) };
    ws.on('message', (d) => {
      if (!allow(cx.s)) { if (cx.s.dropped > 200) try { ws.close(4008, 'too many messages'); } catch (e) {  } return; }
      let m; try { m = JSON.parse(d); } catch (e) { return; }
      if (!m || typeof m !== 'object') return;
      if (m.t === 'resume') resume(cx, ws, String(m.key || '')); else onMessage(cx.s, m);
    });
    ws.on('close', () => { if (cx.s.ws === ws) away(cx.s); });
  });
});
server.listen(PORT, HOST, () => log(`page + lobby on ${proto}://${HOST}:${PORT}/  (instances ${INSTANCES.join(', ')}${AUTH_ON ? '' : '; DUEL_AUTH=off: the lobby takes a client-said name'})`));
