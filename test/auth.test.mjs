





import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer as createHttpServer, request } from 'node:http';
import { createServer as createNetServer } from 'node:net';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';


const APP_ID = 'app_test_fixture', SECRET = 'test-secret-fixture';
const AVATAR = 'https://auth.builddreams.cn/api/users/avatar-file/1_x.webp';
const free = () => new Promise((res) => { const s = createNetServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));


function call(port, { method = 'GET', path = '/', headers = {}, body } = {}) {
  return new Promise((res, rej) => {
    const data = body === undefined ? null : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body));
    const h = { ...headers };
    if (data) { h['Content-Type'] = 'application/json'; h['Content-Length'] = data.length; }
    const r = request({ host: '127.0.0.1', port, path, method, headers: h }, (m) => {
      const b = [];
      m.on('data', (c) => b.push(c));
      m.on('end', () => {
        const text = Buffer.concat(b).toString();
        let json = null;
        try { json = text ? JSON.parse(text) : null; } catch (e) {  }
        res({ status: m.statusCode, headers: m.headers, body: text, json });
      });
    });
    r.on('error', rej);
    r.end(data || undefined);
  });
}
const cookieOf = (r, name) => (r.headers['set-cookie'] || []).map((c) => c.trim()).find((c) => c.startsWith(name + '=')) || '';
const pair = (r, name) => cookieOf(r, name).split(';')[0];




async function fakeAuth({ redirect = 'present', clientId = APP_ID, clientSecret = SECRET } = {}) {
  const seen = [];
  const server = createHttpServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const body = Buffer.concat(chunks).toString(), send = (code, o) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };
      if (req.method === 'POST' && req.url === '/api/sdk/session') {
        if (req.headers.authorization !== `Basic ${Buffer.from(`${APP_ID}:${SECRET}`).toString('base64')}`) return send(401, { error: 'invalid_client' });
        const o = JSON.parse(body || '{}');
        seen.push({ path: req.url, origin: o.origin, scopes: o.scopes, state: o.state });
        return send(200, { session_token: 'st_' + 'a'.repeat(24), app_id: APP_ID, expires_in: 1800, scopes: ['openid', 'profile'] });
      }
      if (req.method === 'POST' && req.url === '/api/oauth/token') {
        const form = new URLSearchParams(body), uri = form.get('redirect_uri');
        seen.push({ path: req.url, redirect_uri: uri });
        if (form.get('grant_type') !== 'authorization_code' || form.get('client_id') !== clientId || form.get('client_secret') !== clientSecret)
          return send(400, { error: 'invalid_client' });
        const fits = redirect === 'present' ? !!uri : redirect === 'none' ? uri === null : redirect === 'never' ? false : uri === redirect;
        if (!fits) return send(400, { error: 'invalid_grant', error_description: 'redirect_uri 与登记的地址不一致' });
        if (form.get('code') !== 'good-code') return send(400, { error: 'invalid_grant', error_description: 'code expired' });
        return send(200, { access_token: 'at_1', token_type: 'Bearer', expires_in: 3600 });
      }
      if (req.method === 'GET' && req.url === '/api/oauth/userinfo') {
        if (req.headers.authorization !== 'Bearer at_1') return send(401, { error: 'invalid_token' });
        return send(200, { sub: '1', nickname: 'Alice', picture: AVATAR });
      }
      send(404, { error: 'not found' });
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { port: server.address().port, seen, close: () => new Promise((r) => server.close(r)) };
}

async function gateway(env = {}, reuse = null) {
  const dir = reuse ? reuse.dir : mkdtempSync(join(tmpdir(), 'duel-auth-'));
  const port = reuse ? reuse.port : await free(), ip = reuse ? reuse.ip : await free();
  const p = spawn(process.execPath, [fileURLToPath(new URL('../server/gateway.mjs', import.meta.url))], {
    
    
    env: { ...process.env, BDAUTH_APP_ID: APP_ID, BDAUTH_APP_SECRET: SECRET, BDAUTH_CLIENT_ID: APP_ID, BDAUTH_CLIENT_SECRET: SECRET,
      DUEL_SESSION_SECRET: 'test-session-secret',
      PORT: String(port), HOST: '127.0.0.1', INSTANCES: String(ip), DUEL_PUBLIC: dir,
      DUEL_LOGS: join(dir, 'logs'), DUEL_STATS_FILE: join(dir, 'var', 'leaderboard.json'), ...env }, stdio: 'ignore' });
  for (let i = 0; i < 100; i++) {
    try { if ((await call(port, { path: '/healthz' })).status === 200) return { port, ip, dir, stop: () => p.kill() }; } catch (e) {  }
    await sleep(100);
  }
  p.kill();
  throw new Error('gateway did not start');
}


function lobby(port, cookie) {
  return new Promise((res, rej) => {
    return import('ws').then(({ default: WebSocket }) => {
      const ws = new WebSocket(`ws://127.0.0.1:${port}/lobby`, cookie ? { headers: { Cookie: cookie } } : {}), q = [], waits = [];
      ws.on('message', (d) => { const m = JSON.parse(d); const i = waits.findIndex((w) => w.t === m.t); if (i >= 0) waits.splice(i, 1)[0].res(m); else q.push(m); });
      const next = (t) => { const i = q.findIndex((m) => m.t === t); if (i >= 0) return Promise.resolve(q.splice(i, 1)[0]); return new Promise((r) => waits.push({ t, res: r })); };
      ws.on('open', () => res({ ws, next, say: (o) => ws.send(JSON.stringify(o)) }));
      ws.on('unexpected-response', (req, r) => { res({ status: r.statusCode }); req.destroy(); });
      ws.on('error', (e) => res({ error: String(e && e.message) }));
    }, rej);
  });
}



function match(gw, cookie) {
  return new Promise((res, rej) => import('ws').then(({ default: WebSocket }) => {
    const query = `port=${gw.ip}&m=8611-42&k=${'a'.repeat(24)}`;
    const ws = new WebSocket(`ws://127.0.0.1:${gw.port}/match?${query}`, cookie ? { headers: { Cookie: cookie } } : {});
    ws.on('open', () => res({ ws }));
    ws.on('unexpected-response', (req, r) => { const status = r.statusCode; req.destroy(); res({ status }); });
    ws.on('error', () => res({ error: true }));
  }, rej));
}

test('the SDK sign-in: the server exchanges the tokens, the state is double-submitted, the session names the seat', { timeout: 60000 }, async () => {
  const sdk = await fakeAuth();
  const gw = await gateway({ BDAUTH_BASE: `http://127.0.0.1:${sdk.port}`, BDAUTH_RATE: '100' });
  try {
    
    let r = await call(gw.port, { path: '/api/auth/session' });
    assert.equal(r.status, 200); assert.deepEqual(r.json, { authenticated: false }); assert.equal(r.headers['cache-control'], 'no-store');

    
    r = await call(gw.port, { method: 'POST', path: '/api/auth/bdauth/session', body: { state: 'st-9f3a' } });
    assert.equal(r.status, 200, r.body);
    assert.equal(r.json.session_token, 'st_' + 'a'.repeat(24));
    assert.equal(r.json.app_id, APP_ID); assert.equal(r.json.expires_in, 1800); assert.deepEqual(r.json.scopes, ['openid', 'profile']);
    assert.doesNotMatch(r.body, new RegExp(SECRET), 'the secret never leaves the server');
    const stateCookie = cookieOf(r, 'duel_oauth_state'), statePair = pair(r, 'duel_oauth_state');
    assert.match(stateCookie, /^duel_oauth_state=st-9f3a;/); assert.match(stateCookie, /HttpOnly/); assert.match(stateCookie, /Path=\/api\/auth/);
    
    assert.equal(sdk.seen[0].origin, 'https://localhost:8600');
    assert.deepEqual(sdk.seen[0].scopes, ['openid', 'profile']);
    assert.equal(sdk.seen[0].state, 'st-9f3a');

    
    r = await call(gw.port, { method: 'POST', path: '/api/auth/bdauth/callback', headers: { Cookie: statePair }, body: { code: 'good-code', state: 'st-other' } });
    assert.equal(r.status, 409); assert.equal(r.json.error.code, 'state_mismatch');

    
    r = await call(gw.port, { method: 'POST', path: '/api/auth/bdauth/callback', headers: { Cookie: statePair }, body: { code: 'good-code', state: 'st-9f3a' } });
    assert.equal(r.status, 200, r.body);
    assert.deepEqual(r.json.user, { id: '1', name: 'Alice', avatar: AVATAR });
    assert.equal(sdk.seen[1].redirect_uri, 'https://localhost:8600/');
    const sid = cookieOf(r, 'duel_sid');
    assert.match(sid, /^duel_sid=[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43};/); assert.match(sid, /HttpOnly/); assert.match(sid, /SameSite=Lax/);
    assert.match(sid, /Path=\/;/); assert.match(sid, /Max-Age=604800/); assert.doesNotMatch(sid, /Secure/, 'plain http here: no Secure');
    const cookie = pair(r, 'duel_sid');

    
    r = await call(gw.port, { path: '/api/auth/session', headers: { Cookie: cookie } });
    assert.equal(r.status, 200); assert.equal(r.json.authenticated, true);
    assert.deepEqual(r.json.user, { id: '1', name: 'Alice', avatar: AVATAR });

    
    const a = await lobby(gw.port, cookie);
    assert.ok(a.ws, 'the lobby opened for a signed-in browser');
    a.say({ t: 'hello', name: '假冒的名字', avatar: 'https://evil.example/x.png' });
    const wa = await a.next('welcome');
    assert.equal(wa.name, 'Alice'); assert.equal(wa.avatar, AVATAR);
    a.ws.close();

    
    const anon = await lobby(gw.port, '');
    assert.equal(anon.status, 401);

    
    
    assert.equal((await match(gw, '')).status, 401);
    assert.ok((await match(gw, cookie)).error);

    
    
    const feedback = (headers) => call(gw.port, { method: 'POST', path: '/report', headers, body: { text: '### 争锋频道 错误报告\n- 版本：0.1.0', name: '冒名' } });
    r = await feedback({});
    assert.equal(r.status, 401); assert.deepEqual(r.json, { error: { code: 'unauthenticated', message: 'unauthenticated' } });
    r = await feedback({ Cookie: cookie });
    assert.equal(r.status, 200, r.body);
    const reports = readdirSync(join(gw.dir, 'logs', 'reports'));
    assert.equal(reports.length, 1);
    const filed = readFileSync(join(gw.dir, 'logs', 'reports', reports[0]), 'utf8');
    assert.match(filed, /name Alice/); assert.doesNotMatch(filed, /冒名/);

    
    r = await call(gw.port, { path: '/api/leaderboard/me', headers: { Cookie: cookie } });
    assert.equal(r.status, 200); assert.equal(r.json.data.userId, '1'); assert.equal(r.json.data.tokens, 0);

    
    r = await call(gw.port, { method: 'POST', path: '/api/auth/logout', headers: { Cookie: cookie } });
    assert.equal(r.status, 204); assert.equal(r.body, '');
    assert.match(cookieOf(r, 'duel_sid'), /Max-Age=0/);
    assert.deepEqual((await call(gw.port, { path: '/api/auth/session', headers: { Cookie: cookie } })).json, { authenticated: false });
    assert.equal((await lobby(gw.port, cookie)).status, 401);
    
    assert.equal((await match(gw, cookie)).status, 401);
    assert.equal((await feedback({ Cookie: cookie })).status, 401);
    assert.equal((await call(gw.port, { method: 'POST', path: '/api/auth/logout' })).status, 204);

    
    r = await call(gw.port, { method: 'POST', path: '/api/auth/bdauth/session', headers: { Origin: 'https://localhost:8600' }, body: { state: 'st-2' } });
    assert.equal(r.status, 200); assert.equal(r.headers['access-control-allow-origin'], 'https://localhost:8600');
    assert.equal(r.headers['access-control-allow-credentials'], 'true');
  } finally { gw.stop(); await sdk.close(); rmSync(gw.dir, { recursive: true, force: true }); }
});

test('the SDK sign-in refuses: a foreign Origin, a wrong method, an unreachable service, too many tries', { timeout: 60000 }, async () => {
  const dead = await free();
  
  
  const gw = await gateway({ BDAUTH_BASE: `http://127.0.0.1:${dead}`, BDAUTH_RATE: '3' });
  try {
    
    let r = await call(gw.port, { method: 'POST', path: '/api/auth/bdauth/session', headers: { Origin: 'https://evil.example' }, body: { state: 'st-1' } });
    assert.equal(r.status, 403); assert.equal(r.json.error.code, 'origin_not_allowed');
    r = await call(gw.port, { path: '/api/auth/session', headers: { Origin: 'https://evil.example' } });
    assert.equal(r.status, 403);

    
    r = await call(gw.port, { path: '/api/auth/logout' });
    assert.equal(r.status, 405); assert.equal(r.json.error.code, 'method_not_allowed'); assert.equal(r.headers.allow, 'POST');

    
    r = await call(gw.port, { method: 'POST', path: '/api/auth/bdauth/session', body: { state: 'st-1' } });
    assert.equal(r.status, 502); assert.equal(r.json.error.code, 'bad_gateway'); assert.equal(r.json.error.message, 'bad_gateway');

    
    r = await call(gw.port, { method: 'POST', path: '/api/auth/bdauth/callback', body: { code: 'x' } });
    assert.equal(r.status, 409); assert.equal(r.json.error.code, 'state_mismatch');

    
    assert.equal((await call(gw.port, { path: '/api/auth/session' })).status, 200);
    r = await call(gw.port, { path: '/api/auth/session' });
    assert.equal(r.status, 429); assert.equal(r.json.error.code, 'rate_limited'); assert.match(r.headers['retry-after'], /^\d+$/);
  } finally { gw.stop(); rmSync(gw.dir, { recursive: true, force: true }); }
});

test('a server with no appid / secret says so instead of guessing', { timeout: 30000 }, async () => {
  const gw = await gateway({ BDAUTH_APP_ID: '', BDAUTH_APP_SECRET: '' });
  try {
    
    assert.deepEqual((await call(gw.port, { path: '/api/auth/session' })).json, { authenticated: false });
    const r = await call(gw.port, { method: 'POST', path: '/api/auth/bdauth/session', body: { state: 'st-1' } });
    assert.equal(r.status, 503); assert.equal(r.json.error.code, 'not_configured'); assert.equal(r.json.error.message, 'not_configured');
  } finally { gw.stop(); rmSync(gw.dir, { recursive: true, force: true }); }
});


async function signIn(port) {
  const s = await call(port, { method: 'POST', path: '/api/auth/bdauth/session', body: { state: 'st-retry' } });
  assert.equal(s.status, 200, s.body);
  const cookie = pair(s, 'duel_oauth_state');
  return call(port, { method: 'POST', path: '/api/auth/bdauth/callback', headers: { Cookie: cookie }, body: { code: 'good-code', state: 'st-retry' } });
}
const attempted = (sdk) => sdk.seen.filter((s) => s.path === '/api/oauth/token').map((s) => s.redirect_uri);

test('no known callback address: the redirect_uri shapes are tried in turn and the last one — absent — signs in', { timeout: 60000 }, async () => {
  
  const sdk = await fakeAuth({ redirect: 'none' });
  const gw = await gateway({ BDAUTH_BASE: `http://127.0.0.1:${sdk.port}`, BDAUTH_RATE: '100' });
  try {
    const r = await signIn(gw.port);
    assert.equal(r.status, 200, r.body);
    assert.equal(r.json.user.id, '1');
    
    assert.deepEqual(attempted(sdk), ['https://localhost:8600/', 'https://localhost:8600/api/auth/bdauth/callback', null]);
    assert.match(cookieOf(r, 'duel_sid'), /^duel_sid=/);
  } finally { gw.stop(); await sdk.close(); rmSync(gw.dir, { recursive: true, force: true }); }
});

test('a known callback address (BDAUTH_REDIRECT_URI) is the only one sent, and a mismatch says what to set', { timeout: 60000 }, async () => {
  const exact = 'https://app.example.org/oauth/cb';
  const sdk = await fakeAuth({ redirect: exact });
  const gw = await gateway({ BDAUTH_BASE: `http://127.0.0.1:${sdk.port}`, BDAUTH_REDIRECT_URI: exact, BDAUTH_RATE: '100' });
  try {
    const r = await signIn(gw.port);
    assert.equal(r.status, 200, r.body);
    assert.deepEqual(attempted(sdk), [exact], 'no fallback once the address is known');
  } finally { gw.stop(); await sdk.close(); rmSync(gw.dir, { recursive: true, force: true }); }

  
  const other = await fakeAuth({ redirect: 'never' });
  const bad = await gateway({ BDAUTH_BASE: `http://127.0.0.1:${other.port}`, BDAUTH_REDIRECT_URI: exact, BDAUTH_RATE: '100' });
  try {
    const r = await signIn(bad.port);
    
    assert.equal(r.status, 502); assert.equal(r.json.error.code, 'bad_gateway');
    assert.equal(r.json.error.message, 'bad_gateway');
    assert.doesNotMatch(r.body, new RegExp(SECRET));
    assert.doesNotMatch(r.body, /at_1/);
    assert.deepEqual(attempted(other), [exact]);
  } finally { bad.stop(); await other.close(); rmSync(bad.dir, { recursive: true, force: true }); }
});

test('every redirect_uri shape refused: 502 names the upstream code and the variable to set', { timeout: 60000 }, async () => {
  const sdk = await fakeAuth({ redirect: 'never' });
  const gw = await gateway({ BDAUTH_BASE: `http://127.0.0.1:${sdk.port}`, BDAUTH_RATE: '100' });
  try {
    const r = await signIn(gw.port);
    assert.equal(r.status, 502); assert.equal(r.json.error.code, 'bad_gateway');
    assert.equal(r.json.error.message, 'bad_gateway');
    assert.doesNotMatch(r.body, new RegExp(SECRET));
    
    assert.deepEqual(attempted(sdk), ['https://localhost:8600/', 'https://localhost:8600/api/auth/bdauth/callback', null]);
  } finally { gw.stop(); await sdk.close(); rmSync(gw.dir, { recursive: true, force: true }); }
});




test('the token exchange sends the OAuth2 application\'s client pair, not the SDK app\'s', { timeout: 60000 }, async () => {
  const sdk = await fakeAuth({ redirect: 'present', clientId: 'oauth_test', clientSecret: 'oauth-secret' });
  
  const plain = await gateway({ BDAUTH_BASE: `http://127.0.0.1:${sdk.port}`, BDAUTH_RATE: '100' });
  try {
    const r = await signIn(plain.port);
    assert.equal(r.status, 502); assert.equal(r.json.error.code, 'bad_gateway');
    assert.equal(r.json.error.message, 'bad_gateway');
    assert.doesNotMatch(r.body, /invalid_client|oauth_test|oauth-secret|app_/);
  } finally { plain.stop(); }
  
  const ok = await gateway({ BDAUTH_BASE: `http://127.0.0.1:${sdk.port}`, BDAUTH_RATE: '100',
    BDAUTH_CLIENT_ID: 'oauth_test', BDAUTH_CLIENT_SECRET: 'oauth-secret' });
  try {
    const r = await signIn(ok.port);
    assert.equal(r.status, 200, r.body);
    assert.deepEqual(r.json.user, { id: '1', name: 'Alice', avatar: AVATAR });
  } finally { ok.stop(); await sdk.close(); rmSync(plain.dir, { recursive: true, force: true }); rmSync(ok.dir, { recursive: true, force: true }); }
});




test('the signed cookie outlives the gateway: after a restart the same browser is still signed in and the lobby takes it',
  { timeout: 60000 }, async () => {
    const sdk = await fakeAuth();
    const first = await gateway({ BDAUTH_BASE: `http://127.0.0.1:${sdk.port}`, BDAUTH_RATE: '100' });
    let cookie;
    try {
      const r = await signIn(first.port);
      assert.equal(r.status, 200, r.body);
      cookie = pair(r, 'duel_sid');
      assert.match(cookie, /^duel_sid=[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}$/);
    } finally { first.stop(); }
    await sleep(400);
    const second = await gateway({ BDAUTH_BASE: `http://127.0.0.1:${sdk.port}`, BDAUTH_RATE: '100' },
      { port: first.port, ip: first.ip, dir: first.dir });
    try {
      const r = await call(second.port, { path: '/api/auth/session', headers: { Cookie: cookie } });
      assert.equal(r.status, 200);
      assert.deepEqual(r.json, { authenticated: true, user: { id: '1', name: 'Alice', avatar: AVATAR } });
      const a = await lobby(second.port, cookie);
      assert.ok(a.ws, 'the lobby opened with the cookie of the previous process');
      a.ws.close();
      assert.equal((await lobby(second.port, '')).status, 401);
    } finally { second.stop(); await sdk.close(); rmSync(first.dir, { recursive: true, force: true }); }
  });
