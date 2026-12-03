import assert from 'node:assert/strict';
import test from 'node:test';
import { CargoNavigation } from '../src/cargo-navigation.mjs';
import { CAMPAIGN, afterBattle } from '../src/campaign.mjs';
import { BOOST_ATTACK_RATE, BOOST_FORCE, BOOST_HIT_TAKEN, BOOST_SECONDS, BOOST_SPEED, DrinkDrops, SIP_SECONDS } from '../src/energy.mjs';
import { makeInput } from '../src/input.mjs';
import { JET_FUEL_CAPACITY } from '../src/jetpack.mjs';
import { CHANT_SECONDS } from '../src/match-rules.mjs';
import { RingBout } from '../src/ring-bout.mjs';
import { FLOOR_GROUP, HEAVY_COOLDOWN, HEAVY_MISS_RECOVERY, STEP, STRIKES, impact } from '../src/ring-physics.mjs';
import {
  BOUT_SURFACES,
  CARGO_ROUTES,
  JUMP_ISLAND,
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

function landWithOneJump(bout, tier, x, z) {
  const cx = (tier.x0 + tier.x1) / 2, cz = (tier.z0 + tier.z1) / 2;
  const { you } = bout;
  bout.advance({ x, z, commands: ['jump'] }, STEP);
  let settled = 0;
  for (let i = 0; i < 140 && bout.phase === 'fight'; i++) {
    const p = you.player;
    const moving = (cx - p.x) * x + (cz - p.z) * z > 0.25;
    bout.advance(moving ? { x, z, commands: [] } : still, STEP);
    const onTop = surfaceAt(p.x, p.z, BOUT_SURFACES) === tier && Math.abs(p.y - tier.y) < 0.15;
    settled = onTop && you.grounded ? settled + 1 : 0;
    if (settled >= 8) return true;
  }
  return false;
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

test('a player pressed against any cargo platform can jump onto it in a live AI bout', () => {
  for (const route of CARGO_ROUTES) {
    for (const tier of [route.step, route.high]) {
      const bout = startBout(false);
      const z = Math.sign((tier.z0 + tier.z1) / 2 - RING_Z);
      const edge = z > 0 ? tier.z0 : tier.z1;
      moveTo(bout.you, (tier.x0 + tier.x1) / 2, RING_DECK.y, edge - z * 0.65);
      ticks(bout, 40, { ...still, z });
      assert.ok(bout.you.player.y < RING_DECK.y + 0.15);
      assert.ok(landWithOneJump(bout, tier, 0, z), tier.kind + ' at z=' + edge);
    }
  }
});

test('one directional jump from rest on either low platform clears the gap', () => {
  for (const { step, high } of CARGO_ROUTES) {
    const bout = startBout();
    const x = Math.sign(high.x0 - step.x0);
    const edge = x > 0 ? step.x1 : step.x0;
    moveTo(bout.you, edge - x * 0.85, step.y, (step.z0 + step.z1) / 2);
    ticks(bout, 20);
    assert.ok(landWithOneJump(bout, high, x, 0));
  }
});

test('both banks of the independent pontoon are reachable with one normal jump, and AI follows both ways', () => {
  for (const east of [true, false]) {
    const bank = east ? RING_DECK : JUMP_ISLAND, destination = east ? JUMP_ISLAND : RING_DECK;
    const lip = east ? bank.x1 : bank.x0, sign = east ? 1 : -1;
    const bout = startBout();
    moveTo(bout.you, lip - sign * 0.85, bank.y, RING_Z);
    ticks(bout, 20);
    assert.ok(landWithOneJump(bout, destination, sign, 0));
    const live = startBout(false);
    moveTo(live.you, east ? destination.x0 + 2.25 : destination.x1 - 3, destination.y, RING_Z);
    moveTo(live.bot, lip - sign * 1.6, bank.y, RING_Z + 1.0);
    let landed = false;
    for (let i = 0; i < 400 && live.phase === 'fight'; i++) {
      live.advance(still, STEP);
      const p = live.bot.player;
      if (live.bot.grounded && surfaceAt(p.x, p.z, BOUT_SURFACES) === destination && Math.abs(p.y - destination.y) < 0.15) {
        landed = true; break;
      }
    }
    assert.ok(landed, east ? 'AI reaches pontoon' : 'AI returns to deck');
  }
  assert.equal(floorAt((RING_DECK.x1 + JUMP_ISLAND.x0) / 2, RING_Z, BOUT_SURFACES), -Infinity);
});

test('five campaign stages start empty-handed, use floor loot and progress only on victory', () => {
  const layouts = new Set();
  for (const [i, stage] of CAMPAIGN.entries()) {
    const bout = new RingBout(seededRandom(98), 5, stage);
    assert.equal(bout.bots.length, i + 1);
    layouts.add(JSON.stringify([stage.weapons, stage.vehicles]));
    assert.equal(Boolean(bout.chair), i >= 2);
    assert.equal(Boolean(bout.jetpack), i >= 3);
    for (const item of [...stage.weapons, ...stage.vehicles]) {
      assert.ok(Number.isFinite(item.y));
      assert.equal(item.y, floorAt(item.x, item.z, BOUT_SURFACES));
    }
    for (const fighter of [bout.you, ...bout.bots]) {
      assert.equal(fighter.inventory.slots.length, [1, 1, 2, 2, 3][i]);
      fighter.command('branch', still); fighter.command('stone', still);
      assert.deepEqual([fighter.weapon, fighter.hasBranch, fighter.stones], ['fist', false, 0]);
    }
    for (const bot of bout.bots) bot.brain.think = () => still;
    while (bout.phase === 'ready') bout.advance(still, STEP);
    for (const kind of new Set(stage.weapons.map(item => item.kind))) {
      const item = bout.groundWeapons.find(drop => drop.kind === kind);
      if (bout.you.inventory.full) bout.advance({ ...still, commands: ['discard'] }, STEP);
      moveTo(bout.you, item.x, item.y, item.z);
      bout.advance({ ...still, commands: ['pickup'] }, STEP);
      assert.equal(bout.you.weapon, kind);
      assert.ok(!bout.groundWeapons.includes(item));
      if (kind === 'stone') {
        bout.advance({ ...still, commands: ['tap'] }, STEP);
        ticks(bout, Math.ceil(STRIKES.stone.time / STEP) + 1);
        assert.equal(bout.you.stones, 0);
        assert.equal(bout.projectiles.filter(drop => drop.kind === 'stone').length, 1);
      }
    }
    for (const bot of bout.bots) moveTo(bot, RING_DECK.x0 - 2, RING_DECK.y - 3, RING_Z);
    ticks(bout, 10);
    assert.equal(bout.winner, 'you');
    assert.equal(afterBattle(stage, bout.winner).level, i === 4 ? 1 : i + 2);
    for (const result of ['bot', 'draw']) assert.equal(afterBattle(stage, result).level, i + 1);
    bout.reset();
    assert.equal(bout.groundWeapons.length, stage.weapons.length);
    assert.ok(bout.you.stones === 0 && !bout.you.hasBranch);
  }
  assert.equal(layouts.size, 5);
});

test('a tap just before landing on cargo triggers one jump, and a midair tap expires', () => {
  const bout = startBout(), { you } = bout, tier = CARGO_ROUTES[0].step;
  moveTo(you, (tier.x0 + tier.x1) / 2, tier.y + 0.65, (tier.z0 + tier.z1) / 2);
  for (let i = 0; i < 60 && you.player.y > tier.y + 0.16; i++) bout.advance(still, STEP);
  assert.ok(!you.grounded && you.core.velocity.y < -1);
  bout.advance({ ...still, commands: ['jump'] }, STEP);
  for (let i = 0; i < 14 && you.jumpLock === 0; i++) bout.advance(still, STEP);
  assert.ok(you.jumpLock > 0 && you.core.velocity.y > 4);
  ticks(bout, 26);
  assert.ok(!you.grounded && you.jumpLock === 0 && you.player.y > tier.y + 0.8);
  bout.advance({ ...still, commands: ['jump'] }, STEP);
  for (let i = 0; i < 125; i++) {
    assert.equal(you.jumpLock, 0);
    bout.advance(still, STEP);
  }
  assert.ok(Math.abs(you.player.y - tier.y) < 0.15 && you.grounded);
});

test('a single tap just after stepping off the edge of a cargo platform still takes off', () => {
  const { step } = CARGO_ROUTES[0], bout = startBout(), { you } = bout;
  moveTo(you, step.x1 - 0.75, step.y, (step.z0 + step.z1) / 2);
  ticks(bout, 10);
  const run = { ...still, x: 1 };
  for (let i = 0; i < 90 && (you.player.x <= step.x1 || you.grounded); i++) bout.advance(run, STEP);
  assert.ok(!you.grounded && you.player.y > step.y - 0.12);
  bout.advance({ ...run, commands: ['jump'] }, STEP);
  assert.ok(you.jumpLock > 0 && you.core.velocity.y > 4);
});

test('both cargo routes support the two jumps via the low platform and block walking up its wall', () => {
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
  you.inventory.take('branch');
  bout.advance({ ...still, commands: ['pickup', 'attack'], attackHeld: true }, STEP);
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
  assert.equal(you.attackTimeIn(1), BOOST_ATTACK_RATE);
  assert.equal(you.hitTakenScale, BOOST_HIT_TAKEN);
  bout.advance({ ...still, commands: ['attackUp'] }, STEP);
  assert.equal(you.attack, null);
  ticks(bout, Math.ceil(BOOST_SECONDS / STEP));
  assert.equal(you.boostLeft, 0);
  assert.equal(you.speedScale, 1);
  assert.equal(you.attackPower, 1);
  assert.equal(you.attackTimeIn(1), 1);
  assert.equal(you.hitTakenScale, 1);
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

test('energy speeds up swings, heavy recovery and projectile release for the remaining boost time', () => {
  for (const [kind, boost] of [['fist', 15], ['heavy', 15], ['heavy', 0.5], ['crossbow', 15], ['spellbook', 15], ['spellbook', 0.5]]) {
    const bout = startBout(), { you, bot } = bout;
    moveTo(bot, RING_DECK.x0 + 1, RING_DECK.y, RING_Z);
    you.boostLeft = boost;
    if (kind !== 'fist' && kind !== 'heavy') you.inventory.take(kind);
    const held = { ...still, attackHeld: true };
    const seconds = base => base - Math.min(boost, base / BOOST_ATTACK_RATE) * (BOOST_ATTACK_RATE - 1);
    let frames = 0, firedAt = 0;
    do {
      const commands = frames === 0 ? [kind === 'heavy' ? 'heavy' : 'attack'] : [];
      bout.advance({ ...held, commands }, STEP);
      frames++;
      if (frames === 1) {
        assert.equal(you.attack.kind, kind);
        if (kind === 'heavy') assert.ok(Math.abs(you.heavyCooldown + STEP - seconds(HEAVY_COOLDOWN)) < 1e-8);
      }
      if (!firedAt && you.attack?.released) {
        firedAt = frames * STEP;
        assert.equal((bout.bolts[0] ?? bout.fireballs[0]).power, BOOST_FORCE);
      }
    } while (you.attack && frames < 320);
    const strike = STRIKES[kind];
    assert.ok(Math.abs(frames * STEP - seconds(strike.time)) <= STEP + 1e-8, kind);
    if (kind === 'crossbow' || kind === 'spellbook')
      assert.ok(Math.abs(firedAt - seconds(strike.from * strike.time)) <= STEP + 1e-8, kind);
    if (kind === 'heavy')
      assert.ok(Math.abs(you.heavyRecovery - HEAVY_MISS_RECOVERY / (you.boostLeft ? BOOST_ATTACK_RATE : 1)) < 1e-8);
  }
});

test('energy absorbs melee and projectile knockback, lift and hitstun and helps retain the held weapon', () => {
  function hit(kind, boosted) {
    const bout = new RingBout(seededRandom(98)), { you, bot } = bout;
    you.inventory.take('branch');
    if (boosted) you.boostLeft = BOOST_SECONDS;
    bout.random = () => 0.31;
    bout.registerHit(bot, you, kind, { body: you.core, point: you.core.position.clone(), part: 'trunk' }, { x: 0, z: 8 });
    return you;
  }
  for (const kind of ['heavy', 'stone', 'bolt', 'fireball', 'ram']) {
    const plain = hit(kind, false), boosted = hit(kind, true);
    for (const axis of ['y', 'z'])
      assert.ok(Math.abs(boosted.core.velocity[axis] / plain.core.velocity[axis] - BOOST_HIT_TAKEN) < 1e-8, kind);
    assert.equal(boosted.stagger, plain.stagger * BOOST_HIT_TAKEN);
    if (kind === 'heavy') {
      assert.equal(plain.weapon, 'fist');
      assert.equal(boosted.weapon, 'branch');
    }
  }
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

test('the campaign spellbook can be cast from a rolling chair, interrupted and cast again without dismounting', () => {
  const bout = new RingBout(seededRandom(13), 1, CAMPAIGN[3]), { you, chair } = bout;
  for (const bot of bout.bots) bot.brain.think = () => still;
  while (bout.phase === 'ready') ticks(bout, 1);
  const book = bout.groundWeapons.find(drop => drop.kind === 'spellbook');
  moveTo(you, book.x, book.y, book.z);
  bout.advance({ ...still, commands: ['pickup'] }, STEP);
  assert.equal(you.weapon, 'spellbook');
  const spot = chair.body.position;
  moveTo(you, spot.x - 1, floorAt(spot.x - 1, spot.z, BOUT_SURFACES), spot.z);
  ticks(bout, 15);
  bout.advance({ ...still, commands: ['ride'] }, STEP);
  assert.equal(chair.rider, you);
  ticks(bout, 20, { ...still, x: Math.sin(chair.heading), z: Math.cos(chair.heading), dashHeld: true });
  assert.ok(chair.speed > 1);
  const held = { ...still, x: 1, dashHeld: true, attackHeld: true };
  bout.advance({ ...held, commands: ['attack'] }, STEP);
  assert.ok(you.chanting);
  bout.advance({ ...still, commands: ['attackUp'] }, STEP);
  assert.ok(!you.chanting && !bout.fireballs.length && you.seated);
  const x = spot.x, z = spot.z, yaw = chair.heading;
  bout.advance({ ...held, commands: ['attack'] }, STEP);
  bout.advance({ ...held, commands: ['ride'] }, STEP);
  ticks(bout, Math.round(CHANT_SECONDS / STEP) - 3, held);
  assert.ok(you.chanting && you.seated && !chair.ramming && !bout.fireballs.length);
  assert.ok(Math.hypot(spot.x - x, spot.z - z) < 0.05 && Math.cos(chair.heading - yaw) > 0.999);
  ticks(bout, 1, held);
  assert.equal(bout.fireballs.length, 1);
  const [ball] = bout.fireballs;
  assert.equal(ball.owner, you);
  assert.ok(Math.cos(Math.atan2(ball.vx, ball.vz) - yaw) > 0.999 && !you.chanting && you.seated);
  ticks(bout, 15, held);
  assert.ok(chair.speed > 0.5 && you.weapon === 'spellbook');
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

for (const ringControls of [false, true]) test('keyboard and touch holds survive mixed inputs in ' +
  (ringControls ? 'campaign' : 'online'), (t) => {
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
    dash = button('dash'), jump = button('jump');
  const input = makeInput(pad, [attack, dash, jump], () => false, ringControls);
  const emit = (target, type, props = {}) =>
    target.dispatchEvent(Object.assign(new Event(type, { cancelable: true }), props));
  emit(win, 'keydown', { code: 'KeyF' });
  emit(win, 'keydown', { code: 'KeyJ' });
  emit(win, 'keydown', { code: 'KeyJ', repeat: true });
  assert.equal(emit(attack, 'pointerdown', { pointerId: 12, button: 0 }), false);
  assert.deepEqual(input.read().commands, ringControls ? ['ride', 'attack'] : ['attack']);
  emit(win, 'keyup', { code: 'KeyJ' });
  assert.ok(input.read().attackHeld);
  emit(pad, 'pointerdown', { pointerId: 4, button: 0, clientX: 82, clientY: 50 });
  assert.equal(emit(dash, 'pointerdown', { pointerId: 15, button: 0 }), !ringControls);
  const moving = input.read();
  assert.ok(moving.attackHeld && moving.dashHeld === ringControls && moving.x === 1);
  assert.deepEqual(moving.commands, ['dash']);
  emit(attack, 'pointerup', { pointerId: 12 });
  emit(attack, 'lostpointercapture', { pointerId: 12 });
  assert.deepEqual(input.read().commands, ['attackUp']);
  assert.ok(!input.read().attackHeld && input.read().dashHeld === ringControls);
  emit(attack, 'pointerdown', { pointerId: 18, button: 0 });
  emit(win, 'pointercancel', { pointerId: 18 });
  assert.deepEqual(input.read().commands, ['attack', 'cancelHold']);
  emit(win, 'keydown', { code: 'ShiftLeft' });
  emit(win, 'pointerup', { pointerId: 15 });
  assert.equal(input.read().dashHeld, ringControls);
  emit(win, 'keydown', { code: 'KeyJ' });
  input.read();
  emit(win, 'blur');
  doc.hidden = true; emit(doc, 'visibilitychange'); doc.hidden = false;
  const reset = input.read();
  assert.deepEqual(reset.commands, ['cancelHold']);
  assert.ok(!reset.attackHeld && !reset.dashHeld && reset.x === 0 && reset.z === 0);
  emit(win, 'keydown', { code: 'Space' });
  emit(win, 'keydown', { code: 'Space', repeat: true });
  assert.deepEqual(input.read().commands, ['jump']);
  assert.equal(input.read().jumpHeld, ringControls);
  emit(jump, 'pointerdown', { pointerId: 19, button: 0 });
  emit(win, 'keyup', { code: 'Space' });
  assert.equal(input.read().jumpHeld, ringControls);
  emit(win, 'pointercancel', { pointerId: 19 });
  assert.equal(input.read().jumpHeld, false);
  const practice = makeInput(pad, [jump], () => false, false, true);
  emit(win, 'keydown', { code: 'KeyF' });
  emit(win, 'keydown', { code: 'Space' });
  assert.deepEqual(practice.read().commands, ['ride', 'jump']);
  assert.equal(practice.read().jumpHeld, true);
  emit(win, 'keydown', { code: 'ShiftLeft' });
  assert.equal(practice.read().dashHeld, true);
  practice.pause();
  assert.equal(practice.read().jumpHeld, false);
  assert.equal(practice.read().dashHeld, false);
  emit(win, 'keyup', { code: 'Space' });
  emit(jump, 'pointerdown', { pointerId: 20, button: 0 });
  assert.equal(practice.read().jumpHeld, true);
  emit(win, 'blur');
  assert.equal(practice.read().jumpHeld, false);
});

test('the jetpack flies across the real water gap, lands on the pontoon and shares F with the chair', () => {
  const bout = startBout(), { you, jetpack, chair } = bout;
  moveTo(you, jetpack.position.x, jetpack.position.y, jetpack.position.z);
  ticks(bout, 30);
  bout.advance({ ...still, commands: ['ride'] }, STEP);
  assert.equal(jetpack.equipped, true);
  assert.ok(!you.seated && !chair.rider);
  moveTo(you, RING_DECK.x1 - 2.3, RING_DECK.y, RING_Z);
  ticks(bout, 30);
  bout.advance({ ...still, x: 1, commands: ['jump'], jumpHeld: true }, STEP);
  const target = (JUMP_ISLAND.x0 + JUMP_ISLAND.x1) / 2;
  let crossed = false;
  for (let i = 0; i < 150 && you.player.x < target - 0.9; i++) {
    bout.advance({ ...still, x: 1, jumpHeld: true }, STEP);
    if (you.player.x > RING_DECK.x1 && you.player.x < JUMP_ISLAND.x0 && jetpack.thrusting) crossed = true;
  }
  ticks(bout, 55, { ...still, jumpHeld: true });
  assert.ok(crossed && jetpack.fuel < JET_FUEL_CAPACITY && you.player.y > JUMP_ISLAND.y + 3);
  assert.ok(you.player.y < jetpack.ceiling + 0.2);
  bout.advance({ ...still, commands: ['ride'] }, STEP);
  assert.equal(jetpack.equipped, true, 'can only take it off after landing');
  assert.equal(jetpack.thrusting, false);
  const landedFuel = jetpack.fuel;
  ticks(bout, 120);
  assert.equal(jetpack.fuel, landedFuel);
  assert.ok(you.grounded && Math.abs(you.player.y - JUMP_ISLAND.y) < 0.08);
  assert.equal(bout.phase, 'fight');
  const parked = chair.body.position;
  moveTo(you, parked.x + 1.1, RING_DECK.y, parked.z);
  ticks(bout, 30);
  bout.advance({ ...still, commands: ['ride'] }, STEP);
  assert.ok(!jetpack.equipped && !you.seated);
  moveTo(you, parked.x - 1.1, RING_DECK.y, parked.z);
  ticks(bout, 30);
  bout.advance({ ...still, commands: ['ride', 'jump'], jumpHeld: true }, STEP);
  assert.ok(you.seated && !jetpack.thrusting);
  bout.reset();
  assert.ok(!bout.jetpack.equipped && bout.jetpack.fuel === JET_FUEL_CAPACITY);
});

test('holding an empty jetpack over open water still loses the bout', () => {
  const bout = startBout(), { you, jetpack } = bout;
  moveTo(you, jetpack.home.x, jetpack.home.y, jetpack.home.z);
  ticks(bout, 30);
  bout.advance({ ...still, commands: ['ride'] }, STEP);
  assert.ok(jetpack.equipped);
  bout.advance({ ...still, commands: ['jump'], jumpHeld: true }, STEP);
  ticks(bout, 630, { ...still, jumpHeld: true });
  moveTo(you, RING_DECK.x0 - 3, you.player.y, RING_Z);
  ticks(bout, 280, { ...still, jumpHeld: true });
  assert.equal(jetpack.fuel, 0);
  assert.ok(you.out && !jetpack.thrusting);
  assert.equal(bout.winner, 'bot');
});

test('a stronger hit can disarm the held weapon while the same roll keeps it after a light hit', () => {
  for (const defender of ['you', 'bot']) {
    const bout = startBout(), target = bout[defender], attacker = target === bout.you ? bout.bot : bout.you;
    target.inventory.take('branch');
    const hit = kind => bout.registerHit(attacker, target, kind,
      { body: target.core, point: target.core.position.clone(), part: 'trunk' }, { x: 1, z: 0 });
    bout.random = () => 0.27;
    hit('fist');
    assert.equal(target.weapon, 'branch');
    hit('heavy');
    assert.equal(target.weapon, 'fist');
    assert.deepEqual(bout.projectiles.map(item => [item.kind, item.spent]), [['branch', true]]);
    hit('heavy');
    assert.equal(bout.projectiles.length, 1);
  }
});

test('resting contacts keep the weapon, a hard landing shakes it free and it can be picked back up', () => {
  const bout = new RingBout(seededRandom(98), 1, CAMPAIGN[0], 2), { you } = bout;
  bout.bot.brain.think = () => still;
  while (bout.phase === 'ready') bout.tick(still);
  bout.drinks.cans.length = 0;
  bout.groundWeapons = [];
  let rolls = 0;
  bout.random = () => { rolls++; return 0; };
  you.inventory.take('stone');
  you.inventory.take('branch');
  ticks(bout, 120);
  assert.equal(rolls, 0);
  moveTo(you, you.player.x, you.player.y + 3.4, you.player.z);
  ticks(bout, 190);
  assert.equal(rolls, 1);
  assert.deepEqual(you.inventory.slots, ['stone', null]);
  const [drop] = bout.projectiles;
  assert.ok(drop.kind === 'branch' && drop.spent && drop.landed);
  moveTo(you, drop.body.position.x, RING_DECK.y, drop.body.position.z);
  bout.advance({ ...still, commands: ['pickup'] }, STEP);
  assert.deepEqual(you.inventory.slots, ['stone', 'branch']);
  assert.ok(!bout.world.bodies.includes(drop.body));
});

test('discarding the drink in hand cancels drinking and leaves a recoverable can', () => {
  const bout = startBout(), { you } = bout;
  you.inventory.take('branch');
  bout.advance({ ...still, commands: ['pickup', 'attack'], attackHeld: true }, STEP);
  assert.ok(you.drinking);
  const before = bout.drinks.cans.length;
  bout.advance({ ...still, x: 1, commands: ['discard'], attackHeld: true }, STEP);
  assert.ok(!you.hasDrink && !you.drinking && you.weapon === 'branch');
  assert.equal(bout.projectiles.length, 0);
  assert.equal(bout.drinks.cans.length, before + 1);
  const can = bout.drinks.cans.at(-1);
  assert.ok(Math.hypot(can.x - you.player.x, can.z - you.player.z) < 0.55);
  bout.advance({ ...still, commands: ['pickup'] }, STEP);
  assert.ok(you.hasDrink && you.weapon === 'branch');
});
