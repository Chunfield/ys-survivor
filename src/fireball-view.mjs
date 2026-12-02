import * as THREE from 'three';
import { FIREBALL } from './match-rules.mjs';

const forward = new THREE.Vector3(0, 0, 1), stamp = new THREE.Object3D();
const facet = new THREE.IcosahedronGeometry(1, 1), chip = new THREE.OctahedronGeometry(1, 0);
const flame = new THREE.ConeGeometry(1, 1, 5), hoop = new THREE.TorusGeometry(1, 0.035, 4, 32);
const gold = new THREE.MeshBasicMaterial({ color: 0xffb432 });
const whiteHot = new THREE.MeshBasicMaterial({ color: 0xfff6bf });
const fire = new THREE.MeshBasicMaterial({ color: 0xffffff });
const glow = new THREE.MeshBasicMaterial({ color: 0xff7625, transparent: true, opacity: 0.33,
  blending: THREE.AdditiveBlending, depthWrite: false });
const ash = new THREE.MeshBasicMaterial({ color: 0x674645, transparent: true, opacity: 0.42, depthWrite: false });
const colors = [0xff541e, 0xff8625, 0xffbd42, 0xffe891];
const goldAngle = Math.PI * (3 - Math.sqrt(5));

function mesh(parent, geometry, material) {
  const node = new THREE.Mesh(geometry, material);
  parent.add(node);
  return node;
}

function particles(parent, geometry, material, count, palette) {
  const group = new THREE.InstancedMesh(geometry, material, count);
  group.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  group.frustumCulled = false;
  if (palette) {
    const color = new THREE.Color();
    for (let i = 0; i < count; i++) group.setColorAt(i, color.setHex(palette[i % palette.length]));
  }
  parent.add(group);
  return group;
}

function place(group, i, x, y, z, sx, sy, sz, pitch = 0, yaw = 0, roll = 0) {
  stamp.position.set(x, y, z);
  stamp.rotation.set(pitch, yaw, roll);
  stamp.scale.set(sx, sy, sz);
  stamp.updateMatrix();
  group.setMatrixAt(i, stamp.matrix);
}

function makeFlame() {
  const root = new THREE.Group(), orb = new THREE.Group(), burst = new THREE.Group();
  root.name = 'Fireball'; root.add(orb, burst);
  const halo = mesh(orb, facet, glow), core = mesh(orb, facet, gold), nose = mesh(orb, facet, whiteHot);
  core.scale.set(0.25, 0.25, 0.33);
  nose.scale.set(0.195, 0.19, 0.24); nose.position.z = 0.145;
  const tails = particles(orb, flame, fire, 7, colors), cinders = particles(orb, chip, fire, 9, colors);
  const shock = glow.clone(); shock.color.setHex(0xffce75);
  const flash = mesh(burst, facet, whiteHot);
  const rings = [mesh(burst, hoop, shock), mesh(burst, hoop, shock)];
  rings[0].rotation.x = Math.PI / 2;
  rings[1].rotation.set(0.3, 0.5, 0.2);
  const debris = particles(burst, chip, fire, 16, colors), smoke = particles(burst, facet, ash, 5);
  return { root, orb, burst, halo, tails, cinders, flash, shock, rings, debris, smoke };
}

function fly(v, time) {
  v.halo.scale.setScalar(0.39 + 0.023 * Math.sin(time * 23));
  for (let i = 0; i < v.tails.count; i++) {
    const angle = i * goldAngle + time * 7, edge = i ? 0.16 : 0;
    const length = (i ? 0.68 + 0.13 * (i % 3) : 1.38) + 0.12 * Math.sin(time * 16 + i);
    place(v.tails, i, edge * Math.cos(angle), edge * Math.sin(angle), -length / 2,
      i ? 0.119 : 0.245, length, i ? 0.119 : 0.245, -Math.PI / 2, i);
  }
  for (let i = 0; i < v.cinders.count; i++) {
    const t = (time * 1.75 + i / v.cinders.count) % 1, a = i * goldAngle;
    const r = 0.16 + 0.19 * t, s = 0.055 * (1 - t);
    place(v.cinders, i, Math.cos(a) * r, Math.sin(a) * r, -0.18 - 1.45 * t, s, s, s * 2.8);
  }
  v.tails.instanceMatrix.needsUpdate = v.cinders.instanceMatrix.needsUpdate = true;
}

function impact(v, t, seed) {
  const spread = 1 - (1 - t) ** 2;
  v.flash.visible = t < 0.46;
  if (v.flash.visible) v.flash.scale.setScalar((0.39 + 1.4 * spread) * (1 - t / 0.46));
  v.shock.opacity = 0.87 * (1 - t) ** 1.4;
  v.rings[0].scale.setScalar(0.20 + 1.48 * spread);
  v.rings[1].scale.setScalar(0.12 + 1.09 * spread);
  v.rings[1].rotation.y = seed;
  for (let i = 0; i < v.debris.count; i++) {
    const y = (i + 0.5) * 2 / v.debris.count - 1, a = i * goldAngle + seed;
    const distance = (1.22 + (i % 4) * 0.22) * spread, side = Math.sqrt(1 - y * y) * distance;
    const s = (0.09 + 0.015 * (i % 3)) * (1 - t);
    place(v.debris, i, side * Math.cos(a), y * distance - 0.60 * t * t, side * Math.sin(a),
      s, s * 1.9, s, t * 6 + i, a);
  }
  for (let i = 0; i < v.smoke.count; i++) {
    const a = i * goldAngle + seed, d = (0.24 + 0.105 * i) * spread;
    const s = 0.28 * Math.sin(t * Math.PI);
    place(v.smoke, i, Math.cos(a) * d, 0.12 + (0.42 + 0.08 * i) * t, Math.sin(a) * d, s, s * 1.15, s, i, t);
  }
  v.debris.instanceMatrix.needsUpdate = v.smoke.instanceMatrix.needsUpdate = true;
}

export function makeFireballView(scene) {
  const visuals = new Map(), direction = new THREE.Vector3();
  return function sync(balls, ahead = 0) {
    if (!balls.length && !visuals.size) return;
    const visible = new Set();
    for (const ball of balls) {
      visible.add(ball.id);
      let v = visuals.get(ball.id);
      if (!v) { v = makeFlame(); visuals.set(ball.id, v); scene.add(v.root); }
      const dt = ball.burst ? 0 : Math.min(ball.life, ahead);
      v.root.position.set(ball.x + ball.vx * dt, ball.y + ball.vy * dt, ball.z + ball.vz * dt);
      v.orb.visible = !ball.burst; v.burst.visible = ball.burst;
      if (ball.burst) {
        const t = THREE.MathUtils.clamp(1 - (ball.life - ahead) / FIREBALL.burstTime, 0, 1);
        impact(v, t, ball.id);
      } else {
        v.orb.quaternion.setFromUnitVectors(forward, direction.set(ball.vx, ball.vy, ball.vz).normalize());
        fly(v, FIREBALL.lifetime - ball.life + dt + (ball.id % 13));
      }
    }
    for (const [id, v] of visuals) if (!visible.has(id)) {
      v.root.removeFromParent();
      for (const group of [v.tails, v.cinders, v.debris, v.smoke]) group.dispose();
      v.shock.dispose(); visuals.delete(id);
    }
  };
}

// The seal sits in the book's local space and travels with the caster's wrist.
export function makeChantView(parent) {
  let seal, coal, halo, inner, outer, motes;
  return function chargeBook(charge) {
    if (charge == null) { if (seal) seal.visible = false; return; }
    if (!seal) {
      seal = new THREE.Group(); seal.name = 'Spell charge'; parent.add(seal);
      seal.position.set(0, 0.16, 0.12);
      coal = mesh(seal, chip, whiteHot); halo = mesh(seal, facet, glow);
      inner = mesh(seal, hoop, gold); outer = mesh(seal, hoop, gold);
      motes = particles(seal, chip, fire, 8, colors);
    }
    seal.visible = true;
    const a = charge * Math.PI * 3, radius = 0.18 + charge * 0.15;
    const size = 0.036 + 0.15 * charge ** 1.4;
    coal.position.y = halo.position.y = 0.03 + 0.16 * charge;
    coal.scale.setScalar(size); halo.scale.setScalar(size * 1.6);
    coal.rotation.set(a, a * 0.7, 0);
    outer.rotation.set(Math.PI / 2, 0.28 * Math.sin(a), a);
    inner.rotation.set(Math.PI / 2 + 0.45 * charge, -a, 0, 'YXZ');
    outer.scale.setScalar(radius); inner.scale.setScalar(radius * 0.78);
    for (let i = 0; i < motes.count; i++) {
      const t = (charge * 2.4 + i / motes.count) % 1, angle = a + i * goldAngle + t * 1.9;
      const r = radius * (1.4 - t), s = 0.035 * Math.sin(Math.PI * t);
      place(motes, i, r * Math.cos(angle), t * 0.24, r * Math.sin(angle), s, s * 1.4, s);
    }
    motes.instanceMatrix.needsUpdate = true;
  };
}
