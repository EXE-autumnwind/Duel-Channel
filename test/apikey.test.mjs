



import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer as createNetServer } from 'node:net';
import { request } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const KEY = 'k'.repeat(48);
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
  const dir = mkdtempSync(join(tmpdir(), 'duel-api-')), port = await free(), ip = await free();
  const file = join(dir, 'var', 'leaderboard.json');
  const p = spawn(process.execPath, [fileURLToPath(new URL('../server/gateway.mjs', import.meta.url))], {
    env: { ...process.env, PORT: String(port), HOST: '127.0.0.1', INSTANCES: String(ip), DUEL_PUBLIC: dir, DUEL_AUTH: 'off',
      DUEL_LOGS: join(dir, 'logs'), DUEL_STATS_FILE: file, ...env }, stdio: 'ignore' });
  for (let i = 0; i < 100; i++) {
    try { if ((await call(port, { path: '/healthz' })).status === 200) return { port, dir, file, stop: () => p.kill() }; } catch (e) {  }
    await sleep(100);
  }
  p.kill();
  throw new Error('gateway did not start');
}
const AUTH = { Authorization: 'Bearer ' + KEY };

test('the management API: balances, adjustments, a player dropped, the board wiped', { timeout: 60000 }, async () => {
  const gw = await gateway({ DUEL_API_KEY: KEY });
  try {
    
    let r = await call(gw.port, { path: '/api/admin/ping', headers: AUTH });
    assert.equal(r.status, 200, r.body);
    assert.equal(r.json.data.ok, true); assert.equal(r.json.data.players, 0);
    assert.match(String(r.json.data.version), /^\d+\.\d+\.\d+/);

    
    assert.equal((await call(gw.port, { path: '/api/admin/players/newbie', headers: AUTH })).status, 404);

    
    r = await call(gw.port, { method: 'POST', path: '/api/admin/players/7/gifts', headers: AUTH, body: { delta: 100 } });
    assert.equal(r.status, 200, r.body);
    assert.deepEqual([r.json.data.field, r.json.data.value, r.json.data.gifts, r.json.data.created], ['gifts', 100, 100, true]);
    r = await call(gw.port, { method: 'POST', path: '/api/admin/players/7/gifts', headers: AUTH, body: { delta: 250 } });
    assert.equal(r.json.data.value, 350); assert.equal(r.json.data.applied, 250);

    
    r = await call(gw.port, { method: 'POST', path: '/api/admin/players/7/tokens', headers: AUTH, body: { set: 500 } });
    assert.equal(r.json.data.value, 500); assert.equal(r.json.data.applied, 500);
    r = await call(gw.port, { method: 'POST', path: '/api/admin/players/7/tokens', headers: AUTH, body: { delta: -200 } });
    assert.equal(r.json.data.value, 300); assert.equal(r.json.data.applied, -200);
    r = await call(gw.port, { method: 'POST', path: '/api/admin/players/7/tokens', headers: AUTH, body: { delta: -9999 } });
    assert.equal(r.json.data.value, 0); assert.equal(r.json.data.applied, -300);

    
    r = await call(gw.port, { path: '/api/admin/players/7', headers: AUTH });
    assert.equal(r.status, 200);
    assert.deepEqual([r.json.data.gifts, r.json.data.tokens, r.json.data.wins, r.json.data.total], [350, 0, 0, 0]);

    
    assert.equal((await call(gw.port, { method: 'POST', path: '/api/admin/players/7/gifts', headers: AUTH, body: { delta: 1, set: 2 } })).status, 400);
    assert.equal((await call(gw.port, { method: 'POST', path: '/api/admin/players/7/gifts', headers: AUTH, body: { delta: 1.5 } })).status, 400);
    assert.equal((await call(gw.port, { method: 'POST', path: '/api/admin/players/7/gifts', headers: AUTH, body: [1] })).status, 400);

    
    r = await call(gw.port, { path: '/api/admin/players?limit=10', headers: AUTH });
    assert.equal(r.status, 200);
    assert.equal(r.json.data.length, 1);
    assert.deepEqual(Object.keys(r.json.data[0]).includes('gifts'), true);
    assert.equal(r.json.meta.total, 1);

    
    r = await call(gw.port, { path: '/api/leaderboard' });
    assert.equal(r.json.data[0].gifts, 350);
    for (const path of ['/api/admin/ping', '/api/admin/players/7']) {
      const x = await call(gw.port, { path, headers: AUTH });
      assert.equal(x.headers['access-control-allow-origin'], undefined, path);
    }

    
    await call(gw.port, { method: 'POST', path: '/api/admin/players/8/tokens', headers: AUTH, body: { delta: 10 } });
    assert.equal((await call(gw.port, { path: '/api/admin/players?limit=10', headers: AUTH })).json.meta.total, 2);
    r = await call(gw.port, { method: 'DELETE', path: '/api/admin/players/8', headers: AUTH });
    assert.equal(r.status, 200);
    assert.deepEqual(r.json.data, { userId: '8' });
    assert.equal((await call(gw.port, { path: '/api/admin/players/8', headers: AUTH })).status, 404);
    assert.equal((await call(gw.port, { method: 'DELETE', path: '/api/admin/players/8', headers: AUTH })).status, 404);

    
    r = await call(gw.port, { method: 'DELETE', path: '/api/admin/leaderboard', headers: AUTH });
    assert.equal(r.status, 200);
    assert.equal(r.json.data.cleared, 1);
    assert.equal((await call(gw.port, { path: '/api/leaderboard' })).json.meta.total, 0);
    assert.equal((await call(gw.port, { path: '/api/admin/ping', headers: AUTH })).json.data.players, 0);
  } finally { gw.stop(); rmSync(gw.dir, { recursive: true, force: true }); }
});

test('the management API: no key configured is no group at all; a wrong key is 401; the method is part of the contract', { timeout: 60000 }, async () => {
  const off = await gateway({ DUEL_API_KEY: '' });
  try {
    
    assert.equal((await call(off.port, { path: '/api/admin/ping' })).status, 404);
    assert.equal((await call(off.port, { path: '/api/admin/ping', headers: AUTH })).status, 404);
  } finally { off.stop(); rmSync(off.dir, { recursive: true, force: true }); }

  const gw = await gateway({ DUEL_API_KEY: KEY, DUEL_API_PER_MIN: '3' });
  try {
    assert.equal((await call(gw.port, { path: '/api/admin/ping' })).status, 401);
    assert.equal((await call(gw.port, { path: '/api/admin/ping', headers: { Authorization: 'Bearer ' + 'x'.repeat(48) } })).status, 401);
    assert.equal((await call(gw.port, { path: '/api/admin/ping', headers: { 'X-API-Key': KEY } })).status, 200, 'the X-API-Key header works too');
    
    const r = await call(gw.port, { method: 'PUT', path: '/api/admin/players/7', headers: AUTH });
    assert.equal(r.status, 405); assert.equal(r.headers.allow, 'GET, DELETE');
    
    assert.equal((await call(gw.port, { path: '/api/admin/ping', headers: AUTH })).status, 200);
    assert.equal((await call(gw.port, { path: '/api/admin/ping', headers: AUTH })).status, 429);
  } finally { gw.stop(); rmSync(gw.dir, { recursive: true, force: true }); }
});
