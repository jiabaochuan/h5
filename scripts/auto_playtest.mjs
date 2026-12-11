import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const candidates = [
  path.resolve(__dirname, '../index.html'),
  path.resolve(__dirname, '../dark-crypt.html'),
  path.resolve(process.cwd(), 'index.html'),
  path.resolve(process.cwd(), 'dark-crypt.html')
];
const htmlPath = candidates.find(c => fs.existsSync(c));
if (!htmlPath) throw new Error('index.html / dark-crypt.html not found in any expected location');
const html = fs.readFileSync(htmlPath, 'utf8');
const scriptMatch = html.match(/<script[^>]*>([\s\S]*?)<\/script>/);
if (!scriptMatch) throw new Error('No <script> block found');
const jsCode = scriptMatch[1];

// Collect all element IDs from HTML
const idMatches = [...html.matchAll(/id="([^"]+)"/g)].map(m => m[1]);

// Lightweight Canvas 2D Context mock
function makeCtx() {
  const noop = () => {};
  const grad = { addColorStop: noop };
  return new Proxy({
    fillStyle: '#000', strokeStyle: '#000', lineWidth: 1, globalAlpha: 1,
    font: '10px monospace', textAlign: 'left', textBaseline: 'top',
    imageSmoothingEnabled: false, shadowColor: '', shadowBlur: 0, globalCompositeOperation: 'source-over',
    save: noop, restore: noop, translate: noop, scale: noop, rotate: noop, transform: noop, setTransform: noop,
    beginPath: noop, closePath: noop, moveTo: noop, lineTo: noop, arc: noop, ellipse: noop, rect: noop,
    quadraticCurveTo: noop, bezierCurveTo: noop,
    fill: noop, stroke: noop, fillRect: noop, strokeRect: noop, clearRect: noop, clip: noop,
    fillText: noop, strokeText: noop, drawImage: noop, setLineDash: noop,
    measureText: (t) => ({ width: String(t || '').length * 6 }),
    createLinearGradient: () => grad,
    createRadialGradient: () => grad,
    createPattern: () => ({}),
    getImageData: (x, y, w, h) => ({ data: new Uint8ClampedArray(w * h * 4), width: w, height: h }),
    putImageData: noop
  }, {
    get(target, prop) {
      if (prop in target) return target[prop];
      return noop;
    }
  });
}

// Lightweight DOM Element mock
function makeElement(id = '', tag = 'div', dataset = {}) {
  const classes = new Set();
  const listeners = new Map();
  const el = {
    id,
    tagName: tag.toUpperCase(),
    dataset: { ...dataset },
    style: {},
    width: 480,
    height: 270,
    innerHTML: '',
    textContent: '',
    value: '',
    disabled: false,
    children: [],
    classList: {
      add: (...cs) => cs.forEach(c => classes.add(c)),
      remove: (...cs) => cs.forEach(c => classes.delete(c)),
      toggle: (c, force) => {
        if (force === undefined) { if (classes.has(c)) classes.delete(c); else classes.add(c); }
        else if (force) classes.add(c); else classes.delete(c);
        return classes.has(c);
      },
      contains: (c) => classes.has(c),
      _set: classes
    },
    addEventListener: (ev, fn) => {
      if (!listeners.has(ev)) listeners.set(ev, []);
      listeners.get(ev).push(fn);
    },
    removeEventListener: () => {},
    dispatchEvent: (ev) => {
      const fns = listeners.get(ev.type) || [];
      fns.forEach(fn => fn(ev));
    },
    querySelector: () => makeElement(),
    querySelectorAll: () => [],
    closest: () => null,
    appendChild: (c) => { el.children.push(c); return c; },
    removeChild: () => {},
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 960, height: 540, right: 960, bottom: 540 }),
    getContext: () => makeCtx(),
    // 像素图标系统需要 canvas.toDataURL；mock 里返回固定串以便测试走真实分支
    toDataURL: () => 'data:image/png;base64,MOCK_ICON',
    focus: () => {},
    blur: () => {},
    setAttribute: () => {},
    getAttribute: () => null,
    setPointerCapture: () => {},
    releasePointerCapture: () => {}
  };
  return el;
}

const elMap = new Map();
for (const id of idMatches) {
  elMap.set(id, makeElement(id, id === 'game' || id === 'mm-radar' ? 'canvas' : 'div'));
}

// Track haptics & storage
const vibrateCalls = [];
const storageMap = new Map();
const localStorageMock = {
  getItem: (k) => storageMap.has(k) ? storageMap.get(k) : null,
  setItem: (k, v) => { storageMap.set(k, String(v)); },
  removeItem: (k) => { storageMap.delete(k); }
};

const winListeners = new Map();
const docListeners = new Map();
const bodyEl = makeElement('body', 'body');

const documentMock = {
  hidden: false,
  body: bodyEl,
  documentElement: makeElement('html', 'html'),
  getElementById: (id) => {
    if (!elMap.has(id)) elMap.set(id, makeElement(id));
    return elMap.get(id);
  },
  createElement: (tag) => makeElement('', tag),
  querySelector: (sel) => {
    if (sel.startsWith('#')) return documentMock.getElementById(sel.slice(1));
    return makeElement('', 'div');
  },
  querySelectorAll: () => [],
  addEventListener: (ev, fn) => {
    if (!docListeners.has(ev)) docListeners.set(ev, []);
    docListeners.get(ev).push(fn);
  },
  dispatchEvent: (ev) => (docListeners.get(ev.type) || []).forEach(fn => fn(ev))
};

const sandbox = {
  console, Math, Date, JSON, Set, Map, Array, Object, Number, String, Boolean, RegExp, Error, Promise,
  parseInt, parseFloat, isNaN, isFinite,
  Uint8ClampedArray, Float32Array, Int32Array,
  setTimeout: (fn) => { return 1; },
  clearTimeout: () => {},
  setInterval: () => 1,
  clearInterval: () => {},
  requestAnimationFrame: () => 1,
  cancelAnimationFrame: () => {},
  performance: { now: () => 1000 },
  innerWidth: 960,
  innerHeight: 540,
  devicePixelRatio: 2,
  localStorage: localStorageMock,
  navigator: {
    vibrate: (pat) => { vibrateCalls.push(pat); return true; },
    maxTouchPoints: 5
  },
  matchMedia: (q) => ({ matches: q.includes('coarse') }),
  AudioContext: class {
    constructor() { this.currentTime = 0; this.destination = {}; this.state = 'running'; }
    resume() {}
    createOscillator() { return { type: 'sine', frequency: { setValueAtTime() {}, exponentialRampToValueAtTime() {}, linearRampToValueAtTime() {} }, connect() {}, start() {}, stop() {} }; }
    createGain() { return { gain: { setValueAtTime() {}, exponentialRampToValueAtTime() {}, linearRampToValueAtTime() {} }, connect() {} }; }
    createBiquadFilter() { return { type: 'lowpass', frequency: { setValueAtTime() {}, exponentialRampToValueAtTime() {}, value: 800 }, Q: { value: 1 }, connect() {} }; }
    createBuffer(ch, len) { return { getChannelData: () => new Float32Array(len) }; }
    createBufferSource() { return { buffer: null, connect() {}, start() {}, stop() {} }; }
  },
  document: documentMock,
  addEventListener: (ev, fn) => {
    if (!winListeners.has(ev)) winListeners.set(ev, []);
    winListeners.get(ev).push(fn);
  },
  dispatchEvent: (ev) => (winListeners.get(ev.type) || []).forEach(fn => fn(ev))
};
sandbox.window = sandbox;
sandbox.self = sandbox;
sandbox.globalThis = sandbox;
sandbox.__DC_ENABLE_TEST_HOOKS__ = true;
sandbox.webkitAudioContext = sandbox.AudioContext;

const ctx = vm.createContext(sandbox);
vm.runInContext(jsCode, ctx, { filename: 'dark-crypt.html' });

// Boot game
if (typeof sandbox.window.onload !== 'function') throw new Error('window.onload missing');
// 阶段 1：阵型/地形改为每次进区随机洗牌，测试必须固定种子才能可重现
sandbox.window.__dcTest.reseedEncounterRng(20261209);
sandbox.window.onload();
const stTitlePaused = JSON.parse(sandbox.window.render_game_to_text());
if (stTitlePaused.paused !== true) throw new Error('FAIL [T0_title_screen_pause]: expected paused=true while title screen open');
sandbox.window.__dcTest.dismissTitleScreen('blade');

const results = [];
function assert(name, cond, detail = '') {
  results.push({ name, ok: !!cond, detail });
  if (!cond) throw new Error(`FAIL [${name}]: ${detail}`);
}

// =========================================================================
// TEST 1: Boot & develop-web-game render_game_to_text() schema + zero errors
// =========================================================================
sandbox.window.advanceTime(500);
const st1 = JSON.parse(sandbox.window.render_game_to_text());
assert('T1_boot_schema',
  st1.zone && st1.zone.id === 'z1' && st1.hero.lv === 1 && st1.mobs.length > 0 && st1.paused === false,
  `zone=${st1.zone?.id}, lv=${st1.hero?.lv}, mobs=${st1.mobs?.length}`
);

// =========================================================================
// TEST 2: Movement + Exponential Camera Follow + Stone Pillar Collision
// =========================================================================
const T = sandbox.window.__dcTest;
const hero = T.getHero();
const cam = T.getCam();
const camStartX = cam.x;
hero.x = 400; hero.y = 300;
sandbox.window.advanceTime(400);
// 镜头断言必须与地形无关（阶段 1 后出生点随机）：改为测量“是否向目标位收敛”
// 目标位含镜头前瞻偏移：静止时 hero.dir * 16
const lookX = Math.abs(hero.vx) > 8 ? Math.sign(hero.vx) * 28 : hero.dir * 16;
const camTargetX = Math.max(0, Math.min(960 - 480, hero.x + lookX - 240));
const distBefore = Math.abs(camStartX - camTargetX);
const distAfter = Math.abs(cam.x - camTargetX);
assert('T2_exp_camera_follow', distAfter < 6 && distBefore - distAfter > 40,
  `target=${Math.round(camTargetX)}, cam ${Math.round(camStartX)} -> ${Math.round(cam.x)}, dist ${Math.round(distBefore)} -> ${Math.round(distAfter)}`);

// Test pillar collision pushes hero out of stone pillar at (240, 184)
hero.x = 240; hero.y = 184;
T.resolvePillarCollision(hero, 10);
const distFromPillar = Math.hypot(hero.x - 240, hero.y - 184);
assert('T2_pillar_collision', distFromPillar >= 24.9 && T.hitsAnyPillar(240, 184, 4), `dist=${distFromPillar.toFixed(1)}`);

// =========================================================================
// TEST 3: Combat Combo + Haptics + Mob Kill + Loot Drop
// =========================================================================
const mobs = T.getMobs();
const target = mobs.find(m => !m.dead && !m.boss) || mobs.find(m => !m.dead);
sandbox.window.dispatchEvent({ type: 'pointerdown', pointerType: 'touch' });
const vibBefore = vibrateCalls.length;
for (let k = 0; k < 25 && !target.dead; k++) {
  hero.x = target.x - 24; hero.y = target.y; hero.dir = 1;
  T.triggerComboAttack();
  sandbox.window.advanceTime(120);
}
assert('T3_combat_kill_haptics', target.dead && vibrateCalls.length > vibBefore, `dead=${target.dead}, vibs=${vibrateCalls.length - vibBefore}`);

// =========================================================================
// TEST 4: 1-100 Hero Level Equipment Gating (Lv.54 equips Lv.54, blocks Lv.55) + 6-Piece Set Activation
// =========================================================================
const rpg = T.getRpg();
rpg.lv = 54;
const item54 = T.generateItem('epic', 'weapon', 54);
const item55 = T.generateItem('epic', 'weapon', 55);
assert('T4_reqLv_strict', item54.reqLv === 54 && item55.reqLv === 55 && rpg.lv >= item54.reqLv && rpg.lv < item55.reqLv, `54 vs 55`);

// Equip 6-piece Immortal Blademaster set
const slots = ['weapon', 'helm', 'armor', 'gloves', 'boots', 'amulet'];
for (const sl of slots) {
  rpg.equipped[sl] = T.generateItem('set', sl, 54, 'swordgod');
}
const statsSet = T.getHeroStats();
assert('T4_set_6piece_active', statsSet.setCounts.swordgod === 6 && statsSet.powers.has('set_sword6'), `count=${statsSet.setCounts.swordgod}`);

// =========================================================================
// TEST 5: Modal Auto-Pause Freezes Gameplay & Protects Hero HP
// =========================================================================
T.openArpgModal('equip');
const stPaused = JSON.parse(sandbox.window.render_game_to_text());
const hpBeforePause = hero.hp;
sandbox.window.advanceTime(2000);
assert('T5_modal_autopause', stPaused.paused === true && stPaused.modalOpen === true && hero.hp === hpBeforePause, `paused=${stPaused.paused}`);
T.closeArpgModal();

// =========================================================================
// TEST 6: Home Camp Beast Tide Siege -> Guaranteed Set Drop + Zone Hazards
// =========================================================================
T.buildFloorRooms('z3'); // Swamp -> poison hazards
T.enterRoom(0, false);
const stSwamp = JSON.parse(sandbox.window.render_game_to_text());
assert('T6_zone_hazards', stSwamp.hazards >= 2, `hazards=${stSwamp.hazards}`);

T.buildFloorRooms('camp');
T.enterRoom(0, false);
T.startBeastTide();
const stTide = JSON.parse(sandbox.window.render_game_to_text());
assert('T6_beast_tide_start', stTide.beastTide.active === true && stTide.beastTide.wave === 1, `wave=${stTide.beastTide.wave}`);

// =========================================================================
// TEST 7: Focus-Loss Cleanup + LocalStorage Save/Load Persistence Round-Trip
// =========================================================================
rpg.lv = 77;
rpg.gold = 9876;
rpg.unlockedZoneIdx = 6;
T.saveGameState();
assert('T7_save_written', !!localStorageMock.getItem('dark_crypt_arpg_v100'), 'saved JSON present');
rpg.lv = 1; rpg.gold = 0; rpg.unlockedZoneIdx = 0;
const loadedOk = T.loadGameState();
assert('T7_save_loaded', loadedOk && rpg.lv === 77 && rpg.gold === 9876 && rpg.unlockedZoneIdx === 6, `lv=${rpg.lv}, gold=${rpg.gold}, zone=${rpg.unlockedZoneIdx}`);

T.clearTransientInputsAndMotion();
const stFinal = JSON.parse(sandbox.window.render_game_to_text());
assert('T7_final_state_clean', stFinal.hero.lv === 77, `finalLv=${stFinal.hero.lv}`);


// =========================================================================
// TEST 8: Class-Exclusive 7-Skill Kits + Skill Rank Lv.1->Lv.10 Scaling
// =========================================================================
assert('T8_class_3_kits',
  T.CLASS_SKILL_KITS.blade.s1.name !== T.CLASS_SKILL_KITS.mage.s1.name &&
  T.CLASS_SKILL_KITS.mage.s1.name !== T.CLASS_SKILL_KITS.necro.s1.name &&
  T.CLASS_SKILL_KITS.blade.space.name !== T.CLASS_SKILL_KITS.necro.space.name,
  `blade=${T.CLASS_SKILL_KITS.blade.s1.name}, mage=${T.CLASS_SKILL_KITS.mage.s1.name}, necro=${T.CLASS_SKILL_KITS.necro.s1.name}`
);
rpg.skillLevels.s1 = 10;
assert('T8_skill_rank_10', Math.abs(T.getSkillMult('s1') - 1.99) < 0.01, `mult=${T.getSkillMult('s1')}`);

// =========================================================================
// TEST 9: 6-Form Pet System & Frostbear +15% DEF Passive
// =========================================================================
const petObj = T.getPet();
assert('T9_pet_6_forms', Object.keys(T.PET_FORM_META).length === 6, `forms=${Object.keys(T.PET_FORM_META).length}`);
petObj.form = 'wolf';
const defWolf = T.getHeroStats().def;
petObj.form = 'frostbear';
const defBear = T.getHeroStats().def;
assert('T9_frostbear_def_boost', defBear > defWolf * 1.12, `wolfDef=${defWolf} -> bearDef=${defBear}`);

// =========================================================================
// TEST 10: CDR 65% Hard Cap + Crit Overflow -> CDMG + Armor DEF Slot
// =========================================================================
rpg.passives.haste = 15; // 45%
rpg.passives.crit = 15;
rpg.equipped.armor = T.generateItem('epic', 'armor', 50);
const stCap = T.getHeroStats();
assert('T10_cdr_cap_65', stCap.cdr <= 65 && stCap.mit > 0 && stCap.mit < 80, `cdr=${stCap.cdr}%, mit=${stCap.mit}%`);
assert('T10_armor_has_def', rpg.equipped.armor.stats.def > 0, `armorDef=${rpg.equipped.armor.stats.def}`);


// =========================================================================
// TEST 11: s5 Black Hole Right-Half Map Fix (x > 700, no W-64 clamp!)
// =========================================================================
T.buildFloorRooms('z1'); T.enterRoom(0, false);
hero.x = 760; hero.y = 300; hero.dir = 1; hero.mp = 100; hero.cds.s5 = 0;
T.castSkill('s5');
const bhs = T.getBlackHoles();
const lastBh = bhs[bhs.length - 1];
assert('T11_blackhole_world_right', lastBh && lastBh.x > 700, `bh.x=${lastBh?.x}`);

// =========================================================================
// TEST 12: Starfall 6-Piece Meteor No-NaN + Real Speed & Damage
// =========================================================================
for (const sl of ['weapon','helm','armor','gloves','boots','amulet']) {
  rpg.equipped[sl] = T.generateItem('set', sl, 50, 'starfall');
}
hero.mp = 100; hero.cds.s1 = 0;
T.castSkill('s1');
sandbox.window.advanceTime(150);
const mts = T.getMeteors();
assert('T12_starfall_meteor_no_nan', mts.length > 0 && mts.every(m => Number.isFinite(m.x) && Number.isFinite(m.y) && m.speed > 0), `count=${mts.length}`);

// =========================================================================
// TEST 13: Aegis 4-Piece On-Hit Shockwave + 10% Heal
// =========================================================================
for (const sl of ['weapon','helm','armor','gloves']) {
  rpg.equipped[sl] = T.generateItem('set', sl, 50, 'aegis');
}
const mobA = T.getMobs().find(m => !m.dead);
if (mobA) { mobA.x = hero.x + 30; mobA.y = hero.y; }
const mobHpBefore = mobA ? mobA.hp : 0;
hero.invuln = 0; hero.dashTimer = 0; hero.hp = Math.round(hero.maxHp * 0.5);
T.hurtHero(20, hero.x + 30);
assert('T13_aegis_4pc_on_hit', !mobA || mobA.hp < mobHpBefore, `mobHp ${mobHpBefore} -> ${mobA?.hp}`);

// =========================================================================
// TEST 14: Strict 65% CDR Cap (even with ult_haste!) + 100% Crit (no 95% hole)
// =========================================================================
rpg.passives.haste = 15; rpg.passives.crit = 15;
rpg.equipped.amulet = T.generateItem('legendary', 'amulet', 50);
rpg.equipped.amulet.legend = { id: 'ult_haste', desc: 'cdr' };
rpg.mapBlessing = 'blood';
const stStrict = T.getHeroStats();
assert('T14_strict_cdr65_no95hole', stStrict.cdr === 65 && stStrict.crit <= 100, `cdr=${stStrict.cdr}, crit=${stStrict.crit}`);

// =========================================================================
// TEST 15: Reduced Motion Zero Flash + 60-Slot Stash + Zone Persistence
// =========================================================================
T.getFeelSettings().reducedMotion = true;
hero.mp = 100; hero.cds.space = 0;
T.castSkill('space');
sandbox.window.advanceTime(60);
rpg.stash.push(T.generateItem('epic', 'weapon', 60));
T.buildFloorRooms('z5'); T.enterRoom(2, false);
T.saveGameState();
const savedRaw = JSON.parse(localStorageMock.getItem('dark_crypt_arpg_v100'));
assert('T15_stash_and_loc_saved', savedRaw.rpg.stash.length >= 1 && savedRaw.loc.biome === 'z5' && savedRaw.loc.roomIdx === 2, `stash=${savedRaw.rpg.stash.length}, loc=${savedRaw.loc.biome}:${savedRaw.loc.roomIdx}`);


// =========================================================================
// TEST 16: Buy-to-Play Pillars (BGM + Shrine + 3 Barrels + Achievements +3% Bonus)
// =========================================================================
assert('T16_bgm_toggle', T.BGM.isEnabled() === true && T.BGM.toggle() === false && T.BGM.toggle() === true, 'BGM toggles cleanly');
const sh = T.getShrine();
const brs = T.getBarrels();
assert('T16_shrine_and_barrels', sh && !sh.used && brs.length === 3, `shrine=${sh?.name}, barrels=${brs.length}`);
const atkBeforeAch = T.getHeroStats().atk;
rpg.stats.kills = 120; rpg.stats.bossKills = 5; rpg.stats.maxCombo = 55; rpg.bestEndless = 4;
const achCnt = T.getUnlockedAchCount();
const atkAfterAch = T.getHeroStats().atk;
assert('T16_achievements_perm_bonus', achCnt >= 4 && atkAfterAch > atkBeforeAch, `ach=${achCnt}, atk ${atkBeforeAch}->${atkAfterAch}`);


// =========================================================================
// TEST 17: Non-Rectangular Topologies (Bridge / Crossroads / Island) Collision
// =========================================================================
const seenLayouts = new Set();
T.buildFloorRooms('z2');
for (let r = 0; r < 5; r++) {
  T.enterRoom(r, false);
  seenLayouts.add(T.getLayout());
  if (T.getLayout() === 'bridge') {
    hero.x = 480; hero.y = 120; // try walking into abyss chasm above bridge!
    T.resolveLayoutCollision(hero);
    assert('T17_bridge_chasm_block', hero.y >= 226, `clampedY=${hero.y}`);
  }
}
assert('T17_non_rect_layouts', seenLayouts.has('bridge') && seenLayouts.has('island') && seenLayouts.has('crossroads'), `layouts=${[...seenLayouts].join(',')}`);

// =========================================================================
// TEST 18: 11 Fragmented Dark Lore Chronicles Auto-Unlock
// =========================================================================
T.buildFloorRooms('z4'); T.enterRoom(0, false);
assert('T18_dark_lore_unlocks', Object.keys(T.LORE_LOGS).length === 11 && !!rpg.unlockedLore.z4, `loreCount=${Object.keys(T.LORE_LOGS).length}`);

// =========================================================================
// TEST 19: Boss Multi-Phase Homing-Split Projectile Mid-Flight Split
// =========================================================================
const eps = T.getEnemyProjectiles();
eps.length = 0;
eps.push({ x: 480, y: 306, vx: 60, vy: 0, dmg: 20, life: 1.75, splitAt: 1.7, col1: '#38bdf8', col2: '#fff' });
sandbox.window.advanceTime(120);
assert('T19_boss_split_projectile', eps.length >= 6, `splitOrbs=${eps.length}`);


// =========================================================================
// TEST 20 (P0-1): Zone-Specific Encounter Templates & Zone-Bound Elite Affixes
// =========================================================================
T.buildFloorRooms('z2'); T.enterRoom(0, false);
const z2Mobs = T.getMobs().filter(m => !m.boss);
const z2HasVamp = z2Mobs.some(m => m.affix && m.affix.id === 'vamp');
const z2SwampName = z2Mobs.some(m => /瘟疫|腐毒|瘴气|毒爪/.test(m.name));
T.buildFloorRooms('z3'); T.enterRoom(1, false);
const z3Mobs = T.getMobs().filter(m => !m.boss);
const z3HasThorns = z3Mobs.some(m => m.affix && m.affix.id === 'thorns');
const z3LavaName = z3Mobs.some(m => /熔岩|黑曜|灰烬|熔炉/.test(m.name));
T.buildFloorRooms('z4'); T.enterRoom(2, false);
const z4BoneName = T.getMobs().filter(m => !m.boss).some(m => /白骨|骸骨|骨龙|碎骨/.test(m.name));
T.buildFloorRooms('z5'); T.enterRoom(1, false);
const z5HasFrost = T.getMobs().filter(m => !m.boss).some(m => m.affix && m.affix.id === 'frost');
T.buildFloorRooms('z8'); T.enterRoom(0, false);
const z8DragonName = T.getMobs().filter(m => !m.boss).some(m => /龙裔|古龙|炽雷|屠龙/.test(m.name));
assert('T20_zone_encounters_and_affixes',
  z2HasVamp && z2SwampName && z3HasThorns && z3LavaName && z4BoneName && z5HasFrost && z8DragonName,
  `z2(swamp/vamp)=${z2SwampName}/${z2HasVamp}, z3(lava/thorns)=${z3LavaName}/${z3HasThorns}, z4(bone)=${z4BoneName}, z5(frost)=${z5HasFrost}, z8(dragon)=${z8DragonName}`
);

// =========================================================================
// TEST 21 (P0-3): Real Endless Abyssal Rift Exponential Scaling (1.18^floor)
// =========================================================================
rpg.difficulty = 'normal';
rpg.endlessFloor = 0; rpg.riftMod = false;
T.buildFloorRooms('z1'); T.enterRoom(4, false);
const baseBossHp = T.getMobs().find(m => m.boss)?.maxHp || 1;
rpg.endlessFloor = 5; rpg.riftMod = true;
T.enterRoom(4, true, { endless: true });
const endless5BossHp = T.getMobs().find(m => m.boss)?.maxHp || 1;
const ratio = endless5BossHp / baseBossHp;
assert('T21_real_endless_scaling', ratio > 2.1 && ratio < 2.6, `floor0=${baseBossHp} -> floor5=${endless5BossHp} (${ratio.toFixed(2)}x)`);
rpg.endlessFloor = 0; rpg.riftMod = false;

// =========================================================================
// TEST 22 (P1-4): Difficulty Stakes (Hell disables OSP + 25% Gold/Exp Penalty)
// =========================================================================
rpg.difficulty = 'hell';
rpg.gold = 1000; rpg.exp = 400;
hero.invuln = 0; hero.dashTimer = 0; hero.hp = 10; hero.maxHp = 200;
T.hurtHero(999, hero.x + 20);
assert('T22_hell_no_osp_and_death_stakes',
  hero.hp <= 0 && rpg.gold === 750 && rpg.exp === 300,
  `hp=${hero.hp}, gold=${rpg.gold}, exp=${rpg.exp}`
);
rpg.difficulty = 'normal';
T.resetGame(1);

// =========================================================================
// TEST 23 (P1-5): Class-Unique s1 & 4-Step Basic Combos for Mage & Necro
// =========================================================================
rpg.cls = 'mage'; hero.mp = 100; hero.cds.s1 = 0;
const projs = T.getProjectiles();
projs.length = 0;
T.castSkill('s1');
const mageHoming = projs.filter(p => p.kind === 'arcane').length;
rpg.cls = 'necro'; hero.mp = 100; hero.cds.s1 = 0;
projs.length = 0;
T.castSkill('s1');
const necroBoom = projs.filter(p => p.boomerang).length;
assert('T23_class_unique_s1', mageHoming >= 3 && necroBoom >= 1, `mageHoming=${mageHoming}, necroBoom=${necroBoom}`);
rpg.cls = 'blade';

// =========================================================================
// TEST 24 (P1-7): Slot-Specific Affixes Without Duplicate Rolls
// =========================================================================
let dupFound = false, wepHasOff = true;
for (let i = 0; i < 20; i++) {
  const w = T.generateItem('legendary', 'weapon', 50);
  const keys = Object.keys(w.stats);
  if (new Set(keys).size !== keys.length) dupFound = true;
  if (!w.stats.atk) wepHasOff = false;
  if (w.stats.def) wepHasOff = false; // weapon should not roll pure armor def
}
assert('T24_slot_affixes_no_dupes', !dupFound && wepHasOff, `dupFound=${dupFound}, wepOffOnly=${wepHasOff}`);

// =========================================================================
// TEST 25 (P1-6 + P2-8): Shard Crafting & Skill/Passive Respec Closed Loop
// =========================================================================
rpg.shards = 20;
rpg.skillLevels.s1 = 5; rpg.passives.might = 4;
const skBefore = rpg.activeSkillPts || 0;
const paBefore = rpg.skillPts;
// Trigger class modal & click #btn-respec
T.openArpgModal('class');
const btnRespec = sandbox.document.getElementById('btn-respec');
if (btnRespec && btnRespec.onclick) btnRespec.onclick();
assert('T25_respec_refunds_100pct',
  rpg.skillLevels.s1 === 1 && rpg.passives.might === 0 &&
  rpg.activeSkillPts >= skBefore + 4 && rpg.skillPts >= paBefore + 4 && rpg.shards === 15,
  `s1=${rpg.skillLevels.s1}, might=${rpg.passives.might}, shards=${rpg.shards}`
);
// Test Shard Forge in Inventory tab
const bagBefore = rpg.bag.length;
T.openArpgModal('inv');
const btnShard = sandbox.document.getElementById('ia-shard-craft');
if (btnShard && btnShard.onclick) btnShard.onclick();
assert('T25_shard_forge_loop',
  rpg.shards === 5 && rpg.bag.length === bagBefore + 1,
  `shards=${rpg.shards}, bag ${bagBefore}->${rpg.bag.length}`
);


// =========================================================================
// TEST 26: Endless Rift Scoped Strictly to Endless Rooms + Clean Exit Button
// =========================================================================
rpg.endlessFloor = 10; rpg.riftMod = false;
T.buildFloorRooms('z1'); T.enterRoom(4, false); // normal room, NOT endless!
const normalHpWithHighFloor = T.getMobs().find(m => m.boss)?.maxHp || 1;
T.enterRoom(4, false, { endless: true });
const endless10Hp = T.getMobs().find(m => m.boss)?.maxHp || 1;
T.openArpgModal('ach');
const btnExitEnd = sandbox.document.getElementById('btn-exit-endless');
if (btnExitEnd && btnExitEnd.onclick) btnExitEnd.onclick();
assert('T26_endless_scoped_and_exit',
  endless10Hp > normalHpWithHighFloor * 4.5 && rpg.endlessFloor === 0 && !T.getMapState().inEndless,
  `normal=${normalHpWithHighFloor}, endless10=${endless10Hp}, afterExitFloor=${rpg.endlessFloor}`
);

// =========================================================================
// TEST 27: Difficulty Real Loot Rewards (Hell +100% Gold & Bonus Boss Drop)
// =========================================================================
T.buildFloorRooms('z1'); T.enterRoom(0, false);
rpg.difficulty = 'normal'; T.getLoot().length = 0;
T.spawnLootDrop(300, 300, { isBoss: true });
const normGold = T.getLoot().find(l => l.kind === 'gold')?.val || 0;
const normItems = T.getLoot().filter(l => l.kind === 'item').length;
rpg.difficulty = 'hell'; T.getLoot().length = 0;
T.spawnLootDrop(300, 300, { isBoss: true });
const hellGold = T.getLoot().find(l => l.kind === 'gold')?.val || 0;
const hellItems = T.getLoot().filter(l => l.kind === 'item').length;
rpg.difficulty = 'normal';
assert('T27_difficulty_loot_rewards',
  hellGold >= normGold * 1.9 && hellItems === normItems + 1,
  `gold ${normGold}->${hellGold}, bossItems ${normItems}->${hellItems}`
);

// =========================================================================
// TEST 28: Modal Open Blocks E & H Hotkeys
// =========================================================================
T.buildFloorRooms('z2'); T.enterRoom(0, false);
T.openArpgModal('inv');
sandbox.window.dispatchEvent({ type: 'keydown', code: 'KeyH', preventDefault() {} });
const stayedInZ2 = T.getMapState().biome === 'z2';
T.closeArpgModal();
assert('T28_modal_blocks_E_H_keys', stayedInZ2, `biomeAfterKeyH=${T.getMapState().biome}`);

// =========================================================================
// TEST 29: Save Schema v2, calcMobExp Live & Non-Rect Crossroads Spawn Preserved
// =========================================================================
T.saveGameState();
const savedV2 = JSON.parse(localStorageMock.getItem('dark_crypt_arpg_v100'));
const exp50 = T.calcMobExp(50, 1.0);
let crossSpawnX = 0;
T.buildFloorRooms('z2');
for (let r = 0; r < 5; r++) {
  T.enterRoom(r, false);
  if (T.getLayout() === 'crossroads') crossSpawnX = hero.x;
}
assert('T29_save_v2_exp_and_spawn',
  savedV2.version >= 2 && exp50 > 800 && crossSpawnX === 410,
  `saveVer=${savedV2.version}, exp50=${exp50}, crossSpawnX=${crossSpawnX}`
);

// =========================================================================
// TEST 30: Paused State Blocks ALL Combat Keys (single keydown entry guard)
// NPC dialog / inventory / more-drawer / title screen must not leak J 1 4 Space F
// =========================================================================
{
  const $ = id => sandbox.document.getElementById(id);
  const press = code => sandbox.window.dispatchEvent({ type: 'keydown', code, preventDefault() {} });
  const snap = () => ({ mp: Math.round(hero.mp), cd1: hero.cds.s1, proj: T.getProjectiles().length, atk: +hero.attackTimer.toFixed(2) });
  const combat = ['KeyJ', 'Digit1', 'Digit4', 'Space', 'KeyF'];
  const cases = [
    ['npc',     () => $('npc-modal').classList.add('open'),    () => $('npc-modal').classList.remove('open')],
    ['inv',     () => T.openArpgModal('inv'),                  () => T.closeArpgModal()],
    ['drawer',  () => $('more-drawer').classList.add('open'),  () => $('more-drawer').classList.remove('open')],
    ['title',   () => $('title-screen').classList.remove('hidden'), () => $('title-screen').classList.add('hidden')]
  ];
  const leaked = [];
  for (const [name, open, close] of cases) {
    open();
    const before = snap();
    combat.forEach(press);
    const after = snap();
    if (before.mp !== after.mp || before.cd1 !== after.cd1 || before.proj !== after.proj || before.atk !== after.atk) leaked.push(name);
    close();
  }
  // Esc must still close a modal while paused, and keys must work when not paused
  T.openArpgModal('inv');
  press('Escape');
  const escClosed = !$('arpg-modal').classList.contains('open');
  sandbox.window.advanceTime(600);
  const mpBefore = Math.round(hero.mp);
  press('Digit1');
  const castsWhenLive = Math.round(hero.mp) < mpBefore;
  assert('T30_paused_blocks_all_combat_keys',
    leaked.length === 0 && escClosed && castsWhenLive,
    `leaked=[${leaked.join(',')}], escClosed=${escClosed}, castsWhenLive=${castsWhenLive}`
  );
}


// =========================================================================
// TEST 31: Telemetry Counters (phase 0.2) — save round-trip + lazy backfill
// =========================================================================
{
  T.buildFloorRooms('z3'); T.enterRoom(0, false);
  T.enterRoom(1, false);
  const tel = JSON.parse(sandbox.window.render_game_to_text()).telemetry;
  const savedTel = JSON.parse(localStorageMock.getItem('dark_crypt_arpg_v100')).rpg.stats.telemetry;

  // 旧存档（无 telemetry）必须能惰性补齐，不报错。
  // 注意：loadGameState 用 { ...rpg.stats, ...sr.stats } 合并，内存里的 telemetry 会被保留，
  // 所以这里直接删掉内存中的 telemetry，验证 ensureTelemetry() 的惰性重建。
  delete T.getRpg().stats.telemetry;
  const backfilled = JSON.parse(sandbox.window.render_game_to_text()).telemetry;

  assert('T31_telemetry_counters',
    tel.roomsEntered >= 2 && tel.roomsByZone.z3 >= 2 &&
    savedTel && savedTel.roomsEntered === tel.roomsEntered &&
    backfilled && backfilled.roomsEntered === 0 && backfilled.legendEquipped === 0 &&
    typeof backfilled.powerTriggers === 'object' && typeof backfilled.deathsByZone === 'object' &&
    typeof backfilled.roomsByZone === 'object',
    `rooms=${tel.roomsEntered}, z3=${tel.roomsByZone.z3}, saved=${savedTel?.roomsEntered}, backfillOk=${!!backfilled}`
  );
}

// =========================================================================
// TEST 32: Phase 1 — Encounter Plan (per-zone shuffle, no repeat, varies per visit)
// =========================================================================
{
  const nForm = T.getFormations().length;
  const nLay = T.getWildLayouts().length;
  T.reseedEncounterRng(777);
  T.buildFloorRooms('z5');
  const p1 = { f: [...T.getMapState().formationPlan], l: [...T.getMapState().layoutPlan] };
  T.buildFloorRooms('z5');
  const p2 = { f: [...T.getMapState().formationPlan], l: [...T.getMapState().layoutPlan] };

  const uniq = a => new Set(a).size;
  // 阵型 5 套 → 5 房全不同；地形 4 种 → 前 4 房全不同，第 5 房允许重复
  const formNoRepeat = uniq(p1.f) === 5 && uniq(p2.f) === 5;
  const layNoRepeat = uniq(p1.l.slice(0, nLay)) === nLay && uniq(p2.l.slice(0, nLay)) === nLay;
  const varies = p1.f.join() !== p2.f.join() || p1.l.join() !== p2.l.join();
  const inRange = p1.f.every(v => v >= 0 && v < nForm) && p1.l.every(v => v >= 0 && v < nLay);
  assert('T32_encounter_plan_shuffled',
    nForm === 5 && nLay === 4 && formNoRepeat && layNoRepeat && varies && inRange,
    `formations=${nForm}, layouts=${nLay}, formNoRepeat=${formNoRepeat}, layNoRepeat=${layNoRepeat}, varies=${varies}`
  );
}

// =========================================================================
// TEST 33: Phase 1 — Layout-Aware Placement (shrine/barrel/chest/pond never in void)
// 已摆好的物体再跑一次碰撞解算必须幂等（不移动），移动说明它原本在不可走区域。
// 每个房间独立收集，避免把上一房间的物体拿到当前地形下误判。
// =========================================================================
{
  T.reseedEncounterRng(4242);
  const layoutsSeen = new Set();
  let worst = 0, worstLabel = '', checked = 0;
  for (const zid of ['z2', 'z3', 'z5', 'z8']) {
    T.buildFloorRooms(zid);
    for (let r = 0; r < 5; r++) {
      T.enterRoom(r, false);
      const layout = T.getLayout();
      layoutsSeen.add(layout);
      const items = [];
      const sh = T.getShrine(); if (sh) items.push({ label: 'shrine', x: sh.x, y: sh.y });
      (T.getBarrels() || []).forEach((b, i) => items.push({ label: 'barrel' + i, x: b.x, y: b.y }));
      const ch = T.getChest(); if (ch) items.push({ label: 'chest', x: ch.x, y: ch.y });
      const fp = T.getFishPond(); if (fp) items.push({ label: 'pond', x: fp.x, y: fp.y });
      for (const it of items) {
        const probe = { x: it.x, y: it.y };
        T.resolveLayoutCollision(probe);
        const moved = Math.abs(probe.x - it.x) + Math.abs(probe.y - it.y);
        checked++;
        if (moved > worst) { worst = moved; worstLabel = `${zid}/r${r}/${it.label}@${layout}`; }
      }
    }
  }
  assert('T33_placement_layout_aware',
    checked >= 60 && worst < 0.5 && layoutsSeen.size === 4,
    `checked=${checked}, layoutsSeen=${[...layoutsSeen].join(',')}, worstMove=${worst.toFixed(2)} (${worstLabel})`
  );
}


// =========================================================================
// TEST 34: Pixel Icon System (phase A) — 6 slot icons as dataURL, no emoji in cells
// =========================================================================
{
  const rootStyle = sandbox.document.documentElement.style;
  const vars = rootStyle && rootStyle.__vars ? rootStyle.__vars : null;
  // mock 的 style 是普通对象，setProperty 记录到 __vars
  const set = (k, v) => { rootStyle.__vars = rootStyle.__vars || {}; rootStyle.__vars[k] = v; };
  if (typeof rootStyle.setProperty !== 'function') rootStyle.setProperty = set;

  T.dismissTitleScreen('blade');
  sandbox.window.advanceTime(200);
  const iconUrls = T.getSlotIconUrls();
  const keys = Object.keys(iconUrls);
  const allDataUrl = keys.length === 6 && keys.every(k => typeof iconUrls[k] === 'string' && iconUrls[k].startsWith('data:image/png'));

  // 渲染出的格子必须用 data-slot 的像素图标，而不是 emoji 文本
  rpg.bag.push(T.generateItem('epic', 'helm', 1));
  rpg.bag.push(T.generateItem('legendary', 'weapon', 1));
  T.openArpgModal('inv');
  const html = sandbox.document.getElementById('modal-body').innerHTML;
  const usesDataSlot = (html.match(/ic-ico" data-slot="/g) || []).length >= 8;
  const noEmojiIcon = !/ic-ico">[\u{1F300}-\u{1FAFF}]/u.test(html);
  T.closeArpgModal();

  assert('T34_pixel_icon_system',
    allDataUrl && usesDataSlot && noEmojiIcon,
    `icons=${keys.length}, allDataUrl=${allDataUrl}, dataSlotCells=${usesDataSlot}, noEmoji=${noEmojiIcon}`
  );
}

// =========================================================================
// TEST 35: UI-B — Paper Doll Figure + Hover Compare Tooltip + Active Powers
// =========================================================================
{
  const fig = T.getHeroFigureUrl();
  const figOk = typeof fig === 'string' && fig.startsWith('data:image/png');

  rpg.equipped.armor = T.generateItem('epic', 'armor', 1);
  const bagItem = T.generateItem('legendary', 'armor', 1);
  rpg.bag.push(bagItem);
  T.openArpgModal('inv');
  const html = sandbox.document.getElementById('modal-body').innerHTML;
  const hasFigure = html.includes('doll-figure') && html.includes('fig-spr');
  // 6 个槽位都在纸娃娃里（按 grid-area 定位，不靠 DOM 顺序）
  const dollSlots = ['weapon', 'gloves', 'amulet', 'helm', 'armor', 'boots']
    .filter(k => html.includes(`data-slot="${k}"`)).length;

  // 悬停浮层：应含物品名、与已装备同部位的属性差值
  const cell = sandbox.document.getElementById('modal-body').querySelector('.item-cell[data-sel]');
  T.showCellTip(cell, bagItem);
  const tipEl = T.getCellTip(); // mock 的 querySelector 每次返回新元素，必须走钩子
  const tipHtml = tipEl ? tipEl.innerHTML : '';
  const tipShowsName = tipHtml.includes(bagItem.name);
  const tipShowsDelta = tipHtml.includes('delta-up') || tipHtml.includes('delta-dn');
  const tipVisible = tipEl && tipEl.style.display === 'block';
  T.hideCellTip();
  const tipHidden = tipEl && tipEl.style.display === 'none';

  // 已激活特效区：穿了史诗胸甲但无传奇/套装，应显示占位文案
  const powersShown = html.includes('已激活特效');

  T.closeArpgModal();
  assert('T35_paper_doll_and_hover_tip',
    figOk && hasFigure && dollSlots === 6 && tipShowsName && tipShowsDelta && tipVisible && tipHidden && powersShown,
    `fig=${figOk}, dollSlots=${dollSlots}, tipName=${tipShowsName}, tipDelta=${tipShowsDelta}, tipShow=${!!tipVisible}, tipHide=${!!tipHidden}`
  );
}

console.log('ALL_PLAYTESTS_PASSED:', results.length);
for (const r of results) console.log(`  [PASS] ${r.name} (${r.detail})`);
