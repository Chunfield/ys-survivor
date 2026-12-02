import * as THREE from 'three';
import { START, TARGET, GROUND, PRACTICE_SURFACES, touchesTarget, targetEntry } from './world.mjs';
import { makeMover } from './motion.mjs';
import { makeWeapons } from './weapons.mjs';
import { BRANCH_TIP, SHOVEL_TIP } from './weapon-models.mjs';
import { advanceBolts, fireBolt, uprightHit } from './bolts.mjs';
import { makeBoltFlight } from './bolt-view.mjs';
import { makePracticeTarget } from './scenery.mjs';
import { disarmChance, IMPACT_COOLDOWN, TOSS_SPEED, TOSS_LIFT } from './inventory.mjs';
import { ATTACKS as attacks } from './match-rules.mjs';

export function makeCombat(scene, actor, partners, capacity = 1, random = Math.random) {
  const mover = makeMover(START, PRACTICE_SURFACES, [TARGET]), player = mover.player;
  const weapons = makeWeapons(scene, actor.grip, PRACTICE_SURFACES, capacity);
  const target = makePracticeTarget(scene);
  const palm = new THREE.Vector3(), tip = new THREE.Vector3(), lastPalm = new THREE.Vector3(), lastTip = new THREE.Vector3();
  let heading = actor.root.rotation.y, attack = null, buffered = false, nextLeft = false;
  const bolts = [], flights = makeBoltFlight(scene);
  let nextBolt = 1, disarmCooldown = 0;
  function trace(bolt, end) {
    const wood = targetEntry(bolt, end, 0.045, TARGET, GROUND);
    let first = Number.isFinite(wood) ? { fraction: wood } : null;
    for (const partner of partners?.active ?? []) {
      const fraction = uprightHit(bolt, end, partner.player, partner.visual.height);
      if (Number.isFinite(fraction) && (!first || fraction < first.fraction)) first = { fraction, partner };
    }
    return first;
  }
  function arrowHit(bolt, hit, point) {
    if (hit.partner) partners.pin(hit.partner, bolt, point);
    else target.hit(bolt.vx, bolt.vz);
  }
  function tryDisarm(damage, impulse, dx, dz) {
    if (weapons.equipped === 'fist' || (damage === 0 && disarmCooldown > 0)) return;
    disarmCooldown = IMPACT_COOLDOWN;
    if (random() >= disarmChance(damage, impulse)) return;
    weapons.launchHeld(dx || dz ? Math.atan2(dx, dz) : heading, 2.8, 2.35, false);
    attack = null; buffered = false;
  }
  function shove(dx, dz, force) {
    mover.shove(dx, dz, force);
    tryDisarm(attacks.fist.damage, force * 5, dx, dz);
  }
  function readHand() {
    const hand = attack?.left ? actor.leftPalm : actor.grip;
    hand.getWorldPosition(palm);
    hand.localToWorld(tip.copy(attack?.kind === 'shovel' ? SHOVEL_TIP : BRANCH_TIP));
  }
  function face(input) {
    if (input.x || input.z) heading = Math.atan2(input.x, input.z);
  }
  function facingDummy() {
    const dx = TARGET.x - player.x, dz = TARGET.z - player.z, distance = Math.hypot(dx, dz);
    return !attack && distance <= 1.65 && Math.abs(player.y - GROUND) < 0.65 &&
      dx * Math.sin(heading) + dz * Math.cos(heading) >= distance * 0.5;
  }
  function beginAttack(input) {
    face(input);
    const kind = weapons.equipped;
    attack = { kind, left: kind === 'fist' && nextLeft, airborne: !player.grounded,
      elapsed: 0, progress: 0, hit: false, released: false };
    if (kind === 'fist') nextLeft = !nextLeft;
    actor.tick(player, player.y, heading, 0, 0, weapons.equipped, attack);
    readHand();
  }
  function act(command, input) {
    if (command === 'jump') { mover.requestJump(); return; }
    if (command === 'dash') { mover.requestDash(input, heading); return; }
    if (attack) {
      if (command === 'attack' && attacks[attack.kind].duration - attack.elapsed <= 0.14) buffered = true;
      return;
    }
    if (command === 'attack') beginAttack(input);
    else if (command === 'pickup') {
      face(input);
      if (facingDummy()) return 'dummy';
      weapons.pickUp(player);
    }
    else if (command === 'discard') weapons.launchHeld(input.x || input.z ? Math.atan2(input.x, input.z) : heading, TOSS_SPEED, TOSS_LIFT, true);
    else weapons.select(command);
  }
  function step(input, dt) {
    if (!attack) face(input);
    const committed = attack && attack.progress < 0.68;
    const advancing = committed && attacks[attack.kind].reach && attack.progress > 0.18;
    const surge = advancing && player.grounded ? 1.5 * Math.sin(attack.progress * Math.PI) : 0;
    disarmCooldown = Math.max(0, disarmCooldown - dt);
    const { travel, respawned, impact } = mover.step(input, dt, committed ? 0.68 : 1, surge, heading);
    if (impact) tryDisarm(0, impact.impulse, impact.x, impact.z);
    if (respawned) {
      attack = null; buffered = nextLeft = false; heading = -0.13;
      weapons.showEquipped();
    }
    if (attack) {
      attack.elapsed += dt;
      attack.progress = Math.min(attack.elapsed / attacks[attack.kind].duration, 1);
      lastPalm.copy(palm); lastTip.copy(tip);
    }
    actor.tick(player, player.y, heading, travel, dt, weapons.equipped, attack);
    weapons.advanceThrows(dt, target.hit, partners?.hit);
    if (bolts.length) advanceBolts(bolts, dt, PRACTICE_SURFACES, trace, arrowHit);
    if (attack) {
      readHand();
      const timing = attacks[attack.kind];
      if (timing.release !== undefined) {
        if (!attack.released && attack.progress >= timing.release) {
          if (attack.kind === 'crossbow') bolts.push(fireBolt(nextBolt++, null, player, heading, partners?.active?.map(p => p.player) ?? [], 1, random));
          else weapons.throwStone(heading);
          attack.released = true;
        }
      } else if (!attack.hit && attack.progress >= timing.from && attack.progress <= timing.to) {
        const dx = Math.sin(heading), dz = Math.cos(heading);
        const a = attack.kind === 'fist' ? lastPalm : palm, b = attack.kind === 'fist' ? palm : tip;
        const radius = attack.kind === 'shovel' ? 0.19 : attack.kind === 'fist' ? 0.14 : 0.075;
        attack.hit = partners?.hit(a, b, radius, dx, dz, attack.kind) ||
          (attack.kind !== 'fist' && partners?.hit(lastTip, tip, radius, dx, dz, attack.kind));
        if (!attack.hit && (touchesTarget(a, b, radius) || (attack.kind !== 'fist' && touchesTarget(lastTip, tip, radius)))) {
          attack.hit = true;
          target.hit(dx, dz);
        }
      }
      if (attack.progress >= 1) {
        attack = null;
        weapons.showEquipped();
        if (buffered) { buffered = false; beginAttack(input); }
      }
    }
    flights(bolts);
    target.tick(dt);
  }
  return { player, weapons, act, step, shove, get atDummy() { return facingDummy(); }, get busy() { return attack !== null; } };
}
