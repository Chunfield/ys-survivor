import * as THREE from 'three';
import { WeaponInventory } from './inventory.mjs';
import { GROUND, WATER, TARGET, DOCK_SURFACES, blockedAt, dropAtFeet, floorAt, surfaceAt, topAt, safeDrop, touchesTarget } from './world.mjs';
import { WEAPONS } from './match-rules.mjs';
import { weaponModel } from './weapon-models.mjs';
export { WEAPONS } from './match-rules.mjs';
export { branchModel, stoneModel, BRANCH_TIP } from './weapon-models.mjs';
const PICKUP_DISTANCE = 1.38, STONE_RADIUS = 0.15;
const UP = new THREE.Vector3(0, 1, 0);

export function makeWeapons(scene, grip, surfaces = DOCK_SURFACES, capacity = 1) {
  const items = [], previous = new THREE.Vector3();
  const normalRing = new THREE.MeshBasicMaterial({ color: 0xbf9558, transparent: true, opacity: 0.75, depthWrite: false });
  const nearRing = new THREE.MeshBasicMaterial({ color: 0xffe3a2, depthWrite: false });
  const inventory = new WeaponInventory(capacity);
  let inHand = null;
  function land(item, x, z) {
    item.state = 'ground';
    if (item.kind === 'bajijia') item.mesh.morphTargetInfluences.fill(0);
    if (item.kind === 'crossbow') item.mesh.getObjectByName('Loaded bolt').visible = true;
    const point = safeDrop({ x, z }, undefined, surfaces);
    x = point.x;
    z = point.z;
    const s = surfaceAt(x, z, surfaces), floor = topAt(s, x, z);
    const normal = new THREE.Vector3(-s.slopeX, 1, -s.slopeZ).normalize();
    item.mesh.rotation.set(0, item.yaw, 0);
    item.mesh.quaternion.premultiply(new THREE.Quaternion().setFromUnitVectors(UP, normal));
    const offset = WEAPONS[item.kind].center;
    const gripX = x - Math.sin(item.yaw) * offset, gripZ = z - Math.cos(item.yaw) * offset;
    item.mesh.position.set(gripX, topAt(s, gripX, gripZ) + WEAPONS[item.kind].ground, gripZ);
    item.marker.position.set(x, floor + 0.012, z);
    item.marker.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), normal);
    item.marker.material = normalRing;
    item.marker.visible = true;
    scene.add(item.mesh);
  }
  for (const [id, kind, x, z, yaw] of [
    ['branch-1', 'branch', -1.12, 1.54, 1.02], ['stone-1', 'stone', 1.53, 1.30, 0.32],
    ['shovel-1', 'shovel', -2.05, -0.40, -0.56], ['crossbow-1', 'crossbow', 2.70, 0.20, 0.84],
    ['spellbook-1', 'spellbook', 0.10, 3.15, -0.25],
    ['bajijia-1', 'bajijia', -2.45, 2.70, 0.63],
    ['stone-2', 'stone', 7.0, -0.62, 1.72], ['stone-3', 'stone', -5.0, -2.70, -0.8],
  ]) {
    const radius = kind === 'stone' ? 0.35 : 0.74;
    const marker = new THREE.Mesh(new THREE.RingGeometry(radius - 0.031, radius, 48), normalRing);
    marker.rotation.x = -Math.PI / 2;
    scene.add(marker);
    const item = { id, kind, yaw, marker, home: { x, z }, mesh: weaponModel(kind),
      velocity: new THREE.Vector3(), hit: false, state: 'ground' };
    items.push(item);
    land(item, x, z);
  }
  function showEquipped() {
    if (inHand) inHand.mesh.removeFromParent();
    inHand = items.find(item => item.state === 'held' && item.slot === inventory.selected) ?? null;
    if (inHand) {
      grip.add(inHand.mesh);
      inHand.mesh.position.set(0, 0, 0);
      inHand.mesh.rotation.set(0, 0, 0);
    }
  }
  function select(command) {
    inventory.select(command);
    showEquipped();
  }
  function nearest(player) {
    let result = null, best = PICKUP_DISTANCE;
    for (const item of items) {
      if (item.state !== 'ground') continue;
      const position = item.marker.position;
      const dy = (player.y ?? GROUND) - position.y;
      if (Math.abs(dy) > 0.85) continue;
      const distance = Math.hypot(player.x - position.x, dy, player.z - position.z);
      if (distance < best) {
        best = distance;
        result = item;
      }
    }
    return result;
  }
  function collect(item) {
    if (!item) return false;
    const previous = inventory.collectGround(item.kind);
    if (previous === undefined) return false;
    if (previous) {
      const old = inHand;
      inHand = null;
      old.slot = -1;
      old.velocity.set(0, 0, 0);
      land(old, item.marker.position.x, item.marker.position.z);
    }
    item.slot = inventory.selected;
    item.state = 'held';
    item.marker.visible = false;
    item.mesh.removeFromParent();
    showEquipped();
    return true;
  }
  function pickUp(player) { return collect(nearest(player)); }
  function putDown(player, heading) {
    if (!inHand) return;
    const ground = items.filter(item => item.state === 'ground').map(item => item.marker.position);
    const item = inHand, spot = dropAtFeet(player, heading, surfaces, ground);
    inventory.release();
    inHand = null;
    item.slot = -1; item.yaw = heading;
    item.velocity.set(0, 0, 0);
    land(item, spot.x, spot.z);
  }
  function launchHeld(heading, speed, lift, damaging) {
    if (!inHand) return false;
    const item = inHand;
    inventory.release(!damaging);
    scene.attach(item.mesh);
    item.state = 'air'; item.slot = -1;
    item.hit = !damaging;
    item.velocity.set(speed * Math.sin(heading), lift, speed * Math.cos(heading));
    inHand = null;
    return true;
  }
  function throwStone(heading) {
    return inHand?.kind === 'stone' && launchHeld(heading, 6.8, 2.85, true);
  }
  function advanceThrows(dt, onHit, hitPartner) {
    for (const item of items) {
      if (item.state !== 'air') continue;
      const p = item.mesh.position, v = item.velocity;
      previous.copy(p);
      const x = p.x + v.x * dt, z = p.z + v.z * dt;
      if (blockedAt(x, p.z, p.y, STONE_RADIUS, 0, surfaces)) v.x *= -0.38;
      else p.x = x;
      if (blockedAt(p.x, z, p.y, STONE_RADIUS, 0, surfaces)) v.z *= -0.38;
      else p.z = z;
      p.y += v.y * dt - 0.5 * 13 * dt * dt;
      v.y -= 13 * dt;
      item.mesh.rotateX(8.1 * dt);
      item.mesh.rotateZ(3.3 * dt);
      if (!item.hit && hitPartner?.(previous, p, STONE_RADIUS, v.x, v.z, item.kind)) {
        item.hit = true;
        v.set(-v.x * 0.18, 0.8, -v.z * 0.18);
      } else if (!item.hit && touchesTarget(previous, p, STONE_RADIUS)) {
        item.hit = true;
        onHit(v.x, v.z);
        const nx = previous.x - TARGET.x, nz = previous.z - TARGET.z;
        const distance = Math.hypot(nx, nz);
        const outwardX = distance > 0.001 ? nx / distance : -v.x / 6.8;
        const outwardZ = distance > 0.001 ? nz / distance : -v.z / 6.8;
        p.x = TARGET.x + outwardX * (TARGET.radius + STONE_RADIUS);
        p.z = TARGET.z + outwardZ * (TARGET.radius + STONE_RADIUS);
        v.set(outwardX * 1.35, 0.8, outwardZ * 1.35);
      }
      if (p.y < WATER) land(item, item.home.x, item.home.z);
      else if (v.y <= 0 && p.y <= floorAt(p.x, p.z, surfaces) + STONE_RADIUS) land(item, p.x, p.z);
    }
  }
  return {
    inventory, items, select, nearest, pickUp, putDown, launchHeld, throwStone, showEquipped, advanceThrows,
    get equipped() { return inventory.weapon; },
    get heldModel() { return inHand?.mesh; },
    highlight(closest) {
      for (const item of items) item.marker.material = item === closest ? nearRing : normalRing;
    },
  };
}
