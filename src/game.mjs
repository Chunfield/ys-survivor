import * as THREE from 'three';
import { START, GROUND, boundsOf, RESIDENT, RING_X } from './world.mjs';
import { JET_FUEL_SECONDS } from './jetpack.mjs';
import { SIP_SECONDS, BOOST_SECONDS } from './energy.mjs';
import { makeFootShadow } from './terrain.mjs';
import { addEnvironment } from './scenery.mjs';
import { loadActorFactory, makeActor } from './actor.mjs';
import { makePracticeSession } from './practice-session.mjs';
import { CAMPAIGN, campaignStage } from './campaign.mjs';
import { makeInput } from './input.mjs';
import { makeFrameLoop } from './frame-loop.mjs';
import { makeMinimap } from './minimap.mjs';
import { makeOnlineSession } from './match-client.mjs';
import { makeRingSession } from './ring-session.mjs';
import { setupInvite } from './match-invite.mjs';
import { gameRoute, menuURL, soloURL, campaignURL, duelURL, setupMenu, setupPlayMenu } from './menu.mjs';
import { readLook } from './appearance.mjs';
import { setupWeaponGuide } from './weapon-guide.mjs';
import { setupWardrobe } from './wardrobe.mjs';
import { makeOutfitPreview } from './outfit-preview.mjs';

const canvas = document.querySelector('#game'), status = document.querySelector('#status');

function decodeModel(element) {
  return Uint8Array.from(atob(element.textContent.trim()), c => c.charCodeAt(0)).buffer;
}

async function start(room, ring, stage, duelRole) {
  const hud = document.querySelector('#hud');
  let session;
  const paused = () => menu.paused || session?.paused;
  const loop = makeFrameLoop(() => document.hidden || paused(), advanceFrame);
  const menu = setupPlayMenu(!room, () => {
    if (room) input.reset();
    else {
      loop.resetTime();
      input.pause();
    }
  });
  const input = makeInput(hud.querySelector('#stick'), hud.querySelectorAll('[data-command]'),
    () => menu.open || invitation?.open || !session || session.blocked, ring, !room);
  const invitation = room ? setupInvite(room, input.reset, duelRole) : null;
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
  const { surfaces, water } = addEnvironment(scene, playerCenter, ring, !ring && !room);
  const bounds = boundsOf(surfaces);
  const updateShadow = ring ? null : makeFootShadow(scene,surfaces);
  if (ring) {
    sun.position.x += RING_X;
    sun.target.position.x = RING_X;
  }
  const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const source = document.querySelector('#doll-bytes'), npcSource = document.getElementById('supply-actor-data');
  const [createActor, resident] = await Promise.all([loadActorFactory(decodeModel(source)), room ? makeActor(decodeModel(npcSource), RESIDENT.name) : null]);
  const actor = createActor('YS');
  source.remove();
  npcSource.remove();
  if (!ring) scene.add(actor.root);
  const createSession = room ? makeOnlineSession : ring ? makeRingSession : makePracticeSession;
  session = createSession({ scene, actor, createActor, resident, hud, room, duelRole, calm, stage, look: readLook(),
    resetInput: input.reset, resetTime: loop.resetTime, onStageChange(nextStage) {
      describeBout(nextStage);
      const url = campaignURL(location.href, nextStage.number);
      try { history.replaceState(null, '', url.href); }
      catch { location.replace(url.href); }
    } });
  const { player } = session;
  const minimap = makeMinimap(hud.querySelector('#map'), surfaces, ring, Boolean(room));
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
    if (paused()) renderer.render(scene, camera);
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
      const flying = session.jetpack?.equipped && !player.grounded;
      aim.x += ((flying ? player.x : THREE.MathUtils.clamp(player.x, midX - pan, midX + pan)) - aim.x) * smooth;
      aim.z += (player.z * (flying ? 1 : 0.55) - aim.z) * smooth;
      aim.y += (GROUND + 0.57 + (flying ? 0.75 : 0.38) * Math.max(0, player.y - GROUND) - aim.y) * smooth;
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
    if (paused()) renderer.render(scene, camera);
    renderer.setAnimationLoop(loop.frame);
  });
  renderer.setAnimationLoop(loop.frame);
}
function setModeName(name) {
  document.title = 'YS BRAWL · ' + name;
  document.getElementById('play-mode').textContent = name;
  canvas.setAttribute('aria-label', name);
}

const flightHelp = '靠近喷气背包按 F 穿戴，轻点空格跳跃，长按空格配合方向键飞行。满油可累计喷射 ' + JET_FUEL_SECONDS + ' 秒，落地可按 F 卸下，剩余燃料随背包保留。';
const chairHelp = '靠近轮椅按 F 上下车，坐下后长按 Shift 加速冲撞。';

function describeBout(stage) {
  setModeName('战役 · 第 ' + stage.number + ' / ' + CAMPAIGN.length + ' 关 · ' + stage.name);
  const vehicleHelp = stage.vehicles.map(v => v.kind === 'jetpack' ? flightHelp : chairHelp).join('');
  document.getElementById('instructions').textContent = '将所有对手打下浮台获胜。WASD 或方向键移动，空格跳台。J 攻击，K 重推。点按 E 拾取地面物品，满栏时替换手持武器。长按 E 0.4 秒将手中物品放在脚边。1、2、3 选择已解锁的栏位，再按一次收起。重击和猛烈碰撞更容易击落武器。通关第 2、4 关各解锁一格。' +
    `拿到功能饮料后长按 J ${SIP_SECONDS} 秒饮用。接下来 ${BOOST_SECONDS} 秒内，移动和出招更快，攻击击退更强，受击时硬直更短，也更难被击飞或打掉武器。` +
    vehicleHelp + '按 Esc 暂停或继续。';
}

const route = gameRoute(location.href, globalThis.history?.state);
if (route.duelRole === 'host' && location.hash === '#host') {
  // Keep the host role across a reload. Copying the address always gives friends a guest link.
  history.replaceState({ ...history.state, duelHost: route.room }, '', duelURL(location.href, route.room));
}
if (route.mode === 'menu') {
  setupMenu(location.href);
  setupWeaponGuide();
  setupWardrobe(canvas => makeOutfitPreview(canvas, () => makeActor(decodeModel(document.getElementById('doll-bytes')))));
} else {
  const stage = route.area === 'campaign' ? campaignStage(route.level) : null;
  const ring = Boolean(stage);
  document.getElementById('title-menu').hidden = true;
  document.getElementById('play-header').hidden = false;
  if (route.mode === 'solo') {
    const area = document.getElementById('solo-area-link');
    area.hidden = false;
    area.href = (ring ? soloURL(location.href, 0, 'dock') : campaignURL(location.href)).href;
    area.textContent = ring ? '去练习' : '进入战役';
    if (ring) {
      describeBout(stage);
      const exit = document.getElementById('bout-practice');
      exit.href = menuURL(location.href).href;
      exit.textContent = '返回主菜单';
    } else {
      setModeName('练习模式');
      document.getElementById('instructions').textContent = '靠近并面向练习假人，点按 E 添加、调整或关闭 AI 陪练。WASD 或方向键移动，空格跳跃，Shift 短冲，J 轻攻击。点按 E 拾取地上武器，满栏时替换手持武器。长按 E 0.4 秒将武器放在脚边。数字键选择栏位，再按一次收起。' + chairHelp + flightHelp + '按 Esc 暂停。';
    }
  } else {
    setModeName(route.duelRole ? '双人联机' : '联机对战');
    document.getElementById('instructions').textContent += '按 Esc 打开对局菜单。';
  }
  for (const link of document.querySelectorAll('[data-menu-link]')) link.href = menuURL(location.href).href;
  canvas.hidden = false;
  status.hidden = false;
  start(route.room, ring, stage, route.duelRole).catch(error => {
    console.error(error);
    status.textContent = '场景未能加载。请使用支持 WebGL 2 的浏览器，并启用硬件加速后重新打开。';
    status.hidden = false;
  });
}
