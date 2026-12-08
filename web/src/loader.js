




(() => {
  const $ = (id) => document.getElementById(id);
  const start = $('start'), status = $('startStatus'), go = $('go');
  const skel = document.querySelector('#start .sb-skel'), bars = skel ? [...skel.querySelectorAll('b')] : [];
  
  const fit = () => FRAME.fit();
  fit();
  FRAME.watch(fit);
  const idle = status.textContent;
  
  start.hidden = false;
  go.setAttribute('aria-busy', 'true'); status.setAttribute('aria-busy', 'true');
  if (skel) skel.classList.add('loading');
  const mb = (n) => (n / 1048576).toFixed(1);
  let shown = -1;
  const progress = (got) => {
    const p = Math.min(1, got / PACK_INFO.size), pct = Math.floor(p * 100);
    bars.forEach((b, i) => b.style.setProperty('--fill', Math.round(Math.max(0, Math.min(1, p * bars.length - i)) * 100) + '%'));
    if (pct === shown) return;
    shown = pct;
    status.textContent = `正在载入素材包 ${pct}%\n${mb(got)} / ${mb(PACK_INFO.size)} MB`;
  };
  
  
  async function load() {
    const res = await fetch(PACK_INFO.url);
    if (!res.ok) throw new Error(`服务器返回 ${res.status}`);
    const reader = res.body.getReader(), chunks = [];
    let got = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value); got += value.length; progress(got);
    }
    const all = new Uint8Array(got);
    let at = 0;
    for (const c of chunks) { all.set(c, at); at += c.length; }
    return JSON.parse(new TextDecoder().decode(all));
  }
  progress(0);
  load().then((pack) => {
    globalThis.DUEL = pack.ui; globalThis.FIGHTERS = pack.fighters; globalThis.AUDIO = pack.audio; globalThis.FXTEX = pack.fx; globalThis.TRAP_MESH = pack.traps || {};
    
    globalThis.MODEL_FILES = pack.models || {};
    
    globalThis.ENEMY_FX_URL = pack.efx || '';
    FRAME.unwatch(fit);
    if (skel) { skel.classList.remove('loading'); bars.forEach((b) => b.style.removeProperty('--fill')); }
    status.removeAttribute('aria-busy'); go.removeAttribute('aria-busy');
    status.textContent = idle;
    duelMain();
  }, (e) => {
    status.removeAttribute('aria-busy');
    status.textContent = `素材包载入失败：${e.message}\n请检查网络后刷新页面`;
  });
})();
