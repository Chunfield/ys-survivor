import * as THREE from 'three';
import { readUnlockedSlots } from './campaign.mjs';
import { makeCombat } from './combat.mjs';
import { makePracticePartners } from './practice.mjs';
import { makeChairView, makeJetpackView } from './ring-props.mjs';
import { makeVehicleHud } from './vehicle-hud.mjs';
import { WEAPONS } from './weapons.mjs';
import { groundPickupLabel, makePickupPrompt, makeWeaponBelt, showAttackAction } from './weapon-belt.mjs';
import { GROUND, SPARRING_PADS, TARGET } from './world.mjs';

function makeHud(hud, combat) {
  const { weapons } = combat;
  const updateBelt = makeWeaponBelt(hud);
  const attack = hud.querySelector('#attack'), attackLabel = attack.querySelector('.label');
  const showPickup = makePickupPrompt(hud.querySelector('#pickup'));
  let lastNear;
  return (atDummy, count) => {
    const busy = combat.busy, near = !busy && !atDummy && weapons.nearest(combat.player);
    const full = weapons.inventory.full;
    const equipped = weapons.equipped;
    const tap = atDummy ? (count ? '调整陪练' : '添加陪练') : near ? groundPickupLabel(near.kind, full, equipped) : '';
    showPickup(tap, !busy && equipped !== 'fist' ? WEAPONS[equipped].name : '', atDummy || !full || equipped !== 'fist');
    if (near !== lastNear) {
      weapons.highlight(near);
      lastNear = near;
    }
    updateBelt(weapons.inventory, busy);
    attack.classList.toggle('striking', busy);
    showAttackAction(attack, attackLabel, WEAPONS[equipped].action, { chant: combat.charge, shovel: combat.shovelCharge });
  };
}

export function makePracticeSession({ scene, actor, createActor, hud, resetInput, resetTime, look, calm }) {
  actor.outfit.wear(look);
  const byId = id => document.getElementById(id);
  const labels = [[actor, byId('ys-label')]];
  const partners = makePracticePartners(i => {
    const name = '陪练 ' + (i + 1), doll = createActor(name), color = SPARRING_PADS[i].color;
    doll.body.children[0].traverse(node => {
      if (!node.isMesh) return;
      node.material = node.material.clone();
      node.material.color.set(color);
    });
    const tag = byId('bot-label').cloneNode(false);
    tag.removeAttribute('id'); tag.textContent = name;
    tag.style.setProperty('--sparring-color', color);
    scene.add(doll.root); hud.append(tag); labels.push([doll, tag]);
    return doll;
  });
  const combat = makeCombat(scene, actor, partners, readUnlockedSlots()), drawHud = makeHud(hud, combat);
  const { jetpack, chair, player } = combat;
  const drawPack = makeJetpackView(scene, actor.body, 1.06, actor.outfit, calm);
  const chairView = makeChairView(scene);
  const vehicleHud = makeVehicleHud(hud);
  const jumpButton = byId('jump-action'), dashButton = byId('dash-action');
  const screen = new THREE.Vector3();
  const dummyLabel = byId('practice-label'), dialog = byId('sparring-dialog');
  const minus = byId('sparring-minus'), plus = byId('sparring-plus'), stop = byId('sparring-stop');
  const number = byId('sparring-number');
  let draft = 0;
  function setCount(count) {
    partners.setCount(count);
    byId('play-mode').textContent = '练习模式 · ' + (count ? count + ' 名陪练' : '仅假人');
  }
  function setDraft(count) {
    draft = Math.max(0, Math.min(SPARRING_PADS.length, count));
    number.textContent = draft + ' 名';
    minus.disabled = draft === 0;
    plus.disabled = draft === SPARRING_PADS.length;
  }
  function openDialog() {
    setDraft(partners.active.length);
    stop.disabled = !partners.active.length;
    resetInput();
    resetTime();
    dialog.showModal();
    (plus.disabled ? minus : plus).focus({ preventScroll: true });
  }
  function apply(count) {
    setCount(count);
    dialog.close();
  }
  minus.addEventListener('click', () => setDraft(draft - 1));
  plus.addEventListener('click', () => setDraft(draft + 1));
  byId('sparring-apply').addEventListener('click', () => apply(draft));
  stop.addEventListener('click', () => apply(0));
  byId('sparring-back').addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => {
    if (dialog.open) return;
    resetInput();
    resetTime();
    byId('game').focus({ preventScroll: true });
  });
  function placeLabel(tag, camera, width, height) {
    screen.project(camera);
    tag.hidden = Math.abs(screen.x) > 1.03 || Math.abs(screen.y) > 1.03 || Math.abs(screen.z) > 1;
    if (!tag.hidden) tag.style.transform = 'translate(' + Math.round((1 + screen.x) * width / 2) +
      'px,' + Math.round((1 - screen.y) * height / 2) + 'px) translate(-50%,-100%)';
  }
  setCount(0);
  hud.querySelector('.movement').textContent = '面向假人按 E 设置陪练 · 靠近载具按 F 使用';
  byId('resident-label').hidden = true;
  byId('map').setAttribute('aria-label', '练习场。箭头是 YS，彩色圆点是陪练，黄色圆点是武器，青色车轮是轮椅，橙色双罐是喷气背包。');
  return {
    player, jetpack, chair,
    get items() {
      const items = [...combat.weapons.items];
      if (!chair.rider) items.push({ kind: 'chair', state: 'ground', marker: chair.body });
      if (!jetpack.equipped) items.push({ kind: 'jetpack', state: 'ground', marker: jetpack });
      return items;
    },
    get blocked() { return dialog.open; },
    get paused() { return dialog.open; },
    get peers() { return partners.active.map(partner => partner.player); },
    step(intent, dt) {
      if (dialog.open) return;
      for (const command of intent.commands) {
        if (combat.act(command, intent) === 'dummy') {
          openDialog();
          return;
        }
      }
      const steps = Math.max(1, Math.ceil(dt * 60)), slice = dt / steps;
      for (let i = 0; i < steps; i++) {
        combat.step(intent, slice);
        partners.step(combat.player, combat.shove, slice);
      }
    },
    update(dt, camera, width, height) {
      camera.updateMatrixWorld();
      screen.set(TARGET.x, GROUND + TARGET.height + 0.13, TARGET.z);
      placeLabel(dummyLabel, camera, width, height);
      for (const [index, [doll, tag]] of labels.entries()) {
        if (!doll.root.visible) { tag.hidden = true; continue; }
        if (index) {
          const count = partners.active[index - 1].bolts.length;
          const name = '陪练 ' + index + (count ? ' · 中箭 ×' + count : '');
          if (tag.textContent !== name) tag.textContent = name;
        }
        screen.copy(doll.root.position);
        screen.y += doll.height + 0.12 + (doll.outfit?.labelLift ?? 0);
        placeLabel(tag, camera, width, height);
      }
      drawHud(combat.atDummy, partners.active.length);
      const vehicle = combat.vehicleInReach();
      const canUse = !combat.busy && vehicle && (vehicle === jetpack ? jetpack.canToggle(player, player.grounded) :
        !chair.rider || Boolean(chair.exitPoint(chair.targets)));
      vehicleHud(jetpack, vehicle, canUse);
      const holdingAttack = combat.charge !== null || combat.shovelCharge !== null;
      jumpButton.disabled = Boolean(chair.rider) || holdingAttack;
      dashButton.disabled = holdingAttack;
      chairView.update(chair, 1, vehicle === chair && canUse);
      drawPack(jetpack, dt);
    },
  };
}
