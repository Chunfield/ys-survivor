import { Body, Sphere, Vec3 } from 'cannon-es';
import { BOUT_SURFACES, RING_DECK, RING_X, RING_Z, floorAt } from './world.mjs';
import { DrinkDrops } from './energy.mjs';
import { Wheelchair } from './wheelchair.mjs';
import { CargoNavigation } from './cargo-navigation.mjs';
import {
  FLOOR_GROUP,
  ROCK_GROUP,
  STEP,
  STRIKES,
  Puppet,
  impact,
  makeRingWorld,
  strikeContact,
} from './ring-physics.mjs';

const STILL = { x: 0, z: 0, commands: [] };
const between = (n, a, b) => Math.max(a, Math.min(n, b));
const dropLine = RING_DECK.y - 0.46;

export function edgeDistance(x, z) {
  return Math.min(x - RING_DECK.x0, RING_DECK.x1 - x, z - RING_DECK.z0, RING_DECK.z1 - z);
}

class SparringAI {
  constructor() {
    this.wait = 0.72;
    this.time = 0;
    this.turn = 0;
    this.navigation = new CargoNavigation();
  }
  think(bot, foe, dt, supplies) {
    this.time += dt;
    this.wait -= dt;
    const p = bot.core.position,
      q = foe.core.position;
    const dx = q.x - p.x,
      dz = q.z - p.z,
      d = Math.hypot(dx, dz) || 1;
    const nearEdge = edgeDistance(p.x, p.z),
      threatened = edgeDistance(q.x, q.z) < 1.85;
    const nx = dx / d,
      nz = dz / d;
    const climb = this.navigation.approach(bot, foe);
    if (climb) return climb;
    if (bot.hasDrink && (d > 4 || bot.drinking)) {
      return {
        x: 0,
        z: 0,
        facing: Math.atan2(dx, dz),
        attackHeld: true,
        commands: bot.drinking ? [] : ['attack'],
      };
    }
    if (this.time > 7 && d > 4.5 && !bot.boostLeft && supplies?.nearest(bot))
      return { x: 0, z: 0, commands: ['pickup'] };
    let x = nx,
      z = nz;
    if (d > 2.7) {
      // Take the inside line so the opponent is between the bot and the nearest rail.
      const rx = q.x - RING_X,
        rz = q.z - RING_Z,
        r = Math.hypot(rx, rz) || 1;
      x = dx - (0.85 * rx) / r;
      z = dz - (0.85 * rz) / r;
    } else if (d < 1.02) {
      x = nx * 0.22;
      z = nz * 0.22;
    } else if (foe.attack?.kind === 'heavy' && foe.attack.age < 0.3 && nearEdge > 1.6) {
      const side = this.turn % 2 ? 1 : -1;
      x = nz * side;
      z = -nx * side;
    }
    const length = Math.max(1, Math.hypot(x, z));
    x /= length;
    z /= length;
    const predictedX = p.x + bot.core.velocity.x * 0.18,
      predictedZ = p.z + bot.core.velocity.z * 0.18;
    if (predictedX < RING_DECK.x0 + 0.82) x = Math.max(0.75, x);
    else if (predictedX > RING_DECK.x1 - 0.82) x = Math.min(-0.75, x);
    if (predictedZ < RING_DECK.z0 + 0.82) z = Math.max(0.75, z);
    else if (predictedZ > RING_DECK.z1 - 0.82) z = Math.min(-0.75, z);
    const commands = [];
    const nextFloor = floorAt(p.x + x * 0.82, p.z + z * 0.82, BOUT_SURFACES);
    if (bot.grounded && nextFloor > bot.player.y + 0.34) {
      if (nextFloor - bot.player.y < 1.25) commands.push('jump');
      else {
        x = 0;
        z = Math.sign(RING_Z - p.z) || 1;
      }
    }
    if (
      this.wait <= 0 &&
      !bot.attack &&
      bot.stagger < 0.08 &&
      bot.upright > 0.62 &&
      d < 1.49 &&
      Math.abs(p.y - q.y) < 0.95
    ) {
      this.turn++;
      if (threatened || this.turn % 3 === 0) commands.push('heavy');
      else if (this.turn % 4 === 0) commands.push('branch', 'tap');
      else commands.push('fist', 'tap');
      this.wait = commands[0] === 'heavy' ? 1.47 : 0.76 + 0.13 * Math.sin(this.time * 2);
    }
    return { x, z, facing: Math.atan2(dx, dz), commands };
  }
}

export class RingBout {
  constructor(random = Math.random) {
    this.random = random;
    this.reset();
  }
  reset() {
    const { world, deck } = makeRingWorld();
    this.world = world;
    this.deck = deck;
    this.you = new Puppet(world, -1);
    this.bot = new Puppet(world, 1);
    this.brain = new SparringAI();
    this.drinks = new DrinkDrops(this.you.player, this.random);
    this.chair = new Wheelchair(world);
    this.rocks = [];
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
      this.tick({ x: input.x, z: input.z, attackHeld: input.attackHeld, dashHeld: input.dashHeld, commands });
    }
  }
  nearestStone(fighter) {
    let nearest = null,
      best = 1.42;
    for (const rock of this.rocks) {
      if (!rock.landed || rock.body.position.y < RING_DECK.y - 0.12) continue;
      const p = rock.body.position,
        q = fighter.player;
      const distance = Math.hypot(p.x - q.x, p.y - 0.16 - q.y, p.z - q.z);
      if (distance < best) {
        best = distance;
        nearest = rock;
      }
    }
    return nearest;
  }
  nearestPickup(fighter) {
    const can = this.drinks.nearest(fighter),
      rock = this.nearestStone(fighter);
    const p = fighter.player;
    if (
      can &&
      (!rock ||
        Math.hypot(can.x - p.x, can.z - p.z) <=
          Math.hypot(rock.body.position.x - p.x, rock.body.position.z - p.z))
    )
      return { kind: 'drink', item: can };
    return rock ? { kind: 'stone', item: rock } : null;
  }
  pickUp(fighter) {
    if (fighter.attack || fighter.stagger > 0.08) return;
    const pickup = this.nearestPickup(fighter);
    if (!pickup) return;
    if (pickup.kind === 'drink') {
      this.drinks.take(fighter, pickup.item);
      return;
    }
    const rock = pickup.item;
    this.world.removeBody(rock.body);
    this.rocks.splice(this.rocks.indexOf(rock), 1);
    fighter.stones++;
    fighter.weapon = 'stone';
  }
  throwStone(fighter) {
    if (!fighter.stones) return;
    const body = new Body({
      mass: 0.67,
      shape: new Sphere(0.155),
      linearDamping: 0.24,
      angularDamping: 0.35,
      collisionFilterGroup: ROCK_GROUP,
      collisionFilterMask: FLOOR_GROUP | (fighter === this.you ? this.bot.group : this.you.group),
    });
    const nx = Math.sin(fighter.heading),
      nz = Math.cos(fighter.heading);
    body.position.set(fighter.hand.x + nx * 0.2, fighter.hand.y + 0.07, fighter.hand.z + nz * 0.2);
    body.previousPosition.copy(body.position);
    body.velocity.set(
      nx * 9.6 + 0.45 * fighter.core.velocity.x,
      2.45 + 0.25 * fighter.core.velocity.y,
      nz * 9.6 + 0.45 * fighter.core.velocity.z,
    );
    body.angularVelocity.set(nz * 9, 2, -nx * 9);
    this.world.addBody(body);
    this.rocks.push({
      body,
      owner: fighter,
      power: fighter.attack?.power ?? fighter.attackPower,
      incoming: body.velocity.clone(),
      spent: false,
      landed: false,
    });
    if (--fighter.stones === 0) fighter.weapon = 'fist';
  }

  registerHit(source, target, kind, contact, direction, airborne = false, power = source.attackPower) {
    impact(target, source, kind, contact, direction, airborne, power);
    this.hits.push({ kind, point: contact.point.clone(), part: contact.part, onPlayer: target === this.you });
    this.pause = Math.max(this.pause, kind === 'heavy' ? 0.05 : kind === 'branch' ? 0.028 : 0.017);
  }
  stoneContacts() {
    for (const rock of this.rocks) {
      const defender = rock.owner === this.you ? this.bot : this.you;
      for (const c of this.world.contacts) {
        if (c.bi !== rock.body && c.bj !== rock.body) continue;
        const other = c.bi === rock.body ? c.bj : c.bi;
        if (other === this.deck) {
          rock.spent = true;
          if ((c.bi === this.deck ? c.ni.y : -c.ni.y) > 0.52) rock.landed = true;
          continue;
        }
        if (rock.spent || other.collisionFilterGroup !== defender.group) continue;
        rock.spent = true;
        if (this.phase !== 'fight') continue;
        const point = other.position.vadd(other === c.bi ? c.ri : c.rj);
        const part = Object.keys(defender.parts).find((key) => defender.parts[key] === other);
        this.registerHit(
          rock.owner,
          defender,
          'stone',
          { body: other, point, part },
          rock.incoming,
          false,
          rock.power,
        );
      }
    }
    for (let i = this.rocks.length - 1; i >= 0; i--) {
      if (this.rocks[i].body.position.y > RING_DECK.y - 2.8) continue;
      this.world.removeBody(this.rocks[i].body);
      this.rocks.splice(i, 1);
    }
  }
  tick(input) {
    if (this.pause > 0) {
      this.pause = Math.max(0, this.pause - STEP);
      return;
    }
    if (this.phase === 'result' && this.timer <= 0) return;
    const active = this.phase === 'fight';
    const human = active ? input : STILL,
      ai = active ? this.brain.think(this.bot, this.you, STEP, this.drinks) : STILL;
    const fighters = [this.you, this.bot];
    const previous = fighters.map((f) => f.core.position.y);
    for (let i = 0; i < 2; i++) {
      const f = fighters[i],
        intent = i ? ai : human;
      for (const cmd of intent.commands) {
        if (cmd === 'pickup') this.pickUp(f);
        else if (cmd === 'ride' && f === this.you) this.chair.toggle(f, this.bot);
        else f.command(cmd, intent);
      }
      if (active) f.drinkStep(intent.attackHeld, STEP);
      if (f === this.you) this.chair.drive(intent, STEP);
      f.drive(intent, STEP);
    }
    for (const rock of this.rocks) rock.incoming.copy(rock.body.velocity);
    this.world.step(STEP);
    for (const f of fighters) {
      f.grounded = this.world.contacts.some(
        (c) =>
          (c.bi === this.deck && c.bj.collisionFilterGroup === f.group && c.ni.y > 0.52) ||
          (c.bj === this.deck && c.bi.collisionFilterGroup === f.group && c.ni.y < -0.52),
      );
      f.readPose();
    }
    const ram = this.chair.contacts(this.deck, this.bot);
    if (this.you.seated) this.you.grounded = this.chair.grounded;
    if (active && ram) {
      const a = this.chair.heading,
        power = this.you.attackPower * between(this.chair.speed / 8.3, 0.62, 1.38);
      this.registerHit(this.you, this.bot, 'ram', ram, { x: Math.sin(a), z: Math.cos(a) }, false, power);
    }
    // Collect both swings before applying them so simultaneous hits can trade.
    const hits = [];
    for (let i = 0; active && i < 2; i++) {
      const f = fighters[i],
        target = fighters[1 - i],
        attack = f.attack;
      if (!attack) continue;
      const profile = STRIKES[attack.kind],
        t = attack.age / profile.time;
      if (attack.kind === 'stone') {
        if (!attack.released && t >= profile.from) {
          this.throwStone(f);
          attack.released = true;
        }
      } else if (!attack.hit && t >= profile.from && t <= profile.to) {
        const contact = strikeContact(f, target);
        if (contact) {
          attack.hit = true;
          hits.push([
            f,
            target,
            attack.kind,
            contact,
            { x: Math.sin(f.heading), z: Math.cos(f.heading) },
            attack.airborne,
            attack.power,
          ]);
        }
      }
      if (t >= 1) {
        f.attack = null;
        f.attackHand = 'rightArm';
      }
    }
    for (const hit of hits) this.registerHit(...hit);
    this.stoneContacts();
    if (active) {
      this.drinks.tick(STEP);
      // A foot or airborne fighter can cross the paint and recover. Only a body
      // falling below the lip outside the platform ends the bout.
      const crossing = fighters.map((f, i) => {
        const p = f.core.position;
        if (edgeDistance(p.x, p.z) >= 0 || p.y > dropLine) return Infinity;
        return between((previous[i] - dropLine) / Math.max(1e-6, previous[i] - p.y), 0, 1);
      });
      if (crossing[0] !== Infinity || crossing[1] !== Infinity) {
        this.winner =
          Math.abs(crossing[0] - crossing[1]) < 0.03 ? 'draw' : crossing[0] < crossing[1] ? 'bot' : 'you';
        this.phase = 'result';
        this.timer = 0.5;
        this.pending.length = 0;
        for (const f of fighters) {
          f.attack = null;
          f.stopDrinking();
          f.boostLeft = 0;
        }
      }
    } else if ((this.timer -= STEP) <= 0 && this.phase === 'ready') {
      this.phase = 'fight';
    }
  }
}
