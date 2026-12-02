import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { RingBout } from '../src/ring-bout.mjs';
import { makeRingSession } from '../src/ring-session.mjs';
import { HEAVY_COOLDOWN, HEAVY_MISS_RECOVERY, STEP } from '../src/ring-physics.mjs';
import { RING_DECK, RING_X, RING_Z, seededRandom } from '../src/world.mjs';
import { setupMenu, soloURL } from '../src/menu.mjs';

const idle = { x: 0, z: 0, commands: [] };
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

test('the menu selection starts the chosen number of opponents on file and hosted URLs', t => {
  const prior = globalThis.document;
  t.after(() => { if (prior) globalThis.document = prior; else delete globalThis.document; });
  for (const href of ['file:///game/index.html', 'https://chunfield.github.io/ys-survivor/']) {
    const nodes = new Map();
    const getElementById = id => {
      if (!nodes.has(id)) nodes.set(id, Object.assign(new EventTarget(), { value: '1' }));
      return nodes.get(id);
    };
    globalThis.document = { getElementById };
    setupMenu(href);
    const count = getElementById('sparring-count');
    for (const n of ['5', '3', '1']) {
      count.value = n;
      count.dispatchEvent(new Event('change'));
      const url = new URL(getElementById('choose-solo').href);
      assert.equal(url.pathname, new URL(href).pathname);
      assert.equal(url.searchParams.get('mode'), 'solo');
      assert.equal(new RingBout(Math.random, url.searchParams.get('bots')).bots.length, Number(n));
    }
  }
});

test('one through five opponents spawn separately and only the last elimination wins', () => {
  const entry = 'https://chunfield.github.io/ys-survivor/';
  for (let count = 1; count <= 5; count++) {
    const url = soloURL(entry, count);
    const b = fight(url.searchParams.get('bots'));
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
    step(b, kind === 'heavy' ? ['heavy'] : ['stone','attack']);
    let hit = false;
    for (let i = 0; i < 135; i++) {
      step(b);
      hit ||= target.stagger > 0;
      assert.equal(you.heavyRecovery, 0);
    }
    assert.ok(hit, kind);
    assert.equal(b.hits.filter(h => h.kind === kind && !h.onPlayer).length, 1);
    b.throwStone(target);
    const mask = b.rocks.at(-1).body.collisionFilterMask;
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

test('a mounted YS can ram a later opponent after the first has been eliminated', () => {
  const b = fight(3), { chair, you } = b, target = b.bots[2];
  const spot = { ...b.bot.player };
  overboard(b.bot); step(b);
  move(target, spot.x, spot.y, spot.z);
  const steer = (from, to) => {
    const dx = to.x - from.x, dz = to.z - from.z, length = Math.hypot(dx, dz) || 1;
    return { ...idle, x: dx / length, z: dz / length };
  };
  for (let i = 0; i < 160 && !chair.canMount(you); i++)
    b.advance(steer(you.player, chair.body.position), STEP);
  step(b, ['ride']);
  assert.equal(chair.rider, you);
  for (let i = 0; i < 260 && target.stagger === 0; i++)
    b.advance({ ...steer(chair.body.position, target.player), dashHeld: true }, STEP);
  assert.ok(target.stagger > 0.5);
  assert.equal(b.hits.filter(h => h.kind === 'ram').length, 1);
});

test('the five-opponent play session creates separate dolls, labels and map markers and resets the rematch', t => {
  class Control extends EventTarget {
    children = [];
    hidden = true;
    style = { setProperty() {} };
    classList = { toggle() {} };
    querySelector() { return this.label ??= new Control(); }
    querySelectorAll() { return []; }
    setAttribute() {}
    removeAttribute() {}
    cloneNode() { return new Control(); }
    append(child) { this.children.push(child); }
    focus() {}
  }
  const nodes = new Map(), prior = globalThis.document;
  const get = id => {
    if (!nodes.has(id)) nodes.set(id, new Control());
    return nodes.get(id);
  };
  globalThis.document = { getElementById: get };
  t.after(() => { if (prior) globalThis.document = prior; else delete globalThis.document; });
  const body = new THREE.Group(), source = new THREE.Group();
  source.add(new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshLambertMaterial()));
  body.add(source);
  const scene = new THREE.Scene(), hud = get('hud');
  const session = makeRingSession({ scene, actor: { body, height: 1.8 }, hud, botCount: 5, calm: true, resetInput() {} });
  const camera = new THREE.OrthographicCamera(-15, 15, 12, -12, 0.1, 100);
  const aim = new THREE.Vector3();
  assert.ok(session.frameCamera(aim, 1.5) >= 10.6);
  camera.position.copy(aim).add(new THREE.Vector3(0, 12, 15)); camera.lookAt(aim);
  session.update(STEP, camera, 900, 600);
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
