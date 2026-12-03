// Top faces, their collision and the minimap all use the same world-space metres.
export const GROUND = 0.82;
export const WATER = -1.40;
export const START = { x: 0, z: 1.35 };
export const TARGET = { x: 0, z: -1.8, radius: 0.40, height: 1.73 };
export const RESIDENT = { x: -5.45, z: 0.48, radius: 0.37, name: '补给员' };

function deck(kind, x0, x1, z0, z1, rise, base, slopeX = 0, slopeZ = 0) {
  return { kind, x0, x1, z0, z1, y: GROUND + rise, base, slopeX, slopeZ };
}

export const DOCK_SURFACES = [
  deck('quay', -7.35, 4.20, -4.8, 4.15, 0, WATER - 0.5),
  deck('jetty', -1.4, 1.65, 4.15, 6.55, 0, GROUND - 0.30),
  deck('pier', 5.85, 9.75, -3.95, 2.95, 0.48, GROUND + 0.15),
  deck('bridge', 4.20, 5.85, 0.90, 2.25, 0, GROUND - 0.16, 0.48 / 1.65),
  deck('container', -6.70, -2.80, -4.25, -1.40, 1.32, GROUND),
  deck('ramp', -4.05, -2.80, -1.40, 1.30, 1.32, GROUND, 0, -1.32 / 2.70),
  deck('crate', -6.60, -5.10, 2.10, 3.40, 0.74, GROUND),
  deck('crate', 7.55, 9.10, -3.20, -1.72, 1.24, GROUND + 0.48),
];
export const PRACTICE_SURFACES = [
  { ...DOCK_SURFACES[0], x0: -12.40, z0: -8.05 },
  ...DOCK_SURFACES.slice(1),
];
export const RING_DECK = deck('arena', -34.35, -7.35, -9.2, 8.8, 0.19, WATER + 0.24);
export const JUMP_ISLAND = deck('pontoon', -5.65, -1.75, -2.35, 1.95, 0.29, WATER + 0.36);
export const RING_X = (RING_DECK.x0 + RING_DECK.x1) / 2;
export const RING_Z = (RING_DECK.z0 + RING_DECK.z1) / 2;
export const RING_PAD = { x: 2.02, z: 1.28 };
export const SPARRING_PADS = [
  { ...RING_PAD, color: '#ef9974' },
  { x: 4.8, z: -1.95, color: '#71c6b5' },
  { x: -0.65, z: 2.95, color: '#c1a0db' },
  { x: 6.6, z: 1.65, color: '#edc969' },
  { x: 1.6, z: -2.85, color: '#83b8e5' },
];

export function sparringCount(value) {
  const count = Number(value);
  return Number.isInteger(count) ? Math.max(1, Math.min(SPARRING_PADS.length, count)) : 1;
}
export function practiceCount(value) {
  return value === 0 || value === '0' ? 0 : sparringCount(value);
}
// Offsets from the centre of the barge. Both routes start with a single jump
// from the main deck, then cross a short gap to a taller cargo platform.
function cargoTier(kind, x0, x1, z0, z1, rise) {
  return deck(kind, RING_X+x0, RING_X+x1, RING_Z+z0, RING_Z+z1, RING_DECK.y-GROUND+rise, RING_DECK.y);
}
export const CARGO_ROUTES = [
  {
    step: cargoTier('cargoStep', -2.35, 1.65, -6.65, -3.75, 0.76),
    high: cargoTier('cargoHigh', 2.80, 8.05, -6.75, -3.55, 1.68),
  },
  {
    step: cargoTier('cargoStep', -3.80, 0.25, 3.70, 6.60, 0.70),
    high: cargoTier('cargoHigh', -9.60, -4.90, 3.45, 6.70, 1.55),
  },
];
export const BOUT_SURFACES = [RING_DECK, ...CARGO_ROUTES.flatMap(route => [route.step, route.high]), JUMP_ISLAND];

export function boundsOf(surfaces) {
  return {
    left: Math.min(...surfaces.map(s => s.x0)), right: Math.max(...surfaces.map(s => s.x1)),
    back: Math.min(...surfaces.map(s => s.z0)), front: Math.max(...surfaces.map(s => s.z1)),
  };
}
export const BOUNDS = boundsOf(DOCK_SURFACES);

export function topAt(s, x, z) {
  return s.y + (x - s.x0) * s.slopeX + (z - s.z0) * s.slopeZ;
}

export function surfaceAt(x, z, surfaces = DOCK_SURFACES) {
  let y = -Infinity, surface = null;
  for (const s of surfaces) {
    if (x < s.x0 || x > s.x1 || z < s.z0 || z > s.z1) continue;
    const height = topAt(s, x, z);
    if (height >= y) { y = height; surface = s; }
  }
  return surface;
}

export function floorAt(x, z, surfaces = DOCK_SURFACES) {
  const surface = surfaceAt(x, z, surfaces);
  return surface ? topAt(surface, x, z) : -Infinity;
}

export function dropAtFeet(feet, heading, surfaces = DOCK_SURFACES, nearbyItems = []) {
  const origin = safeDrop({ x: feet.x, z: feet.z }, 0.35, surfaces);
  const floor = surfaceAt(origin.x, origin.z, surfaces);
  const dx = 0.42 * Math.cos(heading), dz = -0.42 * Math.sin(heading);
  for (const [ox, oz] of [[dx, dz], [-dx, -dz], [dz, -dx], [-dz, dx]]) {
    const x = origin.x + ox, z = origin.z + oz;
    if (surfaceAt(x, z, surfaces) !== floor) continue;
    const y = topAt(floor, x, z);
    if (!nearbyItems.some(item => Math.abs(item.y - y) < 0.4 && Math.hypot(item.x - x, item.z - z) < 0.36))
      return { x, y, z };
  }
  return { ...origin, y: topAt(floor, origin.x, origin.z) };
}

// A capsule can follow the grade of a ramp but cannot run up a container wall.
export function blockedAt(x, z, footY, radius, stepHeight = 0.115, surfaces = DOCK_SURFACES) {
  for (const s of surfaces) {
    const px = Math.max(s.x0, Math.min(s.x1, x)), pz = Math.max(s.z0, Math.min(s.z1, z));
    if ((px - x) ** 2 + (pz - z) ** 2 < radius * radius && topAt(s, px, pz) > footY + stepHeight) return true;
  }
  return false;
}

// Saved or dropped supplies need a reachable point even if their old coordinates are now water.
export function safeDrop(point, inset = 0.16, surfaces = DOCK_SURFACES) {
  if (Number.isFinite(floorAt(point.x, point.z, surfaces))) return point;
  let x = START.x, z = START.z, best = Infinity;
  for (const s of surfaces) {
    const px = Math.max(s.x0 + inset, Math.min(s.x1 - inset, point.x));
    const pz = Math.max(s.z0 + inset, Math.min(s.z1 - inset, point.z));
    const distance = (px - point.x) ** 2 + (pz - point.z) ** 2;
    if (distance < best) { best = distance; x = px; z = pz; }
  }
  point.x = x;
  point.z = z;
  return point;
}

export function seededRandom(seed) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(1664525, s) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function terrainEntry(a, b, s, radius) {
  let enter = 0, leave = 1;
  function inside(start, end) {
    if (start < 0 && end < 0) return false;
    if (start < 0) enter = Math.max(enter, start / (start - end));
    if (end < 0) leave = Math.min(leave, start / (start - end));
    return enter <= leave;
  }
  const topMargin = radius ? radius * Math.hypot(1, s.slopeX, s.slopeZ) : 0;
  return inside(a.x - s.x0 + radius, b.x - s.x0 + radius) && inside(s.x1 + radius - a.x, s.x1 + radius - b.x) &&
    inside(a.z - s.z0 + radius, b.z - s.z0 + radius) && inside(s.z1 + radius - a.z, s.z1 + radius - b.z) &&
    inside(a.y - s.base + radius, b.y - s.base + radius) &&
    inside(topAt(s, a.x, a.z) + topMargin - a.y, topAt(s, b.x, b.z) + topMargin - b.y) ? enter : Infinity;
}

export function firstTerrainEntry(a, b, surfaces, radius = 0) {
  let first = Infinity;
  for (const surface of surfaces) first = Math.min(first, terrainEntry(a, b, surface, radius));
  return first;
}

// First intersection of a swept point with the upright hit cylinder.
export function targetEntry(a, b, radius, target = TARGET, floor = GROUND) {
  const low = floor + 0.12 - radius, high = floor + target.height + radius;
  const dy = b.y - a.y;
  let from = 0, to = 1;
  if (Math.abs(dy) < 1e-10) {
    if (a.y < low || a.y > high) return Infinity;
  } else {
    const t0 = (low - a.y) / dy, t1 = (high - a.y) / dy;
    from = Math.max(from, Math.min(t0, t1)); to = Math.min(to, Math.max(t0, t1));
  }
  const dx = b.x - a.x, dz = b.z - a.z, x = a.x - target.x, z = a.z - target.z;
  const travel = dx * dx + dz * dz, outside = x * x + z * z - (target.radius + radius) ** 2;
  if (travel < 1e-12) {
    if (outside > 0) return Infinity;
  } else {
    const dot = x * dx + z * dz, disc = dot * dot - travel * outside;
    if (disc < 0) return Infinity;
    const root = Math.sqrt(disc);
    from = Math.max(from, (-dot - root) / travel); to = Math.min(to, (-dot + root) / travel);
  }
  return from <= to ? from : Infinity;
}

export function touchesTarget(a, b, radius, target = TARGET, floor = GROUND) {
  return Number.isFinite(targetEntry(a, b, radius, target, floor));
}
