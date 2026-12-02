import { START, GROUND, WATER, TARGET, RESIDENT, DOCK_SURFACES, floorAt, blockedAt } from './world.mjs';

const RUN_SPEED = 5.05, JUMP_SPEED = 8.05, GRAVITY = 21, DASH_TIME = 0.18;
const FOOT_RADIUS = 0.21;

export function makeMover(spawn = START, surfaces = DOCK_SURFACES) {
  const floor = floorAt(spawn.x, spawn.z, surfaces);
  const p = { ...spawn, y: floor, vx: 0, vz: 0, vy: 0, grounded: true, landing: 0, dash: 0 };
  let grace = 0.09, jumpBuffer = 0, cooldown = 0, airDashUsed = false, dashX = 0, dashZ = 1;
  function requestJump() { jumpBuffer = 0.12; }
  function requestDash(input, heading) {
    if (cooldown > 0 || (!p.grounded && airDashUsed)) return;
    const length = Math.hypot(input.x, input.z);
    dashX = length ? input.x / length : Math.sin(heading);
    dashZ = length ? input.z / length : Math.cos(heading);
    p.dash = DASH_TIME;
    cooldown = 0.44;
    if (!p.grounded) airDashUsed = true;
  }
  function step(input, dt, speedScale, surge, heading) {
    const oldX = p.x, oldZ = p.z;
    const magnitude = Math.max(1, Math.hypot(input.x, input.z));
    if (jumpBuffer > 0 && (p.grounded || grace > 0)) {
      p.grounded = false;
      p.vy = JUMP_SPEED;
      p.landing = grace = jumpBuffer = 0;
    }
    jumpBuffer = Math.max(0, jumpBuffer - dt);
    cooldown = Math.max(0, cooldown - dt);
    p.landing = Math.max(0, p.landing - 6.8 * dt);
    if (p.dash > 0) {
      const dashSpeed = 6.8 + 4 * p.dash / DASH_TIME;
      p.vx = dashX * dashSpeed;
      p.vz = dashZ * dashSpeed;
      p.dash = Math.max(0, p.dash - dt);
    } else {
      const speed = RUN_SPEED * speedScale;
      const wantX = input.x / magnitude * speed, wantZ = input.z / magnitude * speed;
      const dx = wantX - p.vx, dz = wantZ - p.vz;
      const acceleration = p.grounded ? 54 : (input.x || input.z ? 22 : 6);
      const factor = Math.min(1, acceleration * dt / (Math.hypot(dx, dz) || 1));
      p.vx += dx * factor;
      p.vz += dz * factor;
    }
    const dx = (p.vx + surge * Math.sin(heading)) * dt;
    const dz = (p.vz + surge * Math.cos(heading)) * dt;
    const nextY = p.grounded ? p.y : p.y + p.vy * dt - GRAVITY * dt * dt / 2;
    const foot = Math.max(p.y, nextY);
    if (!blockedAt(p.x + dx, p.z, foot, FOOT_RADIUS, undefined, surfaces)) p.x += dx;
    else p.vx = 0;
    if (!blockedAt(p.x, p.z + dz, foot, FOOT_RADIUS, undefined, surfaces)) p.z += dz;
    else p.vz = 0;
    for (const obstacle of [TARGET, RESIDENT]) {
      if (p.y >= GROUND + (obstacle.height ?? 1.95)) continue;
      const ox = p.x - obstacle.x, oz = p.z - obstacle.z, d = Math.hypot(ox, oz);
      const clearance = obstacle.radius + 0.30;
      if (d < clearance) {
        p.x = obstacle.x + (d ? ox / d : 0) * clearance;
        p.z = obstacle.z + (d ? oz / d : 1) * clearance;
      }
    }
    const floor = floorAt(p.x, p.z, surfaces);
    if (p.grounded && Math.abs(p.y - floor) <= 0.13) {
      p.y = floor;
    } else {
      p.grounded = false;
      grace = Math.max(0, grace - dt);
      p.vy -= GRAVITY * dt;
      if (p.vy <= 0 && p.y >= floor - 0.115 && nextY <= floor) {
        p.y = floor;
        p.landing = Math.min(1, -p.vy / JUMP_SPEED);
        p.grounded = true;
        p.vy = 0;
      } else p.y = nextY;
    }
    if (p.grounded) { grace = 0.09; airDashUsed = false; }
    if (p.y < WATER + 0.04) {
      Object.assign(p, spawn, { y: floorAt(spawn.x, spawn.z, surfaces), vx: 0, vz: 0, vy: 0, grounded: true, landing: 0.45, dash: 0 });
      grace = 0.09;
      cooldown = jumpBuffer = 0;
      airDashUsed = false;
      return { travel: 0, respawned: true };
    }
    return { travel: Math.hypot(p.x - oldX, p.z - oldZ), respawned: false };
  }
  return { player: p, requestJump, requestDash, step };
}
