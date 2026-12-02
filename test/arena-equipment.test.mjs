import assert from 'node:assert/strict';
import test from 'node:test';
import { CargoNavigation } from '../src/cargo-navigation.mjs';
import { BOOST_FORCE, BOOST_SECONDS, BOOST_SPEED, DrinkDrops, SIP_SECONDS } from '../src/energy.mjs';
import { makeInput } from '../src/input.mjs';
import { RingBout } from '../src/ring-bout.mjs';
import { FLOOR_GROUP, STEP, impact } from '../src/ring-physics.mjs';
import {
  BOUT_SURFACES,
  CARGO_ROUTES,
  RING_DECK,
  RING_Z,
  floorAt,
  seededRandom,
  surfaceAt,
} from '../src/world.mjs';

const still = { x: 0, z: 0, commands: [] };
const ticks = (bout, count, intent = still) => {
  for (let i = 0; i < count; i++) bout.advance(intent, STEP);
};

function startBout(quiet = true) {
  const bout = new RingBout(seededRandom(98));
  if (quiet) bout.brain.think = () => still;
  while (bout.phase === 'ready') bout.advance(still, STEP);
  return bout;
}

function aim(from, to) {
  const x = to.x - from.x,
    z = to.z - from.z,
    distance = Math.hypot(x, z);
  return { x: x / distance, z: z / distance, commands: [] };
}

function moveTo(fighter, x, floor, z) {
  const dx = x - fighter.player.x,
    dy = floor - fighter.player.y,
    dz = z - fighter.player.z;
  for (const body of Object.values(fighter.parts)) {
    body.position.x += dx;
    body.position.y += dy;
    body.position.z += dz;
    body.previousPosition.copy(body.position);
    body.aabbNeedsUpdate = true;
  }
  fighter.readPose();
}

function mount(bout) {
  const chair = bout.chair,
    you = bout.you;
  assert.equal(chair.canMount(you), false);
  for (let i = 0; i < 160 && !chair.canMount(you); i++)
    bout.advance(aim(you.player, chair.body.position), STEP);
  bout.advance({ ...still, commands: ['ride'] }, STEP);
  assert.equal(chair.rider, you);
  assert.ok(you.seated);
  assert.ok(bout.world.constraints.includes(chair.joint));
}

test('both cargo routes require a jump onto the low platform and a second jump across the gap', () => {
  for (const { step, high } of CARGO_ROUTES) {
    const bout = startBout(),
      you = bout.you;
    const goal = { player: { x: (high.x0 + high.x1) / 2, y: high.y, z: (high.z0 + high.z1) / 2 } };
    const nav = new CargoNavigation();
    let landedLow = false,
      landedHigh = false,
      takeoffs = 0;
    for (let i = 0; i < 900 && !landedHigh; i++) {
      const intent = nav.approach(you, goal) ?? still;
      const readyToJump = you.grounded && you.jumpLock === 0;
      bout.advance(intent, STEP);
      if (readyToJump && you.jumpLock > 0) takeoffs++;
      const p = you.player,
        floor = surfaceAt(p.x, p.z, BOUT_SURFACES);
      if (you.grounded && floor === step && Math.abs(p.y - step.y) < 0.15) landedLow = true;
      if (you.grounded && floor === high && Math.abs(p.y - high.y) < 0.15) landedHigh = true;
    }
    assert.ok(landedLow && landedHigh && takeoffs >= 2);
    assert.equal(bout.winner, null);

    const walking = startBout(),
      direction = Math.sign(goal.player.z - RING_Z);
    const edge = direction === 1 ? step.z0 : step.z1;
    moveTo(walking.you, (step.x0 + step.x1) / 2, RING_DECK.y, edge - 1.25 * direction);
    ticks(walking, 160, { ...still, z: direction });
    assert.ok((walking.you.player.z - edge) * direction < 0.1);
    assert.ok(walking.you.player.y < RING_DECK.y + 0.24);
  }
});

test('the live sparring AI follows an opponent onto the high platform and can land a hit there', () => {
  const bout = startBout(false),
    high = CARGO_ROUTES[0].high;
  moveTo(bout.you, (high.x0 + high.x1) / 2, high.y, (high.z0 + high.z1) / 2);
  let climbed = false;
  for (let i = 0; i < 1100 && !bout.hits.some((h) => h.onPlayer); i++) {
    bout.advance(still, STEP);
    if (bout.bot.grounded && Math.abs(bout.bot.player.y - high.y) < 0.16) climbed = true;
  }
  assert.ok(climbed);
  assert.ok(bout.hits.some((hit) => hit.onPlayer && hit.point.y > high.y));
});

test('drink drops use reachable floors, refill after a delay and stay out of reach from the floor below', () => {
  const bout = startBout(),
    supplies = bout.drinks;
  assert.equal(supplies.cans.length, 2);
  const first = supplies.nearest(bout.you);
  assert.ok(first);
  const raised = supplies.cans.find((can) => can.y > RING_DECK.y + 1);
  assert.ok(raised);
  assert.equal(supplies.nearest({ player: { ...raised, y: RING_DECK.y }, hasDrink: false }), null);
  assert.equal(supplies.nearest({ player: raised, hasDrink: false }), raised);
  bout.advance({ ...still, commands: ['pickup'] }, STEP);
  assert.ok(!supplies.cans.includes(first) && bout.you.hasDrink);
  assert.equal(supplies.nearest(bout.you), null);
  supplies.tick(6);
  assert.equal(supplies.cans.length, 1);
  for (let i = 0; i < 9; i++) supplies.tick(12);
  assert.equal(supplies.cans.length, 3);
  for (const can of supplies.cans) assert.equal(can.y, floorAt(can.x, can.z, BOUT_SURFACES));
  const other = new DrinkDrops(bout.you.player, seededRandom(3));
  assert.notEqual(other.cans[0].x, first.x);
});

test('a tap attacks with the equipped weapon; only a continuous five-second hold consumes the can', () => {
  const bout = startBout(),
    you = bout.you;
  bout.advance({ ...still, commands: ['pickup', 'branch', 'attack'], attackHeld: true }, STEP);
  ticks(bout, 6, { ...still, attackHeld: true });
  bout.advance({ ...still, commands: ['attackUp'] }, STEP);
  assert.equal(you.attack.kind, 'branch');
  assert.ok(you.hasDrink && !you.drinking);
  ticks(bout, 70);
  bout.advance({ ...still, commands: ['attack'], attackHeld: true }, STEP);
  ticks(bout, 355, { ...still, attackHeld: true });
  bout.advance({ ...still, commands: ['attackUp'] }, STEP);
  assert.ok(you.hasDrink && !you.attack && !you.drinking);
  assert.equal(you.sipTime, 0);
  assert.equal(you.boostLeft, 0);

  bout.advance({ ...still, commands: ['attack'], attackHeld: true }, STEP);
  ticks(bout, Math.round(SIP_SECONDS / STEP) - 2, { ...still, attackHeld: true });
  assert.ok(you.hasDrink && you.drinking && you.boostLeft === 0);
  ticks(bout, 1, { ...still, attackHeld: true });
  assert.ok(!you.hasDrink && !you.drinking);
  assert.equal(you.weapon, 'branch');
  assert.equal(you.boostLeft, BOOST_SECONDS);
  assert.equal(you.speedScale, BOOST_SPEED);
  assert.equal(you.attackPower, BOOST_FORCE);
  bout.advance({ ...still, commands: ['attackUp'] }, STEP);
  assert.equal(you.attack, null);
  ticks(bout, Math.ceil(BOOST_SECONDS / STEP));
  assert.equal(you.boostLeft, 0);
  assert.equal(you.speedScale, 1);
  assert.equal(you.attackPower, 1);
});

test('energy increases measured running speed and the physical impulse delivered to the target', () => {
  function trial(boosted) {
    const bout = startBout(),
      { you, bot } = bout;
    if (boosted) you.boostLeft = BOOST_SECONDS;
    ticks(bout, 76, { ...still, x: 1 });
    const runSpeed = you.core.velocity.x;
    const previous = bot.core.velocity.clone();
    impact(bot, you, 'heavy', { body: bot.core, point: bot.core.position.clone() }, { x: 0, z: 1 });
    return { runSpeed, delta: bot.core.velocity.vsub(previous) };
  }
  const plain = trial(false),
    boosted = trial(true);
  assert.ok(boosted.runSpeed > plain.runSpeed * 1.25);
  assert.ok(Math.abs(boosted.delta.z / plain.delta.z - BOOST_FORCE) < 0.01);
  assert.ok(Math.abs(boosted.delta.y / plain.delta.y - BOOST_FORCE) < 0.001);
});

test('F seats and releases the rider; holding sprint accelerates, releasing it brakes', () => {
  const bout = startBout(),
    { you, chair } = bout;
  mount(bout);
  assert.equal(chair.body.collisionFilterMask & you.group, 0);
  ticks(bout, 18);
  bout.advance({ ...still, commands: ['jump', 'dash'], dashHeld: true }, STEP);
  assert.equal(you.jumpLock, 0);
  assert.ok(chair.charge < 0.04 && !chair.ramming);
  ticks(bout, 77, { ...still, dashHeld: true });
  assert.equal(chair.charge, 1);
  assert.ok(chair.ramming && chair.speed > 6 && chair.roll > 2);
  const hip = you.core.pointToWorldFrame(chair.joint.pivotB);
  assert.ok(hip.distanceTo(chair.body.pointToWorldFrame(chair.joint.pivotA)) < 0.07);
  ticks(bout, 66);
  assert.ok(!chair.ramming && chair.speed < 1);
  assert.equal(chair.charge, 0);
  bout.advance({ ...still, commands: ['ride'] }, STEP);
  assert.equal(you.seated, false);
  assert.equal(chair.rider, null);
  assert.equal(chair.joint, null);
  assert.equal(bout.world.constraints.length, 10);
  assert.ok(chair.body.collisionFilterMask & you.group);
  assert.ok(Object.values(you.parts).every((body) => (body.collisionFilterMask & FLOOR_GROUP) !== 0));
  assert.ok(Math.abs(you.player.y - floorAt(you.player.x, you.player.z, BOUT_SURFACES)) < 0.18);
  assert.ok(Math.hypot(you.player.x - chair.body.position.x, you.player.z - chair.body.position.z) > 0.9);
});

test('a charged physical wheelchair contact imparts momentum and an off-deck rider loses the bout', () => {
  const bout = startBout(),
    { you, bot, chair } = bout;
  mount(bout);
  const start = bot.core.position.clone();
  for (let i = 0; i < 260 && !bout.hits.some((h) => h.kind === 'ram'); i++)
    bout.advance({ ...aim(chair.body.position, bot.player), dashHeld: true }, STEP);
  const hits = bout.hits.filter((h) => h.kind === 'ram');
  assert.equal(hits.length, 1);
  assert.ok(!hits[0].onPlayer && hits[0].part && bot.stagger > 0.5);
  assert.ok(Math.hypot(bot.core.velocity.x, bot.core.velocity.z) > 4);
  ticks(bout, 12);
  assert.ok(bot.core.position.distanceTo(start) > 0.45);
  assert.equal(bout.hits.filter((h) => h.kind === 'ram').length, 1);
  assert.ok(you.seated);

  const fall = startBout();
  mount(fall);
  for (let i = 0; i < 410 && !fall.winner; i++) fall.advance({ ...still, x: -1, dashHeld: true }, STEP);
  assert.equal(fall.winner, 'bot');
  fall.reset();
  assert.equal(fall.you.seated, false);
  assert.equal(fall.chair.rider, null);
  assert.equal(fall.you.boostLeft, 0);
  assert.equal(fall.drinks.cans.length, 2);
});

test('keyboard and simultaneous touch controls distinguish hold, release and cancellation', (t) => {
  const oldWindow = globalThis.window,
    oldDocument = globalThis.document;
  const win = (globalThis.window = new EventTarget()),
    doc = (globalThis.document = new EventTarget());
  t.after(() => {
    if (oldWindow === undefined) delete globalThis.window;
    else globalThis.window = oldWindow;
    if (oldDocument === undefined) delete globalThis.document;
    else globalThis.document = oldDocument;
  });
  const button = (command) =>
    Object.assign(new EventTarget(), { dataset: { command }, setPointerCapture() {} });
  const pad = Object.assign(button(''), {
    querySelector: () => ({ style: {} }),
    classList: { add() {}, remove() {} },
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 100, height: 100 }),
  });
  const attack = button('attack'),
    dash = button('dash');
  const input = makeInput(pad, [attack, dash], () => false, true);
  const emit = (target, type, props = {}) =>
    target.dispatchEvent(Object.assign(new Event(type, { cancelable: true }), props));
  emit(win, 'keydown', { code: 'KeyF' });
  emit(win, 'keydown', { code: 'KeyJ' });
  emit(win, 'keydown', { code: 'KeyJ', repeat: true });
  emit(attack, 'pointerdown', { pointerId: 12, button: 0 });
  assert.deepEqual(input.read().commands, ['ride', 'attack']);
  emit(win, 'keyup', { code: 'KeyJ' });
  assert.ok(input.read().attackHeld);
  emit(pad, 'pointerdown', { pointerId: 4, button: 0, clientX: 82, clientY: 50 });
  emit(dash, 'pointerdown', { pointerId: 15, button: 0 });
  const moving = input.read();
  assert.ok(moving.attackHeld && moving.dashHeld && moving.x === 1);
  assert.deepEqual(moving.commands, ['dash']);
  emit(attack, 'pointerup', { pointerId: 12 });
  emit(attack, 'lostpointercapture', { pointerId: 12 });
  assert.deepEqual(input.read().commands, ['attackUp']);
  assert.ok(!input.read().attackHeld && input.read().dashHeld);
  emit(attack, 'pointerdown', { pointerId: 18, button: 0 });
  emit(win, 'pointercancel', { pointerId: 18 });
  assert.deepEqual(input.read().commands, ['attack', 'cancelHold']);
  emit(win, 'keydown', { code: 'ShiftLeft' });
  emit(win, 'pointerup', { pointerId: 15 });
  assert.ok(input.read().dashHeld);
  emit(win, 'keydown', { code: 'KeyJ' });
  input.read();
  emit(win, 'blur');
  const reset = input.read();
  assert.deepEqual(reset.commands, ['cancelHold']);
  assert.ok(!reset.attackHeld && !reset.dashHeld && reset.x === 0 && reset.z === 0);
});
