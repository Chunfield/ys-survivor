import { START, GROUND, WATER, TARGET, RESIDENT, DOCK_SURFACES, floorAt, blockedAt } from './world.mjs';
import { JET_AIR_SPEED } from './jetpack.mjs';
import { YS_MODIFIERS } from './character-stats.mjs';

const RUN_SPEED = 5.05, JUMP_SPEED = 8.05, GRAVITY = 21, DASH_TIME = 0.18;
const FOOT_RADIUS = 0.21;

export function liftWithShovel(player, lift) {
  if (!player.grounded && lift <= 1) return;
  const up = 3.9 * lift * YS_MODIFIERS.power * YS_MODIFIERS.hitTaken * (player.grounded ? 1 : 0.57);
  player.vy = Math.max(player.vy, up);
  player.grounded = false;
}

export function makeMover(spawn = START, surfaces = DOCK_SURFACES, obstacles = [TARGET, RESIDENT]) {
  const floor = floorAt(spawn.x, spawn.z, surfaces);
  const p = { ...spawn, y: floor, vx: 0, vz: 0, vy: 0, grounded: true, landing: 0, dash: 0 };
  let grace = 0.09, jumpBuffer = 0, cooldown = 0, airDashUsed = false, dashX = 0, dashZ = 1;
  let pushX = 0, pushZ = 0;
  function reposition(point, landing = 0) {
    Object.assign(p, { x: point.x, y: floorAt(point.x, point.z, surfaces), z: point.z,
      vx: 0, vz: 0, vy: 0, grounded: true, landing, dash: 0 });
    grace = 0.09;
    cooldown = jumpBuffer = pushX = pushZ = 0;
    airDashUsed = false;
  }
  function shove(x, z, force) {
    const scale = force * YS_MODIFIERS.hitTaken / (Math.hypot(x, z) || 1);
    pushX = x * scale; pushZ = z * scale;
  }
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
  function step(input, dt, speedScale, surge, heading, jetpack, blockFlight = speedScale === 0) {
    const oldX = p.x, oldZ = p.z;
    const magnitude = Math.max(1, Math.hypot(input.x, input.z));
    if (jumpBuffer > 0 && (p.grounded || grace > 0)) {
      p.grounded = false;
      p.vy = JUMP_SPEED;
      p.landing = grace = jumpBuffer = 0;
    }
    jumpBuffer = Math.max(0, jumpBuffer - dt);
    const throttle = jetpack?.throttle(input.jumpHeld, p.grounded, dt, blockFlight) ?? 0;
    let verticalAcceleration = -GRAVITY;
    if (throttle > 0) {
      verticalAcceleration += throttle * jetpack.lift(p.y, p.vy, GRAVITY);
      p.grounded = false;
      jumpBuffer = grace = 0;
    }
    cooldown = Math.max(0, cooldown - dt);
    p.landing = Math.max(0, p.landing - 6.8 * dt);
    if (p.dash > 0) {
      const dashSpeed = 6.8 + 4 * p.dash / DASH_TIME;
      p.vx = dashX * dashSpeed;
      p.vz = dashZ * dashSpeed;
      p.dash = Math.max(0, p.dash - dt);
    } else {
      const speed = (throttle > 0 ? JET_AIR_SPEED : RUN_SPEED * YS_MODIFIERS.moveSpeed) * speedScale;
      const wantX = input.x / magnitude * speed, wantZ = input.z / magnitude * speed;
      const dx = wantX - p.vx, dz = wantZ - p.vz;
      const acceleration = p.grounded ? 54 : throttle > 0 ? 28 : (input.x || input.z ? 22 : 6);
      const steering = !p.grounded && (input.x || input.z) ? YS_MODIFIERS.airSteering : 1;
      const factor = Math.min(1, acceleration * steering * dt / (Math.hypot(dx, dz) || 1));
      p.vx += dx * factor;
      p.vz += dz * factor;
    }
    const dx = (p.vx + surge * Math.sin(heading) + pushX) * dt;
    const dz = (p.vz + surge * Math.cos(heading) + pushZ) * dt;
    let impact = null;
    function contact(speed, threshold, x, z) {
      if (speed > threshold && (!impact || speed * 5 > impact.impulse)) impact = { impulse: speed * 5, x, z };
    }
    const drag = Math.max(0, 1 - 5 * dt);
    pushX *= drag; pushZ *= drag;
    const nextY = p.grounded ? p.y : p.y + p.vy * dt + verticalAcceleration * dt * dt / 2;
    const foot = Math.max(p.y, nextY);
    if (!blockedAt(p.x + dx, p.z, foot, FOOT_RADIUS, undefined, surfaces)) p.x += dx;
    else { contact(Math.abs(dx) / dt, 5.5, -Math.sign(dx), 0); p.vx = 0; }
    if (!blockedAt(p.x, p.z + dz, foot, FOOT_RADIUS, undefined, surfaces)) p.z += dz;
    else { contact(Math.abs(dz) / dt, 5.5, 0, -Math.sign(dz)); p.vz = 0; }
    for (const obstacle of obstacles) {
      const center = obstacle.position ?? obstacle, base = (center.y ?? GROUND) - (obstacle.baseOffset ?? 0);
      if (p.y >= base + (obstacle.height ?? 1.95) || p.y + 1.95 < base) continue;
      const ox = p.x - center.x, oz = p.z - center.z, d = Math.hypot(ox, oz);
      const clearance = obstacle.radius + 0.30;
      if (d < clearance) {
        if (d > 0) contact(-(dx * ox + dz * oz) / (dt * d), 5.5, ox / d, oz / d);
        p.x = center.x + (d ? ox / d : 0) * clearance;
        p.z = center.z + (d ? oz / d : 1) * clearance;
      }
    }
    const floor = floorAt(p.x, p.z, surfaces);
    if (p.grounded && Math.abs(p.y - floor) <= 0.13) {
      p.y = floor;
    } else {
      p.grounded = false;
      grace = Math.max(0, grace - dt);
      p.vy += verticalAcceleration * dt;
      if (p.vy <= 0 && p.y >= floor - 0.115 && nextY <= floor) {
        p.y = floor;
        contact(-p.vy, JUMP_SPEED + 0.8, 0, 0);
        p.landing = Math.min(1, -p.vy / JUMP_SPEED);
        p.grounded = true;
        p.vy = 0;
      } else p.y = nextY;
    }
    if (p.grounded) { grace = 0.09; airDashUsed = false; }
    if (p.y < WATER + 0.04) {
      reposition(spawn, 0.45);
      return { travel: 0, respawned: true };
    }
    return { travel: Math.hypot(p.x - oldX, p.z - oldZ), respawned: false, impact };
  }
  function stopMoving() {
    p.vx = p.vz = p.dash = jumpBuffer = 0;
  }
  return { player: p, requestJump, requestDash, stopMoving, reposition, shove, step };
}
