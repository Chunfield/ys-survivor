import * as THREE from 'three';
import { GROUND, WATER, TARGET, RESIDENT, DOCK_SURFACES, blockedAt, floorAt, surfaceAt, topAt, safeDrop, touchesTarget } from './world.mjs';
export const WEAPONS = {
  fist: { name: '徒手', action: '轻拳' },
  branch: { name: '树枝', action: '挥击' },
  stone: { name: '石头', action: '投掷' },
};
export const BRANCH_TIP = new THREE.Vector3(0.07, 0.12, 1.09);
const PICKUP_DISTANCE = 1.38;
const STONE_RADIUS = 0.15;
const UP = new THREE.Vector3(0, 1, 0);

export function branchModel() {
  const branch = new THREE.Group();
  const bark = new THREE.MeshLambertMaterial({ color: 0x865936, flatShading: true });
  const lightBark = new THREE.MeshLambertMaterial({ color: 0xa07445, flatShading: true });
  const sapwood = new THREE.MeshLambertMaterial({ color: 0xe6c38c });
  function twig(a, b, r0, r1, material) {
    const start = new THREE.Vector3(...a), end = new THREE.Vector3(...b);
    const delta = end.clone().sub(start);
    const mesh = new THREE.Mesh(new THREE.CylinderGeometry(r1, r0, delta.length(), 7), material);
    mesh.position.copy(start).lerp(end, 0.5);
    mesh.quaternion.setFromUnitVectors(UP, delta.normalize());
    mesh.castShadow = true;
    branch.add(mesh);
  }
  const heel = [-0.015, 0.006, -0.18], knot = [0.015, 0.018, 0.36], fork = [-0.06, 0.066, 0.72];
  twig(heel, knot, 0.064, 0.074, bark);
  twig(knot, fork, 0.074, 0.058, bark);
  twig(fork, BRANCH_TIP.toArray(), 0.056, 0.033, lightBark);
  twig([-0.046, 0.06, 0.68], [-0.24, 0.16, 0.90], 0.043, 0.021, bark);
  twig([-0.24, 0.16, 0.90], [-0.255, 0.168, 0.918], 0.022, 0.018, sapwood);
  twig(knot, [0.14, 0.045, 0.48], 0.038, 0.021, lightBark);
  twig([0.061, 0.116, 1.067], BRANCH_TIP.toArray(), 0.034, 0.033, sapwood);
  return branch;
}

export function stoneModel() {
  const geometry = new THREE.DodecahedronGeometry(1, 0);
  const normals = geometry.getAttribute('normal'), colors = [], tint = new THREE.Color();
  for (let i = 0; i < normals.count; i++) {
    const face = Math.floor(i / 9);
    tint.set([0x778b8e, 0x8b9b9b, 0x748489, 0x9cacaa, 0x819091][face % 5]);
    colors.push(tint.r, tint.g, tint.b);
  }
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  const mesh = new THREE.Mesh(geometry, new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true }));
  mesh.scale.set(0.205, STONE_RADIUS, 0.178);
  mesh.castShadow = true;
  return mesh;
}

export function makeWeapons(scene, grip, surfaces = DOCK_SURFACES) {
  const items = [], previous = new THREE.Vector3();
  const stone = stoneModel();
  const normalRing = new THREE.MeshBasicMaterial({ color: 0xbf9558, transparent: true, opacity: 0.75, depthWrite: false });
  const nearRing = new THREE.MeshBasicMaterial({ color: 0xffe3a2, depthWrite: false });
  let equipped = 'fist', inHand = null;
  function land(item, x, z) {
    item.state = 'ground';
    const point = safeDrop({ x, z }, undefined, surfaces);
    x = point.x;
    z = point.z;
    const s = surfaceAt(x, z, surfaces), floor = topAt(s, x, z);
    const normal = new THREE.Vector3(-s.slopeX, 1, -s.slopeZ).normalize();
    item.mesh.rotation.set(0, item.yaw, 0);
    item.mesh.quaternion.premultiply(new THREE.Quaternion().setFromUnitVectors(UP, normal));
    const isBranch = item.kind === 'branch';
    const offset = isBranch ? 0.42 : 0;
    const gripX = x - Math.sin(item.yaw) * offset, gripZ = z - Math.cos(item.yaw) * offset;
    item.mesh.position.set(gripX, topAt(s, gripX, gripZ) + (isBranch ? 0.07 : STONE_RADIUS), gripZ);
    item.marker.position.set(x, floor + 0.012, z);
    item.marker.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), normal);
    item.marker.material = normalRing;
    item.marker.visible = true;
    scene.add(item.mesh);
  }
  for (const [id, kind, x, z, yaw] of [
    ['branch-1', 'branch', -1.12, 1.54, 1.02], ['stone-1', 'stone', 1.53, 1.30, 0.32],
    ['stone-2', 'stone', 7.0, -0.62, 1.72], ['stone-3', 'stone', -5.0, -2.70, -0.8],
    ['reserve', 'stone', RESIDENT.x + 1, RESIDENT.z + 1.0, 0.6],
  ]) {
    const radius = kind === 'branch' ? 0.71 : 0.35;
    const marker = new THREE.Mesh(new THREE.RingGeometry(radius - 0.031, radius, 48), normalRing);
    marker.rotation.x = -Math.PI / 2;
    scene.add(marker);
    const item = { id, kind, yaw, marker, home: { x, z }, mesh: kind === 'branch' ? branchModel() : stone.clone(),
      velocity: new THREE.Vector3(), hit: false, state: 'ground' };
    items.push(item);
    if (id === 'reserve') {
      item.state = 'reserve';
      marker.visible = false;
    } else land(item, x, z);
  }
  function count(kind) {
    return items.filter(item => item.state === 'held' && item.kind === kind).length;
  }
  function showEquipped() {
    if (inHand) inHand.mesh.removeFromParent();
    inHand = items.find(item => item.state === 'held' && item.kind === equipped) ?? null;
    if (inHand) {
      grip.add(inHand.mesh);
      inHand.mesh.position.set(0, 0, 0);
      inHand.mesh.rotation.set(0, 0, 0);
    }
  }
  function select(kind) {
    if (kind !== 'fist' && !count(kind)) return;
    equipped = kind;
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
    item.state = 'held';
    item.marker.visible = false;
    item.mesh.removeFromParent();
    select(item.kind);
    return true;
  }
  function pickUp(player) { return collect(nearest(player)); }
  function claimStone() { return collect(items.find(item => item.state === 'reserve')); }
  function throwStone(heading) {
    if (inHand?.kind !== 'stone') return;
    const item = inHand;
    scene.attach(item.mesh);
    item.state = 'air';
    item.hit = false;
    item.velocity.set(6.8 * Math.sin(heading), 2.85, 6.8 * Math.cos(heading));
    inHand = null;
    if (!count('stone')) equipped = 'fist';
  }
  function advanceStones(dt, onHit) {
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
      if (!item.hit && touchesTarget(previous, p, STONE_RADIUS)) {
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
    items, count, select, nearest, pickUp, claimStone, throwStone, showEquipped, advanceStones,
    get hasReserve() { return items.some(item => item.state === 'reserve'); },
    get equipped() { return equipped; },
    highlight(closest) {
      for (const item of items) item.marker.material = item === closest ? nearRing : normalRing;
    },
  };
}
