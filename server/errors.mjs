





import { appendFileSync, mkdirSync, writeFileSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const LOGS = process.env.DUEL_LOGS || fileURLToPath(new URL('../logs', import.meta.url));
const recent = [];

export function recordError(who, where, err) {
  const msg = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
  const stack = err instanceof Error && err.stack ? err.stack.split('\n').slice(1, 8).join('\n') : '';
  const at = new Date().toISOString();
  recent.push({ at, where, msg });
  if (recent.length > 20) recent.shift();
  console.error(`[${who}] ${where}: ${msg}${stack ? '\n' + stack : ''}`);
  try { mkdirSync(LOGS, { recursive: true }); appendFileSync(join(LOGS, 'server-errors.log'), `${at} [${who}] ${where}: ${msg}\n${stack ? stack + '\n' : ''}\n`); } catch (e) {  }
}
export const recentErrors = () => recent.slice();

export function installCrashLog(who) {
  process.on('uncaughtException', (err) => { recordError(who, 'uncaught exception (restarting)', err); process.exit(1); });
  process.on('unhandledRejection', (err) => recordError(who, 'unhandled rejection', err));
}


let reportSeq = 0;
export function saveReport(text, meta) {
  const dir = join(LOGS, 'reports');
  mkdirSync(dir, { recursive: true });
  if (!reportSeq) reportSeq = readdirSync(dir).filter((f) => f.endsWith('.md')).length;
  const id = ++reportSeq, stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const head = `<!-- report ${id} · ${new Date().toISOString()} · from ${meta.from} · name ${meta.name || '?'} -->\n\n`;
  writeFileSync(join(dir, `${stamp}-${String(id).padStart(4, '0')}.md`), head + text + '\n');
  return id;
}
export function reportCount() {
  try { return readdirSync(join(LOGS, 'reports')).filter((f) => f.endsWith('.md')).length; } catch (e) { return 0; }
}


export function recentReports(limit = 10) {
  let files;
  try { files = readdirSync(join(LOGS, 'reports')).filter((f) => f.endsWith('.md')).sort(); } catch (e) { return []; }
  const out = [];
  for (const f of files.slice(-Math.max(0, limit)).reverse()) {
    const stem = /^(\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d)-(\d+)\.md$/.exec(f);
    const row = { id: stem ? Number(stem[2]) : 0, at: stem ? stem[1].replace('T', ' ').replace(/-(\d\d)-(\d\d)$/, ':$1:$2') : f, name: '' };
    try {
      const head = readFileSync(join(LOGS, 'reports', f), 'utf8').slice(0, 400);
      const m = /<!-- report (\d+) · ([^·]+) · from ([^·]*) · name ([^>]*) -->/.exec(head);
      if (m) { row.id = Number(m[1]); row.at = m[2].trim(); row.name = m[4].trim(); }
    } catch (e) {  }
    out.push(row);
  }
  return out;
}
