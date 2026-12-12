#!/usr/bin/env node
// Node 26: node scripts/test_sim_deep.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Engine } from '../src/sim/engine.ts';
import { getLevelById } from '../src/sim/levels.ts';
import {
  AMBER_TIME_SCALE, CELL, CellFlag, FIXED_DT, GRID_W, Mat, ROTATE_COOLDOWN,
  SHOCK_RADIUS, UNDO_DEPTH, WORLD_W,
} from '../src/sim/types.ts';

const index = (x, y) => y * GRID_W + x;
const entity = (s, kind) => s.entities.find(e => e.kind === kind);
const events = (queue, type) => queue.filter(e => e.type === type);
const types = queue => queue.map(e => e.type);

// Use the real level loader, with an empty workshop for isolated rule probes.
function workshop(overrides = {}) {
  return new Engine({
    ...getLevelById(7), warmupTicks: 0, fills: [], locks: [], panes: [],
    entities: [], demo: [], demoCommands: [], ...overrides,
  });
}

function until(engine, predicate, limit = 600) {
  for (let i = 0; i < limit; i++) {
    const s = engine.step();
    if (predicate(s)) return s;
  }
  assert.fail(`L${engine.state.levelId}: ${predicate} not reached by tick ${engine.state.tick}`);
}

function paired(s, ...expected) {
  for (const type of expected) {
    const visual = events(s.vfx, type);
    const sound = events(s.audio, type);
    assert.ok(visual.length, `Missing VFX: ${type}`);
    assert.ok(sound.length, `Missing audio: ${type}`);
    const frames = new Set(visual.map(e => e.frame));
    for (const a of sound) {
      assert.ok(frames.has(a.frame), `${type} audio without VFX at ${a.frame}`);
      assert.ok(a.gain > 0 && a.gain <= 1 && Number.isFinite(a.pitch) && a.x >= 0 && a.x <= WORLD_W);
    }
    // These three cues deliberately coalesce simultaneous or rapid contacts.
    if (!['splash', 'beamHit', 'quench'].includes(type)) {
      assert.deepEqual(sound.map(e => e.frame), visual.map(e => e.frame), `${type} frame mismatch`);
    }
  }
}

const demos = new Map();
function demo(id) {
  if (demos.has(id)) return demos.get(id);
  const level = getLevelById(id);
  const engine = new Engine(level, { autoDemo: true });
  const vfx = [], audio = [], hashes = [], phases = [], hits = [];
  let wonTick, reflected;
  for (let frame = 0; frame < level.demoTicks; frame++) {
    const s = engine.step();
    vfx.push(...s.vfx);
    audio.push(...s.audio);
    if (s.tick % 60 === 0) hashes.push(engine.getStateHash());
    if (s.status === 'won') wonTick ??= s.tick;
    if (s.boss && phases.at(-1) !== s.boss.phase) phases.push(s.boss.phase);
    for (const hit of events(s.vfx, 'bossHit')) {
      hits.push({ ...hit, beams: s.beams, blasts: s.explosions.map(e => e.kind) });
    }
    if (id === 5 && s.beams.some(b => b.kind === 'gold' && b.end === 'mirror')) reflected ??= s.beams;
  }
  const result = { engine, vfx, audio, hashes, phases, hits, wonTick, reflected };
  demos.set(id, result);
  return result;
}

const cues = {
  1: ['rotate', 'solder', 'quench', 'chaliceProgress', 'chaliceAwake', 'win'],
  2: ['sentinelCharge', 'sentinelFire', 'beamHit', 'lockHit', 'lockBreak', 'win'],
  3: ['solder', 'lensFocus', 'iceMelt', 'splash', 'win'],
  4: ['bombSpawn', 'amberEnter', 'explosionStart', 'explosionCapture', 'shatter', 'shock',
    'explosionRelease', 'safeBreak', 'win'],
  5: ['rotate', 'lockBreak', 'solder', 'lensFocus', 'iceMelt', 'chaliceAwake', 'win'],
  6: ['bossTelegraph', 'bossFire', 'bossHit', 'bossPhase', 'lensFocus', 'bombSpawn', 'amberEnter',
    'explosionStart', 'explosionCapture', 'explosionRelease', 'bossDeath', 'win'],
  7: ['quench', 'chaliceAwake', 'iceMelt', 'explosionRelease', 'sentinelDeath'],
};

for (let id = 1; id <= 7; id++) {
  const level = getLevelById(id);
  test(`L${id}: two full runs match at every second and at the final hash`, t => {
    const first = demo(id);
    const replay = new Engine(id, { seed: level.seed });
    replay.runDemoScript(replay.compileDemo(level.demo), { base: 'level' });
    for (const hash of first.hashes) {
      replay.stepFrame(60);
      assert.equal(replay.getStateHash(), hash, `Mismatch at tick ${replay.state.tick}`);
    }
    replay.stepFrame(level.demoTicks - replay.state.tick);
    assert.match(first.engine.getStateHash(), /^[0-9a-f]{8}$/);
    assert.equal(replay.getStateHash(), first.engine.getStateHash());
    assert.deepEqual(replay.getSummary(), first.engine.getSummary());
    assert.deepEqual(replay.getRecordedAudioEvents(), first.audio);
    t.diagnostic(`L${id} ${replay.getStateHash()} winFrame=${replay.state.winFrame}`);
  });

  test(`L${id}: ${id === 7 ? 'workshop remains playable' : 'one victory, 60-frame hold, three stars'}`, () => {
    const { engine, vfx, wonTick } = demo(id);
    const s = engine.state;
    assert.ok(engine.isDemoDone());
    assert.equal(s.held, null);
    assert.equal(s.cutsUsed, level.demo.filter(a => a.do === 'cut').length);
    assert.ok(!vfx.some(e => ['cutInvalid', 'placeInvalid', 'fail'].includes(e.type)));
    if (id === 7) {
      assert.equal(s.status, 'playing');
      assert.equal(s.winFrame, -1);
      assert.equal(events(vfx, 'win').length, 0);
      assert.equal(engine.stars, 0);
    } else {
      assert.equal(s.status, 'won');
      assert.deepEqual(events(vfx, 'win').map(e => e.frame), [s.winFrame]);
      assert.equal(wonTick, s.winFrame + 60);
      assert.equal(engine.stars, 3);
    }
  });

  test(`L${id}: VFX and audio agree on mechanic frames; recording preserves the queue`, () => {
    const run = demo(id);
    paired(run, 'levelStart', 'cutDone', ...cues[id]);
    assert.deepEqual(run.engine.getRecordedAudioEvents(), run.audio);
    const loops = events(run.audio, 'loops');
    assert.equal(loops.length, Math.ceil(level.demoTicks / 6));
    loops.forEach((mix, i) => {
      assert.equal(mix.frame, i * 6);
      for (const key of ['water', 'flame', 'beam', 'gold', 'amber', 'scratch']) {
        assert.ok(mix[key] >= 0 && mix[key] <= 1, `${key} at ${mix.frame}`);
      }
    });
  });
}

for (const [name, mat, locked] of [
  ['obsidian', Mat.Obsidian], ['lead cage', Mat.Clear, true], ['lava', Mat.Lava],
  ['flame', Mat.Flame], ['ice', Mat.Ice],
]) {
  test(`Cut: a single ${name} cell rejects the entire rectangle without spending a cut`, () => {
    const e = workshop({ fills: [{ mat, rect: [7, 6, 1, 1], locked }] });
    const hash = e.getStateHash();
    assert.equal(e.cut(5, 5, 3, 2), false);
    assert.equal(e.getStateHash(), hash);
    assert.equal(e.heldShard, null);
    assert.equal(e.undo(), false);
    paired(e.state, 'cutInvalid');
    assert.equal(e.cut(5, 5, 2, 2), true);
  });
}

test('Cut: frame, undersized and oversized selections are invalid; 8×8 is legal', () => {
  const e = workshop();
  for (const rect of [[0, 4, 2, 2], [3, 1, 2, 2], [4, 4, 1, 2], [4, 4, 2, 9]]) {
    assert.equal(e.cut(...rect), false);
  }
  assert.ok(e.cut(3, 3, 8, 8));
});

test('Cut: anchored and partially enclosed entities cannot be lifted', () => {
  const e = workshop({ entities: [
    { kind: 'safe', x: 112.5, y: 112.5, anchored: true },
    { kind: 'sentinel', x: 212.5, y: 212.5, dir: 2 },
  ] });
  assert.equal(e.cut(3, 3, 3, 3), false);
  assert.equal(e.cut(8, 8, 2, 2), false);
  assert.ok(e.cut(7, 7, 3, 3));
  assert.equal(entity(e.heldShard, 'sentinel').dir, 2);
});

test('Cut: budget exhaustion blocks a new lift until undo refunds it', () => {
  const e = workshop({ cutBudget: 1 });
  assert.ok(e.cut(3, 3, 2, 2) && e.weldHeldShard(5, 5));
  assert.equal(e.cut(7, 7, 2, 2), false);
  assert.ok(e.undo() && e.cut(7, 7, 2, 2));
});

test('Weld: a blocked destination preserves the held shard for a second attempt', () => {
  const e = new Engine(4);
  assert.ok(e.cut(7, 14, 2, 2));
  const hash = e.getStateHash();
  assert.equal(e.weldHeldShard(35, 10), false);
  assert.equal(e.getStateHash(), hash);
  paired(e.state, 'placeInvalid');
  assert.ok(e.weldHeldShard(10, 14));
  assert.equal(e.state.grid.mat[index(10, 14)], Mat.Amber);
});

test('Rotation: four turns restore a non-square prism, grain and local coordinates', () => {
  const e = new Engine(6);
  assert.ok(e.cut(3, 20, 3, 2));
  const original = structuredClone(e.heldShard);
  for (let i = 0; i < 4; i++) assert.ok(e.rotateHeldShard(1));
  for (const key of ['grid', 'rot', 'cw', 'ch', 'poly', 'snap']) assert.deepEqual(e.heldShard[key], original[key]);
});

test('Input: hit-stop buffers a turn, and cooldown defers the second turn exactly once', () => {
  const e = new Engine(2);
  e.runDemoScript([
    { frame: 0, type: 'cutBegin', x: 530, y: 480 }, { frame: 0, type: 'cutEnd', x: 595, y: 545 },
    { frame: 0, type: 'rotate', dir: 1 }, { frame: 0, type: 'rotate', dir: 1 },
  ]);
  e.stepFrame(16);
  const turns = events(e.getRecording(), 'rotate');
  assert.equal(turns.length, 2);
  assert.ok(turns[0].frame > 0);
  assert.equal(turns[1].frame - turns[0].frame, ROTATE_COOLDOWN);
  assert.equal(entity(e.heldShard, 'sentinel').dir, 0);
});

test('Input: drag scratch follows movement, cancel clears scratch without a cut', () => {
  const e = workshop();
  e.step([
    { frame: 0, type: 'cutBegin', x: 130, y: 130 },
    { frame: 0, type: 'cursor', x: 170, y: 170 },
  ]);
  assert.ok(e.state.cut.valid);
  assert.equal(events(e.state.audio, 'scratch')[0].gain, 1);
  assert.equal(events(e.state.audio, 'loops')[0].scratch, 1);
  e.step([{ frame: 1, type: 'cutCancel' }]);
  assert.equal(e.state.cut, null);
  assert.equal(e.state.cutsUsed, 0);
  assert.deepEqual(e.state.vfx, []);
  assert.deepEqual(e.state.audio, []);
  e.stepFrame(5);
  assert.equal(events(e.state.audio, 'loops')[0].scratch, 0);
});

for (const action of ['hold', 'weld', 'shatter']) {
  test(`Undo: ${action} restores full world hash, water, RNG and seams while tick stays monotonic`, () => {
    const e = new Engine(1);
    const before = structuredClone(e.state), hash = e.getStateHash();
    assert.ok(e.cut(5, 3, 4, 4) && e.heldShard.fluids.length);
    assert.ok(e.rotateHeldShard(-1));
    if (action === 'weld') assert.ok(e.weldHeldShard(20, 9));
    if (action === 'shatter') assert.ok(e.shatterHeldShard().length);
    e.stepFrame(45);
    assert.notEqual(e.getStateHash(), hash);
    assert.equal(e.undo(), true);
    assert.equal(e.getStateHash(), hash);
    paired(e.state, 'undo');
    const { tick, undosUsed, vfx, audio } = e.state;
    assert.deepEqual([tick, undosUsed], [45, 1]);
    assert.deepEqual(e.state, { ...before, tick, undosUsed, vfx, audio });
  });
}

test('Undo: bounded history discards only the oldest snapshot', () => {
  const e = workshop(), hashes = [];
  for (let i = 0; i <= UNDO_DEPTH; i++) {
    hashes.push(e.getStateHash());
    assert.ok(e.cut(4, 4, 2, 2) && e.weldHeldShard(4, 4));
  }
  for (let i = UNDO_DEPTH; i > 0; i--) {
    assert.ok(e.undo());
    assert.equal(e.getStateHash(), hashes[i]);
  }
  assert.equal(e.undo(), false);
});

function liveAmber() {
  const e = new Engine(4);
  until(e, s => entity(s, 'bomb')?.inAmber && entity(s, 'bomb').y > 400);
  return e;
}

test('Amber: the clock slows only for the submerged bomb', () => {
  const e = liveAmber();
  const bomb = entity(e.state, 'bomb'), clock = bomb.clock, step = e.state.simStep;
  e.stepFrame(10);
  assert.equal(e.state.simStep - step, 10);
  assert.ok(Math.abs(bomb.clock - clock - 10 * AMBER_TIME_SCALE) < 1e-8);
  assert.ok(events(e.getRecordedAudioEvents(), 'amberEnter').some(a => a.slow));
});

for (const action of ['shatter', 'weld']) {
  test(`Amber: cutting before detonation defuses the bomb even after ${action}`, () => {
    const e = liveAmber();
    assert.ok(e.cut(8, 15, 5, 4));
    assert.equal(entity(e.heldShard, 'bomb').defused, true);
    assert.equal(entity(e.state, 'bomb'), undefined);
    const vfx = [], audio = [];
    e.on('vfx', event => vfx.push(event));
    e.on('audio', event => audio.push(event));
    if (action === 'shatter') e.shatterHeldShard();
    else assert.ok(e.weldHeldShard(8, 15));
    e.stepFrame(300);
    paired({ vfx, audio }, 'dud');
    assert.equal(events(vfx, 'dud').length, 1);
    assert.ok(![...vfx, ...audio].some(a => a.type.startsWith('explosion')));
    assert.equal(entity(e.state, 'safe').hp, 3);
  });
}

function capture() {
  const e = new Engine(4);
  until(e, s => s.explosions.length === 1);
  assert.ok(e.state.explosions[0].age <= FIXED_DT);
  assert.ok(e.cut(8, 18, 5, 4));
  return e;
}

test('Amber: first-tick capture freezes the blast for longer than its normal lifetime', () => {
  const e = capture();
  const blast = structuredClone(e.heldShard.explosions[0]);
  assert.ok(blast.perfect && blast.captured && blast.kind === 'bomb');
  assert.equal(e.state.explosions.length, 0);
  paired(e.state, 'explosionCapture');
  e.stepFrame(120);
  assert.deepEqual(e.heldShard.explosions[0], blast);
});

test('Amber: shattering releases full damage at the outer edge of the wave', () => {
  const e = capture();
  const held = e.heldShard, blast = held.explosions[0];
  // The safe starts at x=950. Place the blast 139 px from its face, just inside 140 px.
  e.setCursor(811 - blast.x + held.cw * CELL / 2, 500 - blast.y + held.ch * CELL / 2);
  e.shatterHeldShard();
  paired(e.state, 'shatter', 'shock', 'explosionRelease');
  assert.equal(events(e.state.vfx, 'shock')[0].radius, SHOCK_RADIUS);
  const released = e.state.explosions[0];
  assert.deepEqual([released.kind, released.flat, released.maxDamage, released.maxRadius], ['released', true, 3, 140]);
  until(e, s => !entity(s, 'safe').alive, 60);
  paired(e.state, 'safeBreak', 'win');
});

test('Amber: welding a captured blast resumes its original age and falloff', () => {
  const e = capture(), age = e.heldShard.explosions[0].age;
  assert.ok(e.weldHeldShard(20, 15));
  const blast = e.state.explosions[0];
  assert.deepEqual([blast.captured, blast.flat, blast.age], [false, false, age]);
  until(e, () => blast.age > age, 20);
  assert.equal(events(e.getRecordedAudioEvents(), 'explosionRelease').length, 0);
});

function optics() {
  const e = workshop({
    fills: [
      { mat: Mat.Crystal, rect: [5, 5, 2, 3] }, { mat: Mat.Crystal, rect: [10, 5, 2, 3] },
      { mat: Mat.Ice, rect: [20, 10, 1, 1] },
    ],
    entities: [{ kind: 'oculus', x: CELL / 2, y: 10.5 * CELL }],
  });
  assert.ok(e.cut(5, 5, 2, 3) && e.weldHeldShard(12, 9));
  e.stepFrame(45);
  return e;
}

test('Optics: a single thick lens focuses sunlight without warming ice', () => {
  const e = optics();
  assert.deepEqual(e.state.beams.map(b => b.kind), ['sun', 'focus']);
  assert.equal(e.state.grid.hp[index(20, 10)], 30);
  assert.equal(events(e.getRecordedAudioEvents(), 'lensFocus').length, 0);
});

test('Optics: overlapping crystals make focused gold; ice melts on contact 30 into six drops', () => {
  const e = optics(), i = index(20, 10);
  assert.ok(e.cut(10, 5, 2, 3) && e.weldHeldShard(12, 9));
  assert.equal(e.state.grid.mat[index(12, 10)], Mat.CrystalDouble);
  assert.equal(e.kintsugiSeams.at(-1).kind, 'merge');
  until(e, s => s.beams.some(b => b.kind === 'gold'));
  const gold = e.state.beams.at(-1);
  assert.ok(gold.focused && gold.lens === 2 && gold.b.x === 20 * CELL);
  paired(e.state, 'lensFocus');
  const start = e.state.simStep;
  until(e, s => s.simStep === start + 28);
  assert.deepEqual([e.state.grid.mat[i], e.state.grid.hp[i]], [Mat.Ice, 1]);
  e.step();
  assert.deepEqual([e.state.grid.mat[i], e.state.grid.hp[i], e.state.fluids.length], [Mat.Clear, 0, 6]);
  paired(e.state, 'iceMelt');
  assert.equal(events(e.getRecordedAudioEvents(), 'lensFocus').length, 1);
});

test('L2: reversing the sentinel takes precisely three separate pulses to break the lock', () => {
  const { engine, vfx } = demo(2);
  assert.equal(entity(engine.state, 'sentinel').dir, 0);
  const hits = events(vfx, 'lockHit');
  assert.deepEqual(hits.map(e => e.hp), [2, 1, 0]);
  assert.ok(hits.every(h => events(vfx, 'sentinelFire').some(f => f.frame === h.frame)));
  assert.equal(events(vfx, 'lockBreak')[0].frame, hits[2].frame);
  assert.ok(events(vfx, 'chaliceProgress')[0].frame > hits[2].frame);
});

test('L2: a ruby hit outside the socket rings against armor without damaging the lock', () => {
  const e = new Engine(2);
  assert.ok(e.cut(21, 19, 3, 3) && e.rotateHeldShard(2) && e.weldHeldShard(21, 12));
  until(e, s => events(s.vfx, 'armorClink').length);
  paired(e.state, 'beamHit', 'armorClink');
  assert.equal(entity(e.state, 'lock').hp, 3);
  assert.equal(events(e.state.vfx, 'lockHit').length, 0);
});

function prism(mat) {
  const e = workshop({
    fills: [{ mat, rect: [15, 8, 1, 1] }],
    entities: [
      { kind: 'sentinel', x: 187.5, y: 212.5, dir: 2 },
      { kind: 'lock', x: 387.5, y: 387.5, hp: 3 },
    ],
  });
  assert.ok(e.cut(6, 7, 3, 3) && e.rotateHeldShard(2) && e.weldHeldShard(6, 7));
  return e;
}

test('Prism: 180° sentinel reversal and 45° reflection route ruby into a vertical lock', () => {
  const e = prism(Mat.MirrorBack);
  until(e, s => events(s.vfx, 'lockHit').length);
  const [incoming, outgoing] = e.state.beams;
  assert.equal(incoming.end, 'mirror');
  assert.equal(incoming.kind, 'ruby');
  assert.deepEqual(incoming.b, { x: 387.5, y: 212.5 });
  assert.deepEqual(outgoing.a, incoming.b);
  assert.deepEqual(outgoing.b, { x: 387.5, y: 375 });
  assert.equal(outgoing.hitId, entity(e.state, 'lock').id);
  until(e, s => !entity(s, 'lock').alive);
  paired(e.state, 'lockBreak');
});

test('Prism: the opposite diagonal reflects away and leaves the lock intact', () => {
  const e = prism(Mat.MirrorSlash);
  until(e, s => s.beams.length === 2);
  assert.ok(e.state.beams[1].b.y < e.state.beams[1].a.y);
  e.stepFrame(220);
  assert.equal(entity(e.state, 'lock').hp, 3);
});

test('L5: opening the shutter precedes downward gold reflection and the pool filling', () => {
  const { vfx, reflected } = demo(5);
  const ray = reflected.find(b => b.kind === 'gold' && b.end === 'mirror');
  assert.ok(reflected.some(b => b.kind === 'gold' && b.a.x === ray.b.x && b.b.y > ray.b.y));
  const frames = ['lockBreak', 'lensFocus', 'iceMelt', 'chaliceProgress'].map(k => events(vfx, k)[0].frame);
  assert.ok(frames.slice(1).every((frame, i) => frame > frames[i]));
});

test('L6: two prism reflections return each damaging ruby pulse to the shield', () => {
  const { hits, engine } = demo(6);
  const shield = hits.filter(h => h.part === 'shield');
  assert.deepEqual(shield.map(h => h.hp), [2, 1, 0]);
  for (const h of shield) {
    assert.deepEqual(h.beams.filter(b => b.kind === 'ruby').map(b => b.end), ['mirror', 'mirror', 'entity']);
    assert.equal(h.beams.at(-1).hitId, entity(engine.state, 'bossShield').id);
  }
});

test('L6: phase two unlocks both crystal sockets and activates the oculus', () => {
  const e = new Engine(6, { autoDemo: true });
  const sockets = [index(20, 11), index(26, 19)];
  assert.ok(sockets.every(i => e.state.grid.flags[i] & CellFlag.Locked));
  assert.equal(entity(e.state, 'oculus').active, false);
  until(e, s => s.boss.phase === 2);
  assert.ok(sockets.every(i => e.state.grid.mat[i] === Mat.Crystal && !(e.state.grid.flags[i] & CellFlag.Locked)));
  assert.equal(entity(e.state, 'oculus').active, true);
  assert.ok(!entity(e.state, 'bossShield').alive && entity(e.state, 'bossHeart').alive);
});

test('L6: six focused gold hits destroy the heart before the first mega spawn', () => {
  const { hits, engine, vfx } = demo(6);
  const heart = hits.filter(h => h.part === 'heart');
  assert.deepEqual(heart.map(h => h.hp), [5, 4, 3, 2, 1, 0]);
  assert.ok(heart.every(h => h.beams.some(b => b.focused && b.hitId === entity(engine.state, 'bossHeart').id)));
  assert.ok(events(vfx, 'bombSpawn')[0].frame > heart.at(-1).frame);
});

test('L6: only the released mega reaches the crown; phase and victory order is exact', () => {
  const { hits, engine, vfx, phases } = demo(6);
  assert.deepEqual(phases, [1, 2, 3]);
  assert.deepEqual(events(vfx, 'bossPhase').map(e => e.phase), [2, 3]);
  const milestones = vfx.filter(e => ['bossPhase', 'bossDeath', 'win', 'explosionCapture', 'explosionRelease'].includes(e.type)
    || (e.type === 'bossHit' && e.hp === 0));
  assert.deepEqual(milestones.map(e => e.part ?? e.phase ?? e.kind ?? e.type),
    ['shield', 2, 'heart', 3, 'explosionCapture', 'megaReleased', 'crown', 'bossDeath', 'win']);
  assert.deepEqual(hits.at(-1).blasts, ['megaReleased']);
  assert.equal(entity(engine.state, 'bossCrown').alive, false);
  assert.equal(engine.state.status, 'won');
});

test('L6: missing megas causes failure, then restores the phase-three checkpoint after 90 ticks', () => {
  const e = new Engine(6);
  e.runDemoScript(getLevelById(6).demoCommands.filter(c => c.frame < 1000));
  until(e, s => s.boss.phase === 3, 1200);
  const checkpoint = e.getStateHash();
  until(e, s => events(s.vfx, 'bossCrack').length, 1200);
  paired(e.state, 'bossCrack');
  assert.ok(e.state.boss.crack >= 0.12);
  until(e, s => s.status === 'failed', 10801);
  paired(e.state, 'fail');
  e.stepFrame(89);
  assert.equal(e.state.status, 'failed');
  e.step();
  paired(e.state, 'reset');
  assert.equal(e.state.status, 'playing');
  assert.equal(e.getStateHash(), checkpoint);
});

test('L7: the same water stream turns the wheel, extinguishes flames and solidifies lava', () => {
  const { engine, vfx } = demo(7);
  assert.ok(events(vfx, 'chaliceAwake').some(a => a.id === entity(engine.state, 'wheel').id));
  const quench = events(vfx, 'quench');
  assert.ok(quench.some(q => q.to === 'steam'));
  assert.ok(quench.some(q => q.to === 'basalt' && engine.state.grid.mat[index(q.cx, q.cy)] === Mat.Basalt));
});
