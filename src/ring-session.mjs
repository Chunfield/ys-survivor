import * as THREE from 'three';
import { BOUT_SURFACES, RING_DECK, SPARRING_PADS, boundsOf } from './world.mjs';
import { afterBattle, campaignStage, readUnlockedSlots, rewardWeaponSlots } from './campaign.mjs';
import { RingBout, edgeDistance } from './ring-bout.mjs';
import { makeRingView } from './ring-view.mjs';
import { makeVehicleHud } from './vehicle-hud.mjs';
import { WEAPONS } from './weapons.mjs';
import { groundPickupLabel, makePickupPrompt, makeWeaponBelt, showAttackAction } from './weapon-belt.mjs';
import { CHANT_SECONDS, shovelCharge, usesAttackHold } from './match-rules.mjs';
import { SIP_SECONDS, BOOST_SECONDS } from './energy.mjs';
import { HEAVY_COOLDOWN, HEAVY_MISS_RECOVERY, STRIKES } from './ring-physics.mjs';

const setText = (element, value) => {
  if (element.textContent !== value) element.textContent = value;
};

export function makeRingSession({ scene, actor, hud, calm, resetInput, look, botCount, stage, onStageChange }) {
  const bout = new RingBout(Math.random, botCount, stage, readUnlockedSlots()),
    view = makeRingView(scene, actor, calm, bout.botCount, Boolean(bout.chair));
  const opponent = stage ? '敌人' : '陪练', bounds = boundsOf(BOUT_SURFACES);
  view.you.outfit.wear(look);
  const byId = (id) => document.getElementById(id);
  const banner = byId('bout-status'),
    result = byId('bout-result'),
    resultTitle = byId('bout-outcome');
  const again = byId('bout-again'),
    heavy = byId('ring-heavy'), heavyName = heavy.querySelector('.label'), team = byId('bout-team');
  heavy.title = '站稳后使用。基础冷却 ' + HEAVY_COOLDOWN + ' 秒，推空后收招 ' + HEAVY_MISS_RECOVERY + ' 秒。饮料强化期间两者都会缩短。';
  const attack = byId('attack'),
    attackName = attack.querySelector('.label'),
    pickup = byId('pickup');
  const playerLabel = byId('ys-label'),
    botLabel = byId('bot-label');
  const labels = [];
  function updateRoster() {
    while (labels.length < bout.botCount) {
      const i = labels.length, node = i === 0 ? botLabel : botLabel.cloneNode(true);
      if (i > 0) { node.removeAttribute('id'); hud.append(node); }
      node.style.setProperty('--sparring-color', SPARRING_PADS[i].color);
      labels.push(node);
    }
    for (let i = bout.botCount; i < labels.length; i++) labels[i].hidden = true;
    hud.querySelector('.movement').textContent = '空格跳台 · 点按 E 拾取 · 长按 E 放下' + (bout.jetpack ? ' · F 使用载具' : bout.chair ? ' · F 上下车' : '');
    byId('map').setAttribute('aria-label', '浮台。箭头是 YS，彩色圆点是' + opponent +
      '，黄色圆点是武器，绿色菱形是功能饮料。' + (bout.chair ? '青色车轮是轮椅。' : '') + (bout.jetpack ? '橙色双罐是喷气背包。' : ''));
  }
  const vehicleHud = makeVehicleHud(hud),
    dash = byId('dash-action'),
    jump = byId('jump-action');
  const showPickup = makePickupPrompt(pickup),
    energy = byId('energy-readout'),
    energyLabel = byId('energy-label'),
    energyTime = byId('energy-time'),
    energyMeter = byId('energy-meter');
  const updateBelt = makeWeaponBelt(hud);
  const player = { ...bout.you.player },
    point = new THREE.Vector3(), frameBounds = new THREE.Box3();
  byId('resident-label').hidden = true;
  byId('bout-hud').hidden = heavy.hidden = botLabel.hidden = false;
  updateRoster();
  function label(node, head, camera, w, h, lift = 0) {
    point.copy(head.position);
    point.y += 0.41 + lift;
    point.project(camera);
    node.hidden = Math.abs(point.x) > 1.02 || Math.abs(point.y) > 1.02 || Math.abs(point.z) > 1;
    if (!node.hidden)
      node.style.transform =
        'translate(' +
        Math.round(((1 + point.x) * w) / 2) +
        'px,' +
        Math.round(((1 - point.y) * h) / 2) +
        'px) translate(-50%,-100%)';
  }
  again.addEventListener('click', () => {
    if (bout.phase !== 'result') return;
    resetInput();
    if (stage && bout.winner === 'you') {
      stage = campaignStage(afterBattle(stage, bout.winner).level);
      onStageChange(stage);
    }
    bout.reset(stage);
    view.reset(bout.botCount, Boolean(bout.chair));
    updateRoster();
    Object.assign(player, bout.you.player);
    result.hidden = true;
    byId('game').focus({ preventScroll: true });
  });
  return {
    player,
    get heading() {
      return bout.you.heading;
    },
    get blocked() {
      return bout.phase !== 'fight';
    },
    get items() {
      const items = bout.projectiles.filter(item => item.landed).map(item => ({ kind: item.kind, state: 'ground', marker: item.body }));
      for (const item of bout.groundWeapons) items.push({ kind: item.kind, state: 'ground', marker: { position: item } });
      for (const can of bout.drinks.cans)
        items.push({ kind: 'drink', state: 'ground', marker: { position: can } });
      if (bout.chair && !bout.chair.rider) items.push({ kind: 'chair', state: 'ground', marker: bout.chair.body });
      if (bout.jetpack && !bout.jetpack.equipped) items.push({ kind: 'jetpack', state: 'ground', marker: bout.jetpack });
      return items;
    },
    get peers() {
      return bout.bots.flatMap((bot, i) => bot.out ? [] : [{ ...bot.player, color: SPARRING_PADS[i].color }]);
    },
    get cameraShakeX() {
      return view.shakeX;
    },
    get cameraShakeZ() {
      return view.shakeZ;
    },
    frameCamera(aim, aspect) {
      frameBounds.set(bout.you.core.position, bout.you.core.position);
      for (const bot of bout.activeBots) frameBounds.expandByPoint(bot.core.position);
      frameBounds.getCenter(aim);
      aim.x = THREE.MathUtils.clamp(aim.x, bounds.left + 1.15, bounds.right - 1.15);
      const top = bout.jetpack?.equipped ? bout.jetpack.ceiling + 0.65 : RING_DECK.y + 2.65;
      aim.y = THREE.MathUtils.clamp(aim.y - 0.2, RING_DECK.y + 0.63, top);
      aim.z = THREE.MathUtils.clamp(aim.z, RING_DECK.z0 + 0.6, RING_DECK.z1 - 0.6);
      const { min, max } = frameBounds;
      return Math.max(
        10.6,
        (max.x - min.x + 6) / aspect,
        (max.z - min.z) * 0.74 + (max.y - min.y) * 0.77 + 5.8,
      );
    },
    step(intent, dt) {
      const previous = bout.phase;
      bout.advance(intent, dt);
      if (stage && previous !== 'result' && bout.winner === 'you') {
        bout.unlockedSlots = Math.max(bout.unlockedSlots, rewardWeaponSlots(stage.number));
      }
      Object.assign(player, bout.you.player);
    },
    update(dt, camera, w, h) {
      const f = bout.you, fighting = bout.phase === 'fight', locked = f.locked;
      const vehicle = fighting ? bout.vehicleInReach() : null;
      const canUse = vehicle && !f.chanting && !f.attack?.charging && (vehicle === bout.jetpack ? !locked && vehicle.canToggle(f.player, f.grounded) :
        !f.seated || Boolean(vehicle.exitPoint(bout.activeBots)));
      view.sync(bout, dt, vehicle === bout.chair && canUse);
      camera.updateMatrixWorld();
      setText(playerLabel, bout.you.bolts.length ? 'YS · 中箭 ×' + bout.you.bolts.length : 'YS');
      if (bout.you.out) playerLabel.hidden = true;
      else label(playerLabel, view.you.bones.head, camera, w, h, view.you.outfit.labelLift);
      bout.bots.forEach((bot, i) => {
        const node = labels[i];
        if (bot.out) { node.hidden = true; return; }
        label(node, view.bots[i].bones.head, camera, w, h);
        const winding = bot.attack?.kind === 'heavy' && bot.attack.age < STRIKES.heavy.time * STRIKES.heavy.from;
        node.classList.toggle('winding', winding);
        const name = opponent + (bout.botCount === 1 ? ' AI' : ' ' + (i + 1));
        setText(node, name + (bot.bolts.length ? ' · 中箭 ×' + bot.bolts.length : '') + (bot.chanting ? ' · 吟唱' : winding ? ' · 蓄力' : ''));
      });
      setText(team, opponent + ' ' + bout.activeBots.length + ' / ' + bout.botCount);
      const warning = edgeDistance(f.player.x, f.player.z) < 0.95;
      let text = '将' + opponent + '全部打下浮台';
      if (bout.phase === 'ready') text = '准备开擂 · ' + Math.ceil(bout.timer);
      else if (bout.phase === 'result') text = '本局结束';
      else if (f.heavyRecovery > 0) text = '重推落空 · 收招中';
      else if (warning) text = '当心脚下 · 浮台边缘';
      else if (f.stagger > 0.24) text = '失去平衡';
      setText(banner, text);
      banner.classList.toggle('edge', fighting && warning);
      updateBelt(f.inventory, !fighting || locked);
      const duration = f.attack?.chantSeconds;
      const charge = f.chanting ? Math.max(0, 1 - f.secondsForAttack(CHANT_SECONDS - f.attack.age) / duration) : null;
      const shovel = f.attack?.charging ? shovelCharge(f.attack.heldSeconds) : null;
      showAttackAction(attack, attackName, f.drinking ? '饮用中' : WEAPONS[f.weapon].action, { chant: charge, duration, shovel });
      attack.disabled = !fighting || (locked && !f.drinking && !f.chanting && shovel === null);
      heavy.disabled = !fighting || !f.canHeavy;
      const remaining = (Math.ceil(f.heavyCooldown * 10) / 10).toFixed(1);
      setText(heavyName, f.heavyRecovery > 0 ? '推空收招' :
        f.heavyCooldown > 0 ? '重推 ' + remaining + 's' : '重推');
      attack.classList.toggle('striking', !!f.attack);
      if (fighting && !locked) {
        const available = bout.nearestPickup(f), near = available ?? bout.nearestPickup(f, true);
        const tap = !near ? '' : near.kind === 'drink' ? '拿起功能饮料' : groundPickupLabel(near.kind, f.inventory.full, f.weapon);
        const drinkInHand = f.hasDrink && (f.drinking || f.weapon === 'fist');
        const heldName = drinkInHand ? '功能饮料' : f.weapon === 'fist' ? '' : WEAPONS[f.weapon].name;
        showPickup(tap, heldName, !!available);
      } else showPickup();
      vehicleHud(fighting ? bout.jetpack : null, vehicle, canUse);
      jump.disabled = f.seated || f.heavyRecovery > 0 || f.chanting || shovel !== null;
      dash.disabled = f.chanting || shovel !== null;
      energy.hidden = !fighting || (!f.hasDrink && f.boostLeft <= 0);
      if (!energy.hidden) {
        energy.classList.toggle('powered', f.boostLeft > 0 && !f.drinking);
        const label = f.drinking
          ? '正在饮用'
          : f.hasDrink && usesAttackHold(f.weapon)
            ? '收起' + WEAPONS[f.weapon].name + '后长按 J 饮用'
          : f.hasDrink
            ? f.boostLeft > 0
              ? '强化中 · 长按攻击再饮用'
              : '功能饮料 · 长按攻击 ' + SIP_SECONDS + ' 秒'
            : '移速、攻速、击退与抗击打提升';
        setText(energyLabel, label);
        setText(
          energyTime,
          f.drinking
            ? Math.min(SIP_SECONDS, f.sipTime).toFixed(1) + ' / ' + SIP_SECONDS + ' 秒'
            : f.boostLeft > 0
              ? Math.ceil(f.boostLeft) + ' 秒'
              : '',
        );
        energyMeter.hidden = !f.drinking && f.boostLeft <= 0;
        energyMeter.max = f.drinking ? SIP_SECONDS : BOOST_SECONDS;
        energyMeter.value = f.drinking ? f.sipTime : f.boostLeft;
        energyMeter.setAttribute('aria-label', f.drinking ? '饮用进度' : '强化剩余时间');
      }
      if (bout.phase === 'result' && bout.timer <= 0.12 && result.hidden) {
        if (stage) {
          const outcome = afterBattle(stage, bout.winner);
          setText(resultTitle, outcome.title);
          setText(again, outcome.action);
          const previous = f.inventory.slots.length;
          const unlock = bout.unlockedSlots > previous ? ' · 已解锁第 ' + bout.unlockedSlots + ' 个武器格' : '';
          setText(byId('bout-verdict'), '第 ' + stage.number + ' 关 · ' + stage.name + unlock);
        } else {
          setText(resultTitle, bout.winner === 'you' ? 'YS 守住了擂台' : bout.winner === 'bot' ? 'YS 掉下了浮台' : '与最后的陪练同时出界');
          setText(byId('bout-verdict'), bout.winner === 'you' ? '胜利' : bout.winner === 'bot' ? '落败' : '平局');
        }
        result.hidden = false;
        resetInput();
        again.focus({ preventScroll: true });
      }
    },
  };
}
