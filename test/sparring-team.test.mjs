import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { RingBout } from '../src/ring-bout.mjs';
import { isWeapon } from '../src/inventory.mjs';
import { CAMPAIGN } from '../src/campaign.mjs';
import { makeRingSession } from '../src/ring-session.mjs';
import { makePracticeSession } from '../src/practice-session.mjs';
import { HEAVY_COOLDOWN, HEAVY_MISS_RECOVERY, STEP } from '../src/ring-physics.mjs';
import { GROUND, PRACTICE_SURFACES, RING_DECK, RING_X, RING_Z, TARGET, seededRandom, topAt } from '../src/world.mjs';

const idle = { x: 0, z: 0, commands: [] };
function steer(from, to) {
  const dx = to.x - from.x, dz = to.z - from.z, length = Math.hypot(dx, dz) || 1;
  return { ...idle, x: dx / length, z: dz / length };
}
function fight(count, live = false) {
  const bout = new RingBout(seededRandom(940), count);
  if (!live) for (const bot of bout.bots) bot.brain.think = () => idle;
  while (bout.phase === 'ready') bout.advance(idle, STEP);
  return bout;
}
function move(f, x, y, z) {
  const dx = x - f.player.x, dy = y - f.player.y, dz = z - f.player.z;
  for (const body of Object.values(f.parts)) {
    body.position.x += dx; body.position.y += dy; body.position.z += dz;
    body.previousPosition.copy(body.position);
    body.velocity.setZero(); body.angularVelocity.setZero();
    body.aabbNeedsUpdate = true;
  }
  f.readPose();
}
function overboard(f) {
  move(f, RING_DECK.x1 + 2, RING_DECK.y - 2, RING_Z);
}
function step(bout, commands = []) {
  bout.advance({ ...idle, commands }, STEP);
}

test('one through five opponents spawn separately and only the last elimination wins', () => {
  for (let count = 1; count <= 5; count++) {
    const b = fight(count);
    assert.equal(b.bots.length, count);
    const fighters = [b.you, ...b.bots];
    assert.equal(new Set(fighters.map(f => f.group)).size, count + 1);
    for (const f of fighters) for (const other of fighters) {
      assert.equal(Boolean(f.core.collisionFilterMask & other.group), other !== f);
      if (other !== f) assert.ok(f.core.position.distanceTo(other.core.position) > 1.5);
    }
    for (const bot of [...b.bots].reverse()) {
      overboard(bot);
      step(b);
      assert.ok(bot.out && !b.world.bodies.includes(bot.core));
      assert.ok(bot.joints.every(joint => !b.world.constraints.includes(joint)));
      assert.equal(b.winner, b.activeBots.length ? null : 'you');
    }
    b.reset();
    assert.equal(b.activeBots.length, count);
    assert.ok(b.bots.every(bot => !bot.out && bot.heavyCooldown === 0));
  }
  assert.equal(new RingBout(Math.random, '999').botCount, 5);
  assert.equal(new RingBout(Math.random, 'bogus').botCount, 1);
});

test('a surviving teammate wins a simultaneous fall; the last opponent can draw with YS', () => {
  const team = fight(2);
  overboard(team.you); overboard(team.bot);
  step(team);
  assert.equal(team.winner, 'bot');
  const last = fight(2);
  overboard(last.bot);
  step(last);
  overboard(last.you); overboard(last.bots[1]);
  step(last);
  assert.equal(last.winner, 'draw');
});

test('heavy pays its cooldown on commitment; a whiff costs recovery, and air or mounted starts are blocked', () => {
  const b = fight(2), f = b.you;
  step(b, ['heavy']);
  assert.equal(f.attack.kind, 'heavy');
  assert.ok(f.heavyCooldown >= HEAVY_COOLDOWN - STEP - 1e-8);
  for (let i = 0; i < 100 && f.attack; i++) step(b, ['heavy']);
  assert.equal(f.attack, null);
  assert.equal(f.heavyRecovery, HEAVY_MISS_RECOVERY);
  step(b, ['attack', 'jump', 'dash', 'heavy']);
  assert.equal(f.attack, null);
  assert.equal(f.jumpLock + f.dash, 0);
  while (f.heavyRecovery > 0) step(b);
  step(b, ['heavy']);
  assert.equal(f.attack, null);
  step(b, ['attack']);
  assert.equal(f.attack.kind, 'fist');
  while (f.heavyCooldown > 0 || f.attack) step(b);
  f.seated = true;
  f.command('heavy', idle);
  assert.equal(f.heavyCooldown, 0);
  f.seated = false;
  step(b, ['jump','heavy']);
  assert.ok(f.jumpLock > 0 && f.attack === null && f.heavyCooldown === 0);
  for (let i = 0; i < 150 && !f.canHeavy; i++) step(b);
  step(b, ['heavy']);
  assert.equal(f.attack.kind, 'heavy');
});

test('any companion can be hit by a push or a stone; hitting avoids miss recovery and teammates are not projectile targets', () => {
  for (const kind of ['heavy', 'stone']) {
    const b = fight(3), target = b.bots[2], { you } = b;
    move(b.bot, RING_X - 7, RING_DECK.y, RING_Z + 1);
    const pos = you.player, reach = kind === 'heavy' ? 1.0 : 3.8;
    move(target, pos.x + Math.sin(you.heading) * reach, RING_DECK.y, pos.z + Math.cos(you.heading) * reach);
    if (kind === 'stone') you.inventory.take('stone');
    step(b, kind === 'heavy' ? ['heavy'] : ['attack']);
    let hit = false;
    for (let i = 0; i < 135; i++) {
      step(b);
      hit ||= target.stagger > 0;
      assert.equal(you.heavyRecovery, 0);
    }
    assert.ok(hit, kind);
    assert.equal(b.hits.filter(h => h.kind === kind && !h.onPlayer).length, 1);
    target.inventory.take('stone');
    b.throwStone(target);
    const mask = b.projectiles.at(-1).body.collisionFilterMask;
    assert.ok(mask & you.group);
    assert.ok(b.bots.every(bot => !(mask & bot.group)));
  }
});

test('a companion evades a visible wind-up and acts during the opponent’s missed-push recovery', () => {
  const b = fight(2, true), { bot, you } = b;
  move(you, RING_X, RING_DECK.y, RING_Z);
  move(bot, RING_X, RING_DECK.y, RING_Z + 1.25);
  you.heading = 0;
  you.attack = { kind: 'heavy', age: 0.22 };
  bot.brain.wait = 0;
  const dodge = bot.brain.think(bot, you, STEP, b.drinks, b.activeBots);
  assert.ok(Math.abs(dodge.x) > 0.85 && Math.abs(dodge.z) < 0.2);
  assert.deepEqual(dodge.commands, []);
  you.attack = null; you.heavyRecovery = 0.5;
  bot.brain.wait = 0.4;
  const counter = bot.brain.think(bot, you, STEP, b.drinks, b.activeBots);
  assert.ok(counter.commands.includes('heavy') || counter.commands.includes('tap'));
});

test('campaign enemies leave longer openings at every level while their numbers and pressure build', () => {
  const bout = new RingBout(seededRandom(940));
  function countAttacks() {
    move(bout.you, RING_X, RING_DECK.y, RING_Z);
    move(bout.bot, RING_X, RING_DECK.y, RING_Z + 1.44);
    let swings = 0;
    // Keep the target in fist range for a minute to isolate the AI's decision cadence.
    for (let i = 0; i < 60 / STEP; i++) {
      const intent = bout.brain.think(bout.bot, bout.you, STEP, null, [], []);
      if (intent.commands.includes('tap')) swings++;
    }
    return swings;
  }
  const original = countAttacks();
  let previous = 0;
  for (const stage of CAMPAIGN) {
    bout.reset(stage);
    assert.equal(bout.bots.length, stage.number);
    assert.equal(bout.you.attackPower, 1);
    assert.equal(bout.you.speedScale, 1);
    assert.ok(bout.bots.every(bot => bot.attackPower === stage.enemy.power && bot.attackPower < 1 &&
      bot.speedScale === stage.enemy.moveSpeed && bot.speedScale < 1));
    const attacks = countAttacks();
    assert.ok(previous < attacks && attacks < original);
    previous = attacks;
    bout.you.heavyRecovery = 0.5;
    bout.brain.wait = 0.4;
    assert.deepEqual(bout.brain.think(bout.bot, bout.you, STEP).commands, []);
    bout.brain.wait = 0.1;
    assert.ok(bout.brain.think(bout.bot, bout.you, STEP).commands.includes('tap'));
  }
});

test('a mounted YS can ram a later opponent after the first has been eliminated', () => {
  const b = fight(3), { chair, you } = b, target = b.bots[2];
  const spot = { ...b.bot.player };
  overboard(b.bot); step(b);
  move(target, spot.x, spot.y, spot.z);
  for (let i = 0; i < 160 && !chair.canMount(you); i++)
    b.advance(steer(you.player, chair.body.position), STEP);
  step(b, ['ride']);
  assert.equal(chair.rider, you);
  for (let i = 0; i < 260 && target.stagger === 0; i++)
    b.advance({ ...steer(chair.body.position, target.player), dashHeld: true }, STEP);
  assert.ok(target.stagger > 0.5);
  assert.equal(b.hits.filter(h => h.kind === 'ram').length, 1);
});

function hudFixture(t) {
  class Control extends EventTarget {
    children = [];
    hidden = true;
    open = false;
    style = { setProperty() {} };
    classes = new Map();
    attributes = new Map();
    classList = { toggle: (name, value) => this.classes.set(name, value) };
    parts = new Map();
    querySelector(selector) {
      if (!this.parts.has(selector)) this.parts.set(selector, new Control());
      return this.parts.get(selector);
    }
    querySelectorAll() { return []; }
    setAttribute(name, value) { this.attributes.set(name, value); }
    removeAttribute() {}
    cloneNode() { return new Control(); }
    append(child) { this.children.push(child); }
    focus() { document.activeElement = this; }
    showModal() { this.open = true; }
    close() { this.open = false; this.dispatchEvent(new Event('close')); }
    click() { if (!this.disabled) this.dispatchEvent(new Event('click')); }
  }
  const nodes = new Map(), prior = globalThis.document;
  const get = id => {
    if (!nodes.has(id)) nodes.set(id, new Control());
    return nodes.get(id);
  };
  globalThis.document = { getElementById: get };
  t.after(() => { if (prior) globalThis.document = prior; else delete globalThis.document; });
  const hud = get('hud');
  const slots = ['slot1', 'slot2', 'slot3'].map(command => Object.assign(get(command), { dataset: { command } }));
  hud.querySelectorAll = selector => selector === '.slot' ? slots : [];
  hud.querySelector = selector => get(selector.slice(1));
  return { get, hud };
}

function sessionFixture(t, options) {
  const { get, hud } = hudFixture(t);
  const scene = new THREE.Scene(), body = new THREE.Group(), source = new THREE.Group();
  source.add(new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshLambertMaterial()));
  body.add(source);
  const session = makeRingSession({ scene, actor: { body, height: 1.8 }, hud, calm: true, resetInput() {}, ...options });
  const camera = new THREE.OrthographicCamera(-15, 15, 12, -12, 0.1, 100);
  const aim = new THREE.Vector3();
  assert.ok(session.frameCamera(aim, 1.5) >= 10.6);
  camera.position.copy(aim).add(new THREE.Vector3(0, 12, 15)); camera.lookAt(aim);
  session.update(STEP, camera, 900, 600);
  return { get, scene, hud, session, camera };
}

test('the campaign vehicle button, minimap, fuel gauge and worn jetpack follow the same simulation', t => {
  let bout;
  const original = RingBout.prototype.advance;
  t.mock.method(RingBout.prototype, 'advance', function (input, dt) {
    if (!bout) {
      bout = this;
      for (const bot of this.bots) bot.brain.think = () => idle;
    }
    return original.call(this, input, dt);
  });
  const { get, scene, session, camera } = sessionFixture(t, { stage: CAMPAIGN[3], look: '111' });
  const tick = (intent = idle) => { session.step(intent, STEP); session.update(STEP, camera, 900, 600); };
  tick();
  while (bout.phase === 'ready') tick();
  const pack = scene.getObjectByName('Jetpack'), exhaust = pack.getObjectByName('Jet exhaust');
  const bag = scene.getObjectByName('帆布工具包'), use = get('vehicle-action');
  const target = session.items.find(item => item.kind === 'jetpack').marker.position;
  assert.ok(bag.visible && pack.parent === scene && !exhaust.visible && get('fuel-readout').hidden);
  for (let i = 0; use.hidden && i < 150; i++) tick(steer(session.player, target));
  assert.equal(use.querySelector('.label').textContent, '穿上喷气背包');
  tick({ ...idle, commands: ['ride'] });
  assert.equal(pack.parent.name, 'trunk');
  assert.ok(!bag.visible && !session.items.some(item => item.kind === 'jetpack'));
  assert.ok(!get('fuel-readout').hidden && get('jet-fuel').value === 100);
  tick({ ...idle, commands: ['jump'], jumpHeld: true });
  for (let i = 0; i < 50; i++) tick({ ...idle, jumpHeld: true });
  assert.ok(exhaust.visible && get('jet-fuel').value < 100 && use.disabled);
  assert.equal(get('jump-action').querySelector('.label').textContent, '喷射中');
  tick();
  assert.ok(!exhaust.visible);
  for (let i = 0; use.disabled && i < 160; i++) tick();
  tick({ ...idle, commands: ['ride'] });
  assert.ok(bag.visible && pack.parent === scene && get('fuel-readout').hidden);
  assert.equal(session.items.filter(item => item.kind === 'jetpack').length, 1);
  const marker = scene.getObjectByName('Wheelchair pickup'), parked = bout.chair.body.position;
  assert.ok(marker.visible);
  const farColor = marker.material.color.getHex();
  move(bout.you, parked.x - 1, RING_DECK.y, parked.z);
  for (let i = 0; i < 25; i++) tick();
  assert.ok(!use.hidden && !use.disabled);
  assert.equal(use.querySelector('.label').textContent, '坐上轮椅');
  assert.ok(marker.visible && marker.material.color.getHex() !== farColor);
  tick({ ...idle, commands: ['ride'] });
  assert.ok(!marker.visible && bout.you.seated);
  tick({ ...idle, commands: ['ride'] });
  assert.ok(marker.visible && !bout.you.seated);
});

function practiceFixture(t) {
  const { get, hud } = hudFixture(t), scene = new THREE.Scene();
  function createActor() {
    const root = new THREE.Group(), body = new THREE.Group(), grip = new THREE.Group(), leftPalm = new THREE.Group();
    body.add(new THREE.Group()); root.add(body, grip, leftPalm);
    return { root, body, grip, leftPalm, height: 1.8, outfit: { wear() {} }, tick(p) { root.position.set(p.x, p.y, p.z); } };
  }
  const camera = new THREE.OrthographicCamera(-10, 10, 8, -8, 0.1, 50);
  camera.position.set(0, 8, 10); camera.lookAt(0, 0, 0);
  const session = makePracticeSession({ scene, actor: createActor(), createActor, hud, botCount: 5, resetInput() {}, resetTime() {} });
  const draw = () => session.update(0, camera, 800, 600);
  return { scene, session, get, draw };
}

test('the practice wheelchair is visible at spawn, marks the minimap and shares the vehicle button with the pack', t => {
  const { scene, session, get, draw } = practiceFixture(t);
  const { chair, jetpack, player } = session, use = get('vehicle-action');
  const ride = () => { session.step({ ...idle, commands: ['ride'] }, 1 / 60); draw(); };
  const mapped = kind => session.items.some(item => item.kind === kind);
  draw();
  const model = scene.getObjectByName('Wheelchair');
  assert.ok(model.visible && model.position.distanceTo(chair.body.position) < 0.001);
  const marker = model.getObjectByName('Wheelchair pickup'), farColor = marker.material.color.getHex();
  assert.ok(marker.visible && marker.geometry.type === 'RingGeometry');
  assert.ok(mapped('chair') && mapped('jetpack'));
  assert.ok(Math.hypot(chair.home.x - player.x, chair.home.z - player.z) < 3);
  Object.assign(player, { x: chair.home.x - 1.1, y: GROUND, z: chair.home.z });
  draw();
  assert.ok(!use.hidden && !use.disabled);
  assert.equal(use.querySelector('.label').textContent, '坐上轮椅');
  assert.notEqual(marker.material.color.getHex(), farColor);
  ride();
  assert.equal(chair.rider, player); assert.equal(mapped('chair'), false);
  assert.equal(marker.visible, false);
  assert.equal(use.querySelector('.label').textContent, '下车');
  assert.equal(get('dash-action').querySelector('.label').textContent, '长按冲撞');
  assert.ok(get('jump-action').disabled && !jetpack.equipped);
  ride();
  assert.ok(mapped('chair') && !get('jump-action').disabled && !player.seated);
  assert.ok(marker.visible);
  Object.assign(player, jetpack.home);
  ride();
  assert.ok(jetpack.equipped && !mapped('jetpack') && mapped('chair') && !get('fuel-readout').hidden);
  Object.assign(player, { x: chair.home.x - 1.1, y: GROUND, z: chair.home.z });
  ride();
  assert.ok(!jetpack.equipped && !chair.rider, 'a worn pack is removed before changing vehicles');
  const ramp = PRACTICE_SURFACES.find(s => s.kind === 'ramp');
  const x = (ramp.x0 + ramp.x1) / 2, z = (ramp.z0 + ramp.z1) / 2, y = topAt(ramp, x, z);
  chair.body.position.set(x, y + 0.40, z);
  chair.body.quaternion.setFromEuler(0, 1.2, 0);
  draw();
  const normal = new THREE.Vector3(0, 1, 0).applyQuaternion(marker.getWorldQuaternion(new THREE.Quaternion()));
  assert.ok(normal.distanceTo(new THREE.Vector3(-ramp.slopeX, 1, -ramp.slopeZ).normalize()) < 1e-6);
  assert.ok(marker.getWorldPosition(new THREE.Vector3()).distanceTo(new THREE.Vector3(x, y + 0.02, z)) < 1e-6);
  chair.grounded = false; draw();
  assert.equal(marker.visible, false);
});

test('E at the practice dummy opens a paused, repeatable roster editor and otherwise still picks up weapons', t => {
  const { scene, session, get, draw } = practiceFixture(t);
  const interact = () => session.step({ ...idle, commands: ['pickup'] }, 0);
  const plus = get('sparring-plus'), minus = get('sparring-minus'), apply = get('sparring-apply');
  const stop = get('sparring-stop'), pickup = get('pickup'), number = get('sparring-number');
  assert.equal(session.peers.length, 0);
  interact(); draw();
  assert.equal(session.items.find(item => item.kind === 'branch').state, 'held');
  assert.equal(session.paused, false);
  Object.assign(session.player, { x: -1.1, y: GROUND, z: TARGET.z + 0.8 });
  session.step({ ...idle, z: 1 }, 0); draw();
  assert.equal(pickup.querySelector('.label').textContent, '点按换成铲子');
  assert.equal(pickup.querySelector('.hold-hint').textContent, '长按放下树枝');
  assert.equal(pickup.disabled, false);
  const shovel = session.items.find(item => item.kind === 'shovel');
  const spot = shovel.marker.position.clone();
  interact(); assert.equal(session.blocked, false);
  assert.equal(shovel.state, 'held');
  const exchanged = session.items.find(item => item.kind === 'branch');
  assert.ok(exchanged.marker.visible && exchanged.mesh.parent === scene);
  assert.ok(exchanged.marker.position.distanceTo(spot) < 1e-6);
  session.step({ ...idle, x: 1, z: -1 }, 0); draw();
  assert.equal(pickup.querySelector('.label').textContent, '点按添加陪练');
  assert.equal(pickup.querySelector('.hold-hint').textContent, '长按放下铲子');
  assert.equal(pickup.disabled, false);
  session.step({ ...idle, commands: ['discard'] }, 0); draw();
  assert.equal(session.paused, false);
  assert.equal(shovel.state, 'ground');
  assert.equal(pickup.querySelector('.label').textContent, '添加陪练');
  assert.ok(pickup.querySelector('.hold-hint').hidden);
  session.step({ ...idle, z: 1 }, 0); interact();
  assert.equal(shovel.state, 'held');
  session.step({ ...idle, x: 1, z: -1 }, 0);
  session.player.y += 1; interact();
  assert.equal(session.blocked, false);
  session.player.y = GROUND;
  session.step({ ...idle, commands: ['pickup', 'discard'] }, STEP);
  assert.ok(session.blocked && session.paused && minus.disabled && stop.disabled);
  const before = { ...session.player };
  session.step({ x: 1, z: 1, commands: ['jump', 'discard'] }, 1);
  assert.deepEqual(session.player, before);
  assert.equal(shovel.state, 'held');
  for (let i = 0; i < 6; i++) plus.click();
  assert.ok(plus.disabled); assert.equal(number.textContent, '5 名');
  minus.click();
  assert.equal(session.peers.length, 0);
  apply.click(); draw();
  assert.ok(!session.paused && document.activeElement === get('game'));
  assert.equal(session.peers.length, 4);
  assert.equal(pickup.querySelector('.label').textContent, '点按调整陪练');
  const first = session.peers[0], peerBefore = { ...first };
  interact(); minus.click(); session.step(idle, 2);
  assert.deepEqual(first, peerBefore);
  get('sparring-back').click(); interact();
  assert.equal(number.textContent, '4 名');
  plus.click(); apply.click();
  assert.equal(session.peers.length, 5); assert.equal(session.peers[0], first);
  interact(); minus.click(); minus.click(); apply.click();
  assert.equal(session.peers.length, 3);
  interact(); stop.click(); draw();
  assert.equal(session.peers.length, 0);
  assert.equal(get('play-mode').textContent, '练习模式 · 仅假人');
  interact(); assert.ok(stop.disabled && minus.disabled);
});

test('the five-opponent play session creates separate dolls, labels and map markers and resets the rematch', t => {
  const { scene, hud, session, get, camera } = sessionFixture(t, { botCount: 5 });
  const models = scene.children.flatMap(root => root.children.filter(m => m.isSkinnedMesh && !m.material.map && m.name === 'Clay sparring doll'));
  assert.equal(new Set(models.map(m => m.skeleton)).size, 5);
  assert.equal(new Set(models.map(m => m.material.color.getHex())).size, 5);
  assert.equal(session.peers.length, 5);
  assert.equal(get('bout-team').textContent, '陪练 5 / 5');
  assert.deepEqual([get('bot-label'), ...hud.children].map(node => node.textContent),
    ['陪练 1', '陪练 2', '陪练 3', '陪练 4', '陪练 5']);
  for (let i = 0; i < 1800 && get('bout-result').hidden; i++) {
    session.step(idle, STEP);
    session.update(STEP, camera, 900, 600);
  }
  assert.equal(get('bout-verdict').textContent, '落败');
  get('bout-again').dispatchEvent(new Event('click'));
  session.update(STEP, camera, 900, 600);
  assert.ok(get('bout-result').hidden && session.blocked);
  assert.equal(session.peers.length, 5);
  assert.equal(hud.children.length, 4);
});

test('the campaign chant readout counts real seconds even when the drink wears off mid-cast', t => {
  let bout;
  const advance = RingBout.prototype.advance;
  t.mock.method(RingBout.prototype, 'advance', function (...args) {
    bout = this;
    return advance.apply(this, args);
  });
  const { get, session, camera } = sessionFixture(t, { stage: CAMPAIGN[3] });
  session.step(idle, STEP);
  for (const bot of bout.bots) bot.brain.think = () => idle;
  while (bout.phase === 'ready') session.step(idle, STEP);
  bout.you.inventory.take('spellbook');
  const held = { ...idle, attackHeld: true }, label = get('attack').querySelector('.label');
  for (const [boostLeft, total] of [[0, '2'], [15, '1.6'], [0.4, '1.9']]) {
    bout.you.boostLeft = boostLeft;
    session.step({ ...held, commands: ['attack'] }, STEP);
    for (let i = 1; i < 45; i++) session.step(held, STEP);
    session.update(STEP, camera, 900, 600);
    assert.equal(label.textContent, '吟唱 0.5 / ' + total + ' 秒');
    session.step({ ...idle, commands: ['attackUp'] }, STEP);
  }
});

test('the campaign belt exchanges a full selected slot and keeps holstered weapons until one is selected', t => {
  let bout;
  const advance = RingBout.prototype.advance;
  t.mock.method(RingBout.prototype, 'advance', function (...args) {
    bout = this;
    return advance.apply(this, args);
  });
  const { get, scene, session, camera } = sessionFixture(t, { stage: CAMPAIGN[1] });
  const tick = (commands = []) => { session.step({ ...idle, commands }, STEP); session.update(STEP, camera, 900, 600); };
  const slot = get('slot1'), pickup = get('pickup');
  assert.deepEqual([slot.hidden, get('slot2').hidden, get('slot3').hidden], [false, true, true]);
  assert.ok(slot.classes.get('empty') && slot.disabled && pickup.hidden);
  tick();
  for (const bot of bout.bots) bot.brain.think = () => idle;
  while (bout.phase === 'ready') tick();
  bout.drinks.cans.length = 0;
  const branch = bout.groundWeapons.find(drop => drop.kind === 'branch');
  move(bout.you, branch.x, branch.y, branch.z);
  tick(['pickup']);
  assert.equal(slot.attributes.get('aria-label'), '第 1 格，树枝');
  assert.equal(slot.attributes.get('aria-pressed'), 'true');
  assert.ok(!pickup.hidden && !pickup.disabled && pickup.classes.get('can-drop'));
  assert.equal(pickup.querySelector('.label').textContent, '长按放下树枝');
  const stone = bout.groundWeapons.find(drop => drop.kind === 'stone');
  move(bout.you, stone.x, stone.y, stone.z);
  tick();
  assert.equal(pickup.querySelector('.label').textContent, '点按换成石头');
  assert.equal(pickup.querySelector('.hold-hint').textContent, '长按放下树枝');
  tick(['pickup']);
  assert.equal(bout.you.weapon, 'stone');
  const old = bout.groundWeapons.at(-1);
  assert.deepEqual([old.kind, old.x, old.z], ['branch', stone.x, stone.z]);
  assert.ok(!bout.groundWeapons.includes(stone));
  tick(['slot1']);
  assert.equal(bout.you.weapon, 'fist');
  assert.equal(get('pickup').disabled, true);
  assert.equal(get('pickup').querySelector('.label').textContent, '先选中要替换的武器');
  assert.ok(!pickup.classes.get('can-drop') && pickup.querySelector('.hold-hint').hidden);
  tick(['pickup']);
  assert.deepEqual(bout.you.inventory.slots, ['stone']);
  tick(['slot1', 'pickup']);
  assert.equal(bout.you.weapon, 'branch');
  tick(['discard']);
  assert.equal(bout.projectiles.length, 0);
  const drop = bout.groundWeapons.at(-1);
  assert.equal(drop.kind, 'branch');
  assert.ok(Math.hypot(drop.x - bout.you.player.x, drop.z - bout.you.player.z) < 0.55);
  assert.ok(scene.getObjectByName('Ground branch'));
  assert.ok(slot.classes.get('empty'));
  tick(['pickup']);
  assert.equal(slot.attributes.get('aria-label'), '第 1 格，石头');
  tick(['tap']);
  for (let i = 0; i < 90 && bout.you.weapon !== 'fist'; i++) tick();
  assert.ok(slot.classes.get('empty') && !pickup.classes.get('can-drop'));
  assert.equal(slot.attributes.get('aria-label'), '第 1 格，空栏位');
  bout.you.inventory.take('stone');
  bout.random = () => 0;
  bout.tryDisarm(bout.you, 45, 50, 1, 0);
  tick();
  assert.equal(get('weapon-loss').textContent, '石头被击落');
  assert.equal(get('weapon-loss').hidden, false);
});

test('campaign results retry, advance all five stages in the same scene and restart from the finale', t => {
  const changes = [];
  let bout;
  const advance = RingBout.prototype.advance;
  t.mock.method(RingBout.prototype, 'advance', function (...args) {
    bout = this;
    return advance.apply(this, args);
  });
  const { get, scene, session, camera } = sessionFixture(t, {
    stage: CAMPAIGN[0], onStageChange(stage) { changes.push(stage.number); },
  });
  const hero = scene.getObjectByName('YS');
  function tick() { session.step(idle, STEP); session.update(STEP, camera, 900, 600); }
  function result(victory) {
    tick();
    while (bout.phase === 'ready') tick();
    if (victory) for (const bot of bout.bots) overboard(bot);
    else overboard(bout.you);
    for (let i = 0; i < 100 && get('bout-result').hidden; i++) tick();
    assert.equal(get('bout-result').hidden, false);
  }
  for (const stage of CAMPAIGN) {
    assert.equal(session.peers.length, stage.number);
    assert.equal(session.items.filter(item => item.kind === 'chair').length, stage.vehicles.filter(v => v.kind === 'wheelchair').length);
    assert.equal(session.items.filter(item => item.kind === 'jetpack').length, stage.vehicles.filter(v => v.kind === 'jetpack').length);
    assert.equal(session.items.filter(item => isWeapon(item.kind)).length, stage.weapons.length);
    if (stage.number === 1) {
      result(false);
      assert.equal(get('bout-again').textContent, '重试本关');
      get('bout-again').dispatchEvent(new Event('click'));
      assert.deepEqual(changes, []);
    }
    result(true);
    assert.equal(bout.you.inventory.slots.length, [1, 1, 2, 2, 3][stage.number - 1]);
    if ([2, 4].includes(stage.number)) assert.match(get('bout-verdict').textContent, /已解锁/);
    assert.equal(get('bout-again').textContent, stage.number === 5 ? '再战第一关' : '进入下一关');
    get('bout-again').dispatchEvent(new Event('click'));
    tick();
    assert.ok(get('bout-result').hidden && session.blocked);
    assert.equal(scene.getObjectByName('YS'), hero);
    assert.ok(!bout.you.hasBranch && bout.you.stones === 0);
  }
  assert.equal(bout.you.inventory.slots.length, 3);
  assert.deepEqual(changes, [2, 3, 4, 5, 1]);
  assert.equal(session.peers.length, 1);
  assert.equal(scene.getObjectByName('Wheelchair').visible, false);
});
