import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { Vec3 } from 'cannon-es';
import { fireBolt, advanceBolts, stickBolt, uprightHit } from '../src/bolts.mjs';
import { makeBoltFlight, makeBoltPins } from '../src/bolt-view.mjs';
import { makeCombat } from '../src/combat.mjs';
import { makePracticePartners } from '../src/practice.mjs';
import { RingBout } from '../src/ring-bout.mjs';
import { STEP, STRIKES } from '../src/ring-physics.mjs';
import { Match } from '../server/match.mjs';
import { ATTACKS, BOLT_STACK_LIMIT, MAX_HP, WEAPON_KINDS } from '../src/match-rules.mjs';
import { CAMPAIGN } from '../src/campaign.mjs';
import { RING_DECK, RING_X, RING_Z, GROUND, floorAt, seededRandom } from '../src/world.mjs';

const idle = { x: 0, z: 0, commands: [] };
function quietRing() {
  const bout = new RingBout(seededRandom(9));
  bout.brain.think = () => idle;
  while (bout.phase === 'ready') bout.tick(idle);
  return bout;
}
function place(fighter, x, z) {
  const dx = x - fighter.player.x, dz = z - fighter.player.z;
  for (const body of Object.values(fighter.parts)) {
    body.position.x += dx; body.position.z += dz; body.previousPosition.copy(body.position);
    body.velocity.setZero(); body.angularVelocity.setZero(); body.aabbNeedsUpdate = true;
  }
  fighter.readPose();
}

test('the same shot near the edge is survivable on first hit and causes a ring-out with three embedded bolts', () => {
  function trial(prior) {
    const bout = quietRing(), x = RING_DECK.x0 + 1.25;
    place(bout.you, x + 4, RING_Z); place(bout.bot, x, RING_Z);
    bout.you.inventory.take('crossbow');
    for (let i = 0; i < prior; i++) stickBolt(bout.bot.bolts, -i, { part: 'trunk', x: 0, y: 0, z: 0.3, dx: 0, dy: 0, dz: -1 });
    bout.tick({ ...idle, facing: -Math.PI / 2, commands: ['attack'] });
    let peak = 0, inFlight = false;
    for (let i = 0; i < 195; i++) {
      bout.tick(idle); peak = Math.max(peak, -bout.bot.core.velocity.x); inFlight ||= bout.bolts.length === 1;
    }
    assert.ok(inFlight);
    assert.equal(bout.hits.filter(h => h.kind === 'bolt').length, 1);
    assert.deepEqual(bout.you.inventory.slots, ['crossbow']);
    assert.equal(bout.bot.bolts.length, prior + 1);
    assert.equal(bout.you.bolts.length, 0);
    const pin = bout.bot.bolts.at(-1), body = bout.bot.parts[pin.part];
    assert.ok(body && body.pointToWorldFrame(new Vec3(pin.x, pin.y, pin.z)).distanceTo(body.position) < 0.5);
    const winner = bout.winner;
    bout.reset();
    assert.equal(bout.bot.bolts.length + bout.you.bolts.length + bout.bolts.length, 0);
    return { winner, peak };
  }
  const first = trial(0), fourth = trial(3);
  assert.equal(first.winner, null); assert.equal(fourth.winner, 'you');
  assert.ok(Math.abs(fourth.peak / first.peak - 1.75) < 0.02);
});

test('the shovel scoops with its own melee strike and the crossbow itself can be tossed, landed and recovered', () => {
  const bout = quietRing();
  place(bout.you, RING_X, RING_Z); place(bout.bot, RING_X, RING_Z + 1.18);
  bout.you.inventory.take('shovel');
  bout.tick({ ...idle, facing: 0, commands: ['attack'] });
  let lift = 0;
  for (let i = 0; i < 95; i++) { bout.tick(idle); lift = Math.max(lift, bout.bot.core.velocity.y); }
  assert.ok(lift > 2.5); assert.equal(bout.hits.filter(h => h.kind === 'shovel').length, 1);
  assert.equal(bout.you.weapon, 'shovel');
  const other = quietRing();
  other.you.inventory.take('crossbow');
  other.tick({ ...idle, x: -1, commands: ['discard'] });
  assert.equal(other.you.weapon, 'fist'); assert.equal(other.bolts.length, 0);
  const [drop] = other.projectiles;
  assert.equal(drop.kind, 'crossbow');
  for (let i = 0; i < 180; i++) other.tick(idle);
  assert.ok(drop.landed);
  place(other.you, drop.body.position.x, drop.body.position.z);
  other.tick({ ...idle, commands: ['pickup'] });
  assert.equal(other.you.weapon, 'crossbow'); assert.equal(other.projectiles.length, 0);
});

test('the first obstacle intercepts a swept bolt, including in a step that would cross an entire fighter', () => {
  const wall = { x0: -1, x1: 1, z0: 1.8, z1: 2.05, base: 0, y: 2, slopeX: 0, slopeZ: 0 };
  function shootAt(z, surfaces) {
    const feet = { x: 0, y: 0, z }, shot = fireBolt(1, 1, { x: 0, y: 0, z: 0 }, 0, [feet], 1, seededRandom(18));
    const bolts = [shot], points = [];
    advanceBolts(bolts, 0.45, surfaces, (start, end) => {
      const fraction = uprightHit(start, end, feet);
      return Number.isFinite(fraction) ? { fraction } : null;
    }, (_, __, point) => points.push(point));
    assert.equal(bolts.length, 0);
    return points;
  }
  assert.equal(shootAt(4, [wall]).length, 0);
  assert.ok(shootAt(1.2, [wall])[0].z < wall.z0);
  assert.equal(shootAt(4, []).length, 1);
  assert.equal(shootAt(4, [{ ...wall, y: 1.09 }]).length, 1, 'the arc clears a low lip even in a single 450ms frame');
});

test('each release samples slight spread in both axes while preserving muzzle speed', () => {
  const feet = { x: 0, y: 0, z: 0 }, heading = 0.64, pitch = Math.atan2(0.55, 15.5);
  const random = seededRandom(47), replay = seededRandom(47), yawOffsets = [], pitchOffsets = [];
  for (let id = 0; id < 100; id++) {
    const bolt = fireBolt(id, 1, feet, heading, [], 1, random);
    assert.deepEqual(bolt, fireBolt(id, 1, feet, heading, [], 1, replay));
    assert.ok(Math.abs(Math.hypot(bolt.vx, bolt.vy, bolt.vz) - 15.5) < 1e-10);
    yawOffsets.push(Math.atan2(bolt.vx, bolt.vz) - heading);
    pitchOffsets.push(Math.atan2(bolt.vy, Math.hypot(bolt.vx, bolt.vz)) - pitch);
  }
  for (const offsets of [yawOffsets, pitchOffsets]) {
    assert.ok(Math.min(...offsets) < -0.007 && Math.max(...offsets) > 0.007);
    assert.ok(offsets.every(angle => Math.abs(angle) < 2 * Math.PI / 180));
  }
});

test('flight curves and slows equally across frame rates and its mesh points along its current velocity', () => {
  const launch = fireBolt(1, 1, { x: 0, y: 3, z: 0 }, 0, [], 1, seededRandom(8));
  const coarse = [{ ...launch }], fine = [{ ...launch }];
  const fly = (bolts, dt) => advanceBolts(bolts, dt, [], () => null, assert.fail);
  fly(coarse, 0.4);
  for (let frame = 0; frame < 24; frame++) fly(fine, 1 / 60);
  const a = coarse[0], b = fine[0];
  for (const key of ['x', 'y', 'z', 'vx', 'vy', 'vz', 'life']) assert.ok(Math.abs(a[key] - b[key]) < 1e-10, key);
  assert.ok(a.vz < launch.vz && a.vy < 0 && launch.vy > 0);
  assert.ok(a.y < launch.y + launch.vy * 0.4 - 0.6);
  const scene = new THREE.Scene(), display = makeBoltFlight(scene);
  display(coarse, 0.05); fly(fine, 0.05);
  const mesh = scene.getObjectByName('Flying bolt'), position = new THREE.Vector3(b.x, b.y, b.z);
  const direction = new THREE.Vector3(b.vx, b.vy, b.vz).normalize();
  assert.ok(position.distanceTo(mesh.position) < 1e-9);
  assert.ok(direction.dot(new THREE.Vector3(0, 0, 1).applyQuaternion(mesh.quaternion)) > 0.999999);
  display([]); assert.equal(scene.children.length, 0);

  const expectedImpact = [{ ...launch }], intercepted = [{ ...launch }], fraction = 0.37;
  fly(expectedImpact, STEP * fraction);
  let impacts = 0;
  advanceBolts(intercepted, STEP, [], () => ({ fraction }), (bolt, hit, point) => {
    impacts++;
    for (const key of ['x', 'y', 'z', 'vx', 'vy', 'vz']) assert.ok(Math.abs(bolt[key] - expectedImpact[0][key]) < 1e-10, key);
    assert.equal(point.y, bolt.y);
  });
  assert.equal(impacts, 1); assert.equal(intercepted.length, 0);
});

test('queued shots preserve the first wind-up and fire at ninety percent of the previous rate', () => {
  const timing = ATTACKS.crossbow;
  assert.ok(Math.abs(timing.duration * timing.release - 0.252) < 1e-12);
  assert.equal(STRIKES.crossbow.time, timing.duration);
  assert.equal(STRIKES.bolt.push, 25 * 1.2); assert.equal(STRIKES.bolt.lift, 6 * 1.2);
  const game = new Match(seededRandom(17)), slot = game.join();
  game.join(); game.players.get(slot).inventory.take('crossbow');
  const fired = [], dt = 1 / 60;
  for (let frame = 1; frame <= 145; frame++) {
    game.receive(slot, { type: 'input', x: 0, z: 0, commands: ['attack'] });
    const before = game.nextBolt;
    game.step(dt);
    if (game.nextBolt > before) fired.push(frame * dt);
  }
  assert.equal(fired.length, 3);
  assert.ok(Math.abs(fired[0] - 0.252) < dt);
  for (let i = 1; i < fired.length; i++) assert.ok(Math.abs(fired[i] - fired[i - 1] - 0.84 / 0.9) <= dt + 1e-10);
});

test('embedded meshes follow their struck bone, replace the oldest at the stack limit and clear on reset', () => {
  const bone = new THREE.Bone(), sync = makeBoltPins(part => { assert.equal(part, 'head'); return bone; });
  const pins = [], expected = { x: 0, y: 0, z: 0.25, dx: 0, dy: 0, dz: -1, part: 'head' };
  for (let id = 1; id <= BOLT_STACK_LIMIT + 3; id++) {
    assert.equal(stickBolt(pins, id, expected), 1 + Math.min(id - 1, BOLT_STACK_LIMIT) * 0.25);
    sync(pins);
  }
  assert.equal(bone.children.length, BOLT_STACK_LIMIT); assert.equal(pins[0].id, 4);
  const mesh = bone.children[0], original = mesh.getWorldPosition(new THREE.Vector3());
  bone.position.x = 2; bone.rotation.y = Math.PI;
  const after = mesh.getWorldPosition(new THREE.Vector3());
  assert.ok(Math.abs(after.z + original.z) < 1e-6 && Math.abs(after.x - 2) < 1e-6);
  sync([]); assert.equal(bone.children.length, 0);
});

test('practice repeated J shots stick to the partner, shove progressively harder and leave the bow equipped', () => {
  const root = new THREE.Group(), grip = new THREE.Group(), leftPalm = new THREE.Group();
  root.add(grip, leftPalm);
  const scene = new THREE.Scene(), actor = { root, grip, leftPalm, tick(p) { root.position.set(p.x, p.y, p.z); } };
  const partners = makePracticePartners(() => ({ root: new THREE.Group(), height: 1.95, tick() {} }));
  partners.setCount(1);
  const combat = makeCombat(scene, actor, partners), partner = partners.active[0];
  const bow = combat.weapons.items.find(item => item.kind === 'crossbow');
  assert.ok(combat.weapons.items.some(item => item.kind === 'shovel'));
  const { x, z } = bow.marker.position;
  Object.assign(combat.player, { x, y: GROUND, z });
  Object.assign(partner.player, { x, y: GROUND, z: z + 2 });
  combat.act('pickup', idle);
  const strengths = [], shove = partner.mover.shove;
  partner.mover.shove = (dx, dz, strength) => { strengths.push(strength); shove(dx, dz, strength); };
  for (let shot = 0; shot < 2; shot++) {
    combat.act('attack', idle);
    for (let i = 0; i < 64; i++) combat.step(idle, 1 / 60);
    assert.equal(partner.bolts.length, shot + 1);
    assert.equal(combat.weapons.equipped, 'crossbow');
  }
  assert.equal(strengths[0], 5.4 * 1.2);
  assert.equal(strengths[1], strengths[0] * 1.25);
  assert.equal(partner.visual.root.children.filter(m => m.name === 'Embedded bolt').length, 2);
  partners.setCount(0); assert.equal(partner.bolts.length, 0);
});

test('match snapshots carry real bolts and stack anchors, then award an arrow ring-out and clear stacks at respawn', () => {
  const game = new Match(() => 0.99), a = game.join(), b = game.join();
  const shooter = game.players.get(a), victim = game.players.get(b);
  const step = n => { for (let i = 0; i < n; i++) game.step(1 / 60); };
  const act = command => game.receive(a, { type: 'input', x: 0, z: 0, commands: [command] });
  step(64);
  const bow = [...game.items.values()].find(item => item.kind === 'crossbow');
  Object.assign(shooter.mover.player, { x: bow.x, y: floorAt(bow.x, bow.z), z: bow.z });
  act('pickup'); step(1); assert.equal(shooter.inventory.weapon, 'crossbow');
  Object.assign(shooter.mover.player, { x: -2.5, y: GROUND, z: 2.3 });
  Object.assign(victim.mover.player, { x: 0.7, y: GROUND, z: 2.3 });
  shooter.heading = Math.PI / 2;
  const strengths = [], shove = victim.mover.shove;
  victim.mover.shove = (dx, dz, strength) => { strengths.push(strength); shove(dx, dz, strength); };
  for (let i = 1; i <= 2; i++) {
    act('attack'); step(16);
    assert.equal(game.snapshot().bolts.length, 1);
    step(44);
    const state = game.snapshot();
    assert.equal(state.bolts.length, 0);
    assert.equal(state.players[0].weapon, 'crossbow');
    assert.equal(state.players[1].bolts.length, i);
    assert.equal(victim.hp, MAX_HP - i * ATTACKS.crossbow.damage);
  }
  assert.equal(strengths[0], 5.4 * 1.2);
  assert.equal(strengths[1], strengths[0] * 1.25);
  Object.assign(victim.mover.player, { x: 11, y: -2.1, grounded: false });
  step(1); assert.equal(shooter.score, 1); assert.equal(victim.hp, 0);
  step(125); assert.equal(victim.hp, MAX_HP); assert.deepEqual(victim.bolts, []);
});

test('both weapons have reachable floor spawns with the existing campaign progression', () => {
  for (const [i, stage] of CAMPAIGN.entries()) {
    assert.equal(stage.weapons.some(item => item.kind === 'shovel'), i >= 1);
    assert.equal(stage.weapons.some(item => item.kind === 'crossbow'), i >= 2);
    assert.ok(stage.weapons.every(item => WEAPON_KINDS.includes(item.kind) && Number.isFinite(item.y)));
  }
});
