import * as THREE from 'three';
import { START, PRACTICE_SURFACES, touchesTarget } from './world.mjs';
import { makeMover } from './motion.mjs';
import { BRANCH_TIP, makeWeapons } from './weapons.mjs';
import { makePracticeTarget } from './scenery.mjs';
import { ATTACKS as attacks } from './match-rules.mjs';

export function makeCombat(scene, actor) {
  const mover = makeMover(START,PRACTICE_SURFACES), player = mover.player, weapons = makeWeapons(scene, actor.grip, PRACTICE_SURFACES);
  const target = makePracticeTarget(scene);
  const palm = new THREE.Vector3(), tip = new THREE.Vector3(), lastPalm = new THREE.Vector3(), lastTip = new THREE.Vector3();
  let heading = actor.root.rotation.y, attack = null, buffered = false, nextLeft = false;
  function readHand() {
    const hand = attack?.left ? actor.leftPalm : actor.grip;
    hand.getWorldPosition(palm);
    hand.localToWorld(tip.copy(BRANCH_TIP));
  }
  function beginAttack(input) {
    if (input.x || input.z) heading = Math.atan2(input.x, input.z);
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
    else if (command === 'pickup') weapons.pickUp(player);
    else weapons.select(command);
  }
  function step(input, dt) {
    if (!attack && (input.x || input.z)) heading = Math.atan2(input.x, input.z);
    const committed = attack && attack.progress < 0.68;
    const advancing = committed && attack.kind !== 'stone' && attack.progress > 0.18;
    const surge = advancing && player.grounded ? 1.5 * Math.sin(attack.progress * Math.PI) : 0;
    const { travel, respawned } = mover.step(input, dt, committed ? 0.68 : 1, surge, heading);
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
    weapons.advanceStones(dt, target.hit);
    if (attack) {
      readHand();
      const timing = attacks[attack.kind];
      if (attack.kind === 'stone') {
        if (!attack.released && attack.progress >= timing.release) {
          weapons.throwStone(heading);
          attack.released = true;
        }
      } else if (!attack.hit && attack.progress >= timing.from && attack.progress <= timing.to) {
        const contact = attack.kind === 'fist'
          ? touchesTarget(lastPalm, palm, 0.14)
          : touchesTarget(palm, tip, 0.075) || touchesTarget(lastTip, tip, 0.075);
        if (contact) {
          attack.hit = true;
          target.hit(Math.sin(heading), Math.cos(heading));
        }
      }
      if (attack.progress >= 1) {
        attack = null;
        weapons.showEquipped();
        if (buffered) { buffered = false; beginAttack(input); }
      }
    }
    target.tick(dt);
  }
  return { player, weapons, act, step, get busy() { return attack !== null; } };
}
