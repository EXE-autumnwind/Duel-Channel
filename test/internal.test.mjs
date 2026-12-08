








import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer as createNetServer } from 'node:net';
import { request } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { esc, renderAdmin } from '../server/admin.mjs';

const TOKEN = 'a'.repeat(24) + 'f'.repeat(40), ADMIN = 'adm1n-' + 'c'.repeat(26);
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

async function gateway(env = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'duel-internal-')), port = await free(), ip = await free();
  const p = spawn(process.execPath, [fileURLToPath(new URL('../server/gateway.mjs', import.meta.url))], {
    env: { ...process.env, PORT: String(port), HOST: '127.0.0.1', INSTANCES: String(ip), DUEL_PUBLIC: dir,
      DUEL_LOGS: join(dir, 'logs'), DUEL_STATS_FILE: join(dir, 'var', 'leaderboard.json'), ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  p.stdout.on('data', (d) => { out += d; });
  p.stderr.on('data', (d) => { out += d; });
  for (let i = 0; i < 100; i++) {
    try { if ((await call(port, { path: '/healthz' })).status === 200) return { port, dir, out: () => out, stop: () => p.kill() }; } catch (e) {  }
    await sleep(100);
  }
  p.kill();
  throw new Error('gateway did not start');
}
const bearer = (token = TOKEN) => ({ Authorization: `Bearer ${token}` });
const tokensUrl = (uid) => `/internal/players/${encodeURIComponent(uid)}/tokens`;
const getTokens = (port, uid, headers = bearer()) => call(port, { path: tokensUrl(uid), headers });
const postTokens = (port, uid, body, headers = bearer()) => call(port, { method: 'POST', path: tokensUrl(uid), headers, body });

test('without DUEL_INTERNAL_TOKEN the interface does not exist — and says nothing about why', { timeout: 60000 }, async () => {
  const gw = await gateway();
  try {
    
    for (const r of [await getTokens(gw.port, '1'), await postTokens(gw.port, '1', { delta: 100 }), await getTokens(gw.port, '1', {})]) {
      assert.equal(r.status, 404, r.body);
      assert.equal(r.json.error.code, 'not_found');
      assert.equal(r.json.error.message, 'not_found');
      assert.doesNotMatch(r.body, /DUEL_INTERNAL_TOKEN|not_configured|未配置|token/);
    }
    
    const st = await call(gw.port, { path: '/status' });
    assert.equal(st.status, 200);
    assert.doesNotMatch(st.body, /DUEL_INTERNAL_TOKEN|internal/i);
  } finally { gw.stop(); rmSync(gw.dir, { recursive: true, force: true }); }
});

test('with the token: the right bearer, this machine only, no CORS at all', { timeout: 60000 }, async () => {
  
  
  const gw = await gateway({ DUEL_INTERNAL_TOKEN: TOKEN, TRUST_PROXY: '1', DUEL_ADMIN_TOKEN: ADMIN });
  try {
    
    for (const headers of [{}, bearer('b'.repeat(64)), bearer('short'), bearer(TOKEN.slice(0, -1) + 'Z')]) {
      const r = await getTokens(gw.port, '1', headers);
      assert.equal(r.status, 404, JSON.stringify(headers));
      assert.equal(r.json.error.code, 'not_found');
    }
    
    assert.equal((await getTokens(gw.port, '1', { ...bearer(), 'X-Forwarded-For': '203.0.113.9' })).status, 404);
    assert.equal((await postTokens(gw.port, '1', { delta: 1 }, { ...bearer(), 'X-Forwarded-For': '198.51.100.7' })).status, 404);
    
    
    const r = await getTokens(gw.port, '1', { ...bearer(), Origin: 'https://localhost:8600' });
    assert.equal(r.status, 404);
    assert.equal(r.headers['access-control-allow-origin'], undefined);
    assert.equal(r.headers['access-control-allow-credentials'], undefined);
    assert.equal(r.headers['cache-control'], 'no-store');
    
    const pre = await call(gw.port, { method: 'OPTIONS', path: tokensUrl('1'), headers: { Origin: 'https://localhost:8600' } });
    assert.equal(pre.headers['access-control-allow-origin'], undefined);
    assert.notEqual(pre.status, 204);
    const put = await call(gw.port, { method: 'PUT', path: tokensUrl('1'), headers: bearer() });
    assert.equal(put.status, 405); assert.equal(put.headers.allow, 'GET, POST');
    
    assert.doesNotMatch((await call(gw.port, { path: '/status', headers: bearer(ADMIN) })).body, new RegExp(TOKEN));
    assert.doesNotMatch(gw.out(), new RegExp(TOKEN));
  } finally { gw.stop(); rmSync(gw.dir, { recursive: true, force: true }); }
});

test('one uid: add, subtract, set, never below zero, and a uid with no record yet', { timeout: 60000 }, async () => {
  const gw = await gateway({ DUEL_INTERNAL_TOKEN: TOKEN });
  try {
    
    assert.equal((await getTokens(gw.port, '42')).status, 404);
    
    let r = await postTokens(gw.port, '42', { delta: 100, reason: '活动奖励' });
    assert.equal(r.status, 200, r.body);
    assert.deepEqual(r.json, { data: { userId: '42', tokens: 100, delta: 100, applied: 100 } });
    r = await getTokens(gw.port, '42');
    assert.equal(r.status, 200);
    assert.deepEqual(r.json, { data: { userId: '42', tokens: 100, wins: 0, total: 0 } });
    
    assert.deepEqual((await postTokens(gw.port, '42', { delta: -30 })).json.data, { userId: '42', tokens: 70, delta: -30, applied: -30 });
    assert.deepEqual((await postTokens(gw.port, '42', { delta: -1000 })).json.data, { userId: '42', tokens: 0, delta: -1000, applied: -70 });
    
    assert.deepEqual((await postTokens(gw.port, '42', { set: 5000 })).json.data, { userId: '42', tokens: 5000, delta: 5000, applied: 5000 });
    assert.deepEqual((await postTokens(gw.port, '42', { delta: 250 })).json.data, { userId: '42', tokens: 5250, delta: 250, applied: 250 });
    assert.deepEqual((await postTokens(gw.port, '42', { set: 0, reason: '清零' })).json.data, { userId: '42', tokens: 0, delta: -5250, applied: -5250 });
    
    for (const [body, why] of [[{}, 'neither'], [{ delta: 1, set: 1 }, 'both'], [{ set: -1 }, 'negative set'], [{ delta: 1.5 }, 'fraction'],
      [{ set: '100' }, 'a string'], [{ delta: 100, reason: 'x'.repeat(201) }, 'a reason over 200'], [{ delta: 100, reason: 42 }, 'a reason that is not a string'], ['not json', 'not JSON']]) {
      const x = await postTokens(gw.port, '42', body);
      assert.equal(x.status, 400, why); assert.equal(x.json.error.code, 'invalid_request', why);
    }
    assert.equal((await getTokens(gw.port, '42')).json.data.tokens, 0, 'a refused body changes nothing');
    
    for (const uid of ['bad id', 'a'.repeat(65), '']) {
      assert.equal((await getTokens(gw.port, uid)).status, 404, uid);
      assert.equal((await call(gw.port, { path: `/api/players/${encodeURIComponent(uid)}` })).status, 404, uid);
    }
    
    assert.deepEqual((await postTokens(gw.port, '42', { delta: 120 })).json.data.tokens, 120);
    const board = await call(gw.port, { path: '/api/leaderboard?sort=tokens' });
    assert.equal(board.json.data[0].userId, '42');
    assert.equal(board.json.data[0].tokens, 120);
    assert.equal(board.json.data[0].name, '玩家');
    assert.equal(board.json.data[0].wins, 0);
  } finally { gw.stop(); rmSync(gw.dir, { recursive: true, force: true }); }
});

test('the interface is rate limited: 60 a minute from one address, the 61st waits', { timeout: 120000 }, async () => {
  const gw = await gateway({ DUEL_INTERNAL_TOKEN: TOKEN });
  try {
    for (let i = 0; i < 60; i++) {
      const r = await getTokens(gw.port, '7');
      assert.notEqual(r.status, 429, `call ${i + 1}`);
      assert.equal(r.status, 404, 'the player does not exist: the call itself still counted');
    }
    const over = await getTokens(gw.port, '7');
    assert.equal(over.status, 429, over.body);
    assert.equal(over.json.error.code, 'rate_limited');
    assert.match(over.headers['retry-after'], /^\d+$/);
    
    assert.equal((await postTokens(gw.port, '7', { delta: 1 })).status, 429);
  } finally { gw.stop(); rmSync(gw.dir, { recursive: true, force: true }); }
});

test('every adjustment leaves one log line — with the reason, never with the token', { timeout: 60000 }, async () => {
  const gw = await gateway({ DUEL_INTERNAL_TOKEN: TOKEN });
  try {
    assert.equal((await postTokens(gw.port, '900', { delta: 250, reason: '活动奖励' })).status, 200);
    assert.equal((await postTokens(gw.port, '900', { set: 10 })).status, 200);
    const out = gw.out();
    assert.match(out, /\[internal\] tokens uid=900 delta=250 → 250（活动奖励）/);
    assert.match(out, /\[internal\] tokens uid=900 delta=-240 → 10/);
    assert.doesNotMatch(out, new RegExp(TOKEN));
    
    assert.equal((await postTokens(gw.port, '900', { delta: 1, reason: 'x\n[internal] tokens uid=1 delta=1' })).status, 200);
    assert.doesNotMatch(gw.out(), /^\[internal\] tokens uid=1 /m);
  } finally { gw.stop(); rmSync(gw.dir, { recursive: true, force: true }); }
});

test('the admin page: nobody without the credentials sees it, and it holds what /status holds', { timeout: 60000 }, async () => {
  
  const gw = await gateway({ DUEL_ADMIN_TOKEN: ADMIN, DUEL_INTERNAL_TOKEN: TOKEN, TRUST_PROXY: '1', DUEL_AUTH: 'off' });
  const fromOutside = (headers = {}) => call(gw.port, { path: '/admin', headers: { 'X-Forwarded-For': '203.0.113.9', ...headers } });
  try {
    
    
    for (const r of [await fromOutside(), await fromOutside(bearer('nope')), await fromOutside(bearer(TOKEN))]) {
      assert.equal(r.status, 404); assert.equal(r.body, 'not found');
    }
    assert.equal((await call(gw.port, { path: '/admin/' })).status, 200, 'this machine needs no token at all');
    
    for (const r of [await fromOutside(bearer(ADMIN)), await call(gw.port, { path: `/admin?token=${encodeURIComponent(ADMIN)}`, headers: { 'X-Forwarded-For': '203.0.113.9' } })]) {
      assert.equal(r.status, 200, r.body);
      assert.match(r.headers['content-type'], /^text\/html/);
      assert.equal(r.headers['cache-control'], 'no-store');
      assert.match(r.body, /<meta name="robots" content="noindex">/);
      for (const part of ['匹配队列', '房间', '最近错误', '玩家排行', '错误报告', '代币调整', '运行时长', '大厅会话', '进行中的比赛'])
        assert.match(r.body, new RegExp(part), part);
      
      assert.match(r.body, /<form id="tokens"/);
      assert.match(r.body, /\/internal\/players\//);
      assert.match(r.body, /Authorization: Bearer/);
      
      assert.doesNotMatch(r.body, /<script[^>]+src=|<link[^>]+href=|https?:\/\//);
      assert.doesNotMatch(r.body, new RegExp(TOKEN));
      assert.doesNotMatch(r.body, new RegExp(ADMIN));
    }
    
    assert.equal((await postTokens(gw.port, '42', { delta: 777 })).status, 200);
    assert.equal((await call(gw.port, { method: 'POST', path: '/report', body: { text: '### 报告\n- 一', name: '测试员' } })).status, 200);
    const page = await call(gw.port, { path: '/admin' });
    assert.match(page.body, /777/);
    assert.match(page.body, /测试员/);
    assert.match(page.body, /共 <b>1<\/b> 份/);
  } finally { gw.stop(); rmSync(gw.dir, { recursive: true, force: true }); }

  
  const off = await gateway({ DUEL_ADMIN_TOKEN: ADMIN });
  try {
    const r = await call(off.port, { path: '/admin' });
    assert.equal(r.status, 200);
    assert.match(r.body, /内部接口未启用/);
    assert.doesNotMatch(r.body, /<form id="tokens"/);
  } finally { off.stop(); rmSync(off.dir, { recursive: true, force: true }); }
});

test('the form\'s own post: an adjustment through the interface, and the board has the new number', { timeout: 60000 }, async () => {
  const gw = await gateway({ DUEL_INTERNAL_TOKEN: TOKEN, DUEL_ADMIN_TOKEN: ADMIN });
  try {
    
    const r = await postTokens(gw.port, '1', { delta: 100, reason: '管理页' });
    assert.equal(r.status, 200, r.body);
    assert.equal(r.json.data.tokens, 100);
    const me = await call(gw.port, { path: '/api/players/1' });
    assert.equal(me.status, 200);
    assert.equal(me.json.data.tokens, 100);
    assert.equal(me.json.data.wins, 0);
    assert.equal(me.json.data.total, 0);
    const board = await call(gw.port, { path: '/api/leaderboard' });
    assert.equal(board.json.data.length, 1);
    assert.equal(board.json.data[0].tokens, 100);
    assert.equal(board.json.data[0].rank, 1);
  } finally { gw.stop(); rmSync(gw.dir, { recursive: true, force: true }); }
});


test('the admin page escapes what it renders', () => {
  assert.equal(esc('<b>&"\'</b>'), '&lt;b&gt;&amp;&quot;&#39;&lt;/b&gt;');
  const nasty = '<img src=x onerror=alert(1)>';
  const html = renderAdmin({
    version: '0.2.1', commit: 'abc123', port: 8600, uptime: 3725, tls: false, auth: true,
    sessions: 1, playing: 0, players: 1, internal: true,
    instances: [{ port: 8611, up: true, matches: 0, players: 0 }],
    queues: [{ mode: 'multiOperationMatch', names: [nasty] }],
    rooms: [{ code: '123456', mode: 'multiOperationRoom', host: nasty, members: [nasty], npc: true }],
    errors: [{ at: '2026-12-08T00:00:00.000Z', where: nasty, msg: nasty }],
    board: [{ rank: 1, userId: '1', name: nasty, wins: 0, total: 0, tokens: 5 }],
    reports: 1, reportList: [{ id: 1, at: '2026-12-08 00:00:00', name: nasty }],
  });
  assert.doesNotMatch(html, /<img/);
  assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt;/);
  
  assert.match(html, /01:02:05/, 'uptime');
  assert.match(html, /礼物对决 · 匹配/);
  assert.match(html, /123456/);
  assert.match(html, /<meta name="robots" content="noindex">/);
  assert.match(html, /内部令牌/);
});
