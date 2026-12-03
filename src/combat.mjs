import * as THREE from 'three';
import { START, TARGET, GROUND, PRACTICE_SURFACES, touchesTarget, targetEntry } from './world.mjs';
import { makeMover } from './motion.mjs';
import { Jetpack } from './jetpack.mjs';
import { PracticeWheelchair } from './practice-chair.mjs';
import { CHAIR_HEIGHT } from './wheelchair.mjs';
import { makeWeapons } from './weapons.mjs';
import { BRANCH_TIP, SHOVEL_TIP } from './weapon-models.mjs';
import { makeBajijiaAnimator } from './bajijia.mjs';
import { advanceBolts, fireBolt, uprightHit } from './bolts.mjs';
import { makeBoltFlight } from './bolt-view.mjs';
import { advanceFireballs, castFireball } from './fireballs.mjs';
import { makeFireballView } from './fireball-view.mjs';
import { makePracticeTarget } from './scenery.mjs';
import { disarmChance, IMPACT_COOLDOWN } from './inventory.mjs';
import { ATTACKS as attacks, CHANT_MOVE_SCALE, advanceAttack, chantProgress, shovelCharge, shovelImpact } from './match-rules.mjs';
import { YS_MODIFIERS } from './character-stats.mjs';

export function makeCombat(scene, actor, partners, capacity = 1, random = Math.random) {
  const obstacles = [TARGET], mover = makeMover(START, PRACTICE_SURFACES, obstacles), player = mover.player;
  const jetpack = new Jetpack({ x: START.x - 3.9, z: START.z + 1.35 }, PRACTICE_SURFACES);
  const weapons = makeWeapons(scene, actor.grip, PRACTICE_SURFACES, capacity);
  const target = makePracticeTarget(scene);
  const chair = new PracticeWheelchair(mover, partners, target);
  obstacles.push({ position: chair.body.position, baseOffset: CHAIR_HEIGHT, radius: 0.46, height: 1.19 });
  const bendWeapon = makeBajijiaAnimator();
  const palm = new THREE.Vector3(), tip = new THREE.Vector3(), lastPalm = new THREE.Vector3(), lastTip = new THREE.Vector3();
  let heading = actor.root.rotation.y, attack = null, buffered = false, nextLeft = false;
  const bolts = [], flights = makeBoltFlight(scene);
  const fireballs = [], drawFireballs = makeFireballView(scene);
  let nextShot = 1, disarmCooldown = 0;
  function trace(shot, end, radius = 0.045) {
    const wood = targetEntry(shot, end, radius, TARGET, GROUND);
    let first = Number.isFinite(wood) ? { fraction: wood } : null;
    for (const partner of partners?.active ?? []) {
      const fraction = uprightHit(shot, end, partner.player, partner.visual.height, 0.34, radius);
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
    if (attack?.charging || (attack?.kind === 'spellbook' && !attack.released)) { attack = null; buffered = false; }
    if (chair.rider) {
      const impulse = force * 0.5 / (Math.hypot(dx, dz) || 1);
      chair.body.velocity.x += dx * impulse; chair.body.velocity.z += dz * impulse;
    } else mover.shove(dx, dz, force);
    tryDisarm(attacks.fist.damage, force * 5, dx, dz);
  }
  function readHand() {
    const hand = attack?.left ? actor.leftPalm : actor.grip;
    hand.getWorldPosition(palm);
    if (attack?.kind === 'bajijia') {
      const mesh = weapons.heldModel;
      mesh.getVertexPosition(mesh.geometry.userData.tipVertex, tip);
      mesh.localToWorld(tip);
    } else hand.localToWorld(tip.copy(attack?.kind === 'shovel' ? SHOVEL_TIP : BRANCH_TIP));
  }
  function face(input) {
    if (chair.rider) heading = chair.heading;
    else if (input.x || input.z) heading = Math.atan2(input.x, input.z);
  }
  function vehicleInReach() {
    if (chair.rider) return chair;
    if (jetpack.equipped) return jetpack;
    const seat = chair.canMountAt(player, player.grounded) ? chair : null;
    if (!jetpack.canToggle(player, player.grounded)) return seat;
    const p = chair.body.position;
    return seat && Math.hypot(p.x - player.x, p.z - player.z) < jetpack.distanceTo(player) ? seat : jetpack;
  }
  function facingDummy() {
    const dx = TARGET.x - player.x, dz = TARGET.z - player.z, distance = Math.hypot(dx, dz);
    return !attack && distance <= 1.65 && Math.abs(player.y - GROUND) < 0.65 &&
      dx * Math.sin(heading) + dz * Math.cos(heading) >= distance * 0.5;
  }
  function beginAttack(input) {
    face(input);
    const kind = weapons.equipped;
    if (kind === 'spellbook') {
      if (!input.attackHeld || !player.grounded) return;
      mover.stopMoving();
    }
    attack = { kind, left: kind === 'fist' && nextLeft, airborne: !player.grounded,
      age: 0, progress: 0, hit: false, released: false };
    if (kind === 'shovel') Object.assign(attack, { charging: true, heldSeconds: 0 });
    if (kind === 'fist') nextLeft = !nextLeft;
    actor.tick(player, player.y, heading, 0, 0, weapons.equipped, attack);
    readHand();
  }
  function act(command, input) {
    if (attack?.charging) {
      if (command === 'attackUp') attack.charging = false;
      else if (command === 'cancelHold') { attack = null; buffered = false; }
      return;
    }
    if (attack?.kind === 'spellbook' && !attack.released) {
      if (command === 'attackUp' || command === 'cancelHold') attack = null;
      return;
    }
    if (command === 'jump') { if (!chair.rider) mover.requestJump(); return; }
    if (command === 'dash') { if (!chair.rider) mover.requestDash(input, heading); return; }
    if (attack) {
      if (command === 'attack' && attack.kind !== 'spellbook' && attacks[attack.kind].duration - attack.age <= 0.14) buffered = true;
      return;
    }
    if (command === 'ride') {
      const vehicle = vehicleInReach();
      if (vehicle === jetpack) jetpack.toggle(player, player.grounded, heading);
      if (vehicle === chair) chair.toggleRider();
    } else if (command === 'attack') beginAttack(input);
    else if (command === 'pickup') {
      face(input);
      if (facingDummy()) return 'dummy';
      weapons.pickUp(player);
    }
    else if (command === 'discard') weapons.putDown(player, heading);
    else weapons.select(command);
  }
  function step(input, dt) {
    if (attack?.charging && !input.attackHeld) attack.charging = false;
    if (attack?.kind === 'spellbook' && !attack.released && (!input.attackHeld || !player.grounded)) attack = null;
    const chanting = attack?.kind === 'spellbook' && !attack.released;
    if (!attack || attack.charging || attack.kind === 'crossbow' || attack.kind === 'spellbook') face(input);
    const committed = attack && attack.kind !== 'crossbow' && attack.progress < 0.68;
    const advancing = committed && !attack.charging && attacks[attack.kind].reach && attack.progress > 0.18;
    const surge = advancing && player.grounded ? 1.5 * Math.sin(attack.progress * Math.PI) : 0;
    disarmCooldown = Math.max(0, disarmCooldown - dt);
    const seated = Boolean(chair.rider), fell = chair.step(input, dt, chanting);
    const { travel, respawned, impact } = seated ? { travel: 0, respawned: fell } :
      mover.step(input, dt, chanting ? CHANT_MOVE_SCALE : committed ? 0.68 : 1, surge, heading, jetpack, chanting || attack?.charging);
    if (seated) heading = chair.heading;
    if (chanting && !player.grounded) attack = null;
    if (impact) tryDisarm(0, impact.impulse, impact.x, impact.z);
    if (respawned) {
      if (jetpack.equipped) jetpack.reset();
      attack = null; buffered = nextLeft = false; heading = -0.13;
      weapons.showEquipped();
    }
    if (attack) {
      attack.progress = advanceAttack(attack, attacks[attack.kind].duration, dt);
      lastPalm.copy(palm); lastTip.copy(tip);
    }
    actor.tick(player, player.y, heading, travel, dt, weapons.equipped, attack);
    bendWeapon(weapons.equipped === 'bajijia' ? weapons.heldModel : null, dt);
    weapons.advanceThrows(dt, target.hit, partners?.hit);
    if (bolts.length) advanceBolts(bolts, dt, PRACTICE_SURFACES, trace, arrowHit);
    if (fireballs.length) advanceFireballs(fireballs, dt, PRACTICE_SURFACES, trace, (ball, hit) => {
      if (hit.partner) partners.blast(hit.partner, ball);
      else target.hit(ball.vx, ball.vz, 2.2);
    });
    if (attack) {
      readHand();
      const timing = attacks[attack.kind];
      if (timing.release !== undefined) {
        if (!attack.released && attack.progress + 1e-9 >= timing.release) {
          if (attack.kind === 'stone') weapons.throwStone(heading);
          else {
            const targets = partners?.active?.map(p => p.player) ?? [];
            if (attack.kind === 'spellbook') fireballs.push(castFireball(nextShot++, null, player, heading, targets));
            else bolts.push(fireBolt(nextShot++, null, player, heading, targets, 1, random));
          }
          attack.released = true;
        }
      } else if (!attack.charging && !attack.hit && attack.progress >= timing.from && attack.progress <= timing.to) {
        const dx = Math.sin(heading), dz = Math.cos(heading);
        const a = attack.kind === 'fist' ? lastPalm : palm, b = attack.kind === 'fist' ? palm : tip;
        const radius = attack.kind === 'shovel' ? 0.19 : attack.kind === 'branch' ? 0.075 : 0.14;
        attack.hit = partners?.hit(a, b, radius, dx, dz, attack.kind, attack.heldSeconds) ||
          (attack.kind !== 'fist' && partners?.hit(lastTip, tip, radius, dx, dz, attack.kind, attack.heldSeconds));
        if (!attack.hit && (touchesTarget(a, b, radius) || (attack.kind !== 'fist' && touchesTarget(lastTip, tip, radius)))) {
          attack.hit = true;
          target.hit(dx, dz, shovelImpact(attack.heldSeconds).knockback * YS_MODIFIERS.power);
        }
      }
      if (attack.progress >= 1) {
        attack = null;
        weapons.showEquipped();
        if (buffered) { buffered = false; beginAttack(input); }
      }
    }
    flights(bolts);
    drawFireballs(fireballs);
    target.tick(dt);
  }
  return { player, weapons, jetpack, chair, vehicleInReach, act, step, shove, get atDummy() { return facingDummy(); }, get busy() { return attack !== null; },
    get charge() { return attack && !attack.released ? chantProgress(attack.kind, attack.progress) : null; },
    get shovelCharge() { return attack?.charging ? shovelCharge(attack.heldSeconds) : null; } };
}
