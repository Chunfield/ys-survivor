import { makeMover, liftWithShovel } from '../src/motion.mjs';
import { normalizeLook } from '../src/appearance.mjs';
import { WATER, GROUND, TARGET, RESIDENT, DOCK_SURFACES, targetEntry, blockedAt, dropAtFeet, floorAt, safeDrop, touchesTarget } from '../src/world.mjs';
import { ATTACKS, BOLT_IMPACT_GAIN, BOLT_SHOVE, CHANT_MOVE_SCALE, FIREBALL, WEAPONS, CAPACITY, MAX_HP, WIN_SCORE, advanceAttack, bajijiaSwing, shovelImpact } from '../src/match-rules.mjs';
import { YS_MODIFIERS } from '../src/character-stats.mjs';

import { fireBolt, advanceBolts, stickBolt, uprightAnchor, uprightHit } from '../src/bolts.mjs';
import { advanceFireballs, castFireball } from '../src/fireballs.mjs';
import { WeaponInventory, SLOT_COMMANDS, MAX_WEAPON_SLOTS, disarmChance, IMPACT_COOLDOWN } from '../src/inventory.mjs';

const SPAWNS = [
  { x: -0.95, z: 1.55 }, { x: 0.95, z: 1.55 }, { x: -1.7, z: -0.55 },
  { x: 2.8, z: -1.75 }, { x: -2.1, z: 3.12 }, { x: 2.95, z: 3.12 },
];
const COMMANDS = new Set(['jump', 'dash', 'attack', 'attackUp', 'cancelHold', 'pickup', 'discard', ...SLOT_COMMANDS]);
const clampAxis = n => Number.isFinite(n) ? Math.max(-1, Math.min(1, n)) : 0;

function spawn(person, now) {
  person.mover = makeMover(SPAWNS[person.slot - 1]);
  person.hp = MAX_HP;
  person.life++;
  person.bolts = []; person.lastPush = null;
  person.disarmAfter = 0;
  person.heading = Math.atan2(-person.mover.player.x, 1.55 - person.mover.player.z);
  person.immuneUntil = now + 0.9;
  person.reviveAt = 0;
  person.attack = null;
  person.buffer = false;
  person.nextLeft = false;
  person.commands.clear();
  person.input = { x: 0, z: 0 };
}

function nearbyPickup(person, items) {
  const p = person.mover.player;
  let best = 1.4, choice = null;
  for (const item of items.values()) {
    if (item.air || Math.abs(p.y - item.y) > 0.8) continue;
    const distance = Math.hypot(item.x - p.x, item.z - p.z);
    if (distance < best) { best = distance; choice = item; }
  }
  if (choice) return choice;
  return items.size < CAPACITY * MAX_WEAPON_SLOTS && Math.hypot(p.x - RESIDENT.x, p.z - RESIDENT.z) < 1.6 &&
    Math.abs(p.y - floorAt(RESIDENT.x, RESIDENT.z)) < 0.75 ? 'resident' : null;
}

function intersects(a, b, person, radius) {
  const p = person.mover.player;
  return touchesTarget(a, b, radius, { x: p.x, z: p.z, height: 1.83, radius: 0.29 }, p.y);
}

function separatePlayers(players, onImpact) {
  for (let i = 0; i < players.length; i++) for (let j = i + 1; j < players.length; j++) {
    if (!players[i].hp || !players[j].hp) continue;
    const a = players[i].mover.player, b = players[j].mover.player;
    if (Math.abs(a.y - b.y) > 1.15) continue;
    const dx = b.x - a.x, dz = b.z - a.z, distance = Math.hypot(dx, dz);
    if (distance >= 0.52) continue;
    const push = (0.52 - distance) * 0.5;
    const nx = distance ? dx / distance : 1, nz = distance ? dz / distance : 0;
    const closing = (a.vx - b.vx) * nx + (a.vz - b.vz) * nz;
    if (closing > 5.5) {
      onImpact(players[i], 0, closing * 5, -nx, -nz);
      onImpact(players[j], 0, closing * 5, nx, nz);
    }
    for (const [point, sign] of [[a, -1], [b, 1]]) {
      const x = point.x + sign * nx * push, z = point.z + sign * nz * push;
      if (Number.isFinite(floorAt(x, z)) && !blockedAt(x, z, point.y, 0.21)) { point.x = x; point.z = z; }
    }
  }
}

export class Match {
  constructor(random = Math.random) {
    this.random = random;
    this.players = new Map();
    this.items = new Map();
    this.now = 0;
    this.phase = 'waiting';
    this.winner = null;
    this.restartAt = 0;
    this.nextItem = 1; this.nextShot = 1;
    this.bolts = [];
    this.fireballs = [];
    this.round = 0;
    this.stockArena();
  }
  putOnGround(kind, x, z) {
    const spot = safeDrop({ x, z }), id = this.nextItem++;
    this.items.set(id, { id, kind, ...spot, y: floorAt(spot.x, spot.z) + WEAPONS[kind].ground, air: false });
  }
  stockArena() {
    this.items.clear();
    this.bolts.length = 0;
    this.fireballs.length = 0;
    const weapons = ['branch', 'stone', 'branch', 'shovel', 'crossbow', 'stone'];
    for (const [i, spawn] of SPAWNS.entries()) this.putOnGround(weapons[i], spawn.x, spawn.z);
    this.putOnGround('spellbook', 0.25, -3.35);
    this.putOnGround('bajijia', -2.65, 2.6);
  }
  join(look, capacity = 1) {
    if (this.players.size >= CAPACITY) return null;
    let slot = 1;
    while (this.players.has(slot)) slot++;
    const person = { slot, inventory: new WeaponInventory(capacity), look: normalizeLook(look), score: 0, life: 0, commands: new Set(), inputAt: this.now };
    this.players.set(slot, person);
    spawn(person, this.now);
    if (this.players.size === 2) this.resetRound();
    return slot;
  }
  leave(slot) {
    const p = this.players.get(slot);
    if (!p) return;
    for (const kind of p.inventory.slots) if (kind) this.putOnGround(kind, p.mover.player.x, p.mover.player.z);
    this.players.delete(slot);
    this.bolts = this.bolts.filter(bolt => bolt.owner !== slot);
    this.fireballs = this.fireballs.filter(ball => ball.owner !== slot);
    for (const item of this.items.values()) {
      if (item.owner === slot) item.owner = null;
    }
    if (this.players.size < 2) this.resetRound();
  }
  resetRound() {
    this.phase = this.players.size >= 2 ? 'playing' : 'waiting';
    if (this.phase === 'playing') this.round++;
    this.winner = null;
    this.restartAt = 0;
    this.stockArena();
    for (const p of this.players.values()) {
      p.score = 0; p.inventory = new WeaponInventory(p.inventory.slots.length); spawn(p, this.now);
    }
  }
  receive(slot, input) {
    const p = this.players.get(slot);
    if (!p || !p.hp || this.phase === 'finished' || input?.type !== 'input') return;
    p.input.x = clampAxis(input.x);
    p.input.z = clampAxis(input.z);
    p.input.attackHeld = input.attackHeld === true;
    p.inputAt = this.now;
    if (Array.isArray(input.commands)) {
      for (const kind of input.commands.slice(0, 8)) if (COMMANDS.has(kind)) p.commands.add(kind);
    }
  }
  beginAttack(p) {
    if (this.phase !== 'playing') return;
    const kind = p.inventory.weapon;
    if (kind === 'spellbook') {
      if (!p.input.attackHeld || !p.mover.player.grounded) return;
      p.mover.stopMoving();
    }
    p.attack = { kind, age: 0, progress: 0, spent: false, left: kind === 'fist' && p.nextLeft, airborne: !p.mover.player.grounded };
    if (kind === 'shovel') Object.assign(p.attack, { charging: true, heldSeconds: 0 });
    if (kind === 'fist') p.nextLeft = !p.nextLeft;
  }
  commands(p) {
    if (p.attack?.kind === 'spellbook' && !p.attack.spent && (!p.input.attackHeld || !p.mover.player.grounded)) p.attack = null;
    if ((!p.attack || p.attack.charging || p.attack.kind === 'crossbow' || p.attack.kind === 'spellbook') &&
        (p.input.x || p.input.z)) p.heading = Math.atan2(p.input.x, p.input.z);
    for (const cmd of p.commands) {
      if (p.attack?.charging) {
        if (cmd === 'attackUp') p.attack.charging = false;
        else if (cmd === 'cancelHold') p.attack = null;
        continue;
      }
      if (p.attack?.kind === 'spellbook' && !p.attack.spent) {
        if (cmd === 'attackUp' || cmd === 'cancelHold') p.attack = null;
        continue;
      }
      if (cmd === 'jump') p.mover.requestJump();
      else if (cmd === 'dash') p.mover.requestDash(p.input, p.heading);
      else if (cmd === 'attack') {
        if (!p.attack) this.beginAttack(p);
        else if (p.attack.kind !== 'spellbook' && ATTACKS[p.attack.kind].duration - p.attack.age <= 0.14) p.buffer = true;
      } else if (!p.attack && cmd === 'pickup') {
        const target = nearbyPickup(p, this.items);
        if (target === 'resident') p.inventory.take('stone');
        else if (target) {
          const previous = p.inventory.collectGround(target.kind);
          if (previous !== undefined) {
            this.items.delete(target.id);
            if (previous) this.putOnGround(previous, target.x, target.z);
          }
        }
      } else if (!p.attack && cmd === 'discard') {
        const kind = p.inventory.release();
        if (kind) {
          const ground = [...this.items.values()].filter(item => !item.air);
          const spot = dropAtFeet(p.mover.player, p.heading, DOCK_SURFACES, ground);
          this.putOnGround(kind, spot.x, spot.z);
        }
      } else if (!p.attack) p.inventory.select(cmd);
    }
    p.commands.clear();
    if (p.attack?.charging && !p.input.attackHeld) p.attack.charging = false;
  }
  launch(p, heading, speed, lift, damaging) {
    const kind = p.inventory.release(!damaging);
    if (!kind) return;
    const body = p.mover.player, dx = Math.sin(heading), dz = Math.cos(heading), id = this.nextItem++;
    this.items.set(id, { id, kind, owner: p.slot, air: true, damaging,
      x: body.x + dx * 0.43, y: body.y + 1.16, z: body.z + dz * 0.43,
      vx: dx * speed, vy: lift, vz: dz * speed });
  }
  tryDisarm(p, damage, impulse, dx, dz) {
    if (!p.hp || p.inventory.weapon === 'fist' || (damage === 0 && this.now < p.disarmAfter)) return;
    p.disarmAfter = this.now + IMPACT_COOLDOWN;
    if (this.random() >= disarmChance(damage, impulse)) return;
    this.launch(p, dx || dz ? Math.atan2(dx, dz) : p.heading, 2.8, 2.35, false);
    p.attack = null; p.buffer = false;
  }
  damage(victim, attacker, amount, impulse, dx, dz) {
    if (this.phase !== 'playing' || !victim.hp || this.now < victim.immuneUntil) return;
    if (victim.attack?.charging || (victim.attack?.kind === 'spellbook' && !victim.attack.spent)) victim.attack = null;
    this.tryDisarm(victim, amount, impulse * YS_MODIFIERS.power * YS_MODIFIERS.hitTaken, dx, dz);
    victim.hp = Math.max(0, victim.hp - amount);
    if (!victim.hp) this.knockout(victim, attacker);
  }
  knockout(victim, attacker) {
    if (this.phase !== 'playing') return;
    victim.hp = 0;
    victim.reviveAt = this.now + 2;
    victim.attack = null;
    victim.buffer = false;
    victim.commands.clear();
    victim.input = { x: 0, z: 0 };
    if (attacker && attacker !== victim) {
      attacker.score++;
      if (attacker.score >= WIN_SCORE) {
        this.phase = 'finished';
        this.winner = attacker.slot;
        this.restartAt = this.now + 4;
      }
    }
  }
  strike(p, dt) {
    const a = p.attack;
    if (!a) return;
    const rules = ATTACKS[a.kind], body = p.mover.player;
    a.progress = advanceAttack(a, rules.duration, dt);
    if (a.charging) return;
    const angle = a.kind === 'bajijia' ? p.heading + bajijiaSwing(a.progress - 0.09) : p.heading;
    const dx = Math.sin(angle), dz = Math.cos(angle);
    if (rules.release !== undefined && !a.spent && a.progress + 1e-9 >= rules.release) {
      a.spent = true;
      if (a.kind === 'stone') this.launch(p, p.heading, 8.2, 2.5, true);
      else {
        const targets = [...this.players.values()].filter(other => other !== p && other.hp).map(other => other.mover.player);
        if (a.kind === 'spellbook') this.fireballs.push(castFireball(this.nextShot++, p.slot, body, p.heading, targets));
        else this.bolts.push(fireBolt(this.nextShot++, p.slot, body, p.heading, targets, 1, this.random));
      }
    } else if (rules.reach && !a.spent && a.progress >= rules.from && a.progress <= rules.to) {
      const from = { x: body.x, y: body.y + 0.94, z: body.z };
      const to = { x: from.x + dx * rules.reach, y: from.y + (a.airborne ? -0.3 : 0), z: from.z + dz * rules.reach };
      let nearest = null, best = Infinity;
      for (const target of this.players.values()) {
        if (target === p || !target.hp || target.immuneUntil > this.now || !intersects(from, to, target, 0.2)) continue;
        const pos = target.mover.player, distance = Math.hypot(pos.x - body.x, pos.z - body.z);
        const halfway = blockedAt((pos.x + body.x) / 2, (pos.z + body.z) / 2, from.y, 0.08, 0);
        if (!halfway && distance < best) { best = distance; nearest = target; }
      }
      if (nearest) {
        a.spent = true;
        const closing = Math.max(0, dx * body.vx + dz * body.vz);
        const force = shovelImpact(a.heldSeconds);
        const impulse = (rules.impulse + closing * 2) * force.knockback;
        this.damage(nearest, p, rules.damage, impulse, dx, dz);
        if (rules.shove && nearest.hp) this.push(nearest, p, dx, dz, rules.shove);
        if (a.kind === 'shovel' && nearest.hp) {
          this.push(nearest, p, dx, dz, 10 * force.knockback);
          liftWithShovel(nearest.mover.player, force.lift);
        }
      }
    }
    if (a.progress >= 1) {
      p.attack = null;
      if (p.buffer) { p.buffer = false; this.beginAttack(p); }
    }
  }
  push(victim, attacker, dx, dz, strength) {
    victim.mover.shove(dx, dz, strength * YS_MODIFIERS.power);
    victim.lastPush = { attacker, time: this.now };
  }
  stepShots(dt) {
    const trace = (shot, end, radius = 0.045) => {
      const post = Math.min(targetEntry(shot, end, radius, TARGET, GROUND),
        uprightHit(shot, end, { ...RESIDENT, y: floorAt(RESIDENT.x, RESIDENT.z) }, 1.95, RESIDENT.radius, radius));
      let first = Number.isFinite(post) ? { fraction: post } : null;
      for (const p of this.players.values()) {
        if (p.slot === shot.owner || !p.hp || this.now < p.immuneUntil) continue;
        const fraction = uprightHit(shot, end, p.mover.player, 1.9, 0.34, radius);
        if (Number.isFinite(fraction) && (!first || fraction < first.fraction)) first = { target: p, fraction };
      }
      return first;
    };
    if (this.bolts.length) advanceBolts(this.bolts, dt, DOCK_SURFACES, trace, (bolt, hit, point) => {
      const p = hit.target;
      if (!p || this.phase !== 'playing') return;
      const shooter = this.players.get(bolt.owner);
      const scale = stickBolt(p.bolts, bolt.id, uprightAnchor(bolt, point, p.mover.player, p.heading));
      this.damage(p, shooter, ATTACKS.crossbow.damage, 35 * BOLT_IMPACT_GAIN * scale, bolt.vx, bolt.vz);
      if (p.hp) this.push(p, shooter, bolt.vx, bolt.vz, BOLT_SHOVE * scale);
    });
    if (this.fireballs.length) advanceFireballs(this.fireballs, dt, DOCK_SURFACES, trace, (ball, hit) => {
      const p = hit.target;
      if (!p || this.phase !== 'playing') return;
      const caster = this.players.get(ball.owner);
      this.damage(p, caster, ATTACKS.spellbook.damage, FIREBALL.impulse, ball.vx, ball.vz);
      if (!p.hp) return;
      this.push(p, caster, ball.vx, ball.vz, FIREBALL.shove);
      p.mover.player.grounded = false;
      p.mover.player.vy = Math.max(p.mover.player.vy, FIREBALL.lift * YS_MODIFIERS.power * YS_MODIFIERS.hitTaken);
      p.attack = null; p.buffer = false;
    });
  }
  advanceThrows(dt) {
    for (const s of this.items.values()) {
      if (!s.air) continue;
      const prev = { x: s.x, y: s.y, z: s.z };
      s.x += s.vx * dt;
      s.z += s.vz * dt;
      s.y += s.vy * dt - 6.5 * dt * dt;
      s.vy -= 13 * dt;
      const wall = blockedAt(s.x, s.z, Math.max(prev.y, s.y), 0.12, 0) || touchesTarget(prev, s, 0.12);
      let hit = false;
      if (s.damaging && !wall && this.phase === 'playing') {
        for (const p of this.players.values()) {
          if (p.slot === s.owner || !p.hp || p.immuneUntil > this.now || !intersects(prev, s, p, 0.14)) continue;
          this.damage(p, this.players.get(s.owner), ATTACKS.stone.damage,
            Math.hypot(s.vx, s.vy, s.vz) * 3.8, s.vx, s.vz);
          hit = true;
          break;
        }
      }
      if (s.y < WATER || wall || hit || (s.vy <= 0 && s.y <= floorAt(s.x, s.z) + 0.15)) {
        const spot = safeDrop({ x: wall ? prev.x : s.x, z: wall ? prev.z : s.z });
        s.x = spot.x; s.z = spot.z; s.y = floorAt(s.x, s.z) + WEAPONS[s.kind].ground; s.air = false;
      }
    }
  }
  step(dt) {
    this.now += dt;
    if (this.phase === 'finished') {
      if (this.now >= this.restartAt) this.resetRound();
      return;
    }
    const players = Array.from(this.players.values());
    for (const p of players) {
      if (!p.hp) {
        if (this.now >= p.reviveAt) spawn(p, this.now);
        continue;
      }
      if (this.now - p.inputAt > 0.35) {
        p.input = { x: 0, z: 0 };
        if (p.attack?.charging) p.attack = null;
      }
      this.commands(p);
      const chanting = p.attack?.kind === 'spellbook' && !p.attack.spent;
      const scale = chanting ? CHANT_MOVE_SCALE : p.attack && p.attack.kind !== 'crossbow' && p.attack.progress < 0.68 ? 0.68 : 1;
      const result = p.mover.step(p.input, dt, scale, 0, p.heading);
      if (chanting && !p.mover.player.grounded) p.attack = null;
      if (result.respawned) {
        const push = p.lastPush;
        if (push?.attacker && this.now - push.time < 2 && this.players.get(push.attacker.slot) === push.attacker)
          this.knockout(p, push.attacker);
        else spawn(p, this.now);
      }
      else if (result.impact) this.tryDisarm(p, 0, result.impact.impulse, result.impact.x, result.impact.z);
    }
    separatePlayers(players, (p, damage, impulse, x, z) => this.tryDisarm(p, damage, impulse, x, z));
    for (const p of players) if (p.hp && this.phase === 'playing') this.strike(p, dt);
    this.advanceThrows(dt);
    if ((this.bolts.length || this.fireballs.length) && this.phase === 'playing') this.stepShots(dt);
  }
  snapshot() {
    return {
      type: 'state', time: this.now, round: this.round, phase: this.phase, winner: this.winner,
      nextRound: Math.max(0, this.restartAt - this.now),
      players: Array.from(this.players.values(), p => {
        const { x, y, z, vy, grounded, dash, landing } = p.mover.player, a = p.attack;
        const available = p.hp && nearbyPickup(p, this.items);
        return { slot: p.slot, look: p.look, bolts: [...p.bolts], x, y, z, vy, grounded, dash, landing, heading: p.heading, life: p.life, hp: p.hp,
          score: p.score, weapon: p.inventory.weapon, slots: [...p.inventory.slots], selected: p.inventory.selected, lastDisarm: p.inventory.lastDisarm, revive: Math.max(0, p.reviveAt - this.now),
          shield: p.immuneUntil > this.now, pickup: !available ? null : available === 'resident' ? (p.inventory.full ? 'full' : 'refill') : available.kind,
          attack: a ? { kind: a.kind, progress: a.progress, left: a.left, airborne: a.airborne,
            ...(a.kind === 'shovel' ? { charging: !!a.charging, heldSeconds: a.heldSeconds ?? 0 } : {}) } : null };
      }),
      bolts: this.bolts.map(({ id, x, y, z, vx, vy, vz }) => ({ id, x, y, z, vx, vy, vz })),
      fireballs: this.fireballs.map(({ id, x, y, z, vx, vy, vz, burst, life }) => ({ id, x, y, z, vx, vy, vz, burst, life })),
      items: Array.from(this.items.values(), s => ({ id: s.id, kind: s.kind, x: s.x, y: s.y, z: s.z, air: s.air })),
    };
  }
}
