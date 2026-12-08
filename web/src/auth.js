





const AUTH = (() => {
  const SDK_URL = 'https://auth.builddreams.cn/sdk/bdauth-sdk.js';
  const WAIT = 15000;
  
  const PIC = /^https:\/\/[^\s"'()<>\\]+$/;
  const on = location.protocol === 'http:' || location.protocol === 'https:';
  let user = null, loading = null;

  
  function fail(code, message) { const e = new Error(message); e.code = code; return e; }
  
  function label(v) {
    if (typeof v !== 'string') return '';
    return [...v].filter((c) => c.charCodeAt(0) > 31 && c.charCodeAt(0) !== 127).join('').trim().slice(0, 40);
  }
  
  function picture(v) {
    if (typeof v !== 'string') return '';
    const u = v.replace(/["'\s()<>\\]+/g, '');
    return u.length <= 512 && PIC.test(u) ? u : '';
  }
  
  function account(u) {
    return u && (u.id || u.name) ? { id: u.id == null ? '' : String(u.id), name: label(u.name), avatar: picture(u.avatar) } : null;
  }

  
  async function api(path, { method = 'GET', body, wait = WAIT } = {}) {
    const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), wait);
    let res;
    try {
      res = await fetch(path, { method, credentials: 'same-origin', signal: ctl.signal,
        ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }) });
    } catch (e) {
      throw fail('network', e && e.name === 'AbortError' ? '连接服务器超时，请稍后重试' : '连接不上服务器，请检查网络后重试');
    } finally { clearTimeout(timer); }
    const text = await res.text().catch(() => '');
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch (e) {  }
    return { ok: res.ok, status: res.status, data };
  }
  
  
  const SAY = {
    bad_gateway: '登录服务暂时不可用，请稍后再试',
    not_configured: '登录服务还没有配置好，请联系管理员',
    rate_limited: '操作太频繁了，请过一会儿再试',
    origin_not_allowed: '当前域名没有获得登录授权，请联系管理员',
    state_mismatch: '登录校验失败，请重新登录',
    unauthenticated: '登录状态已失效，请重新登录',
    invalid_request: '登录请求无效，请重试',
    method_not_allowed: '登录请求无效，请重试',
    internal_error: '登录服务出错了，请稍后再试',
  };
  function refusal(r, fallback) {
    const e = r && r.data && r.data.error;
    const code = (e && e.code) || 'http_' + (r ? r.status : 0);
    return fail(code, SAY[code] || fallback);
  }

  
  
  async function refresh(wait = WAIT) {
    if (!on) return null;
    try {
      const r = await api('/api/auth/session', { wait });
      if (r.ok) user = r.data && r.data.authenticated === true ? account(r.data.user) : null;
    } catch (e) {  }
    return user;
  }

  
  
  function sdk() {
    if (loading) return loading;
    loading = new Promise((res, rej) => {
      if (globalThis.BDAuth) { res(globalThis.BDAuth); return; }
      const el = document.createElement('script');
      el.src = SDK_URL; el.async = true;
      el.onload = () => (globalThis.BDAuth ? res(globalThis.BDAuth) : rej(fail('sdk', '登录组件没有就绪，请刷新页面后重试')));
      el.onerror = () => rej(fail('sdk', '登录组件加载失败，请检查网络后刷新页面'));
      document.head.appendChild(el);
    });
    loading.catch(() => {  });
    return loading;
  }

  
  function nonce() {
    if (globalThis.crypto && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
    const a = new Uint8Array(16);
    if (globalThis.crypto && crypto.getRandomValues) crypto.getRandomValues(a);
    else for (let i = 0; i < a.length; i++) a[i] = Math.floor(Math.random() * 256);
    return [...a].map((b) => b.toString(16).padStart(2, '0')).join('');
  }

  
  
  async function login() {
    if (!on) return null;                     
    const BDAuth = await sdk(), state = nonce();
    const s = await api('/api/auth/bdauth/session', { method: 'POST', body: { state } });
    if (!s.ok || !s.data || typeof s.data.session_token !== 'string') throw refusal(s, '服务器没有给出登录会话，请稍后重试');
    let grant;
    try {
      grant = await BDAuth.login({ sessionToken: s.data.session_token, appId: s.data.app_id });
    } catch (e) {
      const code = String((e && (e.code || e.error)) || 'login_failed');
      throw fail(code, code === 'user_cancelled' ? '已取消登录' : (e && e.message) || '登录没有完成，请重试');
    }
    const code = grant && (grant.code || grant.authCode);
    if (!code) throw fail('no_code', '登录没有返回授权码，请重试');
    const r = await api('/api/auth/bdauth/callback', { method: 'POST', body: { code, state } });
    if (!r.ok) throw refusal(r, '登录失败，请稍后重试');
    user = account(r.data && r.data.user);
    if (!user) throw fail('no_account', '登录没有返回账号信息，请稍后重试');
    return user;
  }

  
  async function logout() {
    const s = globalThis.BDAuth;
    if (s && typeof s.logout === 'function') { try { await s.logout(); } catch (e) {  } }
    if (on) { try { await api('/api/auth/logout', { method: 'POST' }); } catch (e) {  } }
    user = null;
  }

  
  async function leaderboard({ limit = 20, offset = 0, sort = 'wins' } = {}) {
    if (!on) throw fail('offline', '单机版没有服务器，排行榜需要从服务器打开');
    const q = new URLSearchParams({ limit: String(limit), offset: String(offset), sort });
    const r = await api('/api/leaderboard?' + q);
    if (!r.ok) throw refusal(r, '排行榜加载失败，请稍后重试');
    const data = r.data && Array.isArray(r.data.data) ? r.data.data : [];
    return { data, meta: (r.data && r.data.meta) || { total: data.length, limit, offset, sort } };
  }

  
  const ready = refresh();

  return {
    on,
    get user() { return user; },
    get name() { return user ? user.name : ''; },
    get avatar() { return user ? user.avatar : ''; },
    ready,
    login, logout, leaderboard, refresh,
  };
})();
