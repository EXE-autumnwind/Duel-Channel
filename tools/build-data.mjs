































import { readFileSync, writeFileSync, existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { REPOS, getFile, getJson } from './lib/fetch.mjs';
import { parseSkel, resolveRoles, normaliseAtlas, pngSize } from './lib/spine-meta.mjs';
import { MODEL_SCALE_BY_PREFAB, MODEL_STRETCH_Y_BY_PREFAB, MIRRORED_PREFABS } from './lib/model-scales.mjs';
import { pngToWebp } from './lib/webp.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
const LOCAL = arg('--gamedata');
const ACTS = ['act1enemyduel', 'act2enemyduel', 'act3enemyduel'];
const gd = async (path) => (LOCAL && existsSync(join(LOCAL, ...path.split('/'))) ? JSON.parse(readFileSync(join(LOCAL, ...path.split('/')), 'utf8')) : getJson(REPOS.gamedata, `zh_CN/gamedata/${path}`));
const val = (o) => (o && o.m_defined ? o.m_value : null);
const json = (...p) => JSON.parse(readFileSync(join(...p), 'utf8'));
const write = (p, o, pretty = true) => { mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, (pretty ? JSON.stringify(o, null, 1) : JSON.stringify(o)) + (pretty ? '\n' : '')); };

console.log('game data …');
const [activity, handbook, meta, enemyDb, rangeTable, charTable, skillTable] = await Promise.all([gd('excel/activity_table.json'), gd('excel/enemy_handbook_table.json'),
  gd('excel/display_meta_table.json'), gd('levels/enemydata/enemy_database.json'), gd('excel/range_table.json'), gd('excel/character_table.json'), gd('excel/skill_table.json')]);
const dbAll = Object.fromEntries(enemyDb.enemies.map((x) => [x.Key, x.Value]));


function enemyAt(key, lv) {
  const vs = dbAll[key], base = vs[0].enemyData, o = lv ? (vs.find((v) => v.level === lv) || vs[0]).enemyData : base;
  if (o === base) return base;
  const pick = (a, b) => (b && b.m_defined ? b : a);
  const out = { ...base, attributes: Object.fromEntries(Object.keys(base.attributes).map((k) => [k, pick(base.attributes[k], o.attributes[k])])) };
  for (const k of Object.keys(base)) if (o[k] && typeof o[k] === 'object' && 'm_defined' in o[k]) out[k] = pick(base[k], o[k]);
  for (const k of ['talentBlackboard', 'skills', 'spData']) if (o[k]) out[k] = o[k];
  return out;
}
const HB = handbook.enemyData, emo = meta.emoticonData;
const zone = json(ROOT, 'data', 'sources', 'env_025_act1enemyduel.json');



const POOLS = { poolNormal: 'normal', poolSmallEnemy: 'small', poolBoss: 'boss', poolMusic: 'music', poolNoSurpriseEnemy: 'nosurprise', poolGiantBoss: 'giant', poolAntiGiantBoss: 'antigiant' };
const bbOf = (r) => Object.fromEntries((r ? r.blackboard : []).map((b) => [b.key, b.valueStr ?? b.value]));




function stageTraps(lv) {
  const tok = new Map((lv.predefines && lv.predefines.tokenInsts || []).map((t) => [t.alias, t]));
  const groups = new Map(), packs = new Map();
  let n = 0;
  for (const w of lv.waves) for (const fr of w.fragments) for (const a of fr.actions) {
    if (a.actionType !== 'ACTIVATE_PREDEFINED') continue;
    const g = a.randomSpawnGroupKey || (a.randomSpawnGroupPackKey ? null : `always${n}`), pk = a.randomSpawnGroupPackKey || `none${n++}`;
    if (g && !packs.has(pk)) { const p = { w: g.startsWith('always') ? 1 : a.weight, traps: [] }; packs.set(pk, p); if (!groups.has(g)) groups.set(g, []); groups.get(g).push(p); }
    const t = a.key && tok.get(a.key), p = packs.get(pk);
    if (t && p) p.traps.push([t.inst.characterKey, t.position.col, t.position.row, t.direction]);
  }
  return [...groups.values()].filter((ps) => ps.some((p) => p.traps.length));
}
const events = [], allEnemies = new Map(), levelOf = {}, stages = {}, trapKeys = new Set();
for (const id of ACTS) {
  const cfg = activity.activity.ENEMY_DUEL[id], act = activity.basicInfo[id];
  
  
  const stageIds = cfg.modeData.multiOperationMatch.stageIds;
  const levels = await Promise.all(stageIds.map((s) => gd(`levels/activities/${id}/level_${s}.json`)));
  const level = levels[0];
  stages[id] = stageIds.map((s, i) => ({ id: s, groups: stageTraps(levels[i]) }));
  for (const st of stages[id]) for (const g of st.groups) for (const p of g) for (const t of p.traps) trapKeys.add(t[0]);
  const runes = level.runes || [], rune = (key) => runes.find((r) => r.key === key);
  const mul = bbOf(rune('enemy_attribute_mul')), envr = bbOf(rune('env_system_new'));
  
  
  const lv = {};
  for (const l of levels) for (const r of l.enemyDbRefs || []) if (r.useDb) lv[r.id] = Math.max(lv[r.id] || 0, r.level || 0);
  Object.assign(levelOf, lv);
  const verify = runes.filter((r) => r.key === 'env_gbuff_new_with_verify').map(bbOf);
  const listOf = (b) => String(b.enemy || '').split('|').filter(Boolean);
  const env = {
    atkMul: mul.atk, hpMul: mul.max_hp, moveMultiplier: level.options.moveMultiplier,
    ringHpRatio: envr.hp_ratio, ringAtk: envr.atk, ringAspd: envr.attack_speed, ringMove: envr.move_speed,
    zoneFirst: zone.firstSafeZoneInterval, zoneEvery: zone.interval, zoneCentre: zone.position, zones: zone.zones,
    statusResist: verify.filter((b) => b.key === 'enemy_status_resistance').flatMap(listOf),
    
    
    surprise: verify.filter((b) => b.key === 'enemyduel_surprise_attacker_born').flatMap(listOf),
    surpriseRule: envr.enemy_duel_surprise_attacker_interval ? {
      interval: envr.enemy_duel_surprise_attacker_interval, delay: envr.enemy_duel_surprise_attacker_spawn_delay,
      baseProb: envr.enemy_duel_surprise_attacker_base_prob, hurtProb: envr.enemy_duel_surprise_attacker_prob_add_when_hurt,
      lossProb: envr.enemy_duel_surprise_attacker_prob_add_battle_loss_ratio, valueProb: envr.enemy_duel_surprise_attacker_prob_add_battle_value_ratio,
      teamRatio: envr.enemy_duel_team_count_ratio, lossRatio: envr.enemy_duel_battle_loss_ratio, valueRatio: envr.enemy_duel_battle_value_ratio,
    } : null,
    surpriseBorn: verify.filter((b) => b.key === 'enemyduel_surprise_attacker_born').map((b) => ({ moveSpeed: b.move_speed, attackSpeed: b.attack_speed, duration: b.duration }))[0] || null,
    globalBuffs: runes.filter((r) => r.key === 'env_gbuff_new').map((r) => bbOf(r).key),
    envKey: envr.key,
  };
  const pools = {};
  for (const [eid, p] of Object.entries(cfg.poolData)) pools[eid] = Object.fromEntries(Object.entries(POOLS).map(([k, s]) => [s, p[k] || 0]).filter(([, w]) => w > 0));
  for (const [eid, e] of Object.entries(cfg.enemyData)) if (dbAll[eid]) allEnemies.set(eid, e);
  events.push({ id, act, cfg, env, pools, roster: Object.keys(cfg.enemyData).filter((e) => dbAll[e]) });
  console.log(`  ${id} ${act.name}: ${Object.keys(cfg.enemyData).length} enemies, ${Object.keys(cfg.roundData).length} rounds`);
}

const latest = events[events.length - 1], L = latest.cfg;
const city = /青草城|蜜果城|绿藤城/g;
const rounds = {};
for (const ev of events) for (const r of Object.values(ev.cfg.roundData)) { const key = `${r.roundId}@${ev.id}`; rounds[key] = { ...r, roundId: key, act: ev.id }; }
const pools = {};
for (const ev of events) for (const [eid, w] of Object.entries(ev.pools)) {
  const o = (pools[eid] ||= {});
  for (const [k, v] of Object.entries(w)) o[k] = Math.max(o[k] || 0, v);
}


const npcNo = (id) => id.replace(/^act\d+enemyduel_/, '');
const npcSelector = {};
for (const ev of events) for (const [nid, t] of Object.entries(ev.cfg.npcSelectorData)) {
  const id = `${latest.id}_${npcNo(nid)}`, scores = Object.fromEntries((npcSelector[id] ? npcSelector[id].data : []).map((d) => [d.enemyId, d.score]));
  for (const d of t.data) scores[d.enemyId] = d.score;
  npcSelector[id] = { npcId: id, data: Object.entries(scores).map(([enemyId, score]) => ({ enemyId, score })) };
}
const env = { ...events.reduce((o, e) => ({ ...o, ...Object.fromEntries(Object.entries(e.env).filter(([, v]) => v != null)) }), {}), statusResist: [...new Set(events.flatMap((e) => e.env.statusResist))], surprise: [...new Set(events.flatMap((e) => e.env.surprise))],
  globalBuffs: [...new Set(events.flatMap((e) => e.env.globalBuffs))] };
const consts = Object.fromEntries(Object.entries(L.constData).map(([k, v]) => [k, typeof v === 'string' ? v.replace(city, '') : v]));

const richText = (t, bb) => String(t || '').replace(/\{([^}:]+)(?::[^}]*)?\}/g, (m, k) => (k in bb ? String(bb[k]) : m)).replace(/<[@$][^>]*>|<\/>/g, '').replace(/\\n/g, '\n');
function trapOf(key) {
  const c = charTable[key], a = c.phases[0].attributesKeyFrames[0].data, s = c.skills && c.skills[0] && skillTable[c.skills[0].skillId], l = s && s.levels[0];
  const bb = l ? Object.fromEntries(l.blackboard.map((b) => [b.key, b.valueStr ?? b.value])) : {};
  return { name: c.name, hp: a.maxHp, atk: a.atk, range: c.phases[0].rangeId,
    skill: l ? { id: c.skills[0].skillId, name: l.name, desc: richText(l.description, bb), bb, range: l.rangeId, sp: { type: l.spData.spType, init: l.spData.initSp, cost: l.spData.spCost } } : null };
}
const duelcfg = {
  act: { id: 'enemyduel', name: '争锋频道', events: events.map((e) => ({ id: e.id, name: e.act.name, start: e.act.startTime, end: e.act.endTime })) },
  modes: L.modeData, rounds, npcs: L.npcData, npcSelector,
  extraScore: L.extraScoreData, basicScores: L.basicScores, announce: L.announceData.map((x) => x.announceText),
  comments: L.commentData, tips: L.tipsData.map((t) => t.txt), consts, env,
  roster: [...allEnemies.keys()], pools,
  
  
  
  ranges: Object.fromEntries(['x-1', 'x-2', 'x-4', 'x-5'].map((id) => [id, rangeTable[id].grids.map((g) => [g.col, g.row])])),
  
  
  emoticons: L.enabledEmoticonThemeIdList.filter((t) => emo.emoticonThemeDataDict[t]).map((t) => ({ id: t,
    pics: emo.emoticonThemeDataDict[t].map((e) => emo.emojiDataDict[e]).filter((e) => e && e.type === 'ENEMYDUEL_BATTLE').sort((a, b) => a.sortId - b.sortId).map((e) => e.picId) }))
    .filter((t) => t.pics.length),
  stages, traps: Object.fromEntries([...trapKeys].sort().map((k) => [k, trapOf(k)])),
};
write(join(ROOT, 'data', 'duelcfg.json'), duelcfg);
console.log(`  merged: ${duelcfg.roster.length} enemies (${Object.values(pools).filter((w) => Object.keys(w).length).length} drawn), ${Object.keys(rounds).length} rounds, ${duelcfg.emoticons.length} emoji themes, ${Object.keys(duelcfg.traps).length} field traps`);


console.log('models …');
const index = (await getJson(REPOS.models, 'models_data.json')).data;
const enemyDir = 'models_enemies';

const origs = [...new Set([...allEnemies.values()].map((e) => e.originalEnemyId))];

const atlasPages = (text) => text.replace(/\r\n?/g, '\n').split(/\n\s*\n/).map((b) => b.trim().split('\n')[0].trim()).filter((n) => n.endsWith('.png'));

async function modelFiles(orig) {
  const key = orig.replace(/^enemy_/, ''), entry = index[key];
  const al = entry && entry.assetList, base = `${enemyDir}/${key}/`;
  if (al && al['.skel'] && al['.atlas'] && al['.png']) {
    const pageNames = one(al['.png']);
    const [skel, atlasBuf, ...pngs] = await Promise.all([getFile(REPOS.models, base + one(al['.skel'])[0]), getFile(REPOS.models, base + one(al['.atlas'])[0]),
      ...pageNames.map((f) => getFile(REPOS.models, base + f))]);
    return { skel, atlasBuf, pageNames, pngs };
  }
  const dir = `enemy_spine/${orig}/`, atlasBuf = await getFile(REPOS.prts, `${dir}${orig}.atlas`, { optional: true });
  if (!atlasBuf) return null;
  const pageNames = atlasPages(atlasBuf.toString('utf8'));
  const [skel, ...pngs] = await Promise.all([getFile(REPOS.prts, `${dir}${orig}.skel`), ...pageNames.map((f) => getFile(REPOS.prts, dir + f))]);
  return { skel, atlasBuf, pageNames, pngs };
}
const looks = {}, modelDir = join(ROOT, 'assets', 'models');
mkdirSync(modelDir, { recursive: true });
const b64 = (buf) => buf.toString('base64');
const one = (v) => (Array.isArray(v) ? v : v ? [v] : []);
let done = 0;
const missing = [];
await Promise.all(origs.map(async (orig) => {
  const files = await modelFiles(orig);
  if (!files) { missing.push(orig); return; }
  const { skel, atlasBuf, pageNames, pngs } = files;
  const sizes = Object.fromEntries(pageNames.map((n, i) => [n, pngSize(pngs[i])]));
  const atlas = normaliseAtlas(atlasBuf.toString('utf8'), (page) => sizes[page] || null);
  const info = parseSkel(skel);
  const anims = resolveRoles(info.animations, { durations: info.durations, skillIndices: [0], numberedSkills: true });
  
  let icon = null;
  for (const id of [orig, orig.replace(/_\d+$/, '')]) { icon = await getFile(REPOS.icons, `enemy/${id}.png`, { optional: true }); if (icon) break; }
  write(join(modelDir, `${orig}.json`), { icon: icon ? b64(await pngToWebp(icon)) : null, spine: { skel: b64(skel), atlas, pages: Object.fromEntries(pageNames.map((n, i) => [n, b64(pngs[i])])), pma: true, anims } }, false);
  
  const a = anims.attack, dur = a && a.via !== 'idle' ? info.durations[a.loop] : null, hit = a && info.hits[a.loop] ? info.hits[a.loop][0] : null;
  looks[orig] = { attackAnim: dur > 0 ? { clip: a.loop, dur, hit: hit != null ? Math.min(dur, hit) : dur / 2 } : null };
  if (++done % 20 === 0) console.log(`  ${done}/${origs.length}`);
}));
if (missing.length) console.log(`  no model upstream (${missing.length}): ${missing.join(' ')}`);

for (const f of readdirSync(modelDir)) if (f.endsWith('.json') && !origs.includes(f.slice(0, -5))) rmSync(join(modelDir, f));


const DMG = { PHYSIC: 'phys', MAGIC: 'arts', HEAL: 'heal', NO_DAMAGE: 'none', TRUE: 'true' };

const EXTRA = json(ROOT, 'data', 'sources', 'prts-extra-cost.json').extraCost;


const GROUPS = { enemy_15072_dqlbgg: ['enemy_15070_dqhlgy', 'enemy_15071_dqyrzf'], enemy_15073_dqkght: ['enemy_15074_dqdght'], enemy_15075_dqzklz: ['enemy_15076_dqzmst'] };


const DEATH_SPAWN = { enemy_15083_dqymot: { key: 'enemy_15022_dqhvys', cnt: 1, delay: 0.8 }, enemy_15088_dqterm: { key: 'enemy_15086_dqcbld', cnt: 1, delay: 1 } };
const deathSpawnOf = (eid, T) => DEATH_SPAWN[eid] || (typeof T['deathrattle.enemy_key'] === 'string'
  ? { key: T['deathrattle.enemy_key'], cnt: T['deathrattle.cnt'] || 1, delay: T['deathrattle.delay'] || 0, spread: T['deathrattle.offset_bound'] || 0 } : null);
const abilitiesOf = (orig) => ((HB[orig] && HB[orig].abilityList) || []).map((a) => ({ text: a.text.replace(/<\$?[^>]*>/g, ''), title: a.textFormat === 'TITLE' }));
const roster = [];
for (const [eid, e] of allEnemies) {
  const d = enemyAt(eid, levelOf[eid] || 0), orig = e.originalEnemyId, hb = HB[orig] || HB[eid], model = orig;
  if (!looks[model]) continue;
  const at = d.attributes, v = (k, dflt) => (at[k] && at[k].m_defined ? at[k].m_value : dflt);
  const hp = v('maxHp', 1000), atk = v('atk', 100), bat = v('baseAttackTime', 2), aspd = v('attackSpeed', 100);
  const dmgs = ((hb && hb.damageType) || []).map((x) => DMG[x] || 'phys');
  const talents = Object.fromEntries((d.talentBlackboard || []).map((t) => [t.key, t.valueStr ?? t.value]));
  roster.push({
    key: eid, orig, model, tag: e.tagType, name: val(d.name), desc: val(d.description), rank: val(d.levelType) || 'NORMAL', levelType: val(d.levelType) || 'NORMAL',
    way: val(d.applyWay) || 'MELEE', fly: val(d.motion) === 'FLY', dmg: dmgs.includes('arts') && !dmgs.includes('phys') ? 'arts' : dmgs[0] === 'arts' ? 'arts' : 'phys',
    hp, atk, def: v('def', 0), res: v('magicResistance', 0), bat, aspd, ms: v('moveSpeed', 1), range: val(d.rangeRadius) || 0.8,
    mass: v('massLevel', 0), regen: v('hpRecoveryPerSec', 0), score: val(d.numOfExtraDrops), scoreAdd: EXTRA[eid] ?? 0, level: levelOf[eid] || 0,
    tags: val(d.enemyTags) || [], group: GROUPS[eid] || null, deathSpawn: deathSpawnOf(eid, talents),
    talents,
    skills: (d.skills || []).map((s) => s.prefabKey),
    skillData: Object.fromEntries((d.skills || []).map((s) => [s.prefabKey, { sp: s.spCost, cd: s.cooldown, init: s.initCooldown, bb: Object.fromEntries((s.blackboard || []).map((b) => [b.key, b.valueStr ?? b.value])) }])),
    spData: d.spData ? { type: d.spData.spType, max: d.spData.maxSp, init: d.spData.initSp, inc: d.spData.increment } : null,
    immune: { stun: !!v('stunImmune', false), frozen: !!v('frozenImmune', false), silence: !!v('silenceImmune', false) },
    origName: hb ? hb.name : null, abilities: abilitiesOf(orig),
    scale: MODEL_SCALE_BY_PREFAB.get(model) ?? 1, scaleY: MODEL_STRETCH_Y_BY_PREFAB.get(model) ?? 1, mirrorX: MIRRORED_PREFABS.has(model), attackAnim: looks[model].attackAnim,
    power: Math.round(Math.sqrt(hp * 0.5 * (1 + v('def', 0) / 600) * (1 + v('magicResistance', 0) / 200) * atk * 1.5 / (bat * 100 / aspd))),
  });
}
roster.sort((x, y) => x.score - y.score || (x.key < y.key ? -1 : 1));
write(join(ROOT, 'data', 'fighters.json'), roster);
console.log(`data/duelcfg.json, data/fighters.json: ${roster.length} fighters; assets/models: ${Object.keys(looks).length} models`);
