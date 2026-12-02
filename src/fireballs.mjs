import { FIREBALL } from './match-rules.mjs';
import { firstTerrainEntry } from './world.mjs';

export function castFireball(id, owner, feet, heading, targets, power = 1) {
  const dx = Math.sin(heading), dz = Math.cos(heading);
  const x = feet.x + dx * 0.38, y = feet.y + 1.38, z = feet.z + dz * 0.38;
  let slope = 0, nearest = FIREBALL.speed * FIREBALL.lifetime;
  for (const target of targets) {
    const ox = target.x - x, oz = target.z - z, forward = ox * dx + oz * dz;
    if (forward < 0.3 || forward >= nearest || Math.abs(ox * dz - oz * dx) > 0.45 + forward * 0.06) continue;
    slope = Math.max(-0.5, Math.min(0.5, (target.y + 0.95 - y) / forward));
    nearest = forward;
  }
  const horizontal = FIREBALL.speed / Math.hypot(1, slope);
  return { id, owner, power, x, y, z, vx: dx * horizontal, vy: slope * horizontal, vz: dz * horizontal,
    life: FIREBALL.lifetime, burst: false };
}

export function advanceFireballs(balls, dt, surfaces, trace, onHit) {
  for (let i = 0; i < balls.length;) {
    const ball = balls[i];
    let elapsed = dt;
    if (!ball.burst && dt > 0) {
      const step = Math.min(dt, ball.life);
      const end = { x: ball.x + ball.vx * step, y: ball.y + ball.vy * step, z: ball.z + ball.vz * step };
      const wall = firstTerrainEntry(ball, end, surfaces, FIREBALL.radius);
      const hit = trace(ball, end, FIREBALL.radius);
      const fraction = Math.min(wall, hit?.fraction ?? Infinity);
      if (Number.isFinite(fraction)) {
        const time = step * fraction;
        ball.x += ball.vx * time; ball.y += ball.vy * time; ball.z += ball.vz * time;
        ball.burst = true;
        ball.life = FIREBALL.burstTime;
        elapsed -= time;
        if (hit && hit.fraction < wall) onHit(ball, hit);
      } else Object.assign(ball, end);
    }
    ball.life -= elapsed;
    if (ball.life <= 0) balls.splice(i, 1);
    else i++;
  }
}
