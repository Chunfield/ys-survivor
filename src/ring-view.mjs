import * as THREE from 'three';
import { BOUT_SURFACES, SPARRING_PADS, floorAt } from './world.mjs';
import { branchModel, BRANCH_TIP, stoneModel } from './weapons.mjs';
import { LIMBS, STEP, STRIKES } from './ring-physics.mjs';
import { canModel, makeEnergyAura, makeChairView } from './ring-props.mjs';

const clamp = THREE.MathUtils.clamp,
  smooth = THREE.MathUtils.smoothstep;
const shaftAxis = BRANCH_TIP.clone().normalize();
const scratch = new THREE.Vector3(),
  targetQuaternion = new THREE.Quaternion();

function skinSource(actor) {
  // Transform the original unrigged mesh to metres, preserving its UVs and seams.
  // Both fighters share geometry, with separate bones for each pose and its bent knees.
  actor.body.updateWorldMatrix(true, true);
  const inverse = actor.body.matrixWorld.clone().invert(),
    pieces = [];
  actor.body.children[0].traverse((node) => {
    if (!node.isMesh) return;
    const source = node.geometry,
      geometry = new THREE.BufferGeometry();
    for (const attr of ['position', 'normal', 'uv'])
      geometry.setAttribute(attr, source.getAttribute(attr).clone());
    geometry.setIndex(source.index);
    geometry.applyMatrix4(new THREE.Matrix4().multiplyMatrices(inverse, node.matrixWorld));
    const pos = geometry.getAttribute('position'),
      indices = [],
      weights = [];
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i) / actor.height,
        y = pos.getY(i) / actor.height;
      const head = smooth(y, 0.65, 0.746);
      const arm = smooth(Math.abs(x), 0.098, 0.164) * smooth(y, 0.35, 0.432) * (1 - smooth(y, 0.49, 0.641));
      const leg = 1 - smooth(y, 0.265, 0.425),
        left = smooth(x, -0.014, 0.014);
      const trunk = (1 - head) * (1 - arm) * (1 - leg);
      // Arm and leg weights can overlap at hip height. Their sum stays one.
      const shin = 1 - smooth(y, 0.14, 0.235);
      if (shin > 0) {
        indices.push(4, 5, 6, 7);
        weights.push((1 - shin) * (1 - left), (1 - shin) * left, shin * (1 - left), shin * left);
      } else if (leg > 0 && arm === 0) {
        indices.push(0, 4, 5, 1);
        weights.push(trunk, leg * (1 - left), leg * left, head);
      } else {
        indices.push(0, 1, x < 0 ? 2 : 3, x < 0 ? 4 : 5);
        weights.push(trunk, head, (1 - head) * arm, (1 - head) * (1 - arm) * leg);
      }
    }
    geometry.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(indices, 4));
    geometry.setAttribute('skinWeight', new THREE.Float32BufferAttribute(weights, 4));
    pieces.push({ geometry, material: node.material });
  });
  return pieces;
}

function doll(scene, pieces, clayColor, canTemplate, calm) {
  const root = new THREE.Group(),
    bones = {};
  const clay = clayColor
    ? new THREE.MeshStandardMaterial({ color: clayColor, roughness: 0.92, flatShading: true })
    : null;
  const list = LIMBS.map((part) => {
    const bone = new THREE.Bone();
    bone.name = part.id;
    bone.position.fromArray(part.center);
    root.add(bone);
    bones[part.id] = bone;
    return bone;
  });
  const shins = LIMBS.filter((part) => part.id.endsWith('Leg')).map((part) => {
    const bone = new THREE.Bone(),
      relative = new THREE.Vector3(part.side * 0.008, -0.051, 0);
    bone.name = part.id.replace('Leg', 'Shin');
    bone.position.fromArray(part.center).add(relative);
    root.add(bone);
    list.push(bone);
    return { bone, leg: bones[part.id], relative };
  });
  const kneeBend = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), 1.28);
  root.updateMatrixWorld(true);
  const skeleton = new THREE.Skeleton(list);
  for (const piece of pieces) {
    const mesh = new THREE.SkinnedMesh(piece.geometry, clay ?? piece.material);
    mesh.name = clay ? 'Clay sparring doll' : 'YS';
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    root.add(mesh);
    mesh.bind(skeleton, new THREE.Matrix4());
  }
  if (clay) {
    const eyes = new THREE.SphereGeometry(0.032, 7, 5),
      ink = new THREE.MeshLambertMaterial({ color: 0x403c39 });
    for (const x of [-0.105, 0.105]) {
      const eye = new THREE.Mesh(eyes, ink);
      eye.position.set(x, 0.038, 0.151);
      bones.head.add(eye);
    }
  }
  const branch = branchModel(),
    stone = stoneModel(),
    can = canTemplate.clone();
  root.add(branch, stone, can);
  const aura = makeEnergyAura(root, calm);
  const ring = new THREE.Mesh(
    new THREE.RingGeometry(0.41, 0.455, 36),
    new THREE.MeshBasicMaterial({
      color: clayColor ?? 0xffe3a3,
      transparent: true,
      opacity: 0.87,
      depthWrite: false,
    }),
  );
  ring.rotation.x = -Math.PI / 2;
  root.add(ring);
  scene.add(root);
  return {
    bones,
    root,
    sync(fighter, blend, time) {
      root.visible = !fighter.out;
      if (fighter.out) return;
      for (const part of LIMBS) {
        const b = fighter.parts[part.id],
          bone = bones[part.id];
        bone.position.copy(b.previousPosition).lerp(b.position, blend);
        bone.quaternion.copy(b.previousQuaternion).slerp(targetQuaternion.copy(b.quaternion), blend);
      }
      for (const { bone, leg, relative } of shins) {
        bone.position.copy(relative).applyQuaternion(leg.quaternion).add(leg.position);
        bone.quaternion.copy(leg.quaternion);
        if (fighter.seated) bone.quaternion.multiply(kneeBend);
      }
      const p = fighter.core.position;
      const floor = floorAt(p.x, p.z, BOUT_SURFACES);
      ring.visible = Number.isFinite(floor) && p.y >= floor - 0.12;
      if (ring.visible) ring.position.set(p.x, floor + 0.012, p.z);
      const hand = bones[fighter.attackHand];
      const wrist = scratch
        .set(fighter.attackHand === 'leftArm' ? 0.068 : -0.068, -0.22, 0.04)
        .applyQuaternion(hand.quaternion)
        .add(hand.position);
      const showing = fighter.drinking || fighter.attack?.kind === 'heavy' ? null : fighter.weapon;
      branch.visible = showing === 'branch';
      stone.visible = showing === 'stone' && !fighter.attack?.released;
      branch.position.copy(wrist);
      stone.position.copy(wrist);
      can.visible = fighter.hasDrink;
      if (fighter.drinking) {
        can.position.copy(wrist);
        can.position.y += 0.074;
        can.quaternion.copy(bones.trunk.quaternion);
        can.rotateX(-0.9);
      } else if (can.visible) {
        can.position.set(0.265, -0.13, 0.035).applyQuaternion(bones.trunk.quaternion).add(bones.trunk.position);
        can.quaternion.copy(bones.trunk.quaternion);
      }
      branch.quaternion.setFromUnitVectors(shaftAxis, scratch.copy(fighter.shaft));
      aura.update(bones.trunk, fighter.boostLeft, time);
    },
  };
}

function makeSparks(scene, calm) {
  const max = 24,
    records = [],
    stamp = new THREE.Object3D();
  const flashes = new THREE.InstancedMesh(
    new THREE.OctahedronGeometry(1),
    new THREE.MeshBasicMaterial({ color: 0xffe4a2 }),
    max,
  );
  flashes.count = 0;
  flashes.frustumCulled = false;
  flashes.renderOrder = 2;
  scene.add(flashes);
  return {
    clear() {
      records.length = flashes.count = 0;
    },
    burst(hit) {
      const intensity = STRIKES[hit.kind].feedback,
        count = calm ? 3 : 4 + Math.round(intensity * 4);
      for (let i = 0; i < count; i++) {
        const angle = (2 * Math.PI * i) / count;
        if (records.length === max) records.shift();
        records.push({
          p: new THREE.Vector3().copy(hit.point),
          v: new THREE.Vector3(Math.cos(angle) * 1.7, 1.3 + (i % 3) * 0.7, Math.sin(angle) * 1.7),
          t: 0,
          length: (calm ? 0.11 : 0.18) + intensity * 0.06,
        });
      }
    },
    draw(dt) {
      for (let i = records.length - 1; i >= 0; i--) {
        const s = records[i];
        s.t += dt;
        if (s.t >= s.length) {
          records.splice(i, 1);
          continue;
        }
        s.p.addScaledVector(s.v, dt);
        s.v.y -= dt * 5;
      }
      records.forEach((s, i) => {
        const k = 1 - s.t / s.length;
        stamp.position.copy(s.p);
        stamp.scale.set(0.034 * k, 0.105 * k, 0.034 * k);
        stamp.quaternion.setFromUnitVectors(THREE.Object3D.DEFAULT_UP, scratch.copy(s.v).normalize());
        stamp.updateMatrix();
        flashes.setMatrixAt(i, stamp.matrix);
      });
      flashes.count = records.length;
      flashes.instanceMatrix.needsUpdate = true;
    },
  };
}

export function makeRingView(scene, actor, calm, botCount = 1) {
  const pieces = skinSource(actor),
    canTemplate = canModel(),
    you = doll(scene, pieces, null, canTemplate, calm),
    bots = SPARRING_PADS.slice(0, botCount).map(pad => doll(scene, pieces, pad.color, canTemplate, calm));
  const chairView = makeChairView(scene),
    cans = new Map();
  const haloGeometry = new THREE.RingGeometry(0.23, 0.28, 24);
  const haloMaterial = new THREE.MeshBasicMaterial({
    color: 0xcbf56e,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const sparks = makeSparks(scene, calm),
    thrown = new Map(),
    prototype = stoneModel();
  let shake = 0,
    clock = 0;
  return {
    you,
    bots,
    bot: bots[0],
    get shakeX() {
      return calm ? 0 : Math.sin(clock * 87) * shake * 0.09;
    },
    get shakeZ() {
      return calm ? 0 : Math.sin(clock * 63) * shake * 0.055;
    },
    sync(bout, dt) {
      const blend = clamp(bout.carry / STEP, 0, 1);
      you.sync(bout.you, blend, clock);
      bots.forEach((model, i) => model.sync(bout.bots[i], blend, clock));
      chairView.update(bout.chair, blend);
      for (const [can, model] of cans)
        if (!bout.drinks.cans.includes(can)) {
          model.removeFromParent();
          cans.delete(can);
        }
      for (const can of bout.drinks.cans) {
        let model = cans.get(can);
        if (!model) {
          model = new THREE.Group();
          model.name = 'Drink pickup';
          model.position.set(can.x, can.y + 0.014, can.z);
          const item = canTemplate.clone(),
            halo = new THREE.Mesh(haloGeometry, haloMaterial);
          item.scale.setScalar(1.22);
          halo.rotation.x = -Math.PI / 2;
          model.add(item, halo);
          scene.add(model);
          cans.set(can, model);
        }
        const item = model.children[0];
        item.position.y = 0.26 + (calm ? 0 : 0.035 * Math.sin(3.2 * clock + can.x));
        item.rotation.y = calm ? 0 : clock * 0.9;
        item.rotation.z = -0.1;
      }
      for (const hit of bout.hits.splice(0)) {
        sparks.burst(hit);
        shake = Math.max(shake, STRIKES[hit.kind].feedback);
      }
      for (const [rock, mesh] of thrown) {
        if (!bout.rocks.includes(rock)) {
          mesh.removeFromParent();
          thrown.delete(rock);
        }
      }
      for (const rock of bout.rocks) {
        let mesh = thrown.get(rock);
        if (!mesh) {
          mesh = prototype.clone();
          thrown.set(rock, mesh);
          scene.add(mesh);
        }
        mesh.position.copy(rock.body.previousPosition).lerp(rock.body.position, blend);
        mesh.quaternion.copy(rock.body.quaternion);
      }
      sparks.draw(dt);
      clock += dt;
      shake = Math.max(0, shake - 4.2 * dt);
    },
    reset() {
      shake = 0;
      sparks.clear();
    },
  };
}
