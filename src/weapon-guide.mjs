import * as THREE from 'three';
import { CAMPAIGN } from './campaign.mjs';
import { WEAPONS, WEAPON_KINDS, BOLT_STACK_BONUS, BOLT_STACK_LIMIT } from './match-rules.mjs';
import { weaponModel } from './weapon-models.mjs';
import { makeBajijiaAnimator } from './bajijia.mjs';

function makePreview(canvas) {
  const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
  renderer.setClearColor(0, 0);
  const scene = new THREE.Scene(), mount = new THREE.Group();
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.05, 20);
  camera.position.set(3.4, 4.1, 2.8); camera.lookAt(0, 0, 0);
  const light = new THREE.DirectionalLight(0xffebcc, 2);
  light.position.set(-2, 5, 3);
  scene.add(mount, light, new THREE.HemisphereLight(0xfff4dc, 0x9ab4b4, 1.85));
  const bendWeapon = makeBajijiaAnimator();
  let active = false, current, model, frame = 0, lastTime = 0, pointer = null, lastX = 0, radius = 1;
  function redraw() {
    if (!active || frame) return;
    frame = requestAnimationFrame(time => {
      frame = 0;
      const w = canvas.clientWidth, h = canvas.clientHeight;
      if (!w || !h) return;
      const size = radius * 1.14, ratio = w / h;
      camera.top = Math.max(size, size / ratio); camera.bottom = -camera.top;
      camera.right = camera.top * ratio; camera.left = -camera.right;
      camera.updateProjectionMatrix(); renderer.setSize(w, h, false);
      const settling = current === 'bajijia' && bendWeapon(model, Math.min(0.04, (time - lastTime) / 1000));
      lastTime = time;
      renderer.render(scene, camera);
      if (settling) redraw();
    });
  }
  function turn(angle) { mount.rotation.y += angle; redraw(); }
  canvas.addEventListener('pointerdown', event => {
    if (event.button !== 0 || pointer !== null) return;
    pointer = event.pointerId; lastX = event.clientX; canvas.setPointerCapture(pointer);
  });
  canvas.addEventListener('pointermove', event => {
    if (event.pointerId !== pointer) return;
    turn((event.clientX - lastX) * 0.017); lastX = event.clientX;
  });
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'])
    canvas.addEventListener(type, event => { if (event.pointerId === pointer) pointer = null; });
  new ResizeObserver(redraw).observe(canvas);
  canvas.addEventListener('webglcontextrestored', redraw);
  return {
    show(kind) {
      active = true;
      if (current !== kind) {
        bendWeapon(null, 0);
        current = kind; mount.clear();
        model = weaponModel(kind);
        const bounds = new THREE.Box3().setFromObject(model, true);
        model.position.sub(bounds.getCenter(new THREE.Vector3()));
        radius = bounds.getBoundingSphere(new THREE.Sphere()).radius;
        mount.rotation.y = -0.38; mount.add(model);
      }
      redraw();
    },
    turn() { turn(Math.PI / 4); },
    close() {
      active = false; cancelAnimationFrame(frame); frame = 0;
      bendWeapon(null, 0);
      if (pointer !== null && canvas.hasPointerCapture(pointer)) canvas.releasePointerCapture(pointer);
      pointer = null;
    },
  };
}

export function setupWeaponGuide(createPreview = makePreview) {
  const get = id => document.getElementById(id);
  const dialog = get('weapon-guide'), open = get('choose-guide'), canvas = get('guide-model');
  const choices = get('guide-choices'), turn = get('guide-turn'), fallback = get('guide-illustration');
  const buttons = new Map();
  let selected = 'shovel', preview, attempted = false;
  function select(kind) {
    selected = kind;
    const weapon = WEAPONS[kind];
    for (const [id, button] of buttons) button.setAttribute('aria-pressed', String(id === kind));
    get('guide-name').textContent = weapon.name;
    get('guide-type').textContent = weapon.category;
    get('guide-description').textContent = weapon.description;
    get('guide-action').textContent = weapon.action;
    const first = CAMPAIGN.find(stage => stage.weapons.some(item => item.kind === kind));
    get('guide-location').textContent = '练习场可试用 · 战役第 ' + first.number + ' 关起出现';
    const effect = get('guide-effect');
    effect.hidden = kind !== 'crossbow';
    if (!effect.hidden) effect.textContent = '每支留在目标身上的箭，使下一箭的击退增加 ' +
      Math.round(BOLT_STACK_BONUS * 100) + '%。最多保留 ' + BOLT_STACK_LIMIT + ' 支，出局后清空。';
    fallback.className = 'icon icon-' + kind;
    canvas.setAttribute('aria-label', weapon.name + '模型，可拖动旋转');
    canvas.hidden = !preview; fallback.hidden = !!preview; turn.hidden = !preview;
    preview?.show(kind);
  }
  for (const kind of WEAPON_KINDS) {
    const button = document.createElement('button'), icon = document.createElement('span');
    button.type = 'button'; button.textContent = WEAPONS[kind].name;
    icon.className = 'icon icon-' + kind; icon.setAttribute('aria-hidden', 'true'); button.prepend(icon);
    button.addEventListener('click', () => select(kind));
    buttons.set(kind, button); choices.append(button);
  }
  open.addEventListener('click', () => {
    dialog.showModal();
    if (!attempted) {
      attempted = true;
      try { preview = createPreview(canvas); } catch { /* The illustrated entries also work without WebGL. */ }
    }
    select(selected); buttons.get(selected).focus({ preventScroll: true });
  });
  turn.addEventListener('click', () => preview?.turn());
  get('guide-back').addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => { preview?.close(); open.focus({ preventScroll: true }); });
}
