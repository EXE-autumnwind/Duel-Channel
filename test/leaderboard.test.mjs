




import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer as createNetServer } from 'node:net';
import { request } from 'node:http';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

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
  const dir = mkdtempSync(join(tmpdir(), 'duel-board-')), port = await free(), ip = await free();
  const file = join(dir, 'var', 'leaderboard.json');
  const p = spawn(process.execPath, [fileURLToPath(new URL('../server/gateway.mjs', import.meta.url))], {
    env: { ...process.env, PORT: String(port), HOST: '127.0.0.1', INSTANCES: String(ip), DUEL_PUBLIC: dir,
      DUEL_LOGS: join(dir, 'logs'), DUEL_STATS_FILE: file, ...env }, stdio: 'ignore' });
  for (let i = 0; i < 100; i++) {
    try { if ((await call(port, { path: '/healthz' })).status === 200) return { port, dir, file, stop: () => p.kill() }; } catch (e) {  }
    await sleep(100);
  }
  p.kill();
  throw new Error('gateway did not start');
}



const report = (port, matchId, seats) => call(port, { method: 'POST', path: '/internal/matches/result', body: { matchId, mode: 'multiOperationMatch', seats } });

test('the leaderboard: a match reported once per id, ranked over the whole board, paged and sorted', { timeout: 60000 }, async () => {
  const gw = await gateway();
  try {
    
    let r = await call(gw.port, { path: '/api/leaderboard' });
    assert.equal(r.status, 200);
    assert.deepEqual(r.json.data, []);
    assert.equal(r.json.meta.total, 0); assert.equal(r.json.meta.limit, 20); assert.equal(r.json.meta.offset, 0); assert.equal(r.json.meta.sort, 'wins');
    assert.equal(typeof r.json.meta.updatedAt, 'string');

    
    
    assert.equal((await report(gw.port, '8611-1', [
      { uid: '1', name: 'Alice', avatar: 'https://auth.builddreams.cn/a.png', pts: 12000, rank: 1, tokens: 130, left: false },
      { uid: '2', name: 'Bob', pts: 9000, rank: 2, tokens: 100, left: false },
      { uid: null, name: '本机测试座位', pts: 100, rank: 3, tokens: 9999, left: false },
    ])).status, 204);
    assert.equal((await report(gw.port, '8611-2', [
      { uid: '2', name: 'Bob', pts: 15000, rank: 1, tokens: 200, left: false },
      { uid: '1', name: 'Alice', pts: 8000, rank: 2, tokens: 100, left: true },
    ])).status, 204);
    assert.equal((await report(gw.port, '8611-3', [
      { uid: '1', name: 'Alice', pts: 11000, rank: 1, left: false },
      { uid: '2', name: 'Bob', pts: 7000, rank: 2, left: false },
      { uid: '3', name: 'Aaron', pts: 3000, rank: 3, left: false },
    ])).status, 204);
    assert.equal((await report(gw.port, '8611-3', [
      { uid: '1', name: 'Alice', pts: 11000, rank: 1, tokens: 130, left: false },
      { uid: '2', name: 'Bob', pts: 7000, rank: 2, tokens: 100, left: false },
      { uid: '3', name: 'Aaron', pts: 3000, rank: 3, tokens: 20, left: false },
    ])).status, 204);

    
    
    r = await call(gw.port, { path: '/api/leaderboard' });
    assert.equal(r.status, 200);
    assert.match(r.headers['cache-control'], /public, max-age=5/);
    assert.deepEqual(r.json.data, [
      { rank: 1, userId: '1', name: 'Alice', avatar: 'https://auth.builddreams.cn/a.png', wins: 2, total: 3, gifts: 31000, tokens: 230, winRate: 0.667 },
      { rank: 2, userId: '2', name: 'Bob', avatar: null, wins: 1, total: 3, gifts: 31000, tokens: 300, winRate: 0.333 },
      { rank: 3, userId: '3', name: 'Aaron', avatar: null, wins: 0, total: 1, gifts: 3000, tokens: 0, winRate: 0 },
    ]);
    assert.equal(r.json.meta.total, 3);
    for (const p of r.json.data) assert.ok(Number.isInteger(p.tokens) && p.tokens >= 0, 'tokens is a whole number');

    
    r = await call(gw.port, { path: '/api/leaderboard?limit=1&offset=1' });
    assert.deepEqual(r.json.data, [{ rank: 2, userId: '2', name: 'Bob', avatar: null, wins: 1, total: 3, gifts: 31000, tokens: 300, winRate: 0.333 }]);
    assert.deepEqual({ total: r.json.meta.total, limit: r.json.meta.limit, offset: r.json.meta.offset }, { total: 3, limit: 1, offset: 1 });

    
    r = await call(gw.port, { path: '/api/leaderboard?sort=total' });
    assert.deepEqual(r.json.data.map((p) => p.userId), ['1', '2', '3']);
    r = await call(gw.port, { path: '/api/leaderboard?sort=winRate' });
    assert.deepEqual(r.json.data.map((p) => p.userId), ['1', '2', '3']);
    r = await call(gw.port, { path: '/api/leaderboard?sort=name' });
    assert.deepEqual(r.json.data.map((p) => p.name), ['Aaron', 'Alice', 'Bob']);
    assert.deepEqual(r.json.data.map((p) => p.rank), [1, 2, 3]);
    
    r = await call(gw.port, { path: '/api/leaderboard?sort=tokens' });
    assert.equal(r.status, 200);
    assert.deepEqual(r.json.data.map((p) => p.userId), ['2', '1', '3']);
    assert.deepEqual(r.json.data.map((p) => p.tokens), [300, 230, 0]);
    assert.deepEqual(r.json.data.map((p) => p.rank), [1, 2, 3]);
    assert.equal(r.json.meta.sort, 'tokens');

    
    r = await call(gw.port, { path: '/api/players/1' });
    assert.equal(r.status, 200);
    assert.equal(r.json.data.userId, '1'); assert.equal(r.json.data.name, 'Alice'); assert.equal(r.json.data.wins, 2);
    assert.equal(r.json.data.total, 3); assert.equal(r.json.data.tokens, 230); assert.equal(r.json.data.winRate, 0.667);
    assert.match(r.json.data.lastPlayedAt, /^\d{4}-\d\d-\d\dT/);
    assert.equal((await call(gw.port, { path: '/api/players/3' })).json.data.name, 'Aaron');
    for (const id of ['nobody', 'a'.repeat(65), 'bad id', '']) {
      const x = await call(gw.port, { path: `/api/players/${encodeURIComponent(id)}` });
      assert.equal(x.status, 404, id); assert.equal(x.json.error.code, 'not_found', id);
    }

    
    r = await call(gw.port, { path: '/api/leaderboard/me' });
    assert.equal(r.status, 401); assert.equal(r.json.error.code, 'unauthenticated');
    assert.equal((await call(gw.port, { path: '/api/leaderboard/me', headers: { Cookie: 'duel_sid=' + 'x'.repeat(43) } })).status, 401);

    
    for (const q of ['limit=0', 'limit=101', 'limit=abc', 'offset=-1', 'offset=x', 'sort=nope']) {
      const x = await call(gw.port, { path: `/api/leaderboard?${q}` });
      assert.equal(x.status, 400, q); assert.equal(x.json.error.code, 'invalid_query', q); assert.match(x.json.error.message, /\S/, q);
    }
    r = await call(gw.port, { method: 'POST', path: '/internal/matches/result', body: { matchId: '8611-4' } });
    assert.equal(r.status, 400); assert.equal(r.json.error.code, 'invalid_request');
    r = await call(gw.port, { method: 'POST', path: '/internal/matches/result', body: 'not json' });
    assert.equal(r.status, 400); assert.equal(r.json.error.code, 'invalid_request');
    r = await call(gw.port, { path: '/internal/matches/result' });
    assert.equal(r.status, 405); assert.equal(r.headers.allow, 'POST');
    
    r = await call(gw.port, { path: '/api/nowhere' });
    assert.equal(r.status, 404); assert.equal(r.json.error.code, 'not_found');

    
    for (let i = 0; i < 20 && !existsSync(gw.file); i++) await sleep(50);
    const saved = JSON.parse(readFileSync(gw.file, 'utf8'));
    assert.equal(saved.players['1'].wins, 2); assert.equal(saved.players['1'].total, 3); assert.equal(saved.players['1'].tokens, 230);
    assert.equal(saved.players['2'].total, 3); assert.equal(saved.players['2'].tokens, 300); assert.equal(saved.players['3'].total, 1);
    assert.deepEqual(saved.matches, ['8611-1', '8611-2', '8611-3']);
  } finally { gw.stop(); rmSync(gw.dir, { recursive: true, force: true }); }
});

test('the records outlive a restart of the gateway', { timeout: 60000 }, async () => {
  const first = await gateway();
  try {
    assert.equal((await report(first.port, '8611-7', [{ uid: '9', name: 'Zoe', pts: 5000, rank: 1, tokens: 140, left: false }])).status, 204);
    for (let i = 0; i < 20 && !existsSync(first.file); i++) await sleep(50);
  } finally { first.stop(); }
  
  
  const second = await gateway({ DUEL_STATS_FILE: first.file });
  try {
    const p = (await call(second.port, { path: '/api/players/9' })).json.data;
    assert.equal(p.wins, 1); assert.equal(p.tokens, 140);
    assert.equal((await report(second.port, '8611-7', [{ uid: '9', name: 'Zoe', rank: 1, tokens: 140 }])).status, 204);
    const again = (await call(second.port, { path: '/api/players/9' })).json.data;
    assert.equal(again.total, 1); assert.equal(again.tokens, 140);
  } finally { second.stop(); rmSync(second.dir, { recursive: true, force: true }); rmSync(first.dir, { recursive: true, force: true }); }
});
