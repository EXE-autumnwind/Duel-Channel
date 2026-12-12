















import { randomBytes, timingSafeEqual, createHmac } from 'node:crypto';

const env = (k) => (process.env[k] == null ? '' : String(process.env[k]).trim());
const trimSlash = (s) => String(s || '').replace(/\/+$/, '');

const APP_ID = env('BDAUTH_APP_ID'), APP_SECRET = env('BDAUTH_APP_SECRET');


const CLIENT_ID = env('BDAUTH_CLIENT_ID') || APP_ID;
const CLIENT_SECRET = process.env.BDAUTH_CLIENT_SECRET == null ? APP_SECRET : env('BDAUTH_CLIENT_SECRET');
const CONFIGURED = !!APP_ID && !!APP_SECRET && !!CLIENT_ID && !!CLIENT_SECRET;
const BASE = trimSlash(env('BDAUTH_BASE') || 'https://auth.builddreams.cn');


const REDIRECT_URI = env('BDAUTH_REDIRECT_URI');
const ORIGINS = new Set(['https://localhost', 'https://localhost:8600']);
if (env('BDAUTH_ORIGIN')) ORIGINS.add(trimSlash(env('BDAUTH_ORIGIN')));
const days = Number(env('DUEL_SESSION_DAYS') || 7);
const SESSION_MS = (Number.isFinite(days) && days > 0 ? Math.min(365, days) : 7) * 86400000;
const RATE_MAX = Math.max(1, Number(env('BDAUTH_RATE') || 30)), RATE_WINDOW = 60000;
const SID = 'duel_sid', STATE = 'duel_oauth_state';


function cookieValue(req, name) {
  const raw = req.headers.cookie;
  if (typeof raw !== 'string' || !raw) return '';
  for (const part of raw.split(';')) {
    const i = part.indexOf('=');
    if (i < 0 || part.slice(0, i).trim() !== name) continue;
    const v = part.slice(i + 1).trim();
    try { return decodeURIComponent(v); } catch (e) { return v; }
  }
  return '';
}

const isSecure = (req) => req.socket.encrypted === true || String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim() === 'https';
const setCookie = (req, name, value, maxAge, path) => `${name}=${value}; Path=${path}; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${isSecure(req) ? '; Secure' : ''}`;






const SECRET = Buffer.from(env('DUEL_SESSION_SECRET') || randomBytes(32).toString('hex'), 'utf8');
const sign = (payload) => createHmac('sha256', SECRET).update(payload).digest('base64url');
function openSession(user) {
  const payload = Buffer.from(JSON.stringify({ u: { id: user.id, name: user.name, avatar: user.avatar }, e: Date.now() + SESSION_MS })).toString('base64url');
  return `${payload}.${sign(payload)}`;
}


const revoked = new Map();                      
function readSession(req) {
  const raw = cookieValue(req, SID);
  const dot = raw.lastIndexOf('.');
  if (dot <= 0) return null;
  const payload = raw.slice(0, dot), mac = raw.slice(dot + 1), want = sign(payload);
  if (mac.length !== want.length || !timingSafeEqual(Buffer.from(mac), Buffer.from(want))) return null;
  let o;
  try { o = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')); } catch (e) { return null; }
  if (!o || !o.u || typeof o.u.id !== 'string' || !o.u.id || !(o.e > Date.now())) return null;
  const cut = revoked.get(o.u.id);
  if (cut && o.e - SESSION_MS <= cut) return null;
  return { id: o.u.id, name: typeof o.u.name === 'string' ? o.u.name : '', avatar: typeof o.u.avatar === 'string' ? o.u.avatar : null };
}

export function currentUser(req) { return readSession(req); }


const PROFILE_TTL = 5 * 60000;
const tokens = new Map();                       


const originOf = (req) => { const o = req.headers.origin; return typeof o === 'string' ? trimSlash(o) : ''; };
const originAllowed = (req) => { const o = originOf(req); return !o || ORIGINS.has(o); };

export function corsHeaders(req) {
  const o = originOf(req);
  return o && ORIGINS.has(o) ? { 'Access-Control-Allow-Origin': o, 'Access-Control-Allow-Credentials': 'true', Vary: 'Origin' } : {};
}


function json(req, res, status, body, headers = {}) {
  const data = JSON.stringify(body);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(data), 'Cache-Control': 'no-store', ...corsHeaders(req), ...headers });
  res.end(data);
}
const fail = (req, res, status, code, message, headers = {}) => json(req, res, status, { error: { code, message } }, headers);


const hits = new Map();

function throttled(req) {
  const ip = req.socket.remoteAddress || '?', now = Date.now();
  const list = (hits.get(ip) || []).filter((t) => now - t < RATE_WINDOW);
  if (list.length >= RATE_MAX) { hits.set(ip, list); return Math.max(1, Math.ceil((RATE_WINDOW - (now - list[0])) / 1000)); }
  list.push(now);
  hits.set(ip, list);
  return 0;
}
setInterval(() => { const now = Date.now(); for (const [ip, list] of hits) if (!list.some((t) => now - t < RATE_WINDOW)) hits.delete(ip); }, 60000).unref();


class BadRequest extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}
function readJson(req, limit = 64 * 1024) {
  return new Promise((resolve, reject) => {
    let b = '', over = false;
    req.on('data', (c) => { if (over) return; if (b.length + c.length > limit) { over = true; b = ''; return; } b += c; });
    req.on('end', () => {
      if (over) return reject(new BadRequest('请求体过大', 413));
      try { resolve(b ? JSON.parse(b) : {}); } catch (e) { reject(new BadRequest('请求体不是合法 JSON')); }
    });
    req.on('error', () => reject(new BadRequest('请求体读取失败')));
  });
}




class Upstream extends Error {
  constructor(message, { code = '', detail = '', fatal = false } = {}) { super(message); this.code = code; this.detail = detail; this.fatal = fatal; }
}
const jsonOf = async (r) => { try { const t = await r.text(); return t ? JSON.parse(t) : null; } catch (e) { return null; } };
// eslint-disable-next-line no-control-regex -- display names lose control characters on purpose
const cleanText = (s) => String(s || '').replace(/[\u0000-\u001f\u007f<>]/g, '').trim();
const displayName = (s) => cleanText(s).slice(0, 32) || `博士${1000 + Math.floor(Math.random() * 9000)}`;

const pictureUrl = (v) => (typeof v === 'string' && v.length <= 512 && /^https:\/\/[A-Za-z0-9._~:/?#[\]@!$&'()*+,;=%-]+$/.test(v) ? v : null);



async function mintSessionToken(origin, state) {
  const basic = Buffer.from(`${APP_ID}:${APP_SECRET}`).toString('base64');
  let r;
  try {
    r = await fetch(`${BASE}/api/sdk/session`, {
      method: 'POST', signal: AbortSignal.timeout(8000),
      headers: { Authorization: `Basic ${basic}`, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ app_id: APP_ID, appid: APP_ID, origin, scopes: ['openid', 'profile'], state }),
    });
  } catch (e) { throw new Upstream(`授权服务无法连接（${BASE}）：${e.message}`, { fatal: true }); }
  const o = await jsonOf(r);
  if (!r.ok) throw new Upstream(`/api/sdk/session 返回 ${r.status}${o && o.error ? '：' + o.error : ''}`);
  const token = o && (typeof o.session_token === 'string' ? o.session_token : '');
  if (!token) throw new Upstream('/api/sdk/session 没有返回 session_token');
  const scopes = Array.isArray(o.scopes) ? o.scopes.filter((s) => typeof s === 'string') : ['openid', 'profile'];
  const expires = Number(o.expires_in);
  return { session_token: token, app_id: typeof o.app_id === 'string' ? o.app_id : APP_ID, expires_in: Number.isFinite(expires) && expires > 0 ? expires : 1800, scopes };
}


async function tokenRequest(code, redirectUri) {
  const form = new URLSearchParams({ grant_type: 'authorization_code', client_id: CLIENT_ID, client_secret: CLIENT_SECRET, code });
  if (redirectUri) form.set('redirect_uri', redirectUri);
  let r;
  try {
    r = await fetch(`${BASE}/api/oauth/token`, {
      method: 'POST', signal: AbortSignal.timeout(8000),
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      body: form.toString(),
    });
  } catch (e) { throw new Upstream(`授权服务无法连接（${BASE}）：${e.message}`, { fatal: true }); }
  const o = await jsonOf(r);
  const token = o && typeof o.access_token === 'string' ? o.access_token : '';
  if (!r.ok || !token) {
    const why = o && typeof o.error === 'string' ? `：${o.error}${o.error_description ? '（' + o.error_description + '）' : ''}` : '';
    const detail = o && typeof o.error_description === 'string' ? o.error_description.slice(0, 200) : '';
    throw new Upstream(`/api/oauth/token 返回 ${r.status}${why}`, { code: o && typeof o.error === 'string' ? o.error : `http_${r.status}`, detail });
  }
  return token;
}




function redirectCandidates(origin) {
  if (REDIRECT_URI) return [REDIRECT_URI];
  return [`${origin}/`, `${origin}/api/auth/bdauth/callback`, null];
}
const shown = (uri) => (uri || '（不带 redirect_uri）');


async function exchangeCode(code, origin) {
  const tried = [];
  for (const uri of redirectCandidates(origin)) {
    try { return await tokenRequest(code, uri); }
    catch (e) {
      if (!(e instanceof Upstream) || e.fatal) throw e;
      tried.push({ uri, code: e.code || 'unknown', detail: e.detail || '' });
    }
  }
  const last = tried[tried.length - 1] || {};
  
  const clientRefused = tried.length > 0 && tried.every((t) => t.code === 'invalid_client');
  const hint = clientRefused
    ? 'OAuth2 应用不认这对 client_id/client_secret，把它设成 BDAUTH_CLIENT_ID / BDAUTH_CLIENT_SECRET'
    : REDIRECT_URI
      ? `code 无效/过期/已用过，或 BDAUTH_REDIRECT_URI=${REDIRECT_URI} 与 OAuth2 应用登记的回调地址不完全一致`
      : `code 无效/过期/已用过，或 redirect_uri 不被接受：请在 .env 里设置 BDAUTH_REDIRECT_URI 为 OAuth2 应用登记的回调地址（已尝试 ${tried.map((t) => shown(t.uri)).join('、')}）`;
  const why = `${last.code || 'unknown'}${last.detail ? '（' + last.detail + '）' : ''}`;
  throw new Upstream(`换取 token 失败，${hint}；最后一次上游错误：${why}`, { code: last.code || '', detail: last.detail || '' });
}


async function userInfo(token) {
  let r;
  try {
    r = await fetch(`${BASE}/api/oauth/userinfo`, { signal: AbortSignal.timeout(8000), headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' } });
  } catch (e) { throw new Upstream(`授权服务无法连接（${BASE}）：${e.message}`, { fatal: true }); }
  const o = await jsonOf(r);
  if (!r.ok || !o) throw new Upstream(`/api/oauth/userinfo 返回 ${r.status}`, { code: `http_${r.status}` });
  const id = String(o.sub ?? o.id ?? '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 64);
  if (!id) throw new Upstream('/api/oauth/userinfo 没有返回 sub');
  const raw = [o.nickname, o.name, o.preferred_username].find((v) => typeof v === 'string' && v.trim());
  return { id, name: displayName(raw), avatar: pictureUrl(o.picture) };
}


const AUTH_ROUTES = new Map([
  ['/api/auth/session', 'GET'],
  ['/api/auth/bdauth/session', 'POST'],
  ['/api/auth/bdauth/callback', 'POST'],
  ['/api/auth/logout', 'POST'],
]);
const pageOrigin = (req) => originOf(req) || trimSlash(env('BDAUTH_ORIGIN')) || 'https://localhost:8600';
const same = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && x.length > 0 && timingSafeEqual(x, y); };
const stateToken = (v) => (typeof v === 'string' && /^[A-Za-z0-9._~-]{1,256}$/.test(v) ? v : '');

async function route(path, req, res) {
  try {
    if (path === '/api/auth/session') {
      let user = currentUser(req);
      if (!user) return json(req, res, 200, { authenticated: false });
      
      
      const t = tokens.get(user.id);
      let cookie = '';
      if (t && Date.now() - t.at > PROFILE_TTL) {
        try {
          const fresh = await userInfo(t.token);
          t.at = Date.now();
          if (fresh.name !== user.name || fresh.avatar !== user.avatar) {
            user = fresh;
            cookie = setCookie(req, SID, openSession(user), Math.floor(SESSION_MS / 1000), '/');
          }
        } catch (e) { t.at = Date.now() - PROFILE_TTL + 60000; }      
      }
      return json(req, res, 200, { authenticated: true, user }, cookie ? { 'Set-Cookie': [cookie] } : {});
    }
    if (path === '/api/auth/logout') {
      const who = currentUser(req);
      if (who) { revoked.set(who.id, Date.now()); tokens.delete(who.id); }
      res.writeHead(204, { 'Set-Cookie': [setCookie(req, SID, '', 0, '/')], 'Cache-Control': 'no-store', ...corsHeaders(req) });
      return res.end();
    }
    const body = await readJson(req);
    if (path === '/api/auth/bdauth/session') {
      if (!CONFIGURED) return fail(req, res, 503, 'not_configured', 'not_configured');
      const state = stateToken(body.state);
      if (!state) return fail(req, res, 400, 'invalid_request', 'invalid_request');
      const out = await mintSessionToken(pageOrigin(req), state);
      return json(req, res, 200, out, { 'Set-Cookie': [setCookie(req, STATE, state, 600, '/api/auth')] });
    }
    
    if (!CONFIGURED) return fail(req, res, 503, 'not_configured', 'not_configured');
    if (typeof body.code !== 'string' || !body.code.trim() || body.code.length > 2048) return fail(req, res, 400, 'invalid_request', 'invalid_request');
    const state = stateToken(body.state), given = cookieValue(req, STATE);
    if (!state || !given || !same(given, state)) {
      return fail(req, res, 409, 'state_mismatch', 'state_mismatch', { 'Set-Cookie': [setCookie(req, STATE, '', 0, '/api/auth')] });
    }
    const token = await exchangeCode(body.code.trim(), pageOrigin(req));
    const user = await userInfo(token);
    
    
    tokens.set(user.id, { token, at: Date.now() });
    const sid = openSession(user);
    return json(req, res, 200, { user }, { 'Set-Cookie': [setCookie(req, SID, sid, Math.floor(SESSION_MS / 1000), '/'), setCookie(req, STATE, '', 0, '/api/auth')] });
  } catch (e) {
    
    
    if (e instanceof BadRequest) return fail(req, res, e.status, 'invalid_request', 'invalid_request');
    if (e instanceof Upstream) { logUpstream(e); return fail(req, res, 502, 'bad_gateway', 'bad_gateway'); }
    console.error('[auth] internal', e && e.message ? String(e.message).slice(0, 200) : e);
    if (!res.headersSent) return fail(req, res, 500, 'internal_error', 'internal_error');
  }
}



function logUpstream(e) {
  const code = e.code || 'unknown';
  const hint = code === 'invalid_client'
    ? '（client_id 不是这台服务的 OAuth2 应用：把 OAuth2 应用的 client_id / secret 设成 BDAUTH_CLIENT_ID / BDAUTH_CLIENT_SECRET）'
    : code === 'invalid_grant'
      ? `（code 无效、已过期或已用过；若确定是刚点的登录，再检查 BDAUTH_REDIRECT_URI=${REDIRECT_URI || '（未设置）'} 是否与 OAuth2 应用登记的回调地址完全一致）`
      : '';
  console.error(`[auth] upstream ${code}${e.detail ? ' (' + String(e.detail).slice(0, 160) + ')' : ''}${hint} — ${String(e.message).slice(0, 200)}`);
}


export function handleAuth(req, res, u) {
  const path = u.pathname;
  if (!path.startsWith('/api/auth/')) return false;
  const method = AUTH_ROUTES.get(path);
  if (!method) { fail(req, res, 404, 'not_found', 'not_found'); return true; }
  if (!originAllowed(req)) { fail(req, res, 403, 'origin_not_allowed', 'origin_not_allowed'); return true; }
  if (req.method === 'OPTIONS') {
    res.writeHead(204, { ...corsHeaders(req), 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type', 'Access-Control-Max-Age': '600' });
    res.end();
    return true;
  }
  if (req.method !== method) { fail(req, res, 405, 'method_not_allowed', 'method_not_allowed', { Allow: method }); return true; }
  const wait = throttled(req);
  if (wait) { fail(req, res, 429, 'rate_limited', 'rate_limited', { 'Retry-After': String(wait) }); return true; }
  route(path, req, res);
  return true;
}
