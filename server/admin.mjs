










const MODE_NAMES = {
  multiOperationMatch: '礼物对决 · 匹配', multiStandMatch: '竞猜对决 · 匹配',
  multiOperationRoom: '礼物对决 · 房间', multiStandRoom: '竞猜对决 · 房间',
};
const modeName = (m) => MODE_NAMES[m] || String(m || '—');

const ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

export const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ESCAPES[c]);

function span(sec) {
  const s = Math.max(0, Math.floor(Number(sec) || 0));
  const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60);
  return `${d ? `${d} 天 ` : ''}${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}


function table(cols, rows, empty) {
  const head = cols.map(([name, cls]) => `<th${cls ? ` class="${cls}"` : ''}>${esc(name)}</th>`).join('');
  const body = rows.length
    ? rows.map((cells) => `<tr>${cells.map(([cell, cls]) => `<td${cls ? ` class="${cls}"` : ''}>${cell}</td>`).join('')}</tr>`).join('\n')
    : `<tr><td class="empty" colspan="${cols.length}">${esc(empty)}</td></tr>`;
  return `<table>\n<thead><tr>${head}</tr></thead>\n<tbody>\n${body}\n</tbody>\n</table>`;
}

const CSS = `
:root{color-scheme:dark}
*{box-sizing:border-box}
body{margin:0;padding:24px;background:#101010;color:#e6e6e6;font:14px/1.55 system-ui,-apple-system,"Segoe UI","Noto Sans SC",sans-serif}
h1{font-size:20px;margin:0 0 10px;color:#ffd24a}
h2{font-size:15px;margin:28px 0 8px;color:#ffd24a;border-bottom:1px solid #333;padding-bottom:4px}
.facts{list-style:none;margin:0;padding:0;display:flex;flex-wrap:wrap;gap:6px 20px}
.facts b{color:#8a8a8a;font-weight:500;margin-right:5px}
.ok{color:#9ee493}.bad{color:#ff8a80}.dim{color:#8a8a8a}
table{border-collapse:collapse;width:100%}
th,td{text-align:left;padding:4px 8px;border-bottom:1px solid #262626;vertical-align:top}
th{color:#9a9a9a;font-weight:500;font-size:12px;white-space:nowrap}
td.num,td.tokens,th.num,th.tokens{text-align:right;white-space:nowrap;width:1%}
td.num,td.tokens{font-variant-numeric:tabular-nums}
td.tokens{color:#ffd24a}
.empty{color:#777;font-style:italic}
.hint{color:#8a8a8a;font-size:12px;margin:6px 0 0}
.mono{font-family:ui-monospace,Consolas,"Courier New",monospace;font-size:12px}
pre{white-space:pre-wrap;word-break:break-word;margin:0;color:#e0b8a8}
form{display:flex;flex-wrap:wrap;gap:10px;align-items:flex-end;margin-top:10px}
label{display:flex;flex-direction:column;gap:4px;font-size:12px;color:#9a9a9a}
input,select{background:#1a1a1a;color:#eee;border:1px solid #3a3a3a;border-radius:6px;padding:6px 8px;font:inherit}
input:focus,select:focus{outline:1px solid #ffd24a}
input[type=number]{width:130px}
button{background:#ffd24a;color:#141400;border:0;border-radius:6px;padding:8px 16px;font:inherit;font-weight:600;cursor:pointer}
button:hover{background:#ffe27a}
#tokens-result{margin-top:10px;min-height:21px;font-variant-numeric:tabular-nums}
footer{margin-top:34px;color:#666;font-size:12px}
`.trim();



const FORM_JS = `
(function () {
  var form = document.getElementById('tokens');
  if (!form) return;
  var out = document.getElementById('tokens-result'), busy = false;
  function bearer() {
    var field = form.elements.token, typed = field && field.value ? field.value.trim() : '';
    if (typed) return typed;
    try { return new URLSearchParams(location.search).get('token') || ''; } catch (e) { return ''; }
  }
  function show(text, good) { out.textContent = text; out.className = good ? 'ok' : 'bad'; }
  form.addEventListener('submit', function (ev) {
    ev.preventDefault();
    if (busy) return;
    var uid = (form.elements.uid.value || '').trim(), raw = (form.elements.amount.value || '').trim();
    if (!uid) { show('缺少 uid', false); return; }
    if (raw === '') { show('缺少调整值', false); return; }
    var body = { reason: form.elements.reason.value || '' };
    if (form.elements.op.value === 'set') body.set = Number(raw); else body.delta = Number(raw);
    busy = true; show('提交中…', true);
    fetch('/internal/players/' + encodeURIComponent(uid) + '/tokens', {
      method: 'POST', credentials: 'omit',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + bearer() },
      body: JSON.stringify(body)
    }).then(function (r) {
      return r.text().then(function (t) {
        var j = null;
        try { j = t ? JSON.parse(t) : null; } catch (e) { j = null; }
        return { status: r.status, j: j };
      });
    }).then(function (x) {
      busy = false;
      if (x.j && x.j.data) show('✓ uid=' + x.j.data.userId + ' tokens=' + x.j.data.tokens + '，本次生效 ' + x.j.data.applied, true);
      else if (x.j && x.j.error) show('✗ ' + x.j.error.code + '（HTTP ' + x.status + '）', false);
      else show('✗ HTTP ' + x.status, false);
    }).catch(function (e) { busy = false; show('✗ 请求失败：' + e.message, false); });
  });
})();
`.trim();


function tokenForm(v) {
  if (!v.internal) return '<p class="hint">内部接口未启用（<span class="mono">DUEL_INTERNAL_TOKEN</span> 未配置），代币调整不可用。</p>';
  return `<form id="tokens" autocomplete="off">
  <label>uid<input name="uid" size="22" placeholder="BuildDreams 用户 id" required></label>
  <label>操作<select name="op"><option value="delta">增减</option><option value="set">设为</option></select></label>
  <label>数值<input name="amount" type="number" step="1" placeholder="100 / -100 / 5000"></label>
  <label>原因<input name="reason" size="20" maxlength="200" placeholder="可选，写进日志"></label>
  <label>内部令牌<input name="token" type="password" size="22" placeholder="留空则用本页 ?token="></label>
  <button type="submit">提交</button>
</form>
<div id="tokens-result"></div>
<p class="hint">表单直接 POST 到 <span class="mono">/internal/players/{uid}/tokens</span>，带 <span class="mono">Authorization: Bearer</span>。
只有本机可以调用；<span class="mono">DUEL_INTERNAL_TOKEN</span> 与打开本页的 <span class="mono">DUEL_ADMIN_TOKEN</span> 不同时，在上面填内部令牌。</p>`;
}


export function renderAdmin(v) {
  const up = v.instances.filter((i) => i.up).length;
  const facts = [
    ['版本', v.version ? `v${esc(v.version)}` : '（未知）'],
    ...(v.commit ? [['提交', `<span class="mono">${esc(String(v.commit).slice(0, 40))}</span>`]] : []),
    ['运行时长', esc(span(v.uptime))],
    ['TLS', v.tls ? '<span class="ok">HTTPS</span>' : 'HTTP'],
    ['登录闸门', v.auth ? '强制登录' : '<span class="dim">off（客户端自报身份）</span>'],
    ['实例', `${v.instances.length} 个（可用 ${up}）`],
    ['大厅会话', String(v.sessions)],
    ['进行中的比赛', String(v.playing)],
    ['房间', String(v.rooms.length)],
    ['玩家', String(v.players)],
    ['端口', `<span class="mono">${esc(v.port)}</span>`],
  ];

  const queues = v.queues.flatMap((q) => {
    const names = q.names.map((n) => esc(n));
    return [{
      mode: modeName(q.mode),
      n: String(q.names.length),
      who: names.length ? names.join('、') : '<span class="empty">没有人在排队</span>',
    }];
  });

  const rooms = v.rooms.map((r) => [
    [r.code ? `<span class="mono">${esc(r.code)}</span>` : '<span class="dim">—</span>'],
    [esc(modeName(r.mode))],
    [esc(r.host)],
    [r.members.length ? r.members.map((m) => esc(m)).join('、') : '<span class="empty">—</span>'],
    [r.npc ? '开（NPC 补位）' : '关'],
  ]);

  const errors = v.errors.slice().reverse().map((e) => [
    [`<span class="mono">${esc(e.at)}</span>`],
    [`<span class="mono">${esc(e.where)}</span>`],
    [`<pre>${esc(e.msg)}</pre>`],
  ]);

  const board = v.board.map((p) => [
    [String(p.rank), 'num'],
    [esc(p.name), ''],
    [`<span class="mono">${esc(p.userId)}</span>`, ''],
    [String(p.wins), 'num'],
    [String(p.total), 'num'],
    [String(p.gifts || 0), 'num'],
    [String(p.tokens), 'tokens'],
  ]);

  const reports = v.reportList.map((r) => [
    [`<span class="mono">#${esc(r.id)}</span>`],
    [`<span class="mono">${esc(r.at)}</span>`],
    [esc(r.name) || '<span class="dim">（未署名）</span>'],
  ]);

  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>争锋频道 · 管理页</title>
<style>${CSS}</style>
</head>
<body>
<header>
<h1>争锋频道 · 管理页</h1>
<ul class="facts">
${facts.map(([k, val]) => `<li><b>${esc(k)}</b>${val}</li>`).join('\n')}
</ul>
</header>
<main>
<section>
<h2>匹配队列</h2>
${table([['模式'], ['排队人数', 'num'], ['名字']], queues.map((q) => [[q.mode], [q.n, 'num'], [q.who]]), '没有匹配模式')}
</section>
<section>
<h2>房间</h2>
${table([['房间码'], ['模式'], ['房主'], ['成员'], ['NPC']], rooms, '没有开放的群组房间')}
<p class="hint">房间码只对来自本机的请求显示。</p>
</section>
<section>
<h2>最近错误</h2>
${table([['时间'], ['位置'], ['错误']], errors, '没有记录到服务端错误')}
</section>
<section>
<h2>玩家排行（前 20，按胜场）</h2>
${table([['#', 'num'], ['玩家'], ['uid'], ['胜场', 'num'], ['总场次', 'num'], ['礼物点数', 'num'], ['争锋大礼花', 'num']], board, '还没有玩家')}
</section>
<section>
<h2>错误报告</h2>
<p>共 <b>${esc(v.reports)}</b> 份，列最近 ${v.reportList.length} 份。</p>
${table([['编号'], ['时间'], ['发送者']], reports, '没有错误报告，或读不到 reports 目录')}
</section>
<section>
<h2>代币调整（争锋大礼花）</h2>
${tokenForm(v)}
</section>
</main>
<footer>此页不出现在任何索引里（<span class="mono">noindex</span>），也不缓存（<span class="mono">Cache-Control: no-store</span>）。所有接口见 docs/API.md。</footer>
<script>${FORM_JS}</script>
</body>
</html>`;
}
