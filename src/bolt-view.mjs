import * as THREE from 'three';
import { boltModel } from './weapon-models.mjs';
import { sampleBolt } from './bolts.mjs';

const forward = new THREE.Vector3(0,0,1), direction = new THREE.Vector3();

export function makeBoltFlight(scene) {
  const meshes = new Map(), predicted = {};
  return function sync(bolts, dt = 0) {
    if (!bolts.length && !meshes.size) return;
    const visible = new Set();
    for (const bolt of bolts) {
      visible.add(bolt.id);
      let mesh = meshes.get(bolt.id);
      if (!mesh) {
        mesh = boltModel(); mesh.name = 'Flying bolt'; meshes.set(bolt.id, mesh); scene.add(mesh);
      }
      const state = dt ? sampleBolt(bolt, dt, predicted) : bolt;
      mesh.position.set(state.x, state.y, state.z);
      mesh.quaternion.setFromUnitVectors(forward, direction.set(state.vx,state.vy,state.vz).normalize());
    }
    for (const [id, mesh] of meshes) if (!visible.has(id)) { mesh.removeFromParent(); meshes.delete(id); }
  };
}

export function makeBoltPins(parentFor) {
  const meshes = new Map();
  let last = null;
  return function sync(pins) {
    const latest = pins[pins.length - 1]?.id ?? null;
    if (latest === last) return;
    last = latest;
    for (const [id, mesh] of meshes) {
      if (!pins.some(pin => pin.id === id)) { mesh.removeFromParent(); meshes.delete(id); }
    }
    for (const pin of pins) {
      if (meshes.has(pin.id)) continue;
      const mesh = boltModel(); mesh.name = 'Embedded bolt';
      direction.set(pin.dx,pin.dy,pin.dz).normalize();
      mesh.position.set(pin.x,pin.y,pin.z).addScaledVector(direction, 0.085);
      // Slightly splay the fletching so successive hits at the same point remain readable.
      mesh.quaternion.setFromUnitVectors(forward, direction);
      mesh.rotateY(((pin.id % 5) - 2) * 0.09); mesh.rotateX(((pin.id % 3) - 1) * 0.09);
      parentFor(pin.part).add(mesh); meshes.set(pin.id, mesh);
    }
  };
}
