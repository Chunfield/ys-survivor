import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import * as THREE from 'three';
import { Vec3 } from 'cannon-es';
import { fireBolt, advanceBolts, stickBolt, uprightHit } from '../src/bolts.mjs';
import { makeBoltFlight, makeBoltPins } from '../src/bolt-view.mjs';
import { advanceFireballs, castFireball } from '../src/fireballs.mjs';
import { makeChantView, makeFireballView } from '../src/fireball-view.mjs';
import { BajijiaFlex, makeBajijiaAnimator } from '../src/bajijia.mjs';
import { weaponModel } from '../src/weapon-models.mjs';
import { makeCombat } from '../src/combat.mjs';
import { makeActor } from '../src/actor.mjs';
import { makePracticePartners } from '../src/practice.mjs';
import { RingBout } from '../src/ring-bout.mjs';
import { STEP, STRIKES } from '../src/ring-physics.mjs';
import { Match } from '../server/match.mjs';
import { ATTACKS, BOLT_STACK_LIMIT, FIREBALL, MAX_HP, WEAPON_KINDS } from '../src/match-rules.mjs';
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

test('the molded silicone grip stays anchored while its detailed tip lags, overshoots and settles independently', () => {
  const mesh = weaponModel('bajijia'), second = weaponModel('bajijia');
  const geo = mesh.geometry, vertices = geo.attributes.position;
  assert.equal(geo, second.geometry);
  assert.equal(geo.morphAttributes.normal.length, 4);
  const ring = [];
  for (let i = 0; i < vertices.count; i++) {
    const z = vertices.getZ(i);
    if (z >= 0.5 && z < 0.518) ring.push(Math.hypot(vertices.getX(i), vertices.getY(i) - 0.084 * (z / 1.18) ** 1.8));
  }
  assert.ok(Math.max(...ring) - Math.min(...ring) > 0.016, 'the shaft relief has physical depth');
  const grip = mesh.getVertexPosition(0, new THREE.Vector3()), axis = new THREE.Vector3(0, 1, 0);
  const hand = new THREE.Vector3(1, 1.2, -2), rotation = new THREE.Quaternion(), v = new THREE.Vector3();
  for (const hz of [30, 60, 120]) {
    const flex = new BajijiaFlex();
    let lowest = 0, rebound = 0;
    for (let i = 0; i <= hz * 2; i++) {
      const time = i / hz;
      rotation.setFromAxisAngle(axis, Math.min(1, time * 6) * 1.8);
      flex.step(1 / hz, hand, rotation); flex.apply(mesh);
      lowest = Math.min(lowest, flex.bend.x);
      if (time > 1 / 6) rebound = Math.max(rebound, flex.bend.x);
      assert.ok(mesh.getVertexPosition(0, v).distanceTo(grip) < 1e-7);
      mesh.getVertexPosition(geo.userData.tipVertex, v).applyQuaternion(rotation).add(hand);
      assert.ok(v.distanceTo(flex.tip) < 1e-6, 'the physical endpoint follows the deformed mesh');
    }
    assert.ok(lowest < -0.5 && rebound > 0.14 && flex.bend.length() < 0.002);
  }
  const animate = makeBajijiaAnimator();
  animate(mesh, 0); mesh.rotation.y = 0.8; animate(mesh, 1 / 60);
  assert.ok(mesh.morphTargetInfluences.some(weight => weight > 0.3));
  assert.ok(second.morphTargetInfluences.every(weight => weight === 0));
  animate(null, 0);
  assert.ok(mesh.morphTargetInfluences.every(weight => weight === 0));
  mesh.position.x += 10; animate(mesh, 1 / 60);
  assert.ok(mesh.morphTargetInfluences.every(weight => weight === 0));
});

test('the flexible melee pickup sweeps one campaign fighter, stays in hand and can be dropped at the feet', () => {
  const bout = quietRing();
  place(bout.you, RING_X, RING_Z); place(bout.bot, RING_X, RING_Z + 1.18);
  bout.groundWeapons.push({ kind: 'bajijia', x: RING_X, y: bout.you.player.y, z: RING_Z });
  bout.tick({ ...idle, commands: ['pickup'] });
  assert.equal(bout.you.weapon, 'bajijia');
  bout.tick({ ...idle, facing: 0, commands: ['attack'] });
  let bend = 0;
  for (let i = 0; i < 92; i++) {
    bout.tick(idle);
    bend = Math.max(bend, bout.you.bajijiaFlex.bend.length());
  }
  assert.ok(bend > 0.45);
  assert.equal(bout.hits.filter(hit => hit.kind === 'bajijia').length, 1);
  assert.equal(bout.you.weapon, 'bajijia');
  bout.tick({ ...idle, commands: ['discard'] });
  const drop = bout.groundWeapons.find(item => item.kind === 'bajijia');
  assert.ok(Math.hypot(drop.x - bout.you.player.x, drop.z - bout.you.player.z) < 0.55);
  assert.equal(bout.you.weapon, 'fist');
  bout.tick({ ...idle, commands: ['pickup'] });
  assert.equal(bout.you.weapon, 'bajijia');
});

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

test('the shovel scoops and the bow can be placed by the feet and immediately recovered', () => {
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
  const [drop] = other.groundWeapons;
  assert.equal(drop.kind, 'crossbow');
  assert.equal(other.projectiles.length, 0);
  assert.ok(Math.hypot(drop.x - other.you.player.x, drop.z - other.you.player.z) < 0.55);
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
  const feet = { x: 0, y: 0, z: 0 }, heading = 0.64, pitch = Math.atan2(0.55, 18);
  const random = seededRandom(47), replay = seededRandom(47), yawOffsets = [], pitchOffsets = [];
  for (let id = 0; id < 100; id++) {
    const bolt = fireBolt(id, 1, feet, heading, [], 1, random);
    assert.deepEqual(bolt, fireBolt(id, 1, feet, heading, [], 1, replay));
    assert.ok(Math.abs(Math.hypot(bolt.vx, bolt.vy, bolt.vz) - 18) < 1e-10);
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
  const drop = launch.y + launch.vy * 0.4 - a.y;
  assert.ok(drop > 0.50 && drop < 0.57);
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
  assert.equal(STRIKES.bolt.push, 25 * 1.32); assert.equal(STRIKES.bolt.lift, 6 * 1.32);
  const game = new Match(seededRandom(17)), slot = game.join();
  game.join(); game.players.get(slot).inventory.take('crossbow');
  const fired = [], dt = 1 / 60;
  for (let frame = 1; frame <= 145; frame++) {
    game.receive(slot, { type: 'input', x: 0, z: 0, commands: ['attack'] });
    const before = game.nextShot;
    game.step(dt);
    if (game.nextShot > before) fired.push(frame * dt);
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

function practiceWithPartner() {
  const root = new THREE.Group(), grip = new THREE.Group(), leftPalm = new THREE.Group();
  root.add(grip, leftPalm);
  const scene = new THREE.Scene(), actor = { root, grip, leftPalm, tick(p) { root.position.set(p.x, p.y, p.z); } };
  const partners = makePracticePartners(() => ({ root: new THREE.Group(), height: 1.95, tick() {} }));
  partners.setCount(1);
  const combat = makeCombat(scene, actor, partners), partner = partners.active[0];
  return { scene, partners, combat, partner };
}

test('the practice doll bends the held silicone model through a J swing, hits once and puts it down relaxed', async t => {
  const bitmap = globalThis.createImageBitmap, self = globalThis.self;
  globalThis.self = globalThis;
  globalThis.createImageBitmap = async () => ({ width: 1, height: 1, close() {} });
  t.after(() => {
    if (self === undefined) delete globalThis.self; else globalThis.self = self;
    if (bitmap === undefined) delete globalThis.createImageBitmap; else globalThis.createImageBitmap = bitmap;
  });
  const bytes = await readFile(new URL('../photo-doll.glb', import.meta.url));
  const actor = await makeActor(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
  const scene = new THREE.Scene();
  const partners = makePracticePartners(() => ({ root: new THREE.Group(), height: actor.height }));
  partners.setCount(1);
  const partner = partners.active[0], shove = t.mock.method(partner.mover, 'shove');
  const combat = makeCombat(scene, actor, partners);
  const item = combat.weapons.items.find(w => w.kind === 'bajijia');
  const { x, z } = item.marker.position;
  Object.assign(combat.player, { x, y: GROUND, z });
  combat.act('pickup', idle); assert.equal(combat.weapons.heldModel, item.mesh);
  Object.assign(combat.player, { x: -2, z: 1.85 });
  Object.assign(partner.player, { x: -2, y: GROUND, z: 3.05 });
  combat.step(idle, 1 / 60);
  combat.act('attack', { ...idle, z: 1 });
  let peak = 0;
  for (let i = 0; i < 44; i++) {
    combat.step(idle, 1 / 60);
    peak = Math.max(peak, ...item.mesh.morphTargetInfluences);
  }
  assert.ok(peak > 0.45);
  assert.equal(shove.mock.callCount(), 1);
  assert.equal(shove.mock.calls[0].arguments[2], ATTACKS.bajijia.shove);
  combat.act('discard', idle);
  assert.equal(item.state, 'ground');
  assert.equal(item.mesh.parent, scene);
  assert.ok(item.mesh.morphTargetInfluences.every(weight => weight === 0));
  combat.act('pickup', idle);
  assert.equal(combat.weapons.heldModel, item.mesh);
});

test('practice repeated J shots stick to the partner, shove progressively harder and leave the bow equipped', () => {
  const { partners, combat, partner } = practiceWithPartner();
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
  assert.equal(strengths[0], 5.4 * 1.32);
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
  assert.equal(strengths[0], 5.4 * 1.32);
  assert.equal(strengths[1], strengths[0] * 1.25);
  Object.assign(victim.mover.player, { x: 11, y: -2.1, grounded: false });
  step(1); assert.equal(shooter.score, 1); assert.equal(victim.hp, 0);
  step(125); assert.equal(victim.hp, MAX_HP); assert.deepEqual(victim.bolts, []);
});

test('the heavier weapons unlock on reachable terrain as the campaign progresses', () => {
  for (const [i, stage] of CAMPAIGN.entries()) {
    assert.equal(stage.weapons.some(item => item.kind === 'shovel'), i >= 1);
    assert.equal(stage.weapons.some(item => item.kind === 'crossbow'), i >= 2);
    assert.equal(stage.weapons.some(item => item.kind === 'spellbook'), i >= 3);
    assert.equal(stage.weapons.some(item => item.kind === 'bajijia'), i >= 1);
    assert.ok(stage.weapons.every(item => WEAPON_KINDS.includes(item.kind) && Number.isFinite(item.y)));
  }
});

test('online players see the silicone pickup, its swing and a single damaging shove', () => {
  const game = new Match(() => 0.99), a = game.join(), b = game.join();
  const attacker = game.players.get(a), defender = game.players.get(b);
  const step = count => { for (let i = 0; i < count; i++) game.step(1 / 60); };
  const send = command => game.receive(a, { type: 'input', x: 0, z: 0, commands: [command] });
  step(64);
  const item = [...game.items.values()].find(w => w.kind === 'bajijia');
  Object.assign(attacker.mover.player, { x: item.x, y: floorAt(item.x, item.z), z: item.z });
  send('pickup'); step(1);
  assert.equal(game.snapshot().players.find(p => p.slot === a).weapon, 'bajijia');
  Object.assign(attacker.mover.player, { x: -1.2, y: GROUND, z: 2.3 });
  Object.assign(defender.mover.player, { x: 0.1, y: GROUND, z: 2.3 });
  attacker.heading = Math.PI / 2;
  send('attack'); step(1);
  assert.equal(game.snapshot().players.find(p => p.slot === a).attack.kind, 'bajijia');
  step(52);
  assert.equal(defender.hp, MAX_HP - ATTACKS.bajijia.damage);
  assert.ok(defender.mover.player.x > 0.55);
  assert.equal(attacker.inventory.weapon, 'bajijia');
});

test('a fireball sweeps its full radius, bursts on the first obstruction and hits only once', () => {
  const feet = { x: 0, y: 0, z: 0 }, target = { x: 0, y: 0, z: 2.8 };
  const wall = { x0: 0.18, x1: 1, z0: 1.8, z1: 2, base: 0, y: 2, slopeX: 0, slopeZ: 0 };
  for (const surfaces of [[wall], []]) {
    const ball = castFireball(1, 1, feet, 0, [target]), balls = [ball];
    const scene = new THREE.Scene(), display = makeFireballView(scene);
    display(balls);
    const mesh = scene.getObjectByName('Fireball');
    assert.ok(mesh.children[0].visible);
    let hits = 0;
    const trace = (shot, end, radius) => {
      const fraction = uprightHit(shot, end, target, 1.9, 0.34, radius);
      return Number.isFinite(fraction) ? { fraction } : null;
    };
    const tick = dt => advanceFireballs(balls, dt, surfaces, trace, () => hits++);
    tick(0.25);
    assert.ok(ball.burst);
    if (surfaces.length) assert.ok(Math.abs(ball.z + FIREBALL.radius - wall.z0) < 1e-8);
    const contact = { x: ball.x, y: ball.y, z: ball.z };
    display(balls, 0.04);
    assert.ok(mesh.children[1].visible && !mesh.children[0].visible);
    assert.deepEqual(mesh.position.toArray(), [contact.x, contact.y, contact.z]);
    tick(FIREBALL.burstTime);
    assert.equal(hits, surfaces.length ? 0 : 1);
    assert.equal(balls.length, 0); display(balls); assert.equal(scene.children.length, 0);
  }
});

test('book particles build up on the moving hand and the seal disappears on release or cancellation', () => {
  const grip = new THREE.Group(), show = makeChantView(grip);
  show(null);
  assert.equal(grip.children.length, 0);
  show(0);
  const seal = grip.getObjectByName('Spell charge'), coal = seal.children[0];
  const first = coal.scale.x;
  grip.position.set(3, 1, -2); show(0.99);
  const end = coal.getWorldPosition(new THREE.Vector3());
  assert.ok(coal.scale.x > first * 4 && end.y > 1.3);
  show(null); assert.equal(seal.visible, false);
  show(0); assert.ok(seal.visible && coal.scale.x === first && grip.children.length === 1);
});

test('a short press, an interrupted chant or an airborne press cannot produce a practice fireball', () => {
  const { combat, scene } = practiceWithPartner(), held = { ...idle, attackHeld: true };
  const drop = combat.weapons.items.find(item => item.kind === 'spellbook').marker.position;
  Object.assign(combat.player, { x: drop.x, y: GROUND, z: drop.z });
  combat.act('pickup', idle);
  combat.act('attack', idle); assert.equal(combat.charge, null);
  combat.player.grounded = false;
  combat.act('attack', held); assert.equal(combat.charge, null);
  combat.player.grounded = true;
  combat.act('attack', held);
  combat.act('dash', held); combat.act('jump', held);
  for (let i = 0; i < 148; i++) combat.step({ ...held, x: 1 }, 1 / 60);
  assert.ok(combat.charge > 0.98 && combat.player.grounded);
  assert.deepEqual([combat.player.x, combat.player.z], [drop.x, drop.z]);
  combat.act('attackUp', idle);
  combat.step(idle, 1 / 60);
  assert.equal(combat.charge, null); assert.equal(combat.busy, false);
  assert.equal(scene.getObjectByName('Fireball'), undefined);
  combat.act('attack', held); combat.step(held, 0.1);
  combat.shove(1, 0, 0.5);
  assert.equal(combat.charge, null);
});

test('the practice book can be picked up, cast repeatedly and put down without firing', () => {
  const { scene, partners, combat, partner } = practiceWithPartner();
  const book = combat.weapons.items.find(item => item.kind === 'spellbook');
  const { x, z } = book.marker.position;
  Object.assign(combat.player, { x, y: GROUND, z });
  combat.act('pickup', idle);
  const strengths = [], shove = partner.mover.shove;
  partner.mover.shove = (dx, dz, strength) => { strengths.push(strength); shove(dx, dz, strength); };
  for (let shot = 0; shot < 2; shot++) {
    Object.assign(partner.player, { x, y: GROUND, z: z + 2, vy: 0, grounded: true });
    const held = { ...idle, attackHeld: true };
    combat.act('attack', held);
    for (let i = 0; i < 149; i++) {
      combat.step({ ...held, x: 1 }, 1 / 60);
      assert.equal(scene.getObjectByName('Fireball'), undefined);
    }
    assert.ok(combat.charge > 0.99);
    assert.deepEqual([combat.player.x, combat.player.z], [x, z]);
    combat.step(held, 1 / 60);
    assert.ok(scene.getObjectByName('Fireball'));
    for (let i = 0; i < 180; i++) combat.step(held, 1 / 60);
    combat.act('attackUp', idle);
    assert.equal(strengths[shot], FIREBALL.shove);
    assert.equal(partner.player.vy, FIREBALL.lift);
    assert.equal(combat.weapons.equipped, 'spellbook');
    partners.step(combat.player, () => {}, 1 / 60);
    assert.ok(partner.player.y > GROUND && partner.player.z > z + 2);
  }
  assert.equal(strengths.length, 2);
  assert.equal(partner.bolts.length, 0);
  combat.act('discard', idle);
  assert.equal(book.state, 'ground'); assert.equal(combat.weapons.equipped, 'fist');
  assert.equal(scene.getObjectByName('Fireball'), undefined);
});

test('one spellbook hit can ring out an opponent and campaign AI selects the book at range', () => {
  const bout = quietRing(), x = RING_DECK.x0 + 1.4;
  place(bout.you, x + 4, RING_Z); place(bout.bot, x, RING_Z);
  bout.you.inventory.take('spellbook');
  const held = { ...idle, attackHeld: true };
  bout.tick({ ...held, facing: -Math.PI / 2, commands: ['attack'] });
  for (let i = 1; i < 224; i++) bout.tick({ ...held, x: 1, z: 1, commands: i === 60 ? ['jump', 'dash'] : [] });
  assert.ok(bout.you.chanting); assert.equal(bout.fireballs.length, 0);
  assert.ok(Math.hypot(bout.you.player.x - x - 4, bout.you.player.z - RING_Z) < 0.12);
  bout.tick(held); assert.equal(bout.fireballs.length, 1);
  for (let i = 0; i < 220; i++) bout.tick(idle);
  assert.equal(bout.hits.filter(hit => hit.kind === 'fireball').length, 1);
  assert.equal(bout.winner, 'you');
  assert.equal(bout.bot.bolts.length, 0); assert.equal(bout.you.weapon, 'spellbook');
  const ai = new RingBout(seededRandom(7), 1, CAMPAIGN[3]);
  for (const bot of ai.bots.slice(1)) bot.brain.think = () => idle;
  while (ai.phase === 'ready') ai.tick(idle);
  place(ai.bot, RING_X, RING_Z); place(ai.you, RING_X + 4, RING_Z);
  ai.bot.inventory.take('spellbook'); ai.brain.wait = 0;
  for (let i = 0; i < 224; i++) { ai.tick(idle); assert.ok(ai.bot.chanting); }
  assert.equal(ai.fireballs.length, 0);
  ai.tick(idle); assert.equal(ai.fireballs[0].owner, ai.bot);
});

test('online fireballs synchronize flight and impact, then credit the caster for the fall', () => {
  const game = new Match(seededRandom(4)), a = game.join(), b = game.join();
  const caster = game.players.get(a), target = game.players.get(b);
  const step = n => { for (let i = 0; i < n; i++) game.step(1 / 60); };
  const act = cmd => game.receive(a, { type: 'input', x: 0, z: 0, commands: [cmd] });
  step(61);
  const book = [...game.items.values()].find(item => item.kind === 'spellbook');
  Object.assign(caster.mover.player, { x: book.x, y: GROUND, z: book.z });
  act('pickup'); step(1);
  Object.assign(caster.mover.player, { x: -1.8, y: GROUND, z: 3 });
  Object.assign(target.mover.player, { x: 2.3, y: GROUND, z: 3 });
  caster.heading = Math.PI / 2;
  for (let frame = 0; frame < 149; frame++) {
    if (frame % 6 === 0) game.receive(a, { type: 'input', x: 0, z: 0, attackHeld: true, commands: frame ? [] : ['attack'] });
    step(1);
  }
  assert.equal(game.snapshot().fireballs.length, 0);
  step(1);
  const flying = game.snapshot().fireballs[0];
  assert.ok(flying.vx > 0 && !flying.burst);
  step(22);
  const burst = game.snapshot().fireballs[0];
  assert.ok(burst.burst && burst.id === flying.id);
  assert.equal(target.hp, MAX_HP - ATTACKS.spellbook.damage);
  assert.ok(target.mover.player.y > GROUND && target.mover.player.x > 2.3);
  assert.equal(caster.hp, MAX_HP); assert.equal(caster.inventory.weapon, 'spellbook');
  step(100); assert.equal(caster.score, 1); assert.equal(target.hp, 0);
  assert.equal(game.snapshot().fireballs.length, 0);
});

test('crossbows keep a running stride and use the new facing when releasing in all three modes', () => {
  const { combat, scene, partner } = practiceWithPartner();
  const bow = combat.weapons.items.find(item => item.kind === 'crossbow');
  Object.assign(combat.player, { x: bow.marker.position.x, y: GROUND, z: bow.marker.position.z });
  combat.act('pickup', idle);
  Object.assign(combat.player, { x: -2.6, z: 1.7 });
  Object.assign(partner.player, { x: 8, z: -3 });
  const right = { ...idle, x: 1 }, down = { ...idle, z: 1 };
  for (let i = 0; i < 12; i++) combat.step(right, 1 / 60);
  const before = combat.player.x, speed = combat.player.vx;
  combat.act('attack', right);
  for (let i = 0; i < 8; i++) combat.step(right, 1 / 60);
  assert.ok(speed > 4.9 && Math.abs(combat.player.x - before - speed * 8 / 60) < 1e-6);
  for (let i = 0; i < 8; i++) combat.step(down, 1 / 60);
  const arrow = scene.getObjectByName('Flying bolt');
  assert.ok(new THREE.Vector3(0, 0, 1).applyQuaternion(arrow.quaternion).z > 0.98);
  assert.ok(combat.player.vz > 4.6);

  const game = new Match(seededRandom(12)), slot = game.join();
  game.join();
  const shooter = game.players.get(slot);
  shooter.inventory.take('crossbow'); Object.assign(shooter.mover.player, { x: -2.6, z: 1.7 });
  const advance = (intent, commands = []) => {
    game.receive(slot, { ...intent, type: 'input', commands }); game.step(1 / 60);
  };
  for (let i = 0; i < 12; i++) advance(right);
  const run = shooter.mover.player.x;
  for (let i = 0; i < 8; i++) advance(right, i ? [] : ['attack']);
  assert.ok(Math.abs(shooter.mover.player.x - run - speed * 8 / 60) < 1e-6);
  for (let i = 0; i < 8; i++) advance(down);
  assert.ok(game.bolts[0].vz > 17 && shooter.mover.player.vz > 4.6);

  const ring = quietRing(), fighter = ring.you;
  fighter.inventory.take('crossbow');
  for (let i = 0; i < 25; i++) ring.tick(right);
  const start = fighter.core.position.clone();
  for (let i = 0; i < 23; i++) {
    const direction = i < 6 ? right : down;
    ring.tick({ ...direction, commands: i ? [] : ['attack'] });
  }
  assert.ok(ring.bolts[0].vz > 17);
  assert.ok(Math.hypot(fighter.player.x - start.x, fighter.player.z - start.z) > 0.32);
});
