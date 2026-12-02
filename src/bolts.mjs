import { BOLT_STACK_BONUS, BOLT_STACK_LIMIT } from './match-rules.mjs';
import { topAt, targetEntry } from './world.mjs';

const SPEED = 15.5, GRAVITY = 9.8, DRAG = 0.14;
const MAX_STEP = 1 / 90;
const YAW_SPREAD = 1.8 * Math.PI / 180, PITCH_SPREAD = Math.PI / 180;

export function fireBolt(id, owner, feet, heading, targets, power = 1, random = Math.random) {
  const dx = Math.sin(heading), dz = Math.cos(heading);
  const x = feet.x + dx * 0.28, y = feet.y + 1.12, z = feet.z + dz * 0.28;
  let best = 13, aimVy = 0.55;
  // Elevation assist is decided at release. A moving target cannot steer a flying bolt.
  for (const target of targets) {
    const ox = target.x - x, oz = target.z - z, forward = ox * dx + oz * dz;
    if (forward < 0.35 || forward >= best || Math.abs(ox * dz - oz * dx) > 0.35 + forward * 0.07) continue;
    const travel = forward / SPEED, time = -Math.log1p(-DRAG * travel) / DRAG;
    aimVy = Math.max(-5, Math.min(5, (target.y + 1.05 - y + GRAVITY * (time - travel) / DRAG) / travel));
    best = forward;
  }
  const angle = random() * 2 * Math.PI, radius = Math.sqrt(random());
  const yaw = heading + YAW_SPREAD * radius * Math.cos(angle);
  const pitch = Math.atan2(aimVy, SPEED) + PITCH_SPREAD * radius * Math.sin(angle);
  const horizontal = SPEED * Math.cos(pitch);
  return { id, owner, x, y, z, vx: horizontal * Math.sin(yaw), vy: SPEED * Math.sin(pitch),
    vz: horizontal * Math.cos(yaw), life: 1.45, power };
}

// Exact integration of uniform gravity and linear air drag for any step duration.
export function sampleBolt(bolt, dt, out) {
  const travel = -Math.expm1(-DRAG * dt) / DRAG, damping = 1 - DRAG * travel;
  out.x = bolt.x + bolt.vx * travel;
  out.y = bolt.y + bolt.vy * travel - GRAVITY * (dt - travel) / DRAG;
  out.z = bolt.z + bolt.vz * travel;
  out.vx = bolt.vx * damping;
  out.vy = bolt.vy * damping - GRAVITY * travel;
  out.vz = bolt.vz * damping;
  return out;
}

function terrainEntry(a, b, s) {
  let enter = 0, leave = 1;
  function inside(start, end) {
    if (start < 0 && end < 0) return false;
    if (start < 0) enter = Math.max(enter, start / (start - end));
    if (end < 0) leave = Math.min(leave, start / (start - end));
    return enter <= leave;
  }
  return inside(a.x - s.x0, b.x - s.x0) && inside(s.x1 - a.x, s.x1 - b.x) &&
    inside(a.z - s.z0, b.z - s.z0) && inside(s.z1 - a.z, s.z1 - b.z) &&
    inside(a.y - s.base, b.y - s.base) && inside(topAt(s, a.x, a.z) - a.y, topAt(s, b.x, b.z) - b.y)
    ? enter : Infinity;
}

// Sweep short chords of the arc so a long frame cannot cut through a ledge or a fighter.
export function advanceBolts(bolts, dt, surfaces, trace, onHit) {
  const end = {};
  for (let i = 0; i < bolts.length;) {
    const bolt = bolts[i], elapsed = Math.min(dt, bolt.life);
    const slices = Math.ceil(elapsed / MAX_STEP), step = elapsed / (slices || 1);
    let stopped = false;
    for (let slice = 0; slice < slices; slice++) {
      sampleBolt(bolt, step, end);
      let wall = Infinity;
      for (const surface of surfaces) wall = Math.min(wall, terrainEntry(bolt, end, surface));
      const hit = trace(bolt, end);
      if (hit && hit.fraction < wall) {
        sampleBolt(bolt, step * hit.fraction, bolt);
        onHit(bolt, hit, { x: bolt.x, y: bolt.y, z: bolt.z });
        stopped = true;
        break;
      }
      if (Number.isFinite(wall)) { stopped = true; break; }
      Object.assign(bolt, end);
    }
    bolt.life -= elapsed;
    if (stopped || bolt.life <= 0) bolts.splice(i, 1);
    else i++;
  }
}

export function uprightHit(bolt, end, feet, height = 1.9, radius = 0.34) {
  return targetEntry(bolt, end, 0.045, { x: feet.x, z: feet.z, radius, height }, feet.y);
}

export function uprightAnchor(bolt, point, feet, heading) {
  const x = point.x - feet.x, z = point.z - feet.z, c = Math.cos(heading), s = Math.sin(heading);
  return { x: c * x - s * z, y: point.y - feet.y, z: s * x + c * z,
    dx: c * bolt.vx - s * bolt.vz, dy: bolt.vy, dz: s * bolt.vx + c * bolt.vz };
}

export function stickBolt(pins, id, anchor) {
  const multiplier = 1 + pins.length * BOLT_STACK_BONUS;
  if (pins.length === BOLT_STACK_LIMIT) pins.shift();
  pins.push({ id, ...anchor });
  return multiplier;
}
