import * as THREE from 'three';
import { weaponModels } from './weapon-models.mjs';
import { makeBoltFlight, makeBoltPins } from './bolt-view.mjs';
import { makeFireballView } from './fireball-view.mjs';
import { makeBajijiaAnimator } from './bajijia.mjs';
import { ATTACKS, SLOT_COLORS, WEAPONS, WEAPON_KINDS, MAX_HP } from './match-rules.mjs';
import { START, GROUND, RESIDENT, floorAt, surfaceAt } from './world.mjs';
import { makePracticeTarget } from './scenery.mjs';

export function makeMatchView(scene, actor, createActor, resident, hud) {
  const avatars = new Map(), items = new Map();
  const local = { x: START.x, y: GROUND, z: START.z, hp: MAX_HP };
  const prototypes = weaponModels(), flights = makeBoltFlight(scene), drawFireballs = makeFireballView(scene);
  let flying = [], fireballs = [], flightTime = 0;
  const circle = new THREE.RingGeometry(0.37, 0.412, 32);
  const ringColors = SLOT_COLORS.map(color => new THREE.MeshBasicMaterial({ color, depthWrite: false }));
  const screen = new THREE.Vector3(), normal = new THREE.Vector3(), zAxis = new THREE.Vector3(0, 0, 1);
  const npcLabel = document.getElementById('resident-label');
  const npcFloor = floorAt(RESIDENT.x, RESIDENT.z);
  const target = makePracticeTarget(scene);
  const peers = [], groundItems = [];
  let own = 0;
  actor.root.visible = false;
  scene.add(resident.root);
  document.getElementById('ys-label').hidden = true;

  function createView(slot) {
    const doll = slot === own ? actor : createActor('YS ' + slot);
    const label = document.createElement('span'), text = document.createElement('span');
    const meter = document.createElement('span'), fill = document.createElement('i');
    label.className = 'character-label fighter-label';
    label.style.setProperty('--fighter-color', SLOT_COLORS[slot - 1]);
    text.textContent = slot === own ? '你 · YS ' + slot + 'P' : 'YS ' + slot + 'P';
    meter.className = 'fighter-meter';
    meter.append(fill); label.append(text, meter); hud.append(label);
    const ring = new THREE.Mesh(circle, ringColors[slot - 1]);
    const held = Object.fromEntries(WEAPON_KINDS.map(kind => [kind, prototypes[kind].clone()]));
    doll.grip.add(...Object.values(held));
    const pins = makeBoltPins(() => doll.body);
    scene.add(doll.root, ring);
    return { doll, ring, held, pins, text, label, fill, bendWeapon: makeBajijiaAnimator(), pos: new THREE.Vector3(), life: -1, latest: null };
  }
  function remove(view) {
    view.label.remove(); view.ring.removeFromParent(); view.doll.root.removeFromParent();
    for (const mesh of Object.values(view.held)) mesh.removeFromParent();
    view.pins([]);
  }
  function reset(slot) {
    for (const v of avatars.values()) remove(v);
    for (const v of items.values()) v.mesh.removeFromParent();
    flying = []; flights(flying);
    fireballs = []; drawFireballs(fireballs);
    avatars.clear(); items.clear(); peers.length = groundItems.length = 0;
    actor.root.visible = false;
    own = slot;
  }
  function apply(state) {
    const joined = new Set();
    flying = state.bolts ?? []; flightTime = 0; flights(flying);
    fireballs = state.fireballs ?? []; drawFireballs(fireballs);
    peers.length = 0;
    for (const p of state.players) {
      joined.add(p.slot);
      const v = avatars.get(p.slot) ?? createView(p.slot);
      avatars.set(p.slot, v);
      v.doll.outfit.wear(p.look);
      if (v.life !== p.life) {
        v.pos.set(p.x, p.y, p.z);
        v.doll.root.rotation.y = p.heading;
        v.life = p.life;
      }
      v.latest = p;
      v.doll.root.visible = p.hp > 0;
      v.fill.style.transform = 'scaleX(' + p.hp / MAX_HP + ')';
      for (const kind of WEAPON_KINDS) v.held[kind].visible = p.weapon === kind;
      const pins = p.bolts ?? [];
      v.pins(pins);
      const name = (p.slot === own ? '你 · ' : '') + 'YS ' + p.slot + 'P' + (pins.length ? ' · 中箭 ×' + pins.length : '');
      if (v.text.textContent !== name) v.text.textContent = name;
      if (p.slot !== own) peers.push({ ...p, color: SLOT_COLORS[p.slot - 1] });
    }
    for (const [id, v] of avatars) if (!joined.has(id)) { remove(v); avatars.delete(id); }
    const ids = new Set();
    groundItems.length = 0;
    for (const s of state.items) {
      ids.add(s.id);
      let v = items.get(s.id);
      if (!v) {
        const mesh = new THREE.Group(), model = prototypes[s.kind].clone();
        model.position.z = -WEAPONS[s.kind].center;
        mesh.add(model); mesh.rotation.y = s.id * 0.9;
        mesh.position.set(s.x, s.y, s.z); scene.add(mesh);
        v = { mesh }; items.set(s.id, v);
      }
      v.to = s;
      if (!s.air) groundItems.push({ kind: s.kind, state: 'ground', marker: { position: s } });
    }
    for (const [id, v] of items) if (!ids.has(id)) { v.mesh.removeFromParent(); items.delete(id); }
  }
  function animate(dt) {
    const blend = 1 - Math.exp(-27 * dt);
    flightTime = Math.min(0.055, flightTime + dt);
    if (flying.length) flights(flying, flightTime);
    if (fireballs.length) drawFireballs(fireballs, flightTime);
    for (const [id, v] of avatars) {
      const p = v.latest, pos = v.pos;
      const x = pos.x, z = pos.z;
      pos.x += (p.x - x) * blend; pos.y += (p.y - pos.y) * blend; pos.z += (p.z - z) * blend;
      const body = { ...p, x: pos.x, y: pos.y, z: pos.z };
      const pose = p.attack && (p.attack.charging ? p.attack :
        { ...p.attack, progress: Math.min(1, p.attack.progress + flightTime / ATTACKS[p.attack.kind].duration) });
      v.doll.tick(body, pos.y, p.heading, Math.hypot(pos.x - x, pos.z - z), dt, p.weapon, pose);
      v.bendWeapon(p.hp && p.weapon === 'bajijia' ? v.held.bajijia : null, dt);
      if (id === own) Object.assign(local, body);
      const surface = surfaceAt(pos.x, pos.z);
      v.ring.visible = !!p.hp && !!surface;
      if (v.ring.visible) {
        v.ring.position.set(pos.x, floorAt(pos.x, pos.z) + 0.017, pos.z);
        v.ring.quaternion.setFromUnitVectors(zAxis, normal.set(-surface.slopeX, 1, -surface.slopeZ).normalize());
        v.ring.scale.setScalar(p.shield ? 1.25 : 1);
      }
    }
    for (const { mesh, to } of items.values()) {
      mesh.position.lerp(screen.set(to.x, to.y, to.z), blend);
      if (to.air) mesh.rotateX(dt * 8);
      else mesh.rotation.set(0, to.id * 0.9, 0);
    }
    const dx = local.x - RESIDENT.x, dz = local.z - RESIDENT.z;
    resident.tick(RESIDENT, npcFloor, Math.hypot(dx, dz) < 2.8 ? Math.atan2(dx, dz) : 0.55, 0, dt, 'fist', null);
    target.tick(dt);
  }
  function label(element, doll, camera, w, h) {
    screen.copy(doll.root.position); screen.y += doll.height + 0.14 + doll.outfit.labelLift; screen.project(camera);
    element.hidden = !doll.root.visible || Math.abs(screen.x) > 1.03 || Math.abs(screen.y) > 1.03 || Math.abs(screen.z) > 1;
    if (!element.hidden) element.style.transform = 'translate(' + Math.round((screen.x + 1) * w / 2) + 'px,' +
      Math.round((1 - screen.y) * h / 2) + 'px) translate(-50%,-100%)';
  }
  function labels(camera, w, h) {
    camera.updateMatrixWorld();
    label(npcLabel, resident, camera, w, h);
    for (const v of avatars.values()) label(v.label, v.doll, camera, w, h);
  }
  return { local, peers, groundItems, apply, animate, labels, reset };
}
