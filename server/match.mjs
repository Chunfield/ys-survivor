import { makeMover } from '../src/motion.mjs';
import { WATER, RESIDENT, blockedAt, floorAt, safeDrop, touchesTarget } from '../src/world.mjs';
import { ATTACKS, CAPACITY, MAX_HP, START_STONES, WIN_SCORE } from '../src/match-rules.mjs';

const SPAWNS = [
  { x: -0.95, z: 1.55 }, { x: 0.95, z: 1.55 }, { x: -1.7, z: -0.55 },
  { x: 2.8, z: -1.75 }, { x: -2.1, z: 3.12 }, { x: 2.95, z: 3.12 },
];
const COMMANDS = new Set(['jump', 'dash', 'attack', 'fist', 'branch', 'stone', 'pickup']);
const clampAxis = n => Number.isFinite(n) ? Math.max(-1, Math.min(1, n)) : 0;

function spawn(person, now) {
  person.mover = makeMover(SPAWNS[person.slot - 1]);
  person.hp = MAX_HP;
  person.life++;
  person.weapon = 'fist';
  person.stones = START_STONES;
  person.heading = Math.atan2(-person.mover.player.x, 1.55 - person.mover.player.z);
  person.immuneUntil = now + 0.9;
  person.reviveAt = 0;
  person.attack = null;
  person.buffer = false;
  person.nextLeft = false;
  person.commands.clear();
  person.input = { x: 0, z: 0 };
}

function nearbyPickup(person, stones) {
  const p = person.mover.player;
  let best = 1.4, choice = null;
  for (const stone of stones.values()) {
    if (stone.air || Math.abs(p.y - stone.y) > 0.8) continue;
    const distance = Math.hypot(stone.x - p.x, stone.z - p.z);
    if (distance < best) { best = distance; choice = stone; }
  }
  if (choice) return choice;
  return Math.hypot(p.x - RESIDENT.x, p.z - RESIDENT.z) < 1.6 &&
    Math.abs(p.y - floorAt(RESIDENT.x, RESIDENT.z)) < 0.75 ? 'resident' : null;
}

function intersects(a, b, person, radius) {
  const p = person.mover.player;
  return touchesTarget(a, b, radius, { x: p.x, z: p.z, height: 1.83, radius: 0.29 }, p.y);
}

function separatePlayers(players) {
  for (let i = 0; i < players.length; i++) for (let j = i + 1; j < players.length; j++) {
    if (!players[i].hp || !players[j].hp) continue;
    const a = players[i].mover.player, b = players[j].mover.player;
    if (Math.abs(a.y - b.y) > 1.15) continue;
    const dx = b.x - a.x, dz = b.z - a.z, distance = Math.hypot(dx, dz);
    if (distance >= 0.52) continue;
    const push = (0.52 - distance) * 0.5;
    const nx = distance ? dx / distance : 1, nz = distance ? dz / distance : 0;
    for (const [point, sign] of [[a, -1], [b, 1]]) {
      const x = point.x + sign * nx * push, z = point.z + sign * nz * push;
      if (Number.isFinite(floorAt(x, z)) && !blockedAt(x, z, point.y, 0.21)) { point.x = x; point.z = z; }
    }
  }
}

export class Match {
  constructor() {
    this.players = new Map();
    this.stones = new Map();
    this.now = 0;
    this.phase = 'waiting';
    this.winner = null;
    this.restartAt = 0;
    this.nextStone = 1;
    this.round = 0;
  }
  join() {
    if (this.players.size >= CAPACITY) return null;
    let slot = 1;
    while (this.players.has(slot)) slot++;
    const person = { slot, score: 0, life: 0, commands: new Set(), inputAt: this.now };
    this.players.set(slot, person);
    spawn(person, this.now);
    if (this.players.size === 2) this.resetRound();
    return slot;
  }
  leave(slot) {
    if (!this.players.delete(slot)) return;
    for (const rock of this.stones.values()) {
      if (rock.owner === slot) rock.owner = null;
    }
    if (this.players.size < 2) this.resetRound();
  }
  resetRound() {
    this.phase = this.players.size >= 2 ? 'playing' : 'waiting';
    if (this.phase === 'playing') this.round++;
    this.winner = null;
    this.restartAt = 0;
    this.stones.clear();
    for (const p of this.players.values()) { p.score = 0; spawn(p, this.now); }
  }
  receive(slot, input) {
    const p = this.players.get(slot);
    if (!p || !p.hp || this.phase === 'finished' || input?.type !== 'input') return;
    p.input.x = clampAxis(input.x);
    p.input.z = clampAxis(input.z);
    p.inputAt = this.now;
    if (Array.isArray(input.commands)) {
      for (const kind of input.commands.slice(0, 8)) if (COMMANDS.has(kind)) p.commands.add(kind);
    }
  }
  beginAttack(p) {
    if (this.phase !== 'playing' || (p.weapon === 'stone' && p.stones === 0)) return;
    const kind = p.weapon;
    p.attack = { kind, age: 0, progress: 0, spent: false, left: kind === 'fist' && p.nextLeft, airborne: !p.mover.player.grounded };
    if (kind === 'fist') p.nextLeft = !p.nextLeft;
  }
  commands(p) {
    if (!p.attack && (p.input.x || p.input.z)) p.heading = Math.atan2(p.input.x, p.input.z);
    for (const cmd of p.commands) {
      if (cmd === 'jump') p.mover.requestJump();
      else if (cmd === 'dash') p.mover.requestDash(p.input, p.heading);
      else if (cmd === 'attack') {
        if (!p.attack) this.beginAttack(p);
        else if (ATTACKS[p.attack.kind].duration - p.attack.age <= 0.14) p.buffer = true;
      } else if (!p.attack && cmd === 'pickup' && p.stones < START_STONES) {
        const target = nearbyPickup(p, this.stones);
        if (target === 'resident') p.stones = START_STONES;
        else if (target) { p.stones++; this.stones.delete(target.id); }
      } else if (!p.attack && (cmd === 'fist' || cmd === 'branch' || (cmd === 'stone' && p.stones))) p.weapon = cmd;
    }
    p.commands.clear();
  }
  damage(victim, attacker, amount) {
    if (this.phase !== 'playing' || !victim.hp || this.now < victim.immuneUntil) return;
    victim.hp = Math.max(0, victim.hp - amount);
    if (victim.hp) return;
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
    a.age += dt;
    a.progress = Math.min(1, a.age / rules.duration);
    const dx = Math.sin(p.heading), dz = Math.cos(p.heading);
    if (a.kind === 'stone' && !a.spent && a.progress >= rules.release) {
      a.spent = true;
      p.stones--;
      const id = this.nextStone++;
      this.stones.set(id, { id, owner: p.slot, air: true, x: body.x + dx * 0.43, y: body.y + 1.16, z: body.z + dz * 0.43,
        vx: dx * 8.2, vy: 2.5, vz: dz * 8.2, expires: this.now + 20 });
    } else if (a.kind !== 'stone' && !a.spent && a.progress >= rules.from && a.progress <= rules.to) {
      const from = { x: body.x, y: body.y + 0.94, z: body.z };
      const to = { x: from.x + dx * rules.reach, y: from.y + (a.airborne ? -0.3 : 0), z: from.z + dz * rules.reach };
      let nearest = null, best = Infinity;
      for (const target of this.players.values()) {
        if (target === p || !target.hp || target.immuneUntil > this.now || !intersects(from, to, target, 0.2)) continue;
        const pos = target.mover.player, distance = Math.hypot(pos.x - body.x, pos.z - body.z);
        const halfway = blockedAt((pos.x + body.x) / 2, (pos.z + body.z) / 2, from.y, 0.08, 0);
        if (!halfway && distance < best) { best = distance; nearest = target; }
      }
      if (nearest) { a.spent = true; this.damage(nearest, p, rules.damage); }
    }
    if (a.progress >= 1) {
      p.attack = null;
      if (p.weapon === 'stone' && !p.stones) p.weapon = 'fist';
      if (p.buffer) { p.buffer = false; this.beginAttack(p); }
    }
  }
  advanceStones(dt) {
    for (const s of this.stones.values()) {
      if (this.now >= s.expires || s.y < WATER) { this.stones.delete(s.id); continue; }
      if (!s.air) continue;
      const prev = { x: s.x, y: s.y, z: s.z };
      s.x += s.vx * dt;
      s.z += s.vz * dt;
      s.y += s.vy * dt - 6.5 * dt * dt;
      s.vy -= 13 * dt;
      const wall = blockedAt(s.x, s.z, Math.max(prev.y, s.y), 0.12, 0) || touchesTarget(prev, s, 0.12);
      let hit = false;
      if (!wall && this.phase === 'playing') {
        for (const p of this.players.values()) {
          if (p.slot === s.owner || !p.hp || p.immuneUntil > this.now || !intersects(prev, s, p, 0.14)) continue;
          this.damage(p, this.players.get(s.owner), ATTACKS.stone.damage);
          hit = true;
          break;
        }
      }
      if (wall || hit || (s.vy <= 0 && s.y <= floorAt(s.x, s.z) + 0.15)) {
        const spot = safeDrop({ x: wall ? prev.x : s.x, z: wall ? prev.z : s.z });
        s.x = spot.x; s.z = spot.z; s.y = floorAt(s.x, s.z) + 0.15; s.air = false;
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
      if (this.now - p.inputAt > 0.35) p.input = { x: 0, z: 0 };
      this.commands(p);
      const scale = p.attack && p.attack.progress < 0.68 ? 0.68 : 1;
      const result = p.mover.step(p.input, dt, scale, 0, p.heading);
      if (result.respawned) spawn(p, this.now);
    }
    separatePlayers(players);
    for (const p of players) if (p.hp && this.phase === 'playing') this.strike(p, dt);
    this.advanceStones(dt);
  }
  snapshot() {
    return {
      type: 'state', time: this.now, round: this.round, phase: this.phase, winner: this.winner,
      nextRound: Math.max(0, this.restartAt - this.now),
      players: Array.from(this.players.values(), p => {
        const { x, y, z, vy, grounded, dash, landing } = p.mover.player, a = p.attack;
        const available = p.hp && p.stones < START_STONES && nearbyPickup(p, this.stones);
        return { slot: p.slot, x, y, z, vy, grounded, dash, landing, heading: p.heading, life: p.life, hp: p.hp,
          score: p.score, weapon: p.weapon, stones: p.stones, revive: Math.max(0, p.reviveAt - this.now),
          shield: p.immuneUntil > this.now, pickup: available ? available === 'resident' ? 'refill' : 'stone' : null,
          attack: a ? { kind: a.kind, progress: a.progress, left: a.left, airborne: a.airborne } : null };
      }),
      stones: Array.from(this.stones.values(), s => ({ id: s.id, x: s.x, y: s.y, z: s.z, air: s.air })),
    };
  }
}
