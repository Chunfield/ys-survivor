import { makeMover, liftWithShovel } from './motion.mjs';
import { stickBolt, uprightAnchor } from './bolts.mjs';
import { makeBoltPins } from './bolt-view.mjs';
import { ATTACKS, BOLT_SHOVE, FIREBALL, shovelImpact } from './match-rules.mjs';
import { YS_MODIFIERS } from './character-stats.mjs';
import { GROUND, PRACTICE_SURFACES, SPARRING_PADS, TARGET, floorAt, practiceCount, touchesTarget } from './world.mjs';

const starts = [[2.6, -2.7], [-6.9, -0.75], [2.8, 2.8], [-2.0, -4.7], [-7.8, 2.9]];
const bridge = PRACTICE_SURFACES.find(s => s.kind === 'bridge');

// Route between the two banks through the bridge and go around the practice dummy.
function approach(p, target, slot) {
  let x = target.x, z = target.z;
  if ((p.x < bridge.x1 && x >= bridge.x1) || (p.x > bridge.x0 && x <= bridge.x0)) {
    const crossing = x > p.x ? 1 : -1;
    const bank = crossing > 0 ? bridge.x0 - 0.65 : bridge.x1 + 0.65;
    x = (p.x - bank) * crossing < 0 || Math.abs(p.z - 1.58) > 0.45 ? bank : bank + crossing * 3.1;
    z = 1.58;
  }
  let dx = x - p.x, dz = z - p.z;
  const distance = Math.hypot(dx, dz) || 1;
  dx /= distance; dz /= distance;
  const ahead = (TARGET.x - p.x) * dx + (TARGET.z - p.z) * dz;
  const side = (TARGET.x - p.x) * dz - (TARGET.z - p.z) * dx;
  if (ahead > 0 && ahead < 1.7 && Math.abs(side) < 0.85 && p.y < GROUND + 1) {
    const turn = Math.sign(side) || (slot % 2 ? -1 : 1);
    return { x: dx - dz * turn, z: dz + dx * turn };
  }
  return { x: dx, z: dz };
}

export function makePracticePartners(createPartner) {
  const pool = [], active = [];
  function setCount(value) {
    const count = practiceCount(value);
    while (active.length > count) {
      const partner = active.pop();
      partner.visual.root.visible = false;
      partner.bolts.length = 0;
      partner.pins(partner.bolts);
    }
    while (active.length < count) {
      const i = active.length, [x, z] = starts[i];
      if (!pool[i]) {
        const visual = createPartner(i);
        pool.push({ visual, bolts: [], pins: makeBoltPins(() => visual.body ?? visual.root) });
      }
      const partner = pool[i];
      const mover = makeMover({ x, z }, PRACTICE_SURFACES, [TARGET]);
      const player = mover.player;
      player.color = SPARRING_PADS[i].color;
      Object.assign(partner, { mover, player, heading: 0, wait: 0.6 + 0.17 * i, stagger: 0, attack: null, left: false });
      partner.visual.root.visible = true;
      active.push(partner);
    }
  }
  function hit(a, b, radius, dx, dz, kind, heldSeconds) {
    for (const partner of active) {
      const p = partner.player;
      if (!touchesTarget(a, b, radius, { x: p.x, z: p.z, radius: 0.35, height: partner.visual.height }, p.y)) continue;
      partner.attack = null;
      partner.stagger = (kind === 'fist' ? 0.26 : 0.42) * YS_MODIFIERS.hitTaken;
      const force = shovelImpact(heldSeconds);
      const shove = ATTACKS[kind]?.shove ?? (kind === 'shovel' ? 11.2 : kind === 'fist' ? 5.8 : 8.6);
      partner.mover.shove(dx, dz, shove * force.knockback * YS_MODIFIERS.power);
      if (kind === 'shovel') liftWithShovel(p, force.lift);
      return true;
    }
    return false;
  }
  function pin(partner, bolt, point) {
    const anchor = uprightAnchor(bolt, point, partner.player, partner.heading);
    const scale = stickBolt(partner.bolts, bolt.id, anchor);
    partner.attack = null; partner.stagger = 0.32 * YS_MODIFIERS.hitTaken;
    partner.mover.shove(bolt.vx, bolt.vz, BOLT_SHOVE * scale * YS_MODIFIERS.power);
    partner.pins(partner.bolts);
  }
  function blast(partner, ball) {
    partner.attack = null; partner.stagger = 0.7 * YS_MODIFIERS.hitTaken;
    partner.mover.shove(ball.vx, ball.vz, FIREBALL.shove * YS_MODIFIERS.power);
    partner.player.grounded = false;
    partner.player.vy = Math.max(partner.player.vy, FIREBALL.lift * YS_MODIFIERS.power * YS_MODIFIERS.hitTaken);
  }
  function step(target, shove, dt) {
    for (let i = 0; i < active.length; i++) {
      const partner = active[i], p = partner.player;
      partner.wait -= dt;
      partner.stagger = Math.max(0, partner.stagger - dt);
      const dx = target.x - p.x, dz = target.z - p.z, distance = Math.hypot(dx, dz);
      const close = distance < 1.14 && Math.abs(target.y - p.y) < 0.9;
      let intent = { x: 0, z: 0 };
      if (!partner.attack && !partner.stagger) {
        partner.heading = Math.atan2(dx, dz);
        if (!close) {
          intent = approach(p, target, i);
          for (const other of active) {
            if (other === partner) continue;
            const sx = p.x - other.player.x, sz = p.z - other.player.z, gap = Math.hypot(sx, sz);
            if (gap > 0 && gap < 0.95) { intent.x += sx * (1 - gap) / gap; intent.z += sz * (1 - gap) / gap; }
          }
          const floor = floorAt(p.x + intent.x * 0.65, p.z + intent.z * 0.65, PRACTICE_SURFACES);
          if (!Number.isFinite(floor) && p.grounded) intent = { x: 0, z: 0 };
          else if (floor > p.y + 0.15 && p.grounded) partner.mover.requestJump();
        } else if (partner.wait <= 0) {
          partner.attack = { kind: 'fist', progress: 0, left: partner.left, hit: false };
          partner.left = !partner.left;
          partner.wait = 1.0 + i * 0.09;
        }
      }
      const attack = partner.attack;
      if (attack) {
        attack.progress += dt * YS_MODIFIERS.attackRate / ATTACKS.fist.duration;
        if (!attack.hit && attack.progress >= ATTACKS.fist.from && attack.progress <= ATTACKS.fist.to && close) {
          shove(Math.sin(partner.heading), Math.cos(partner.heading), 3.6 * YS_MODIFIERS.power);
          attack.hit = true;
        }
        if (attack.progress >= 1) partner.attack = null;
      }
      const { travel, respawned } = partner.mover.step(intent, dt, 0.62, 0, partner.heading);
      if (respawned) { partner.attack = null; partner.wait = 1.2; partner.bolts.length = 0; partner.pins(partner.bolts); }
      partner.visual.tick(p, p.y, partner.heading, travel, dt, 'fist', partner.attack);
    }
  }
  return { active, setCount, step, hit, pin, blast };
}
