import { BOUT_SURFACES, CARGO_ROUTES, JUMP_ISLAND, RING_DECK, RING_Z, surfaceAt } from './world.mjs';

const midX = (s) => (s.x0 + s.x1) / 2,
  midZ = (s) => (s.z0 + s.z1) / 2;
function steer(p, x, z, jump = false) {
  const dx = x - p.x,
    dz = z - p.z,
    d = Math.max(0.001, Math.hypot(dx, dz));
  return { x: dx / d, z: dz / d, facing: Math.atan2(dx, dz), commands: jump ? ['jump'] : [] };
}
export class CargoNavigation {
  approach(bot, foe) {
    const p = bot.player,
      q = foe.player,
      target = surfaceAt(q.x, q.z, BOUT_SURFACES);
    const on = surfaceAt(p.x, p.z, BOUT_SURFACES);
    if (this.crossing && bot.grounded && on === this.crossing) this.crossing = null;
    const toIsland = target === JUMP_ISLAND;
    if (!this.crossing && target && (on === JUMP_ISLAND) !== toIsland && on) {
      const bank = toIsland ? RING_DECK : JUMP_ISLAND;
      const lip = toIsland ? bank.x1 : bank.x0, sign = toIsland ? 1 : -1;
      const lane = midZ(JUMP_ISLAND);
      if (Math.abs(p.z - lane) > 0.55 || (lip - p.x) * sign > 1.15)
        return steer(p, lip - sign * 0.85, lane);
      this.crossing = toIsland ? JUMP_ISLAND : RING_DECK;
    }
    if (this.crossing) {
      const east = this.crossing === JUMP_ISLAND;
      return steer(p, east ? midX(JUMP_ISLAND) : RING_DECK.x1 - 2, midZ(JUMP_ISLAND),
        bot.grounded && on !== this.crossing);
    }
    const route = CARGO_ROUTES.find((r) => r.high === target || r.step === target);
    if (!route || q.y < target.y - 0.25 || (on === target && p.y >= target.y - 0.23)) {
      this.goal = null;
      return null;
    }
    const { step, high } = route,
      dz = Math.sign(midZ(step) - RING_Z),
      dx = Math.sign(midX(high) - midX(step));
    const inner = dz < 0 ? step.z1 : step.z0,
      runUp = inner - dz * 1.12,
      lane = midZ(step);
    const launch = (dx > 0 ? step.x1 : step.x0) - dx * 0.4;
    if (this.goal !== target) {
      this.goal = target;
      this.stage = 'approach';
    }
    if (on === step && p.y >= step.y - 0.17 && bot.grounded && this.stage !== 'gap') this.stage = 'lineUp';
    if (this.stage === 'gap' && bot.grounded && p.y < step.y - 0.23) this.stage = 'approach';
    if (this.stage === 'approach') {
      // Move into the clear central aisle before lining up with the lower box.
      if ((p.z - runUp) * dz > 0.38 && (p.x < step.x0 - 0.2 || p.x > step.x1 + 0.2))
        return steer(p, p.x, runUp);
      if (Math.hypot(p.x - midX(step), p.z - runUp) > 0.44) return steer(p, midX(step), runUp);
      this.stage = 'step';
    }
    if (this.stage === 'step')
      return steer(p, midX(step), lane, bot.grounded && p.y < step.y - 0.2 && (p.z - inner) * dz > -1.45);
    if (this.stage === 'lineUp') {
      if (Math.hypot(p.x - launch, p.z - lane) > 0.47) return steer(p, launch, lane);
      this.stage = 'gap';
    }
    return steer(p, midX(high), lane, bot.grounded && on === step && p.y >= step.y - 0.2);
  }
}
