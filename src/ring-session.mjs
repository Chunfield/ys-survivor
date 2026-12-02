import * as THREE from 'three';
import { RING_DECK, SPARRING_PADS } from './world.mjs';
import { RingBout, edgeDistance } from './ring-bout.mjs';
import { makeRingView } from './ring-view.mjs';
import { WEAPONS } from './weapons.mjs';
import { SIP_SECONDS, BOOST_SECONDS } from './energy.mjs';
import { HEAVY_COOLDOWN, HEAVY_MISS_RECOVERY, STRIKES } from './ring-physics.mjs';

const setText = (element, value) => {
  if (element.textContent !== value) element.textContent = value;
};

export function makeRingSession({ scene, actor, hud, calm, resetInput, botCount }) {
  const bout = new RingBout(Math.random, botCount),
    view = makeRingView(scene, actor, calm, bout.botCount);
  const byId = (id) => document.getElementById(id);
  const banner = byId('bout-status'),
    result = byId('bout-result'),
    resultTitle = byId('bout-outcome');
  const again = byId('bout-again'),
    heavy = byId('ring-heavy'), heavyName = heavy.querySelector('.label'), team = byId('bout-team');
  heavy.title = '站稳后使用。冷却 ' + HEAVY_COOLDOWN + ' 秒，推空后收招 ' + HEAVY_MISS_RECOVERY + ' 秒。';
  const attack = byId('attack'),
    attackName = attack.querySelector('.label'),
    pickup = byId('pickup');
  const playerLabel = byId('ys-label'),
    botLabel = byId('bot-label');
  const labels = bout.bots.map((_, i) => {
    const node = i === 0 ? botLabel : botLabel.cloneNode(true);
    if (i > 0) { node.removeAttribute('id'); hud.append(node); }
    node.style.setProperty('--sparring-color', SPARRING_PADS[i].color);
    return node;
  });
  const ride = byId('chair-action'),
    rideName = ride.querySelector('.label'),
    dash = byId('dash-action'),
    dashName = dash.querySelector('.label'),
    jump = byId('jump-action');
  const pickupName = pickup.querySelector('.label'),
    energy = byId('energy-readout'),
    energyLabel = byId('energy-label'),
    energyTime = byId('energy-time'),
    energyMeter = byId('energy-meter');
  const slots = [...hud.querySelectorAll('.slot')],
    stoneCount = byId('stone-count');
  const player = { ...bout.you.player },
    point = new THREE.Vector3(), frameBounds = new THREE.Box3();
  byId('resident-label').hidden = true;
  byId('bout-hud').hidden = heavy.hidden = botLabel.hidden = false;
  hud.querySelector('.movement').textContent = 'WASD 移动 · 空格跳台 · F 上下车';
  byId('map').setAttribute(
    'aria-label',
    '浮台擂台。浅色箭头是 YS，彩色圆点是仍在场的陪练，绿色菱形是功能饮料，青色车轮是轮椅。',
  );
  function label(node, head, camera, w, h) {
    point.copy(head.position);
    point.y += 0.41;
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
    resetInput();
    bout.reset();
    view.reset();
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
      const items = bout.rocks.filter((r) => r.landed).map((r) => ({ state: 'ground', marker: r.body }));
      for (const can of bout.drinks.cans)
        items.push({ kind: 'drink', state: 'ground', marker: { position: can } });
      if (!bout.chair.rider) items.push({ kind: 'chair', state: 'ground', marker: bout.chair.body });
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
      aim.x = THREE.MathUtils.clamp(aim.x, RING_DECK.x0 + 1.15, RING_DECK.x1 - 1.15);
      aim.y = THREE.MathUtils.clamp(aim.y - 0.2, RING_DECK.y + 0.63, RING_DECK.y + 2.65);
      aim.z = THREE.MathUtils.clamp(aim.z, RING_DECK.z0 + 0.6, RING_DECK.z1 - 0.6);
      const { min, max } = frameBounds;
      return Math.max(
        10.6,
        (max.x - min.x + 6) / aspect,
        (max.z - min.z) * 0.74 + (max.y - min.y) * 0.77 + 5.8,
      );
    },
    step(intent, dt) {
      bout.advance(intent, dt);
      Object.assign(player, bout.you.player);
    },
    update(dt, camera, w, h) {
      view.sync(bout, dt);
      camera.updateMatrixWorld();
      if (bout.you.out) playerLabel.hidden = true;
      else label(playerLabel, view.you.bones.head, camera, w, h);
      bout.bots.forEach((bot, i) => {
        const node = labels[i];
        if (bot.out) { node.hidden = true; return; }
        label(node, view.bots[i].bones.head, camera, w, h);
        const winding = bot.attack?.kind === 'heavy' && bot.attack.age < STRIKES.heavy.time * STRIKES.heavy.from;
        node.classList.toggle('winding', winding);
        const name = bout.botCount === 1 ? '陪练 AI' : '陪练 ' + (i + 1);
        setText(node, winding ? name + ' · 蓄力' : name);
      });
      setText(team, '陪练 ' + bout.activeBots.length + ' / ' + bout.botCount);
      const f = bout.you,
        fighting = bout.phase === 'fight',
        locked = f.locked;
      const warning = edgeDistance(f.player.x, f.player.z) < 0.95;
      let text = '将陪练全部打下浮台';
      if (bout.phase === 'ready') text = '准备开擂 · ' + Math.ceil(bout.timer);
      else if (bout.phase === 'result') text = '本局结束';
      else if (f.heavyRecovery > 0) text = '重推落空 · 收招中';
      else if (warning) text = '当心脚下 · 浮台边缘';
      else if (f.stagger > 0.24) text = '失去平衡';
      setText(banner, text);
      banner.classList.toggle('edge', fighting && warning);
      for (const slot of slots) {
        const kind = slot.dataset.command,
          empty = kind === 'stone' && !f.stones;
        slot.disabled = !fighting || locked || empty;
        slot.classList.toggle('empty', empty);
        slot.setAttribute('aria-pressed', String(kind === f.weapon));
      }
      setText(stoneCount, '×' + f.stones);
      setText(attackName, f.drinking ? '饮用中' : WEAPONS[f.weapon].action);
      attack.disabled = !fighting || (locked && !f.drinking);
      heavy.disabled = !fighting || !f.canHeavy;
      const remaining = (Math.ceil(f.heavyCooldown * 10) / 10).toFixed(1);
      setText(heavyName, f.heavyRecovery > 0 ? '推空收招' :
        f.heavyCooldown > 0 ? '重推 ' + remaining + 's' : '重推');
      attack.classList.toggle('striking', !!f.attack);
      const near = bout.nearestPickup(f);
      pickup.hidden = !fighting || locked || !near;
      if (near) setText(pickupName, near.kind === 'drink' ? '拿起功能饮料' : '捡回石头');
      ride.hidden = !fighting || (!f.seated && !bout.chair.canMount(f));
      ride.disabled = f.seated && !bout.chair.exitPoint(bout.activeBots);
      setText(rideName, f.seated ? '下车' : '坐上轮椅');
      jump.disabled = f.seated || f.heavyRecovery > 0;
      setText(dashName, f.seated ? '长按冲撞' : '短冲');
      dash.classList.toggle('mounted', f.seated);
      if (f.seated) dash.style.setProperty('--charge', Math.round(100 * bout.chair.charge) + '%');
      energy.hidden = !fighting || (!f.hasDrink && f.boostLeft <= 0);
      if (!energy.hidden) {
        energy.classList.toggle('powered', f.boostLeft > 0 && !f.drinking);
        const label = f.drinking
          ? '正在饮用'
          : f.hasDrink
            ? f.boostLeft > 0
              ? '强化中 · 长按攻击再饮用'
              : '功能饮料 · 长按攻击 ' + SIP_SECONDS + ' 秒'
            : '速度与击退强化';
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
        setText(
          resultTitle,
          bout.winner === 'you' ? 'YS 守住了擂台' : bout.winner === 'bot' ? 'YS 掉下了浮台' : '与最后的陪练同时出界',
        );
        setText(byId('bout-verdict'), bout.winner === 'you' ? '胜利' : bout.winner === 'bot' ? '落败' : '平局');
        result.hidden = false;
        resetInput();
        again.focus({ preventScroll: true });
      }
    },
  };
}
