






import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readdirSync, statSync } from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import { networkInterfaces, platform } from 'node:os';
import { createServer } from 'node:net';
import { createInterface } from 'node:readline/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2), has = (k) => argv.includes(k);
const opt = (k, d) => { const i = argv.indexOf(k); return i >= 0 && argv[i + 1] ? argv[i + 1] : d; };
const PORT = Number(opt('--port', 8600)), N = Number(opt('--instances', 3));


const TLS = !has('--http');
const local = `${TLS ? 'https' : 'http'}://localhost:${PORT}/`;
const WIN = platform() === 'win32', TTY = process.stdin.isTTY && process.stdout.isTTY;
const say = (s = '') => console.log(s);
const fail = (s) => { console.error('\n✗ ' + s); process.exit(1); };
const node = (args, o = {}) => spawnSync(process.execPath, args, { cwd: ROOT, stdio: 'inherit', ...o });


if (Number(process.versions.node.split('.')[0]) < 22) fail(`需要 Node.js 22 或更新的版本（当前 ${process.version}）：https://nodejs.org/`);


if (!['ws', 'pixi.js', 'pixi-spine'].every((m) => existsSync(join(ROOT, 'node_modules', m, 'package.json')))) {
  say('安装依赖（npm ci）……');
  
  const r = spawnSync(WIN ? 'npm ci --no-audit --no-fund' : 'npm', WIN ? [] : ['ci', '--no-audit', '--no-fund'], { cwd: ROOT, stdio: 'inherit', shell: WIN });
  if (r.status !== 0) fail('依赖安装失败：检查网络后重试，或手动运行 npm ci');
}


const PAGE = join(ROOT, 'public', 'index.html');
const newest = (p) => {
  if (!existsSync(p)) return 0;
  const st = statSync(p);
  if (!st.isDirectory()) return st.mtimeMs;
  return readdirSync(p).reduce((m, f) => Math.max(m, newest(join(p, f))), 0);
};
const inputs = ['web', 'shared', 'data', 'assets', 'tools/build-page.mjs', 'node_modules/pixi.js/package.json', 'node_modules/pixi-spine/package.json'];
const built = existsSync(PAGE) ? statSync(PAGE).mtimeMs : 0;
const assetsOk = node(['tools/build-page.mjs', '--check'], { stdio: 'pipe' }).status === 0;
if (!assetsOk) {
  if (!built) {
    node(['tools/build-page.mjs', '--check']);
    fail('素材包不完整（见上方缺少的文件），无法构建页面：素材包在仓库的 assets/ 里，用 git checkout -- assets 恢复，或重新 clone（docs/ASSETS.md）。\n  只是想加入朋友开的服务器？不需要素材包，用浏览器打开对方给你的地址即可。');
  }
  say('⚠ 素材包不完整，使用已构建的页面（无法重新构建）。');
} else if (has('--rebuild') || !built || inputs.some((p) => newest(join(ROOT, p)) > built)) {
  say(built ? '页面有更新，重新构建……' : '构建页面……');
  if (node(['tools/build-page.mjs']).status !== 0) fail('页面构建失败（见上方输出）');
}


let lan = has('--lan') ? true : has('--local') ? false : null;
if (lan === null && TTY) {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  say('\n要让局域网（或 Tailscale、ZeroTier、Radmin VPN 这类虚拟局域网）里的朋友加入吗？');
  say('  会监听所有网卡。页面内嵌游戏素材，只在你信任的网络里开放，不要暴露到公网。');
  lan = /^y(es)?$|^是$/i.test((await rl.question('  [y/N] ')).trim());
  rl.close();
}
lan = !!lan;



const ports = Array.from({ length: N }, (_, i) => PORT + 11 + i);
const free = (port, host) => new Promise((res) => {
  const s = createServer().once('error', () => res(false));
  s.listen(port, host, () => s.close(() => res(true)));
});
for (const p of [PORT, ...ports]) {
  if (!(await free(p, lan && p === PORT ? '0.0.0.0' : '127.0.0.1'))) fail(`端口 ${p} 已被占用（可能已经开着一个服务器：试试打开 ${local}）。\n  换一组端口：加 --port ${PORT + 100}（对战实例随之用 ${PORT + 111} 起的端口）`);
}

if (has('--dry-run')) { say(`就绪：页面已构建，端口 ${PORT}、${ports.join('、')} 可用（--dry-run，未启动服务器）`); process.exit(0); }
const child = spawn(process.execPath, ['server/launch.mjs', '--instances', String(N), '--port', String(PORT), ...(TLS ? ['--tls'] : []), ...(lan ? ['--host', '0.0.0.0'] : [])], { cwd: ROOT, stdio: 'inherit' });
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => child.kill(sig));
child.on('exit', (code) => process.exit(code ?? 0));



const probe = (url) => new Promise((res) => {
  const u = new URL(url), mod = u.protocol === 'https:' ? https : http;
  const r = mod.request(u, { method: 'GET', timeout: 500, ...(u.protocol === 'https:' ? { rejectUnauthorized: false } : {}) },
    (m) => { m.resume(); res(m.statusCode < 500); });
  r.on('error', () => res(false)); r.on('timeout', () => { r.destroy(); res(false); }); r.end();
});
for (let i = 0; i < 100; i++) {
  if (await probe(local + 'healthz')) break;
  await new Promise((r) => setTimeout(r, 150));
}
const kind = (name, ip) => (/tailscale/i.test(name) || /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(ip) ? 'Tailscale' : /^(zt|zerotier)/i.test(name) || /zerotier/i.test(name) ? 'ZeroTier' : name);

const reachable = (a) => a.family === 'IPv4' && !a.internal && !/^169\.254\.|^198\.1[89]\./.test(a.address);
const addrs = lan ? Object.entries(networkInterfaces()).flatMap(([name, list]) => (list || []).filter(reachable).map((a) => [kind(name, a.address), a.address])) : [];
say('\n────────────────────────────────────────────────────────────');
say('争锋频道已启动');
say(`  本机打开：${local}`);
if (TLS) say('  首次打开会提示证书不受信任（自签证书，只给本机用）：点「高级」→「继续前往」即可');
if (lan) {
  if (addrs.length) for (const [name, ip] of addrs) say(`  朋友打开：${TLS ? 'https' : 'http'}://${ip}:${PORT}/   （${name}）`);
  else say('  没有找到可用的局域网地址：检查网络连接，或先连上 Tailscale / ZeroTier');
  say(`  防火墙需放行 TCP ${PORT}（对局连接也经过这个端口）`);
  if (WIN) say('  首次启动时 Windows 会询问是否允许 Node.js 访问网络：勾选「专用网络」');
  else say(`  Linux 上若启用了防火墙：sudo ufw allow ${PORT}/tcp（或 firewall-cmd --add-port=${PORT}/tcp）`);
} else say('  只有这台电脑能连接；要和朋友联机，重新运行并选 y（或加 --lan）');
say('  按 Ctrl+C 停止');
say('────────────────────────────────────────────────────────────\n');

if (!has('--no-open') && TTY) {
  const [cmd, args] = WIN ? ['cmd', ['/c', 'start', '', local]] : platform() === 'darwin' ? ['open', [local]] : ['xdg-open', [local]];
  if (WIN || platform() === 'darwin' || process.env.DISPLAY || process.env.WAYLAND_DISPLAY) {
    try { spawn(cmd, args, { stdio: 'ignore', detached: true }).on('error', () => {}).unref(); } catch (e) {  }
  }
}
