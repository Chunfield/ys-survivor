import * as THREE from 'three';
import { BOUT_SURFACES, SPARRING_PADS, floorAt } from './world.mjs';
import { BRANCH_TIP, weaponModels } from './weapon-models.mjs';
import { WEAPONS, WEAPON_KINDS, chantProgress } from './match-rules.mjs';
import { makeBoltFlight, makeBoltPins } from './bolt-view.mjs';
import { makeChantView, makeFireballView } from './fireball-view.mjs';
import { LIMBS, STEP, STRIKES } from './ring-physics.mjs';
import { canModel, makeEnergyAura, makeChairView, makeJetpackView } from './ring-props.mjs';
import { makeWearer } from './accessories.mjs';

const clamp = THREE.MathUtils.clamp,
  smooth = THREE.MathUtils.smoothstep;
const forward = new THREE.Vector3(0, 0, 1);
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

function doll(scene, pieces, clayColor, models, calm) {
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
    return { bone, leg: bones[part.id], relative, side: part.side };
  });
  const kneeBend = new THREE.Quaternion(), kneeAxis = new THREE.Vector3(1, 0, 0);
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
  const held = Object.fromEntries(WEAPON_KINDS.map(kind => [kind, models[kind].clone()]));
  const loaded = held.crossbow.getObjectByName('Loaded bolt');
  const chargeBook = makeChantView(held.spellbook);
  const can = models.drink.clone(), pins = makeBoltPins(part => bones[part]);
  root.add(...Object.values(held), can);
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
    outfit: makeWearer(root, bones),
    sync(fighter, blend, time) {
      root.visible = !fighter.out;
      if (fighter.out) return;
      for (const part of LIMBS) {
        const b = fighter.parts[part.id],
          bone = bones[part.id];
        bone.position.copy(b.previousPosition).lerp(b.position, blend);
        bone.quaternion.copy(b.previousQuaternion).slerp(targetQuaternion.copy(b.quaternion), blend);
      }
      const pace = Math.min(1, Math.hypot(fighter.core.velocity.x, fighter.core.velocity.z) / 4.65);
      if (fighter.grounded && !fighter.seated && !fighter.locked && !fighter.drinking) {
        const stride = Math.sin(fighter.phase) * pace, velocity = fighter.core.velocity;
        const lateral = (velocity.x * Math.cos(fighter.heading) - velocity.z * Math.sin(fighter.heading)) / 4.65;
        bones.trunk.rotateY(0.047 * stride);
        bones.trunk.rotateZ(0.028 * stride - 0.065 * clamp(lateral, -1, 1));
        bones.head.rotateY(-0.025 * stride);
      }
      for (const { bone, leg, relative, side } of shins) {
        bone.position.copy(relative).applyQuaternion(leg.quaternion).add(leg.position);
        bone.quaternion.copy(leg.quaternion);
        const lift = Math.max(0, side * Math.cos(fighter.phase));
        const bend = fighter.seated ? 1.28 : fighter.grounded ? 0.52 * lift * pace
          : 0.18 + lift * 0.42;
        bone.quaternion.multiply(kneeBend.setFromAxisAngle(kneeAxis, bend));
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
      for (const kind of WEAPON_KINDS) {
        held[kind].visible = showing === kind;
        if (held[kind].visible) held[kind].position.copy(wrist);
      }
      held.branch.quaternion.setFromUnitVectors(shaftAxis, fighter.shaft);
      held.shovel.quaternion.setFromUnitVectors(forward, fighter.shaft);
      if (showing === 'bajijia') {
        held.bajijia.quaternion.setFromUnitVectors(forward, fighter.shaft);
        fighter.bajijiaFlex?.apply(held.bajijia);
      }
      const shot = fighter.attack?.kind === 'crossbow' ? fighter.attack.age / STRIKES.crossbow.time : 0;
      const trigger = STRIKES.crossbow.from;
      const recoil = smooth(shot, trigger, trigger + 0.045) * (1 - smooth(shot, trigger + 0.045, 0.52));
      held.crossbow.rotation.set(-0.16 * recoil, fighter.heading, 0, 'YXZ');
      const charge = fighter.chanting ? chantProgress('spellbook', fighter.attack.age / STRIKES.spellbook.time) : null;
      held.spellbook.rotation.set(0.28 + 0.16 * (charge ?? 0), fighter.heading, 0, 'YXZ');
      chargeBook(charge);
      loaded.visible = fighter.attack?.kind !== 'crossbow' || !fighter.attack.released ||
        fighter.attack.age > 0.9 * STRIKES.crossbow.time;
      pins(fighter.bolts);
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

export function makeRingView(scene, actor, calm, botCount = 1, hasChair = true) {
  const pieces = skinSource(actor),
    models = { ...weaponModels(), drink: canModel() },
    you = doll(scene, pieces, null, models, calm),
    bots = [], cans = new Map();
  let chairView, drawPack;
  function configure(count, vehicle) {
    while (bots.length < count) bots.push(doll(scene, pieces, SPARRING_PADS[bots.length].color, models, calm));
    bots.forEach((bot, i) => { bot.root.visible = i < count; });
    if (vehicle && !chairView) chairView = makeChairView(scene);
    if (chairView) chairView.root.visible = vehicle;
  }
  configure(botCount, hasChair);
  const haloGeometry = new THREE.RingGeometry(0.23, 0.28, 24);
  const haloMaterial = new THREE.MeshBasicMaterial({
    color: 0xcbf56e,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const sparks = makeSparks(scene, calm), thrown = new Map(), ground = new Map();
  const flights = makeBoltFlight(scene), drawFireballs = makeFireballView(scene);
  const weaponHalo = new THREE.MeshBasicMaterial({ color: 0xffce86, depthWrite: false, side: THREE.DoubleSide });
  let lastWeapons, lastCount;
  function syncWeapons(items) {
    if (lastWeapons === items && lastCount === items.length) return;
    lastWeapons = items; lastCount = items.length;
    for (const [item, model] of ground) {
      if (!items.includes(item)) { model.removeFromParent(); ground.delete(item); }
    }
    for (const item of items) {
      if (ground.has(item)) continue;
      const group = new THREE.Group(), mesh = models[item.kind].clone();
      const halo = new THREE.Mesh(haloGeometry, weaponHalo);
      const spec = WEAPONS[item.kind];
      group.name = 'Ground ' + item.kind;
      group.position.set(item.x, item.y + 0.015, item.z);
      group.rotation.y = item.x * 1.7;
      mesh.position.set(0, spec.ground, -spec.center);
      halo.rotation.x = -Math.PI / 2;
      halo.scale.setScalar(item.kind === 'stone' ? 1.3 : 2.5);
      group.add(mesh, halo); scene.add(group); ground.set(item, group);
    }
  }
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
    sync(bout, dt, highlightChair = false) {
      const blend = clamp(bout.carry / STEP, 0, 1);
      you.sync(bout.you, blend, clock);
      bout.bots.forEach((bot, i) => bots[i].sync(bot, blend, clock));
      if (chairView && bout.chair) chairView.update(bout.chair, blend, highlightChair);
      if (bout.jetpack && !drawPack) drawPack = makeJetpackView(scene, you.bones.trunk, 1.06 - LIMBS[0].center[1], you.outfit, calm);
      drawPack?.(bout.jetpack, dt);
      syncWeapons(bout.groundWeapons);
      flights(bout.bolts);
      drawFireballs(bout.fireballs);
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
          const item = models.drink.clone(),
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
      for (const [item, mesh] of thrown) {
        if (!bout.projectiles.includes(item)) { mesh.removeFromParent(); thrown.delete(item); }
      }
      for (const item of bout.projectiles) {
        let mesh = thrown.get(item);
        if (!mesh) {
          mesh = new THREE.Group();
          mesh.name = 'Thrown ' + item.kind;
          const model = models[item.kind].clone();
          model.position.z = -(WEAPONS[item.kind]?.center ?? 0);
          mesh.add(model); thrown.set(item, mesh); scene.add(mesh);
        }
        mesh.position.copy(item.body.previousPosition).lerp(item.body.position, blend);
        mesh.quaternion.copy(item.body.previousQuaternion).slerp(targetQuaternion.copy(item.body.quaternion), blend);
      }
      sparks.draw(dt);
      clock += dt;
      shake = Math.max(0, shake - 4.2 * dt);
    },
    reset(count = botCount, vehicle = hasChair) {
      configure(count, vehicle);
      drawPack?.(null, 0);
      shake = 0;
      sparks.clear();
    },
  };
}
