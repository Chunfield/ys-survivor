import { BOUT_SURFACES, RING_DECK, CARGO_ROUTES, surfaceAt } from './world.mjs';

export const SIP_SECONDS = 5;
export const BOOST_SECONDS = 15;
export const BOOST_SPEED = 1.35;
export const BOOST_FORCE = 1.5;
export const BOOST_ATTACK_RATE = 1.25;
export const BOOST_HIT_TAKEN = 0.75;
export const TAP_SECONDS = 0.24;

export class DrinkDrops {
  constructor(player, random = Math.random) {
    this.random = random;
    this.cans = [];
    const angle = random() * Math.PI * 2,
      reach = 0.85 + 0.27 * random();
    this.add(player.x + Math.cos(angle) * reach, player.z + Math.sin(angle) * reach);
    this.spawn(CARGO_ROUTES[Math.floor(random() * CARGO_ROUTES.length)].high);
    this.delay = this.interval();
  }
  interval() {
    return 7 + 4 * this.random();
  }
  add(x, z) {
    const floor = surfaceAt(x, z, BOUT_SURFACES);
    if (!floor || this.cans.some((can) => Math.hypot(can.x - x, can.z - z) < 1.5)) return false;
    this.cans.push({ x, y: floor.y, z });
    return true;
  }
  spawn(preferred) {
    for (let i = 0; i < 12; i++) {
      const floor =
        preferred ??
        (this.random() < 0.52
          ? RING_DECK
          : BOUT_SURFACES[1 + Math.floor(this.random() * (BOUT_SURFACES.length - 1))]);
      const margin = 0.6;
      const x = floor.x0 + margin + this.random() * (floor.x1 - floor.x0 - 2 * margin);
      const z = floor.z0 + margin + this.random() * (floor.z1 - floor.z0 - 2 * margin);
      if (surfaceAt(x, z, BOUT_SURFACES) === floor && this.add(x, z)) return;
    }
  }
  tick(dt) {
    if (this.cans.length >= 3) return;
    this.delay -= dt;
    if (this.delay <= 0) {
      this.spawn();
      this.delay = this.interval();
    }
  }
  nearest(fighter) {
    if (fighter.hasDrink) return null;
    let nearest = null,
      range = 1.38;
    const feet = fighter.player;
    for (const can of this.cans) {
      if (Math.abs(feet.y - can.y) > 0.48) continue;
      const distance = Math.hypot(feet.x - can.x, feet.z - can.z);
      if (distance < range) {
        nearest = can;
        range = distance;
      }
    }
    return nearest;
  }
  take(fighter, can) {
    const index = this.cans.indexOf(can);
    if (index < 0 || fighter.hasDrink) return;
    this.cans.splice(index, 1);
    fighter.hasDrink = true;
  }
}
