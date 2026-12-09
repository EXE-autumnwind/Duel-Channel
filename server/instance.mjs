






import http from 'node:http';
import https from 'node:https';
import { randomBytes } from 'node:crypto';
import { WebSocketServer } from 'ws';
import { Match } from './game.mjs';
import { installCrashLog, recordError, recentErrors } from './errors.mjs';

const PORT = Number(process.env.PORT), HOST = process.env.HOST || '127.0.0.1', NAME = process.env.NAME || `instance-${PORT}`;
const GATEWAY = (process.env.DUEL_GATEWAY_URL || '').replace(/\/+$/, '');
const matches = new Map();



const BOOT = randomBytes(3).toString('hex');
let seq = 0;
const log = (s) => console.log(`[${NAME}] ${s}`);
installCrashLog(NAME);


function body(req) {
  return new Promise((res, rej) => {
    let b = '';
    req.on('data', (c) => { b += c; if (b.length > 1024 * 1024) { rej(new Error('too big')); req.destroy(); } });
    req.on('end', () => { try { res(JSON.parse(b || '{}')); } catch (e) { rej(e); } });
  });
}
const json = (res, code, o) => { res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(o)); };
const fromLocal = (req) => ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress);






function reportResult(m) {
  if (!GATEWAY) return;
  let base;
  try { base = new URL(GATEWAY); } catch (e) { log(`DUEL_GATEWAY_URL 不是合法地址：${GATEWAY}`); return; }
  const data = Buffer.from(JSON.stringify({ matchId: m.id, mode: m.mode, seats: m.standings() }));
  const send = (proto, fallback) => {
    const u = new URL('/internal/matches/result', base);
    u.protocol = proto;
    const req = (proto === 'https:' ? https : http).request(u, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Content-Length': data.length },
      ...(proto === 'https:' ? { rejectUnauthorized: false } : {}),
      timeout: 5000,
    }, (res) => {
      res.resume();
      if (res.statusCode !== 204) log(`match ${m.id}: 战绩回报被拒绝（HTTP ${res.statusCode}）`);
      else log(`match ${m.id}: 战绩已回报`);
    });
    req.on('error', (e) => { if (fallback) send('http:', false); else log(`match ${m.id}: 战绩回报失败（${e.message}）`); });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.end(data);
  };
  send(base.protocol === 'https:' ? 'https:' : 'http:', base.protocol === 'https:');
}

const server = http.createServer(async (req, res) => {
  try {
    if (req.method === 'POST' && req.url === '/create') {
      if (!fromLocal(req)) return json(res, 403, { error: 'local only' });
      const o = await body(req);
      const id = `${PORT}-${BOOT}-${++seq}`;
      const m = new Match({ id, mode: o.mode, humans: o.humans || [], npcFill: !!o.npcFill, log, onError: (e) => recordError(NAME, `match ${id}`, e) });
      matches.set(id, m);
      
      m.run().then(() => {
        reportResult(m);
        setTimeout(() => matches.delete(id), 120000);
      });
      return json(res, 200, { matchId: id, port: PORT, seats: m.tokens() });
    }
    if (req.url === '/status') {
      const live = [...matches.values()].filter((m) => !m.done);
      return json(res, 200, { name: NAME, port: PORT, pid: process.pid, errors: recentErrors(), matches: live.length,
        players: live.reduce((a, m) => a + m.humans().filter((p) => p.connected).length, 0),
        list: live.map((m) => ({ id: m.id, mode: m.mode, phase: m.phase, round: m.round ? m.round.round : 0, humans: m.humans().map((p) => p.name), seats: m.players.length,
          
          cids: m.humans().filter((p) => !p.left && p.cid).map((p) => p.cid) })) });
    }
    json(res, 404, { error: 'not found' });
  } catch (e) { json(res, 400, { error: String(e.message || e) }); }
});
const wss = new WebSocketServer({ noServer: true, maxPayload: 4096 });
server.on('upgrade', (req, socket, head) => {
  const u = new URL(req.url, 'http://x');
  const m = u.pathname === '/match' && matches.get(u.searchParams.get('m'));
  if (!m) { socket.destroy(); return; }
  const since = u.searchParams.has('since') ? Number(u.searchParams.get('since')) : null;
  wss.handleUpgrade(req, socket, head, (ws) => m.attach(ws, u.searchParams.get('k'), since));
});
server.listen(PORT, HOST, () => log(`listening on ${HOST}:${PORT}`));
