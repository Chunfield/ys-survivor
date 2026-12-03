import { Body, Box, Sphere, Vec3 } from 'cannon-es';
import { BOUT_SURFACES, JUMP_ISLAND, RING_DECK, RING_X, RING_Z, dropAtFeet, floorAt, safeDrop, sparringCount } from './world.mjs';
import { disarmChance, IMPACT_COOLDOWN, isWeapon } from './inventory.mjs';
import { advanceBolts, fireBolt, stickBolt } from './bolts.mjs';
import { advanceFireballs, castFireball } from './fireballs.mjs';
import { CROSSBOW_FIRE_RATE_SCALE, WEAPONS, shovelImpact, usesAttackHold } from './match-rules.mjs';
import { stageCapacity } from './campaign.mjs';
import { DrinkDrops } from './energy.mjs';
import { Wheelchair } from './wheelchair.mjs';
import { Jetpack } from './jetpack.mjs';
import { CargoNavigation } from './cargo-navigation.mjs';
import {
  FLOOR_GROUP,
  FIGHTER_GROUPS,
  PLAYER_GROUP,
  THROWN_GROUP,
  STEP,
  STRIKES,
  Puppet,
  impact,
  makeRingWorld,
  strikeContact, sweepParts,
} from './ring-physics.mjs';

const up = new Vec3(0, 1, 0);
const STILL = { x: 0, z: 0, commands: [] };
const between = (n, a, b) => Math.max(a, Math.min(n, b));
const dropLine = RING_DECK.y - 0.46;

function margin(bank, x, z) {
  return Math.min(x - bank.x0, bank.x1 - x, z - bank.z0, bank.z1 - z);
}
export function edgeDistance(x, z) {
  return Math.max(margin(RING_DECK, x, z), margin(JUMP_ISLAND, x, z));
}

class SparringAI {
  constructor(slot, enemy) {
    this.slot = slot;
    this.lane = [0, 1, -1, 1.7, -1.7][slot];
    this.attackInterval = enemy?.attackInterval ?? 1;
    this.counterWindow = enemy ? 0.18 : Infinity;
    this.wait = (0.5 + slot * 0.12) * this.attackInterval;
    this.time = 0;
    this.turn = 0;
    this.navigation = new CargoNavigation();
  }
  waitAfterAttack(kind, interval) {
    this.wait = Math.max(interval, STRIKES[kind].time) * this.attackInterval;
  }
  think(bot, foe, dt, supplies, allies = [], weapons = null) {
    this.time += dt;
    this.wait -= bot.attackTimeIn(dt);
    const p = bot.core.position,
      q = foe.core.position;
    const dx = q.x - p.x,
      dz = q.z - p.z,
      d = Math.hypot(dx, dz) || 1;
    const nearEdge = edgeDistance(p.x, p.z),
      threatened = edgeDistance(q.x, q.z) < 1.85;
    const nx = dx / d,
      nz = dz / d;
    if (bot.chanting) {
      const ahead = floorAt(p.x + nx * 0.8, p.z + nz * 0.8, BOUT_SURFACES);
      const advance = d > 5 && Math.abs(ahead - bot.player.y) < 0.25;
      return { x: advance ? nx : 0, z: advance ? nz : 0, commands: [], attackHeld: true };
    }
    const climb = this.navigation.approach(bot, foe);
    if (climb) return climb;
    const bank = p.x >= JUMP_ISLAND.x0 ? JUMP_ISLAND : RING_DECK;
    if (weapons && !bot.locked && !bot.inventory.slots.some(isWeapon) && d > 1.75) {
      let best = Math.min(4.2, d + 0.5), goal;
      for (const item of weapons) {
        if (!isWeapon(item.kind) || margin(bank, item.x, item.z) < 0 || Math.abs(item.y - bot.player.y) > 0.4) continue;
        const range = Math.hypot(item.x - p.x, item.z - p.z);
        if (range < best) { best = range; goal = item; }
      }
      if (goal) return { x: (goal.x - p.x) / (best || 1), z: (goal.z - p.z) / (best || 1),
        commands: best < 1.12 ? ['pickup'] : [] };
    }
    if (weapons && !bot.locked && this.wait <= 0 && d > 1.65 && d < 11.5) {
      const ranged = ['spellbook', 'crossbow'].find(kind => bot.inventory.slots.includes(kind));
      if (ranged) {
        this.waitAfterAttack(ranged, ranged === 'spellbook' ? 1.6 : 1.03 / CROSSBOW_FIRE_RATE_SCALE);
        return { x: 0, z: 0, facing: Math.atan2(dx, dz), attackHeld: ranged === 'spellbook', commands: [ranged, 'tap'] };
      }
    }
    if (weapons && bot.stones && !bot.locked && this.wait <= 0 && d > 2.1 && d < 5.6 && Math.abs(q.y - p.y) < 1) {
      this.waitAfterAttack('stone', 1.1);
      return { x: 0, z: 0, facing: Math.atan2(dx, dz), commands: ['stone', 'tap'] };
    }
    if (bot.hasDrink && d > 4.3 && (bot.drinking || !bot.boostLeft)) {
      return {
        x: 0,
        z: 0,
        facing: Math.atan2(dx, dz),
        attackHeld: true,
        commands: bot.drinking ? [] : usesAttackHold(bot.weapon) ? ['fist', 'attack'] : ['attack'],
      };
    }
    if (this.time > 7 && d > 4.5 && !bot.boostLeft && supplies?.nearest(bot))
      return { x: 0, z: 0, commands: ['pickup'] };
    let x = nx,
      z = nz;
    const windup = foe.attack?.kind === 'heavy' && foe.attack.age > 0.11 &&
      foe.attack.age < STRIKES.heavy.time * STRIKES.heavy.from;
    const facingBot = -nx * Math.sin(foe.heading) - nz * Math.cos(foe.heading);
    const evading = windup && facingBot > 0.45 && d < 2.15 && nearEdge > 1.1;
    if (evading) {
      // Choose the escape side with more deck behind it after seeing the wind-up.
      const left = edgeDistance(p.x + nz * 1.6, p.z - nx * 1.6);
      const right = edgeDistance(p.x - nz * 1.6, p.z + nx * 1.6);
      const side = left >= right ? 1 : -1;
      x = nz * side;
      z = -nx * side;
    } else if (d > 1.65) {
      const rx = q.x - RING_X,
        rz = q.z - RING_Z,
        r = Math.hypot(rx, rz) || 1;
      const lead = Math.min(0.24, d * 0.055);
      x = dx + between(foe.core.velocity.x * lead, -1, 1) - (0.85 * rx - this.lane * rz) / r;
      z = dz + between(foe.core.velocity.z * lead, -1, 1) - (0.85 * rz + this.lane * rx) / r;
    } else if (d < 1.02) {
      x = nx * 0.22;
      z = nz * 0.22;
    }
    for (const ally of allies) {
      if (ally === bot) continue;
      const sx = p.x - ally.player.x, sz = p.z - ally.player.z;
      const spacing = Math.hypot(sx, sz);
      if (spacing > 0.001 && spacing < 1.25) {
        x += sx * (1.25 - spacing) / spacing;
        z += sz * (1.25 - spacing) / spacing;
      }
    }
    const length = Math.max(1, Math.hypot(x, z));
    x /= length;
    z /= length;
    const predictedX = p.x + bot.core.velocity.x * 0.18,
      predictedZ = p.z + bot.core.velocity.z * 0.18;
    if (predictedX < bank.x0 + 0.82) x = Math.max(0.75, x);
    else if (predictedX > bank.x1 - 0.82) x = Math.min(-0.75, x);
    if (predictedZ < bank.z0 + 0.82) z = Math.max(0.75, z);
    else if (predictedZ > bank.z1 - 0.82) z = Math.min(-0.75, z);
    const commands = [];
    const nextFloor = floorAt(p.x + x * 0.82, p.z + z * 0.82, BOUT_SURFACES);
    if (bot.grounded && nextFloor > bot.player.y + 0.34) {
      if (nextFloor - bot.player.y < 1.25) commands.push('jump');
      else {
        x = 0;
        z = Math.sign(RING_Z - p.z) || 1;
      }
    }
    const punish = foe.heavyRecovery > 0.12;
    if (!evading && (this.wait <= 0 || (punish && this.wait <= this.counterWindow)) && !bot.locked && bot.upright > 0.62 &&
        d < (punish ? 1.66 : 1.49) && Math.abs(p.y - q.y) < 0.95) {
      this.turn++;
      const push = bot.canHeavy && (threatened || punish || this.turn % 3 === 0) && d < 1.38;
      if (push) {
        commands.push('heavy');
        this.waitAfterAttack('heavy', 1.08);
      } else {
        let kind = 'fist';
        if (bot.inventory.slots.includes('shovel')) kind = 'shovel';
        else if (bot.inventory.slots.includes('bajijia')) kind = 'bajijia';
        else if (bot.hasBranch && (weapons || punish || this.turn % 3 === 0)) kind = 'branch';
        commands.push(kind, 'tap');
        this.waitAfterAttack(kind, 0.54 + 0.10 * Math.sin(this.time * 2 + this.slot));
      }
    }
    return { x, z, facing: Math.atan2(dx, dz), commands };
  }
}

export class RingBout {
  constructor(random = Math.random, botCount = 1, stage = null, unlockedSlots = 1) {
    this.random = random;
    this.unlockedSlots = unlockedSlots;
    this.nextShot = 1;
    this.stage = stage;
    this.botCount = stage?.number ?? sparringCount(botCount);
    this.reset();
  }
  get bot() { return this.bots[0]; }
  get brain() { return this.bot.brain; }
  reset(stage = this.stage) {
    this.stage = stage;
    if (stage) this.botCount = stage.number;
    const { world, deck } = makeRingWorld();
    this.world = world;
    this.deck = deck;
    const capacity = stageCapacity(stage?.number ?? 1);
    this.you = new Puppet(world, -1, 0, Math.max(capacity, this.unlockedSlots));
    this.bots = Array.from({ length: this.botCount }, (_, slot) => {
      const bot = new Puppet(world, 1, slot, capacity, stage?.enemy);
      bot.brain = new SparringAI(slot, stage?.enemy);
      return bot;
    });
    this.activeBots = [...this.bots];
    this.drinks = new DrinkDrops(this.you.player, this.random);
    this.groundWeapons = [...(this.stage?.weapons ?? [])];
    const parking = this.stage?.vehicles.find(v => v.kind === 'wheelchair');
    this.chair = !this.stage || parking ? new Wheelchair(world, parking) : null;
    const packSpawn = stage ? stage.vehicles.find(v => v.kind === 'jetpack') : { x: RING_X - 2.2, z: RING_Z - 3.15 };
    this.jetpack = packSpawn ? new Jetpack(packSpawn, BOUT_SURFACES) : null;
    this.projectiles = [];
    this.bolts = [];
    this.fireballs = [];
    this.hits = [];
    this.pending = [];
    this.phase = 'ready';
    this.timer = 1.55;
    this.winner = null;
    this.carry = 0;
    this.pause = 0;
  }
  advance(input, dt) {
    if (this.phase === 'fight') this.pending.push(...input.commands);
    this.carry += Math.min(0.1, dt);
    while (this.carry + 1e-9 >= STEP) {
      this.carry -= STEP;
      // Preserve a short tap across render frames and across hit-stop.
      const commands = this.pause > 0 ? [] : this.pending.splice(0);
      this.tick({ x: input.x, z: input.z, attackHeld: input.attackHeld, dashHeld: input.dashHeld,
        jumpHeld: input.jumpHeld, commands });
    }
  }
  vehicleInReach() {
    const f = this.you, p = f.player;
    if (f.seated) return this.chair;
    if (this.jetpack?.equipped) return this.jetpack;
    const chair = this.chair?.canMount(f) ? this.chair : null;
    if (f.locked || !this.jetpack?.canToggle(p, f.grounded)) return chair;
    if (chair && Math.hypot(p.x - chair.body.position.x, p.z - chair.body.position.z) < this.jetpack.distanceTo(p)) return chair;
    return this.jetpack;
  }
  useVehicle() {
    const vehicle = this.vehicleInReach(), f = this.you;
    if (!vehicle || f.chanting || f.attack?.charging) return;
    if (vehicle === this.jetpack) {
      if (!f.locked) vehicle.toggle(f.player, f.grounded, f.heading);
    } else vehicle.toggle(f, this.activeBots);
  }
  nearestPickup(fighter, includeFull = false) {
    const feet = fighter.player, room = includeFull || !fighter.inventory.full || fighter.inventory.selected >= 0;
    let nearest = null, best = 1.4;
    function consider(kind, item, position, source) {
      if (kind === 'drink' ? fighter.hasDrink : !room) return;
      if (Math.abs(feet.y - position.y) > 0.65) return;
      const d = Math.hypot(feet.x - position.x, feet.z - position.z);
      if (d < best) { best = d; nearest = { kind, item, source }; }
    }
    const can = this.drinks.nearest(fighter);
    if (can) consider('drink', can, can, 'can');
    for (const item of this.groundWeapons) consider(item.kind, item, item, 'ground');
    for (const item of this.projectiles) {
      if (item.landed) consider(item.kind, item, item.body.position, 'projectile');
    }
    return nearest;
  }
  pickUp(fighter) {
    if (fighter.locked || fighter.out) return;
    const pickup = this.nearestPickup(fighter);
    if (!pickup) return;
    if (pickup.source === 'can') { this.drinks.take(fighter, pickup.item); return; }
    const previous = fighter.inventory.collectGround(pickup.kind);
    if (previous === undefined) return;
    const position = pickup.source === 'ground' ? pickup.item : pickup.item.body.position;
    if (pickup.source === 'ground') this.groundWeapons = this.groundWeapons.filter(item => item !== pickup.item);
    else {
      this.world.removeBody(pickup.item.body);
      this.projectiles.splice(this.projectiles.indexOf(pickup.item), 1);
    }
    if (previous) {
      const spot = safeDrop({ x: position.x, z: position.z }, 0.35, BOUT_SURFACES);
      this.groundWeapons = [...this.groundWeapons, { kind: previous, ...spot, y: floorAt(spot.x, spot.z, BOUT_SURFACES) }];
    }
  }
  launch(fighter, kind, heading, speed, lift, damaging) {
    const box = WEAPONS[kind]?.box, nx = Math.sin(heading), nz = Math.cos(heading);
    const enemies = fighter === this.you ? FIGHTER_GROUPS & ~PLAYER_GROUP : PLAYER_GROUP;
    const body = new Body({
      mass: kind === 'shovel' ? 0.86 : box ? 0.48 : 0.67,
      shape: box ? new Box(new Vec3(...box)) : new Sphere(0.155),
      linearDamping: 0.24, angularDamping: 0.35, collisionFilterGroup: THROWN_GROUP,
      collisionFilterMask: FLOOR_GROUP | (damaging ? enemies : 0),
    });
    body.position.set(fighter.hand.x + nx * 0.2, fighter.hand.y + 0.07, fighter.hand.z + nz * 0.2);
    body.quaternion.setFromAxisAngle(up, heading);
    body.previousPosition.copy(body.position); body.previousQuaternion.copy(body.quaternion);
    body.velocity.set(nx * speed + 0.45 * fighter.core.velocity.x, lift + 0.25 * fighter.core.velocity.y,
      nz * speed + 0.45 * fighter.core.velocity.z);
    body.angularVelocity.set(nz * 9, box ? 5 : 2, -nx * 9);
    this.world.addBody(body);
    this.projectiles.push({ kind, body, owner: fighter, power: fighter.attack?.power ?? fighter.attackPower,
      incoming: body.velocity.clone(), spent: !damaging, landed: false });
  }
  shoot(fighter) {
    const targets = fighter === this.you ? this.activeBots.map(bot => bot.player) : [this.you.player];
    const power = fighter.attack?.power ?? fighter.attackPower;
    if (fighter.weapon === 'spellbook') {
      this.fireballs.push(castFireball(this.nextShot++, fighter, fighter.player, fighter.heading, targets, power));
    } else if (fighter.weapon === 'crossbow') {
      this.bolts.push(fireBolt(this.nextShot++, fighter, fighter.player, fighter.heading, targets, power, this.random));
    }
  }
  stepShots() {
    const trace = (shot, end, radius = 0.045) => {
      let first = null;
      for (const target of shot.owner === this.you ? this.activeBots : [this.you]) {
        if (target.out) continue;
        const hit = sweepParts(target, shot, end, radius);
        if (hit && (!first || hit.fraction < first.fraction)) first = { ...hit, target };
      }
      return first;
    };
    if (this.bolts.length) advanceBolts(this.bolts, STEP, BOUT_SURFACES, trace, (bolt, hit) => {
      const incoming = new Vec3(bolt.vx, bolt.vy, bolt.vz);
      const p = hit.body.pointToLocalFrame(hit.point), d = hit.body.vectorToLocalFrame(incoming);
      const multiplier = stickBolt(hit.target.bolts, bolt.id, { part: hit.part, x: p.x, y: p.y, z: p.z, dx: d.x, dy: d.y, dz: d.z });
      this.registerHit(bolt.owner, hit.target, 'bolt', hit, incoming, false, bolt.power, multiplier);
    });
    if (this.fireballs.length) advanceFireballs(this.fireballs, STEP, BOUT_SURFACES, trace, (ball, hit) => {
      this.registerHit(ball.owner, hit.target, 'fireball', hit, new Vec3(ball.vx, ball.vy, ball.vz), false, ball.power);
    });
  }
  throwStone(fighter) {
    if (fighter.weapon !== 'stone') return;
    this.launch(fighter, fighter.inventory.release(), fighter.heading, 9.6, 2.45, true);
  }
  discard(fighter) {
    if (fighter.locked || fighter.out) return;
    const nearbyItems = this.groundWeapons.concat(this.drinks.cans,
      this.projectiles.filter(item => item.landed).map(item => item.body.position));
    const spot = dropAtFeet(fighter.player, fighter.heading, BOUT_SURFACES, nearbyItems);
    if (fighter.hasDrink && (fighter.drinking || fighter.weapon === 'fist')) {
      fighter.stopDrinking(); fighter.hasDrink = false;
      this.drinks.cans.push(spot);
    } else {
      const kind = fighter.inventory.release();
      if (kind) this.groundWeapons = [...this.groundWeapons, { kind, ...spot }];
    }
  }
  tryDisarm(fighter, damage, impulse, dx, dz) {
    if (fighter.weapon === 'fist' || fighter.out || fighter.drinking || (damage === 0 && fighter.disarmCooldown > 0)) return;
    fighter.disarmCooldown = IMPACT_COOLDOWN;
    if (this.random() >= disarmChance(damage, impulse)) return;
    fighter.attack = null;
    const heading = Math.hypot(dx, dz) > 0.01 ? Math.atan2(dx, dz) : fighter.heading;
    this.launch(fighter, fighter.inventory.release(true), heading, Math.min(4.8, 1.6 + impulse * 0.036), 2.35, false);
  }
  registerHit(source, target, kind, contact, direction, airborne = false, power = source.attackPower, knockback = 1, lift = knockback) {
    const impulse = impact(target, source, kind, contact, direction, airborne, power * knockback, power * lift);
    this.tryDisarm(target, STRIKES[kind].damage * power * target.hitTakenScale, impulse, direction.x, direction.z);
    this.hits.push({ kind, point: contact.point.clone(), part: contact.part, onPlayer: target === this.you });
    this.pause = Math.max(this.pause, kind === 'heavy' ? 0.05 : kind === 'branch' ? 0.028 : 0.017);
  }
  collisionDrops(fighters) {
    for (const f of fighters) {
      if (f.weapon === 'fist' || f.disarmCooldown > 0) continue;
      let strongest = 0, dx = 0, dz = 0;
      for (const c of this.world.contacts) {
        const first = c.bi.collisionFilterGroup === f.group;
        if (!first && c.bj.collisionFilterGroup !== f.group) continue;
        const other = first ? c.bj : c.bi;
        if (other.collisionFilterGroup === THROWN_GROUP) continue; // Projectiles resolve their attack once.
        const sign = first ? 1 : -1, n = c.ni;
        const v = f.incomingVelocity;
        const relative = fighters.find(peer => peer.group === other.collisionFilterGroup)?.incomingVelocity ?? other.velocity;
        const speed = ((v.x - relative.x) * n.x + (v.y - relative.y) * n.y + (v.z - relative.z) * n.z) * sign;
        if (speed < (Math.abs(n.y) > 0.7 ? 9.5 : 5.5)) continue;
        const impulse = Math.min(speed * f.core.mass, Math.abs(c.multiplier) * STEP);
        if (impulse > strongest) { strongest = impulse; dx = -sign * n.x; dz = -sign * n.z; }
      }
      if (strongest > 8) this.tryDisarm(f, 0, strongest * f.hitTakenScale, dx, dz);
    }
  }
  projectileContacts() {
    for (const item of this.projectiles) {
      for (const c of this.world.contacts) {
        if (c.bi !== item.body && c.bj !== item.body) continue;
        const other = c.bi === item.body ? c.bj : c.bi;
        if (other === this.deck) {
          item.spent = true;
          if ((c.bi === this.deck ? c.ni.y : -c.ni.y) > 0.52) item.landed = true;
          continue;
        }
        if (item.spent) continue;
        const defender = item.owner === this.you
          ? this.activeBots.find(bot => bot.group === other.collisionFilterGroup)
          : other.collisionFilterGroup === PLAYER_GROUP ? this.you : null;
        if (!defender || defender.out) continue;
        item.spent = true;
        if (this.phase !== 'fight') continue;
        const point = other.position.vadd(other === c.bi ? c.ri : c.rj);
        const part = Object.keys(defender.parts).find((key) => defender.parts[key] === other);
        this.registerHit(
          item.owner,
          defender,
          'stone',
          { body: other, point, part },
          item.incoming,
          false,
          item.power,
        );
      }
    }
    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const item = this.projectiles[i], p = item.body.position;
      if (p.y > RING_DECK.y - 2.8) continue;
      const spot = safeDrop({ x: p.x, z: p.z }, 0.45, BOUT_SURFACES);
      const drop = { ...spot, y: floorAt(spot.x, spot.z, BOUT_SURFACES) };
      this.groundWeapons = [...this.groundWeapons, { kind: item.kind, ...drop }];
      this.world.removeBody(item.body);
      this.projectiles.splice(i, 1);
    }
  }
  checkRingOut(fighters, previous) {
    let playerCrossing = Infinity, lastBotCrossing = -Infinity;
    for (let i = 0; i < fighters.length; i++) {
      const f = fighters[i], p = f.core.position;
      if (p.y > dropLine) continue;
      const crossing = between((previous[i] - dropLine) / Math.max(1e-6, previous[i] - p.y), 0, 1);
      f.out = true;
      if (f === this.you) {
        playerCrossing = crossing;
      } else {
        lastBotCrossing = Math.max(lastBotCrossing, crossing);
        for (const joint of f.joints) this.world.removeConstraint(joint);
        for (const body of Object.values(f.parts)) this.world.removeBody(body);
      }
    }
    if (lastBotCrossing !== -Infinity) this.activeBots = this.activeBots.filter(bot => !bot.out);
    if (this.activeBots.length && !this.you.out) return;
    if (this.activeBots.length) this.winner = 'bot';
    else if (Math.abs(playerCrossing - lastBotCrossing) < 0.03) this.winner = 'draw';
    else this.winner = playerCrossing < lastBotCrossing ? 'bot' : 'you';
    this.phase = 'result';
    this.jetpack?.cutEngine();
    this.timer = 0.5;
    this.pending.length = 0;
    this.fireballs.length = 0;
    for (const f of fighters) {
      f.attack = null;
      f.stopDrinking();
      f.boostLeft = 0;
    }
  }
  tick(input) {
    if (this.pause > 0) {
      this.pause = Math.max(0, this.pause - STEP);
      return;
    }
    if (this.phase === 'result' && this.timer <= 0) return;
    const active = this.phase === 'fight';
    const fighters = [this.you, ...this.activeBots];
    const previous = fighters.map((f) => f.core.position.y);
    // All brains observe the same pose and wind-up state for this physics step.
    let weapons = this.stage ? this.groundWeapons : null;
    if (weapons && this.projectiles.length) {
      weapons = weapons.concat(this.projectiles.filter(item => item.landed && isWeapon(item.kind)).map(item =>
        ({ kind: item.kind, x: item.body.position.x, y: item.body.position.y - 0.1, z: item.body.position.z })));
    }
    const intents = fighters.map(f => !active ? STILL : f === this.you ? input :
      f.brain.think(f, this.you, STEP, this.drinks, this.activeBots, weapons));
    for (let i = 0; i < fighters.length; i++) {
      const f = fighters[i], intent = intents[i];
      for (const cmd of intent.commands) {
        if (cmd === 'pickup') this.pickUp(f);
        else if (cmd === 'discard') this.discard(f);
        else if (cmd === 'ride' && f === this.you) this.useVehicle();
        else f.command(cmd, intent);
      }
      if (f === this.you) this.chair?.drive(intent, STEP, f.chanting && intent.attackHeld);
      f.drive(intent, STEP, active && f === this.you ? this.jetpack : null);
      if (active) f.drinkStep(intent.attackHeld, STEP);
      f.incomingVelocity.copy(f.core.velocity);
    }
    for (const item of this.projectiles) item.incoming.copy(item.body.velocity);
    this.world.step(STEP);
    for (const f of fighters) {
      f.grounded = this.world.contacts.some(
        (c) =>
          (c.bi === this.deck && c.bj.collisionFilterGroup === f.group && c.ni.y > 0.52) ||
          (c.bj === this.deck && c.bi.collisionFilterGroup === f.group && c.ni.y < -0.52),
      );
      f.readPose(STEP);
    }
    const rams = this.chair?.contacts(this.deck, this.activeBots) ?? [];
    if (this.you.seated) this.you.grounded = this.chair.grounded;
    if (active && rams.length) {
      const a = this.chair.heading,
        power = this.you.attackPower * between(this.chair.speed / 8.3, 0.62, 1.38);
      for (const ram of rams)
        this.registerHit(this.you, ram.target, 'ram', ram, { x: Math.sin(a), z: Math.cos(a) }, false, power);
    }
    // All swings in the same step can trade. One swing hits the closest contacted opponent.
    const hits = [];
    for (const f of fighters) {
      const attack = f.attack;
      if (!active || !attack || attack.charging) continue;
      if (f.chanting && !f.hasChantSupport) {
        f.finishAttack();
        continue;
      }
      const profile = STRIKES[attack.kind],
        t = attack.age / profile.time;
      if (attack.kind === 'stone' || attack.kind === 'crossbow' || attack.kind === 'spellbook') {
        if (!attack.released && t + 1e-9 >= profile.from) {
          if (attack.kind === 'stone') this.throwStone(f);
          else this.shoot(f);
          attack.released = true;
        }
      } else if (!attack.hit && t >= profile.from && t <= profile.to) {
        let contact = null, target, nearest = Infinity;
        for (const opponent of f === this.you ? this.activeBots : [this.you]) {
          const hit = strikeContact(f, opponent);
          if (!hit) continue;
          const distance = hit.point.distanceSquared(f.core.position);
          if (distance < nearest) { contact = hit; target = opponent; nearest = distance; }
        }
        if (contact) {
          attack.hit = true;
          const force = shovelImpact(attack.heldSeconds);
          hits.push([
            f,
            target,
            attack.kind,
            contact,
            { x: Math.sin(f.heading), z: Math.cos(f.heading) },
            attack.airborne,
            attack.power,
            force.knockback,
            force.lift,
          ]);
        }
      }
      if (t >= 1) f.finishAttack();
    }
    for (const hit of hits) this.registerHit(...hit);
    this.projectileContacts();
    if (active) {
      if (this.bolts.length || this.fireballs.length) this.stepShots();
      this.collisionDrops(fighters);
      this.drinks.tick(STEP);
      this.checkRingOut(fighters, previous);
    } else if ((this.timer -= STEP) <= 0 && this.phase === 'ready') {
      this.phase = 'fight';
    }
  }
}
