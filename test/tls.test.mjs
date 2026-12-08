


import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { X509Certificate } from 'node:crypto';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { request as httpsRequest } from 'node:https';
import { createServer as createNetServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const free = () => new Promise((res) => { const s = createNetServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const GATEWAY = fileURLToPath(new URL('../server/gateway.mjs', import.meta.url));

test('a self-signed certificate for localhost, cached and served by the gateway over https / wss', { timeout: 60000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'duel-tls-'));
  process.env.DUEL_TLS_DIR = dir;
  delete process.env.DUEL_TLS_CERT;
  delete process.env.DUEL_TLS_KEY;
  try {
    
    const { certificate } = await import('../server/tls.mjs');
    const made = certificate();
    assert.equal(made.source, 'generated');
    assert.ok(existsSync(join(dir, 'localhost.crt')) && existsSync(join(dir, 'localhost.key')), 'cached under DUEL_TLS_DIR');
    assert.match(made.key, /BEGIN PRIVATE KEY/);
    const x = new X509Certificate(made.cert);
    assert.equal(x.checkHost('localhost'), 'localhost');
    assert.equal(x.checkIP('127.0.0.1'), '127.0.0.1');
    assert.match(x.subjectAltName, /DNS:localhost/); assert.match(x.subjectAltName, /IP Address:127\.0\.0\.1/);
    const years = (new Date(x.validTo).getTime() - Date.now()) / (365 * 86400000);
    assert.ok(years > 1.9 && years < 2.1, `about two years: ${years}`);
    
    assert.equal(certificate().source, 'cache');
    
    process.env.DUEL_TLS_CERT = join(dir, 'localhost.crt');
    process.env.DUEL_TLS_KEY = join(dir, 'localhost.crt');
    assert.throws(() => certificate(), /证书与私钥对不上|读不到/);
    delete process.env.DUEL_TLS_CERT;
    delete process.env.DUEL_TLS_KEY;

    
    const port = await free(), ip = await free(), gwd = mkdtempSync(join(tmpdir(), 'duel-tls-gw-'));
    const p = spawn(process.execPath, [GATEWAY], {
      env: { ...process.env, PORT: String(port), HOST: '127.0.0.1', INSTANCES: String(ip), DUEL_PUBLIC: gwd, DUEL_LOGS: join(gwd, 'logs'),
        DUEL_STATS_FILE: join(gwd, 'var', 'leaderboard.json'), DUEL_TLS: '1', DUEL_TLS_DIR: dir, DUEL_AUTH: 'off' }, stdio: 'ignore' });
    const health = () => new Promise((res, rej) => {
      const r = httpsRequest({ host: '127.0.0.1', port, path: '/healthz', rejectUnauthorized: false, timeout: 2000 }, (m) => {
        
        const cert = m.socket.getPeerCertificate();
        const b = [];
        m.on('data', (c) => b.push(c));
        m.on('end', () => res({ status: m.statusCode, json: JSON.parse(Buffer.concat(b).toString()), cert }));
      });
      r.on('error', rej); r.on('timeout', () => r.destroy(new Error('timeout'))); r.end();
    });
    try {
      let h = null;
      for (let i = 0; i < 100 && !h; i++) { try { h = await health(); } catch (e) { await sleep(100); } }
      assert.ok(h, 'the gateway answered over https');
      assert.equal(h.status, 200); assert.equal(h.json.ok, true);
      assert.equal(h.cert.fingerprint256, x.fingerprint256, 'the gateway serves this very certificate');

      
      const { default: WebSocket } = await import('ws');
      const ws = new WebSocket(`wss://127.0.0.1:${port}/lobby`, { rejectUnauthorized: false });
      const first = await new Promise((res, rej) => {
        const timer = setTimeout(() => rej(new Error('no answer over wss')), 10000);
        ws.on('open', () => ws.send(JSON.stringify({ t: 'hello', name: 'tls' })));
        ws.on('message', (d) => { clearTimeout(timer); res(JSON.parse(d)); });
        ws.on('error', (e) => { clearTimeout(timer); rej(e); });
      });
      assert.equal(first.t, 'welcome');
      ws.close();
    } finally { p.kill(); rmSync(gwd, { recursive: true, force: true }); }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
