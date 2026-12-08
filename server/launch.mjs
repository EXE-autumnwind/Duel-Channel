








import { fork } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const DOTENV = fileURLToPath(new URL('../.env', import.meta.url));
if (existsSync(DOTENV) && typeof process.loadEnvFile === 'function') {
  try { process.loadEnvFile(DOTENV); } catch (e) { console.error(`[launch] .env 读取失败：${e.message}`); }
}

const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
const N = Number(arg('--instances', 3)), PORT = Number(arg('--port', 8600)), HOST = arg('--host', '127.0.0.1');
const ports = Array.from({ length: N }, (_, i) => PORT + 11 + i);

const TLS = process.argv.includes('--tls') || process.env.DUEL_TLS === '1';
const GATEWAY_URL = `${TLS ? 'https' : 'http'}://127.0.0.1:${PORT}`;
if (process.argv.includes('--debug')) process.env.DUEL_DEBUG = '1';
const kids = new Set(), exits = new Map();
let stopping = false;

const start = (file, env) => {
  const c = fork(new URL(file, import.meta.url), [], { env: { ...process.env, HOST: file === './gateway.mjs' ? HOST : '127.0.0.1', ...env } });
  kids.add(c);
  c.on('exit', (code, sig) => {
    kids.delete(c);
    if (stopping) return;
    const name = `${file.replace(/^\.\/|\.mjs$/g, '')} :${env.PORT}`, now = Date.now();
    const recent = (exits.get(name) || []).filter((t) => now - t < 60000).concat(now);
    exits.set(name, recent);
    if (recent.length > 5) { console.log(`[launch] ${name} exited (${code ?? sig}) ${recent.length} times within a minute — left down; see logs/server-errors.log`); return; }
    const wait = Math.min(30, 2 ** (recent.length - 1));
    console.log(`[launch] ${name} exited (${code ?? sig}); starting it again in ${wait} s`);
    setTimeout(() => { if (!stopping) start(file, env); }, wait * 1000);
  });
};
for (const p of ports) start('./instance.mjs', { PORT: String(p), NAME: `instance-${p}`, DUEL_GATEWAY_URL: GATEWAY_URL });
start('./gateway.mjs', { PORT: String(PORT), INSTANCES: ports.join(','), ...(TLS ? { DUEL_TLS: '1' } : {}) });
console.log(`[launch] gateway :${PORT}${TLS ? ' (https)' : ''}, instances ${ports.join(', ')} — open ${TLS ? 'https' : 'http'}://${HOST === '0.0.0.0' ? '127.0.0.1' : HOST}:${PORT}/`);
if (TLS) console.log('[launch] 自签证书：浏览器会提示连接不安全，点「继续访问 / 高级 → 继续」即可（也可以把 .cache/tls/localhost.crt 导入本机受信任的根证书）');
if (process.env.DUEL_DEBUG === '1') console.log('[launch] DEBUG: every round sends its seed with the line-ups (for recording only; every seat sees a debug mark)');
const stop = () => { stopping = true; for (const c of kids) c.kill(); process.exit(0); };
process.on('SIGINT', stop); process.on('SIGTERM', stop);
