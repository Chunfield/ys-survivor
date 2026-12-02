import * as THREE from 'three';
import { START, GROUND, boundsOf, RESIDENT, SURFACES, RING_SURFACES, BOUT_SURFACES, RING_X, PRACTICE_SURFACES } from './world.mjs';
import { addTerrain, makeFootShadow } from './terrain.mjs';
import { addScenery } from './scenery.mjs';
import { loadActorFactory, makeActor } from './actor.mjs';
import { makeCombat } from './combat.mjs';
import { WEAPONS } from './weapons.mjs';
import { makeInput } from './input.mjs';
import { makeFrameLoop } from './frame-loop.mjs';
import { makeMinimap } from './minimap.mjs';
import { makeResident } from './resident.mjs';
import { makeOnlineSession } from './match-client.mjs';
import { makeRingSession } from './ring-session.mjs';
import { setupInvite } from './match-invite.mjs';
import { gameRoute, menuURL, soloURL, setupMenu, setupPlayMenu } from './menu.mjs';

const canvas = document.querySelector('#game'), status = document.querySelector('#status');

function makeHud(hud, combat, interaction) {
  const { weapons } = combat;
  const slots = Array.from(hud.querySelectorAll('.slot'));
  const attack = hud.querySelector('#attack'), pickup = hud.querySelector('#pickup');
  const attackLabel = attack.querySelector('.label'), pickupLabel = pickup.querySelector('.label');
  const count = hud.querySelector('#stone-count');
  let lastNear, lastEquipped, lastStones, lastBranch, lastBusy;
  return () => {
    const busy = combat.busy, near = interaction.nearest();
    const nearKey = near ? near.id + '/' + near.label : '';
    if (nearKey !== lastNear) {
      pickup.hidden = !near;
      if (near) pickupLabel.textContent = near.label;
      weapons.highlight(near?.weapon);
      lastNear = nearKey;
    }
    const equipped = weapons.equipped, stones = weapons.count('stone'), branch = weapons.count('branch');
    if (equipped === lastEquipped && stones === lastStones && branch === lastBranch && busy === lastBusy) return;
    attack.classList.toggle('striking', busy);
    attackLabel.textContent = WEAPONS[equipped].action;
    count.textContent = '×' + stones;
    for (const slot of slots) {
      const kind = slot.dataset.command;
      const available = kind === 'fist' || weapons.count(kind) > 0;
      slot.disabled = busy || !available;
      slot.classList.toggle('empty', !available);
      slot.setAttribute('aria-pressed', String(kind === equipped));
      const quantity = kind === 'stone' ? '，' + stones + ' 枚' : '';
      slot.setAttribute('aria-label', WEAPONS[kind].name + quantity + (available ? '' : '，未持有'));
    }
    lastEquipped = equipped;
    lastStones = stones;
    lastBranch = branch;
    lastBusy = busy;
  };
}

function makePracticeSession({ scene, actor, resident, hud, resetInput }) {
  const combat = makeCombat(scene, actor);
  const interaction = makeResident(scene, actor, resident, combat, resetInput);
  const drawHud = makeHud(hud, combat, interaction);
  return {
    player: combat.player, items: combat.weapons.items,
    get blocked() { return interaction.blocked; },
    step(intent, dt) {
      for (const command of intent.commands) {
        if (interaction.blocked) break;
        if (command === 'pickup') interaction.interact();
        else combat.act(command, intent);
      }
      if (interaction.blocked) return;
      const steps = Math.max(1, Math.ceil(dt * 60));
      for (let i = 0; i < steps; i++) combat.step(intent, dt / steps);
    },
    update(dt, camera, w, h) { interaction.update(interaction.blocked ? 0 : dt, camera, w, h); drawHud(); },
  };
}

async function start(room, ring, botCount) {
  const hud = document.querySelector('#hud');
  let session;
  const loop = makeFrameLoop(() => document.hidden || menu.paused, advanceFrame);
  const menu = setupPlayMenu(!room, () => {
    if (room) input.reset();
    else {
      loop.resetTime();
      input.pause();
    }
  });
  const input = makeInput(hud.querySelector('#stick'), hud.querySelectorAll('[data-command]'),
    () => menu.open || invitation?.open || !session || session.blocked, ring);
  const invitation = room ? setupInvite(room, input.reset) : null;
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.65));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#9dbcc2');
  scene.fog = new THREE.Fog('#afc6c6', 24, 55);
  scene.add(new THREE.HemisphereLight(0xfff5df, 0xb6b39a, 1.34));
  const sun = new THREE.DirectionalLight(0xffebc9, 1.68);
  sun.position.set(-12, 21, 10);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -17, right: 17, top: 15, bottom: -15, near: 0.5, far: 63 });
  sun.shadow.camera.updateProjectionMatrix();
  sun.shadow.normalBias = 0.018;
  sun.shadow.bias = -0.00016;
  scene.add(sun, sun.target);
  const playerCenter = new THREE.Vector3();
  const surfaces = room ? SURFACES : ring ? RING_SURFACES : PRACTICE_SURFACES;
  const bounds = boundsOf(surfaces);
  const water = addTerrain(scene,surfaces);
  const updateShadow = ring ? null : makeFootShadow(scene,surfaces);
  if (ring) {
    sun.position.x += RING_X;
    sun.target.position.x = RING_X;
  }
  const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  addScenery(scene, playerCenter, !room);
  const source = document.querySelector('#doll-bytes'), npcSource = document.getElementById('supply-actor-data');
  function decode(element) {
    return Uint8Array.from(atob(element.textContent.trim()), c => c.charCodeAt(0)).buffer;
  }
  const [createActor, resident] = await Promise.all([loadActorFactory(decode(source)), ring ? null : makeActor(decode(npcSource), RESIDENT.name)]);
  const actor = createActor('YS');
  source.remove();
  npcSource.remove();
  if (!ring) scene.add(actor.root);
  const createSession = room ? makeOnlineSession : ring ? makeRingSession : makePracticeSession;
  session = createSession({ scene, actor, createActor, resident, hud, room, calm, botCount, resetInput: input.reset });
  const { player } = session;
  const minimap = makeMinimap(hud.querySelector('#map'), ring ? BOUT_SURFACES : surfaces, ring);
  const aim = new THREE.Vector3(START.x, GROUND + 0.47, START.z * 0.17);
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 95);
  const cameraTarget = new THREE.Vector3();
  let aspect = 1, span = 10.4;
  function placeCamera() {
    camera.position.set(aim.x + (session.cameraShakeX ?? 0), aim.y + 13.2, aim.z + 15.5 + (session.cameraShakeZ ?? 0));
    camera.lookAt(aim);
  }
  function frameSize(size) {
    span = size;
    camera.left = -size * aspect * 0.5;
    camera.right = -camera.left;
    camera.top = size * 0.5;
    camera.bottom = -camera.top;
    camera.updateProjectionMatrix();
  }
  function resize() {
    const w = Math.max(1, canvas.clientWidth), h = Math.max(1, canvas.clientHeight);
    aspect = w / h;
    frameSize(ring ? session.frameCamera(aim,aspect) : Math.max(10.4,7.5/aspect));
    placeCamera();
    renderer.setSize(w, h, false);
    if (menu.paused) renderer.render(scene, camera);
  }
  resize();
  new ResizeObserver(resize).observe(canvas);
  session.step({ x: 0, z: 0, commands: [] }, 0);
  session.update(0, camera, canvas.clientWidth, canvas.clientHeight);
  playerCenter.set(player.x, player.y + actor.height * 0.54, player.z);
  updateShadow?.(player);
  minimap(player, session.heading ?? actor.root.rotation.y, session.items, session.peers);
  renderer.render(scene, camera);
  hud.hidden = false;
  status.hidden = true;
  let mapAge = 0;
  function advanceFrame(dt) {
    const intent = input.read();
    session.step(intent, dt);
    const smooth = 1 - Math.exp(-9 * dt);
    if (ring) {
      const nextSpan = session.frameCamera(cameraTarget,aspect);
      aim.lerp(cameraTarget,smooth);
      if (Math.abs(nextSpan-span)>0.005) frameSize(span+(nextSpan-span)*smooth);
    } else {
      const midX = (bounds.left + bounds.right) / 2;
      const pan = Math.max(0, (bounds.right - bounds.left) / 2 + 1.15 - camera.right);
      aim.x += (THREE.MathUtils.clamp(player.x, midX - pan, midX + pan) - aim.x) * smooth;
      aim.z += (player.z * 0.55 - aim.z) * smooth;
      aim.y += (GROUND + 0.57 + 0.38 * Math.max(0, player.y - GROUND) - aim.y) * smooth;
    }
    if (!calm) water.offset.x = (water.offset.x + 0.012 * dt) % 1;
    placeCamera();
    session.update(dt, camera, canvas.clientWidth, canvas.clientHeight);
    playerCenter.set(player.x, player.y + actor.height * 0.54, player.z);
    updateShadow?.(player);
    mapAge += dt;
    if (mapAge >= 0.075) {
      minimap(player, session.heading ?? actor.root.rotation.y, session.items, session.peers);
      mapAge = 0;
    }
    renderer.render(scene, camera);
  }
  document.addEventListener('visibilitychange', loop.resetTime);
  canvas.addEventListener('webglcontextlost', (e) => {
    e.preventDefault();
    renderer.setAnimationLoop(null);
    input.reset();
    status.textContent = '图形显示已暂停，正在恢复…';
    status.hidden = false;
  });
  canvas.addEventListener('webglcontextrestored', () => {
    loop.resetTime();
    status.hidden = true;
    if (menu.paused) renderer.render(scene, camera);
    renderer.setAnimationLoop(loop.frame);
  });
  renderer.setAnimationLoop(loop.frame);
}
const route = gameRoute(location.href);
if (route.mode === 'menu') {
  setupMenu(location.href);
} else {
  const practice = route.mode === 'solo' && new URL(location.href).searchParams.get('area') === 'dock';
  const botCount = new URL(location.href).searchParams.get('bots');
  const ring = route.mode === 'solo' && !practice;
  const modeName = ring ? '单人 · 浮台擂台' : practice ? '单人 · 码头练习' : '联机对战';
  document.title = 'YS Survivor · ' + modeName;
  document.getElementById('title-menu').hidden = true;
  document.getElementById('play-header').hidden = false;
  document.getElementById('play-mode').textContent = modeName;
  if (route.mode === 'solo') {
    const area = document.getElementById('solo-area-link');
    const destination = soloURL(location.href, botCount);
    if (ring) destination.searchParams.set('area', 'dock');
    area.hidden = false; area.href = destination.href;
    area.textContent = ring ? '码头练习' : '进入擂台';
    if (ring) {
      canvas.setAttribute('aria-label','松湾码头浮台擂台');
      document.getElementById('instructions').textContent = '将全部陪练打下浮台获胜。WASD 或方向键移动，朝跳台按空格起跳。J 攻击，站稳时按 K 重推，推空后需要收招。1、2、3 切换武器。E 拾取，拿到功能饮料后长按 J 五秒获得强化。靠近轮椅按 F 上下车，坐下后长按 Shift 加速冲撞。';
    }
  }
  document.getElementById('instructions').textContent += route.mode === 'solo'
    ? '按 Esc 打开菜单并暂停，再按一次继续。' : '按 Esc 打开对局菜单。';
  for (const link of document.querySelectorAll('[data-menu-link]')) link.href = menuURL(location.href).href;
  canvas.hidden = false;
  status.hidden = false;
  start(route.room,ring,botCount).catch(error => {
    console.error(error);
    status.textContent = '场景未能加载。请使用支持 WebGL 2 的浏览器，并启用硬件加速后重新打开。';
    status.hidden = false;
  });
}
