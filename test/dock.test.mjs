import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import * as THREE from 'three';
import { makeMover } from '../src/motion.mjs';
import { makeCombat } from '../src/combat.mjs';
import { JET_FUEL_CAPACITY, Jetpack } from '../src/jetpack.mjs';
import { makePracticePartners } from '../src/practice.mjs';
import { START, GROUND, RESIDENT, PRACTICE_SURFACES, BOUT_SURFACES, JUMP_ISLAND, dropAtFeet, floorAt, surfaceAt } from '../src/world.mjs';

test('the cargo ramp and bridge are walkable, the open channel requires a jump', () => {
  const east = { x: 1, z: 0 }, north = { x: 0, z: -1 };
  function cross(x, z, input, frames, jump = false) {
    const mover = makeMover();
    Object.assign(mover.player, { x, z, y: floorAt(x, z) });
    if (jump) mover.requestJump();
    for (let i = 0; i < frames; i++) {
      if (mover.step(input, 1 / 60, 1, 0, 0).respawned) break;
    }
    return mover.player;
  }
  const ramp = cross(-3.35, 1.65, north, 52);
  assert.ok(ramp.grounded && ramp.z < -1.40 && ramp.y > GROUND + 1);
  const bridge = cross(3.65, 1.55, east, 39);
  assert.ok(bridge.grounded && bridge.x > 5.85 && bridge.y > GROUND);
  const jumping = cross(3.75, -0.25, east, 54, true);
  assert.ok(jumping.grounded && jumping.x > 5.85 && jumping.y === bridge.y);
  const falling = cross(3.75, -0.25, east, 100);
  assert.deepEqual([falling.x, falling.y, falling.z], [START.x, GROUND, START.z]);
});

const still = { x: 0, z: 0, commands: [] };

function practiceDriver(partners) {
  const actor = { root: new THREE.Group(), grip: new THREE.Group(), leftPalm: new THREE.Group(), tick() {} };
  const combat = makeCombat(new THREE.Scene(), actor, partners);
  const { player, chair } = combat;
  for (let i = 0; i < 60 && combat.vehicleInReach() !== chair; i++) {
    combat.step({ x: chair.home.x - player.x, z: chair.home.z - player.z }, 1 / 60);
  }
  combat.act('ride', still);
  assert.equal(chair.rider, player);
  return combat;
}

test('the practice wheelchair drives across the enlarged quay and returns to its parking spot after a fall', () => {
  const combat = practiceDriver(), { player, chair } = combat;
  for (const [x, z] of [[1.8, -6.85], [-11.15, -6.85], [-11.15, 0.20]]) {
    assert.equal(floorAt(x, z, PRACTICE_SURFACES), GROUND);
    assert.equal(floorAt(x, z), -Infinity);
    for (let i = 0; i < 360; i++) {
      const dx = x - player.x, dz = z - player.z, distance = Math.hypot(dx, dz);
      if (distance < 0.30) break;
      combat.step({ x: dx / distance, z: dz / distance }, 1 / 60);
    }
    assert.ok(player.seated && chair.grounded && Math.hypot(player.x - x, player.z - z) < 0.30);
  }
  assert.ok(Math.abs(chair.roll) > 20);
  for (let i = 0; i < 200 && chair.rider; i++) combat.step({ x: -1, z: 0, dashHeld: true }, 1 / 60);
  assert.ok(!chair.rider && !player.seated && player.grounded);
  assert.deepEqual([player.x, player.z], [START.x, START.z]);
  assert.deepEqual([chair.body.position.x, chair.body.position.z], [chair.home.x, chair.home.z]);
});

test('holding dash in the practice chair rams a real sparring partner, then F dismounts on safe ground', () => {
  const partners = makePracticePartners(() => ({ root: new THREE.Group(), height: 1.95, tick() {} }));
  partners.setCount(1);
  const combat = practiceDriver(partners), { chair, player } = combat, partner = partners.active[0];
  Object.assign(partner.player, { x: chair.home.x, y: GROUND, z: -2.1 });
  combat.act('jump', still);
  let ramming = false, struck = false;
  for (let i = 0; i < 70; i++) {
    combat.step({ x: 0, z: -1, dashHeld: true }, 1 / 60);
    partners.step(player, combat.shove, 1 / 60);
    ramming ||= chair.ramming;
    struck ||= partner.stagger > 0.5 && partner.player.vy > 0;
  }
  assert.ok(ramming && struck && partner.player.z < -3);
  for (let i = 0; i < 30; i++) combat.step(still, 1 / 60);
  combat.act('ride', still);
  assert.ok(!chair.rider && !player.seated && !chair.ramming);
  assert.equal(player.y, floorAt(player.x, player.z, PRACTICE_SURFACES));
  const distance = Math.hypot(player.x - chair.body.position.x, player.z - chair.body.position.z);
  assert.ok(distance > 1 && distance < 1.7);
});

test('practice flight steers in both axes, burns half a unit per second and keeps spent fuel across landings and respawns', () => {
  const actor = { root: new THREE.Group(), grip: new THREE.Group(), leftPalm: new THREE.Group(), tick() {} };
  const combat = makeCombat(new THREE.Scene(), actor), { player, jetpack } = combat;
  const advance = (frames, input = {}) => {
    for (let i = 0; i < frames; i++) combat.step({ ...still, ...input }, 1 / 60);
  };
  combat.act('ride', still);
  assert.equal(jetpack.equipped, false);
  Object.assign(player, jetpack.home);
  combat.act('ride', still);
  assert.equal(jetpack.equipped, true);
  combat.act('jump', still);
  advance(5, { jumpHeld: true });
  assert.ok(player.y > GROUND && jetpack.fuel === JET_FUEL_CAPACITY);
  advance(90);
  assert.ok(player.grounded);
  combat.act('jump', still);
  advance(48, { jumpHeld: true, x: 1 });
  assert.ok(jetpack.thrusting && player.y > GROUND + 2.5 && player.x > jetpack.home.x + 2);
  assert.ok(Math.abs(jetpack.fuel - (JET_FUEL_CAPACITY - (48 / 60 - 0.15) * 0.5)) < 1e-9);
  const z = player.z;
  advance(35, { jumpHeld: true, z: -1 });
  assert.ok(player.z < z - 1.8 && player.y < jetpack.ceiling + 0.25);
  const airborneFuel = jetpack.fuel;
  advance(22);
  assert.ok(!jetpack.thrusting && !player.grounded && player.vy < 0);
  assert.equal(jetpack.fuel, airborneFuel);
  advance(600);
  assert.ok(player.grounded && jetpack.fuel === airborneFuel);
  combat.act('ride', still);
  assert.ok(!jetpack.equipped && jetpack.position.y === floorAt(jetpack.position.x, jetpack.position.z, PRACTICE_SURFACES));
  advance(180);
  combat.act('ride', still);
  assert.ok(jetpack.equipped && jetpack.fuel === airborneFuel);
  advance(550, { jumpHeld: true });
  assert.ok(player.grounded && !jetpack.thrusting && jetpack.fuel === 0);
  advance(500);
  assert.equal(jetpack.fuel, 0);
  Object.assign(player, { x: 40, vy: -4, grounded: false });
  advance(120);
  assert.ok(!jetpack.equipped && player.grounded);
  assert.deepEqual(jetpack.position, jetpack.home);
  assert.equal(jetpack.fuel, 0);
});

test('a full jetpack supplies exactly eight seconds of thrust, including the final partial step', () => {
  for (const hz of [30, 60, 90, 144]) {
    const pack = new Jetpack(START, PRACTICE_SURFACES);
    pack.toggle({ ...START, y: GROUND }, true, 0);
    let powered = 0;
    for (let i = 0; i < hz * 9; i++) powered += pack.throttle(true, false, 1 / hz, false) / hz;
    assert.ok(Math.abs(powered - 8) < 1e-9);
    assert.equal(pack.fuel, 0);
    assert.equal(pack.throttle(false, true, 60, false), 0);
    assert.equal(pack.fuel, 0);
  }
});

test('foot drops stay on the current platform at a ledge and sit flush with ramps', () => {
  const edge = { x: JUMP_ISLAND.x1 - 0.02, z: (JUMP_ISLAND.z0 + JUMP_ISLAND.z1) / 2 };
  const onIsland = dropAtFeet(edge, 0, BOUT_SURFACES);
  assert.equal(surfaceAt(onIsland.x, onIsland.z, BOUT_SURFACES), JUMP_ISLAND);
  assert.ok(onIsland.x < edge.x && Math.abs(onIsland.x - edge.x) < 0.5);
  const ramp = PRACTICE_SURFACES.find(s => s.kind === 'ramp');
  const middle = { x: (ramp.x0 + ramp.x1) / 2, z: (ramp.z0 + ramp.z1) / 2 };
  const onRamp = dropAtFeet(middle, Math.PI / 2, PRACTICE_SURFACES);
  assert.equal(surfaceAt(onRamp.x, onRamp.z, PRACTICE_SURFACES), ramp);
  assert.equal(onRamp.y, floorAt(onRamp.x, onRamp.z, PRACTICE_SURFACES));
  assert.notEqual(onRamp.y, floorAt(middle.x, middle.z, PRACTICE_SURFACES));
});

test('free practice keeps the dummy, lets YS collect ground weapons and removes the supply NPC and its collider', () => {
  const scene = new THREE.Scene(), actor = { root: new THREE.Group(), grip: new THREE.Group(), leftPalm: new THREE.Group(), tick() {} };
  const combat = makeCombat(scene, actor);
  assert.ok(scene.getObjectByName('Practice target'));
  assert.ok(combat.weapons.items.every(item => item.state === 'ground'));
  combat.act('pickup', still);
  assert.equal(combat.weapons.equipped, 'branch');
  Object.assign(combat.player, { x: RESIDENT.x, z: RESIDENT.z, y: GROUND });
  combat.step(still, 1 / 60);
  assert.equal(combat.player.x, RESIDENT.x); assert.equal(combat.player.z, RESIDENT.z);
  assert.equal(scene.getObjectByName(RESIDENT.name), undefined);
  assert.equal(floorAt(-9,-5.8), -Infinity);
  assert.equal(floorAt(-9,-5.8,PRACTICE_SURFACES), GROUND);
});

test('practice partners join and leave on demand, approach, attack and react to strikes', () => {
  let created = 0, hits = 0;
  const partners = makePracticePartners(() => {
    created++;
    return { root: new THREE.Group(), height: 1.95, tick() {} };
  });
  partners.setCount(5);
  assert.equal(partners.active.length, 5);
  const first = partners.active[0];
  partners.setCount(0);
  assert.ok(!first.visual.root.visible);
  partners.setCount(1);
  assert.equal(created, 5);
  assert.equal(partners.active[0], first);
  for (let i = 0; i < 360; i++) partners.step({ ...START, y: GROUND }, () => hits++, 1/60);
  assert.ok(hits > 0);
  const p = first.player, hand = { x: p.x, y: p.y + 1, z: p.z };
  assert.ok(partners.hit(hand, hand, 0.12, 1, 0, 'branch'));
  const x = p.x;
  partners.step({ ...START, y: GROUND }, () => {}, 1/60);
  assert.ok(p.x > x && first.stagger > 0);
  partners.setCount(0);
  assert.equal(partners.hit(hand, hand, 0.12, 1, 0, 'stone'), false);
});

test('the built page includes the weapon belt and live practice setting', async () => {
  const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  assert.match(html, /aria-label="武器物品栏"/);
  const belt = html.match(/<div class="belt"[^>]*>([\s\S]*?)<\/div>/)[1];
  const emptySlots = [...belt.matchAll(/<button[^>]+class="slot empty"[^>]+data-command="(\w+)"[^>]*>([\s\S]*?)<\/button>/g)];
  assert.deepEqual(emptySlots.map(([, kind]) => kind), ['slot1', 'slot2', 'slot3']);
  assert.deepEqual(emptySlots.map(([button]) => button.split('>')[0].includes(' hidden')), [false, true, true]);
  assert.match(html, /data-command="pickup" aria-keyshortcuts="E"/);
  assert.match(html, /长按 E 0\.4 秒将手中物品放在脚边/);
  assert.match(html, /\.slot\.empty\s*>\s*\*\s*\{\s*display:\s*none/);
  for (const [, , content] of emptySlots) {
    assert.equal(content.replace(/<span\b[^>]*>[^<]*<\/span>/g, '').trim(), '', 'no visible text outside the hidden slot contents');
  }
  for (const id of ['doll-bytes', 'supply-actor-data', 'sparring-dialog', 'practice-label']) assert.ok(html.includes('id="' + id + '"'));
  const pauseMenu = html.match(/<dialog id="play-menu"[^>]*>([\s\S]*?)<\/dialog>/)[1];
  assert.doesNotMatch(pauseMenu, /陪练/);
  assert.match(html, /id="pickup" data-command="pickup" aria-keyshortcuts="E"/);
  assert.doesNotMatch(html, /id="(?:bag-opener|bag-panel|resident-dialog|claim-stone)"/);
});

test('voluntary drops sit separately at the feet while forced disarms still launch the held weapon', () => {
  const scene = new THREE.Scene(), root = new THREE.Group(), grip = new THREE.Group(), leftPalm = new THREE.Group();
  scene.add(root); root.add(grip, leftPalm);
  grip.position.y = 1;
  const actor = { root, grip, leftPalm, tick(p) { root.position.set(p.x, p.y, p.z); } };
  const combat = makeCombat(scene, actor, null, 2, () => 0), { weapons } = combat;
  const take = item => {
    Object.assign(combat.player, { x: item.marker.position.x, z: item.marker.position.z, y: item.marker.position.y - 0.012 });
    combat.step(still, 1 / 60);
    combat.act('pickup', still);
  };
  const branch = weapons.items.find(item => item.kind === 'branch');
  const stone = weapons.items.find(item => item.kind === 'stone');
  take(branch); take(stone);
  combat.act('slot1', still);
  combat.act('discard', { x: 1, z: 0 });
  assert.equal(branch.state, 'ground'); assert.equal(branch.velocity.length(), 0);
  assert.ok(Math.hypot(branch.marker.position.x - combat.player.x, branch.marker.position.z - combat.player.z) < 0.5);
  assert.deepEqual(weapons.inventory.slots, [null, 'stone']);
  combat.act('slot2', still);
  combat.act('discard', { x: -1, z: 0 });
  assert.equal(stone.velocity.length(), 0);
  assert.ok(stone.marker.position.distanceTo(branch.marker.position) >= 0.36);
  assert.ok(branch.state === 'ground' && stone.state === 'ground');
  take(stone); take(branch);
  combat.shove(0, 1, 6);
  assert.ok(branch.hit && branch.state === 'air');
  assert.deepEqual(weapons.inventory.slots, ['stone', null]);
  assert.equal(weapons.equipped, 'fist');
  for (let i = 0; i < 140; i++) combat.step(still, 1 / 60);
  take(branch);
  assert.deepEqual(weapons.inventory.slots, ['stone', 'branch']);
});
