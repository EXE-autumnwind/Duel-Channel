








import { deepHash, hashValue } from './core.js';


export const FIELDS = Object.freeze(['dead', 'x', 'y', 'hp', 'cd', 'stun', 'sp', 'barrier', 'invT', 'hold', 'charge', 'atkMul', 'rebornT', 'cold', 'root', 'disarm',
  'noAtk', 'bAtk', 'bAspd', 'bDef', 'bMs', 'dodge', 'stacks', 'target']);
const DEEP_SKIP = Object.freeze(['f', 'view', 'def']);
const num = (v) => (typeof v === 'number' ? v : v ? 1 : 0);


export function duelCorpus(SIM, golden) {
  const out = [];
  golden.forEach((g, i) => out.push({ id: `golden-${String(i + 1).padStart(2, '0')}`, family: 'golden', fast: true, roundId: g.roundId, seed: g.seed, traps: g.traps || [] }));
  for (const [mode, family] of [['multiOperationMatch', 'gift'], ['multiStandMatch', 'stand']]) {
    SIM.roundTable(mode).flat().forEach((rd, i) => {
      for (let k = 0; k < 3; k++) out.push({ id: `${family}-${rd.roundId}-${k}`, family, fast: false, roundId: rd.roundId, seed: (i * 7919 + k * 104729 + 31) | 0, traps: null });
    });
  }
  let n = 0;
  for (const [act, stages] of Object.entries(SIM.STAGES)) for (const st of stages) for (const g of st.groups) for (const p of g) {
    if (!p.traps.length) continue;
    const rounds = SIM.roundTable('multiOperationMatch').flat().filter((r) => r.act === act);
    for (let k = 0; k < 2; k++) { const rd = rounds[(n + k * 5) % rounds.length]; out.push({ id: `traps-${n + 1}-${k}`, family: 'traps', fast: false, roundId: rd.roundId, seed: (n * 40503 + k * 977 + 7) | 0, traps: p.traps }); }
    n++;
  }
  return out;
}


export function duelAdapter(SIM, corpus) {
  const byId = new Map(corpus.map((c) => [c.id, c]));
  return {
    maxTicks: 100000,
    start(sc) {
      const c = byId.get(sc.id), rd = SIM.DCFG.rounds[c.roundId];
      
      const lrng = SIM.mulberry32(c.seed ^ 0x5bd1e995), L = SIM.makeLineups(rd, lrng);
      const traps = c.traps === null ? SIM.makeTraps(rd, lrng) : c.traps;
      return SIM.makeWorld(L, c.seed, false, traps);
    },
    step(W) { if (W.done) return false; SIM.simStep(W); return true; },
    state(W) {
      const v = [W.t, W.n, W.zone, W.units.length, W.shots.length];
      for (const u of W.units) {
        for (const k of FIELDS) v.push(k === 'target' ? (u.target ? W.units.indexOf(u.target) : -1) : num(u[k]));
      }
      for (const t of W.traps) v.push(num(t.hp), num(t.dead));
      return v;
    },
    labels(W) {
      const out = ['t', 'step', 'zone', 'units', 'shots'];
      W.units.forEach((u, i) => { for (const k of FIELDS) out.push(`${u.side ? 'right' : 'left'} ${u.f.key}#${i}.${k}`); });
      W.traps.forEach((t, i) => out.push(`trap ${t.key}#${i}.hp`, `trap ${t.key}#${i}.dead`));
      return out;
    },
    deep(W) { return deepHash([...W.units, ...W.traps], { skip: DEEP_SKIP }); },
    result(W) { return `${W.result}|${W.n}|${hashValue([W.result, W.n, W.units.map((u) => [u.f.key, u.side, u.hp, u.x, u.y, u.dead])])}`; },
  };
}
