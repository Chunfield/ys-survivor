import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { ATTACKS, bajijiaSwing, chantProgress, shovelCharge } from './match-rules.mjs';
import { makeChantView } from './fireball-view.mjs';
import { makeWearer } from './accessories.mjs';

const smooth = THREE.MathUtils.smoothstep;
export const ACTOR_HEIGHT = 1.95;
// Positions are in doll heights measured from its soles, facing local +z.
const PALM = { x: -0.193, y: 0.433, z: 0.024 };

// The photo doll is one unrigged mesh. Each relative morph uses position-based
// weights so the photographic front and sewn back stay joined at the seams.
export function prepareGait(mesh) {
  const geo = mesh.geometry;
  geo.computeBoundingBox();
  const bb = geo.boundingBox, H = bb.max.y - bb.min.y, cx = (bb.min.x + bb.max.x) / 2;
  const pos = geo.getAttribute('position');
  const arrays = Array.from({ length: 11 }, () => new Float32Array(pos.count * 3));
  const [stride, liftLeft, liftRight, reachX, reachY, reachZ, leftX, leftY, leftZ, tuck, sit] = arrays;
  for (let i = 0; i < pos.count; i++) {
    const x = (pos.getX(i) - cx) / H, y = (pos.getY(i) - bb.min.y) / H;
    const side = THREE.MathUtils.clamp(x / 0.035, -1, 1);
    const leg = 1 - smooth(y, 0.01, 0.395);
    const arm = smooth(Math.abs(x), 0.12, 0.183) * smooth(y, 0.36, 0.425) * (1 - smooth(y, 0.47, 0.652));
    const n = i * 3;
    stride[n + 2] = H * side * (leg * 0.165 - arm * 0.145);
    const lift = H * 0.074 * (1 - smooth(y, 0.025, 0.3));
    liftLeft[n + 1] = lift * Math.max(0, -side);
    liftRight[n + 1] = lift * Math.max(0, side);
    liftLeft[n + 2] = -0.54 * liftLeft[n + 1];
    liftRight[n + 2] = -0.54 * liftRight[n + 1];
    const sleeve = smooth(y, 0.34, 0.40) * (1 - smooth(y, 0.455, 0.635));
    const rightArm = H * sleeve * smooth(-x, 0.092, 0.165);
    reachX[n] = reachY[n + 1] = reachZ[n + 2] = rightArm;
    const leftArm = H * sleeve * smooth(x, 0.10, 0.17);
    leftX[n] = leftY[n + 1] = leftZ[n + 2] = leftArm;
    // Pull one knee up and fold the trailing shin back during flight.
    tuck[n + 1] = H * leg * (0.082 - 0.036 * side);
    tuck[n + 2] = H * leg * (0.03 - 0.105 * side);
    // Bend the thighs from the hip and bring the shins forward to the footrests.
    const thigh = THREE.MathUtils.clamp(0.365 - y, 0, 0.19), shin = Math.max(0, 0.175 - y);
    sit[n + 1] = H * (thigh * 0.73 + shin * 0.045);
    sit[n + 2] = H * (thigh * 0.96 + shin * 0.30);
  }
  geo.morphTargetsRelative = true;
  geo.morphAttributes.position = arrays.map(a => new THREE.BufferAttribute(a, 3));
  mesh.updateMorphTargets();
  geo.computeBoundingSphere();
  mesh.castShadow = mesh.receiveShadow = true;
}

export async function makeActor(bytes, name = 'YS') {
  const create = await loadActorFactory(bytes);
  return create(name);
}

export async function loadActorFactory(bytes) {
  const { scene: model } = await new GLTFLoader().parseAsync(bytes, '');
  const bounds = new THREE.Box3().setFromObject(model), size = bounds.getSize(new THREE.Vector3());
  const ratio = model.userData.relativeHeight;
  const height = ACTOR_HEIGHT * (Number.isFinite(ratio) && ratio > 0 ? ratio : 1);
  model.traverse(node => { if (node.isMesh) prepareGait(node); });
  // Clones share the photographic texture and morph geometry, with individual pose weights.
  return name => poseActor(model.clone(true), name, bounds, height, height / size.y);
}

function poseActor(model, name, bounds, height, scale) {
  const meshes = [];
  model.traverse(node => { if (node.isMesh) meshes.push(node); });
  const root = new THREE.Group(), body = new THREE.Group(), grip = new THREE.Group(), leftPalm = new THREE.Group();
  root.name = name;
  grip.name = 'Right palm';
  leftPalm.name = 'Left palm';
  root.add(body);
  body.add(model, grip, leftPalm);
  const chargeBook = makeChantView(grip);
  model.scale.setScalar(scale);
  model.position.set(
    -(bounds.min.x + bounds.max.x) * 0.5 * scale,
    -bounds.min.y * scale,
    -(bounds.min.z + bounds.max.z) * 0.5 * scale,
  );
  root.rotation.y = -0.13;
  let phase = 0, blend = 0, air = 0, clock = 0, bank = 0;
  return {
    root, body, grip, leftPalm, height, outfit: makeWearer(body),
    tick(player, floor, heading, travel, dt, equipped, attack) {
      root.position.set(player.x, floor - (player.seated ? 0.035 : 0), player.z);
      const t = attack?.progress ?? 0, kind = attack?.kind ?? equipped;
      const ranged = kind === 'crossbow' || kind === 'spellbook';
      const delta = Math.atan2(Math.sin(heading - root.rotation.y), Math.cos(heading - root.rotation.y));
      root.rotation.y += delta * (player.seated || (attack && !ranged) || player.dash > 0 ? 1 : 1 - Math.exp(-(ranged ? 34 : 24) * dt));
      const speed = dt > 0 ? Math.min(1.25, travel / dt / 5.05) : blend;
      const grounded = player.grounded !== false, landing = player.landing ?? 0;
      const dash = Math.min(1, (player.dash ?? 0) / 0.10);
      const acceleration = THREE.MathUtils.clamp(speed - blend, -0.5, 0.5);
      blend = THREE.MathUtils.lerp(blend, speed, 1 - Math.exp(-19 * dt));
      air = THREE.MathUtils.lerp(air, grounded ? 0 : 1, 1 - Math.exp(-18 * dt));
      const turn = THREE.MathUtils.clamp(delta, -0.85, 0.85) * Math.min(1, blend);
      bank = THREE.MathUtils.lerp(bank, turn, 1 - Math.exp(-18 * dt));
      phase = (phase + travel * Math.PI * 2 / 1.99) % (Math.PI * 2);
      clock = (clock + dt) % 1000;
      const charge = attack?.released ? null : chantProgress(attack?.kind, t), release = ATTACKS.spellbook.release;
      chargeBook(charge);
      const gather = attack?.kind === 'spellbook' ? Math.min(t / release, 1) * (1 - smooth(t, release, 1)) : 0;
      const cast = kind === 'spellbook' ? smooth(t, release - 0.012, release + 0.032) * (1 - smooth(t, release + 0.052, 1)) : 0;
      const windEnd = kind === 'fist' ? 0.21 : 0.30;
      const extension = smooth(t, windEnd, kind === 'branch' ? 0.66 : 0.52);
      const wind = ranged ? 0 : smooth(t, 0, windEnd) * (1 - extension);
      const strike = ranged ? 0 : extension * (1 - smooth(t, 0.66, 1));
      let handX = 0, handY = 0, handZ = 0, twist = 0, pitch = 0, yaw = 0, guard = 0;
      if (kind === 'branch') {
        // Draw the fork outside the shoulder, then sweep it across the body.
        handX = -0.02 - 0.06 * wind + 0.21 * strike;
        handY = 0.055 + 0.10 * wind + 0.095 * strike;
        handZ = 0.06 - 0.095 * wind + 0.18 * strike;
        yaw = -0.42 - 1.31 * wind + 1.4 * strike;
        pitch = -0.78 + 0.51 * wind + 0.65 * strike;
        twist = -0.44 * wind + 0.52 * strike;
        guard = 0.35 + 0.65 * wind;
      } else if (kind === 'bajijia') {
        handX = -0.035 - 0.065 * wind + 0.19 * strike;
        handY = 0.09 + 0.085 * wind + 0.060 * strike;
        handZ = 0.12 - 0.08 * wind + 0.15 * strike;
        yaw = bajijiaSwing(t); pitch = -0.30 - 0.16 * wind + 0.20 * strike;
        twist = -0.16 * wind + 0.20 * strike; guard = 0.48;
      } else if (kind === 'shovel') {
        const draw = shovelCharge(attack?.heldSeconds) * (1 - extension);
        handX = -0.04 + 0.15 * strike; handY = 0.06 - 0.16 * wind - 0.07 * draw + 0.28 * strike;
        handZ = 0.09 - 0.07 * wind - 0.09 * draw + 0.23 * strike;
        yaw = -0.21 - 0.55 * wind + 0.59 * strike;
        pitch = -0.24 + 0.78 * wind - 0.91 * strike;
        twist = -0.31 * wind - 0.14 * draw + 0.38 * strike; guard = 0.72;
      } else if (kind === 'crossbow') {
        const shot = ATTACKS.crossbow.release;
        const aim = smooth(t, 0, shot) * (1 - smooth(t, shot + 0.08, 0.60));
        const recoil = smooth(t, shot - 0.008, shot + 0.045) * (1 - smooth(t, shot + 0.05, 0.51));
        const reload = smooth(t, 0.47, 0.64) * (1 - smooth(t, 0.73, 0.94));
        const loaded = grip.getObjectByName('Loaded bolt');
        if (loaded) loaded.visible = t < shot || t > 0.9;
        handX = 0.08; handY = 0.15 + 0.041 * aim - 0.052 * reload;
        handZ = 0.16 + 0.035 * aim - 0.09 * recoil;
        pitch = -0.035 - 0.18 * recoil + 0.20 * reload; twist = -0.09 - 0.06 * recoil;
        guard = 0.9;
      } else if (kind === 'spellbook') {
        handX = 0.10 + 0.035 * gather; handY = 0.14 + 0.12 * gather; handZ = 0.12 + 0.075 * cast;
        pitch = 0.28 + 0.16 * gather - 0.22 * cast; yaw = -0.15; twist = -0.19 * gather + 0.32 * cast;
      } else if (kind === 'stone') {
        // Bring the stone up by the ear, then lead with the throwing shoulder.
        handX = -0.015 - 0.02 * wind + 0.12 * strike;
        handY = 0.05 + 0.31 * wind + 0.14 * strike;
        handZ = 0.045 - 0.17 * wind + 0.24 * strike;
        twist = -0.43 * wind + 0.39 * strike;
        guard = 0.16 + 0.74 * wind;
      } else {
        handX = -0.018 * wind + 0.075 * strike;
        handY = 0.09 * wind + 0.18 * strike;
        handZ = -0.055 * wind + 0.275 * strike;
        twist = -0.19 * wind + 0.32 * strike;
        guard = 0.8 * wind + strike;
      }
      if (attack?.airborne && ATTACKS[kind]?.release === undefined) {
        // Reach down over the leading knee; the shaft follows the wrist through the cut.
        handY += 0.105 * wind - 0.140 * strike;
        handZ += 0.065 * strike;
        pitch += 0.72 * strike;
      }
      const breathing = Math.sin(clock * 3.3);
      const gait = player.seated ? 0 : blend * (1 - 0.82 * (wind + strike)) * (1 - air) * (1 - dash);
      const step = Math.sin(phase) * gait + 0.45 * dash, transfer = Math.cos(phase);
      const readyY = 0.032 + 0.005 * breathing;
      let rx = handX, ry = readyY + handY, rz = 0.023 + handZ;
      let lx = 0, ly = readyY + 0.085 * guard, lz = 0.023 + 0.105 * guard;
      if (kind === 'crossbow' || kind === 'shovel') {
        lx = -0.20; ly = ry + 0.02; lz = rz + 0.13;
      } else if (kind === 'spellbook') {
        const circle = gather * Math.PI * 3;
        lx = -0.18 * gather + 0.040 * gather * Math.cos(circle) + 0.06 * cast;
        ly = readyY + 0.09 + 0.22 * gather + 0.035 * gather * Math.sin(circle);
        lz = 0.10 + 0.045 * gather + 0.27 * cast;
      }
      // Keep the two-handed grip steady while the leg morph completes its full stride.
      if (ranged) { rz -= 0.136 * step; lz += 0.136 * step; }
      if (attack?.left) {
        lx = -rx; ly = ry; lz = rz;
        rx = 0; ry = readyY + 0.085 * guard; rz = 0.023 + 0.105 * guard;
        twist = -twist;
      }
      for (const mesh of meshes) {
        const weights = mesh.morphTargetInfluences;
        weights[0] = step;
        weights[1] = Math.max(0, -transfer) ** 1.35 * gait;
        weights[2] = Math.max(0, transfer) ** 1.35 * gait;
        weights[3] = rx; weights[4] = ry; weights[5] = rz;
        weights[6] = lx; weights[7] = ly; weights[8] = lz;
        weights[9] = player.seated ? 0 : air;
        weights[10] = player.seated ? 1 : 0;
      }
      const push = Math.max(0, player.vy ?? 0) / 8.05 * air;
      const squash = (1 - 0.105 * landing - 0.065 * dash + 0.042 * push);
      body.scale.set(1 / Math.sqrt(squash), squash, 1 / Math.sqrt(squash));
      body.position.set(0.034 * step, (ranged ? 0.036 : 0.061) * Math.sin(phase) ** 2 * gait - 0.034 * wind
        + (0.007 + 0.006 * breathing) * (1 - Math.min(1, blend)), 0.12 * strike + 0.08 * cast);
      body.rotation.set(0.080 * gait + 0.15 * acceleration + 0.19 * dash + 0.085 * strike + 0.10 * landing - 0.055 * push,
        twist + (ranged ? 0.026 : 0.078) * step, (ranged ? 0.028 : 0.055) * step - 0.22 * bank + 0.040 * wind, 'YXZ');
      grip.position.set((PALM.x + rx) * height, (PALM.y + ry) * height, (PALM.z + rz + 0.145 * step) * height);
      leftPalm.position.set((-PALM.x + lx) * height, (PALM.y + ly) * height, (PALM.z + lz - 0.145 * step) * height);
      grip.rotation.set(pitch, yaw, 0, 'YXZ');
    },
  };
}
