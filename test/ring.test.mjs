import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { RaycastResult, Vec3 } from 'cannon-es';
import * as THREE from 'three';
import { makeActor } from '../src/actor.mjs';
import { makeWearer } from '../src/accessories.mjs';
import { makeMover } from '../src/motion.mjs';
import { RingBout } from '../src/ring-bout.mjs';
import { FLOOR_GROUP, STEP, impact, makeRingWorld } from '../src/ring-physics.mjs';
import { makeRingView } from '../src/ring-view.mjs';
import { addEnvironment } from '../src/scenery.mjs';
import {
  GROUND,
  START,
  WATER,
  RING_DECK,
  JUMP_ISLAND,
  RING_X,
  RING_Z,
  BOUT_SURFACES,
  DOCK_SURFACES,
  PRACTICE_SURFACES,
  floorAt,
  seededRandom,
} from '../src/world.mjs';

const still = { x: 0, z: 0, commands: [] };

function quietBout() {
  const bout = new RingBout();
  bout.brain.think = () => still;
  while (bout.phase === 'ready') bout.tick(still);
  return bout;
}

function place(fighter, x, coreY, z) {
  const offset = new Vec3(x, coreY, z).vsub(fighter.core.position);
  for (const body of Object.values(fighter.parts)) {
    body.position.vadd(offset, body.position);
    body.previousPosition.copy(body.position);
    body.aabbNeedsUpdate = true;
  }
  fighter.readPose();
}

test('each scene draws the same ground it collides with, with open water in place of the other map', t => {
  // Textures need a canvas to initialise. The scene meshes and both raycasts are real.
  const original = globalThis.document;
  const ink = new Proxy({}, { get: () => () => {} });
  globalThis.document = { createElement: () => ({ getContext: () => ink }) };
  t.after(() => { if (original) globalThis.document = original; else delete globalThis.document; });

  const { world } = makeRingWorld();
  const channel = (RING_DECK.x1 + JUMP_ISLAND.x0) / 2;
  const points = [[START.x, START.z], [channel, 0.75], [RING_X, RING_Z], [-8.8,-5.5],
    ...BOUT_SURFACES.slice(1).map(s => [(s.x0 + s.x1) / 2, (s.z0 + s.z1) / 2])];
  for (const [inRing, practice] of [[true, false], [false, false], [false, true]]) {
    const scene = new THREE.Scene();
    const { surfaces } = addEnvironment(scene, new THREE.Vector3(), inRing, practice);
    assert.equal(surfaces, inRing ? BOUT_SURFACES : practice ? PRACTICE_SURFACES : DOCK_SURFACES);
    assert.equal(scene.getObjectByName(inRing ? 'quay' : 'arena'), undefined);
    scene.updateMatrixWorld(true);
    for (const [x, z] of points) {
      const expected = floorAt(x, z, surfaces);
      const ray = new THREE.Raycaster(new THREE.Vector3(x, 10, z), new THREE.Vector3(0, -1, 0));
      const [hit] = ray.intersectObjects(scene.children);
      assert.ok(Math.abs(hit.point.y - (Number.isFinite(expected) ? expected : WATER)) < 0.0001);
      if (inRing) {
        const contact = new RaycastResult();
        world.raycastClosest(new Vec3(x, 10, z), new Vec3(x, -5, z), { collisionFilterMask: FLOOR_GROUP }, contact);
        assert.equal(contact.hasHit, Number.isFinite(expected));
        if (contact.hasHit) assert.ok(Math.abs(contact.hitPointWorld.y - expected) < 0.0001);
      }
    }
  }
});

test('walking off the old gangway entrance drops YS into the water and respawns on the practice quay', () => {
  const mover = makeMover();
  Object.assign(mover.player, { x: DOCK_SURFACES[0].x0 + 0.35, z: 0.75 });
  for (let i = 0; i < 90; i++) {
    if (mover.step({ x: -1, z: 0 }, 1 / 60, 1, 0, -Math.PI / 2).respawned) break;
  }
  assert.deepEqual([mover.player.x, mover.player.y, mover.player.z], [START.x, GROUND, START.z]);
});

test('a real AI wins against an idle player, and a player can win the rematch using the normal branch input', () => {
  const bout = new RingBout(seededRandom(940));
  for (let i = 0; i < 1800 && !bout.winner; i++) bout.advance(still, STEP);
  assert.equal(bout.winner, 'bot');
  assert.ok(bout.hits.some((hit) => hit.onPlayer && hit.kind === 'heavy'));
  bout.reset();
  assert.equal(bout.phase, 'ready');
  assert.equal(bout.winner, null);
  assert.equal(bout.hits.length, 0);
  assert.equal(bout.projectiles.length, 0);
  assert.equal(bout.world.bodies.length, 14);
  assert.ok(bout.world.bodies.includes(bout.chair.body));
  assert.equal(bout.world.constraints.length, 10);
  assert.equal(bout.you.weapon, 'fist');
  assert.deepEqual(bout.you.inventory.slots, [null]);
  bout.groundWeapons = [{ kind: 'branch', ...bout.you.player }];
  bout.random = () => 0.99; // Keep the branch for this sustained combat trial.
  for (let i = 0; i < 40 / STEP && !bout.winner; i++) {
    const dx = bout.bot.player.x - bout.you.player.x,
      dz = bout.bot.player.z - bout.you.player.z,
      distance = Math.hypot(dx, dz);
    const moving = distance >= 0.72;
    bout.advance(
      {
        x: moving ? dx / distance : 0,
        z: moving ? dz / distance : 0,
        commands: i % 32 !== 0 ? [] : bout.you.weapon === 'fist' ? ['pickup'] : distance < 1.65 ? ['tap'] : [],
      },
      STEP,
    );
  }
  assert.equal(bout.winner, 'you');
  assert.ok(bout.hits.some((hit) => !hit.onPlayer && hit.kind === 'branch'));
  for (let i = 0; i < 200; i++) bout.tick(still);
  assert.equal(bout.winner, 'you');
});

test('a glancing blow twists a joint, sweeps slide farther than punches, and a fallen fighter recovers on deck', () => {
  function trial(kind, side = 1) {
    const bout = quietBout(),
      f = bout.bot;
    place(f, RING_X, f.core.position.y, RING_Z);
    const head = f.parts.head,
      point = head.position.vadd(new Vec3(side * 0.15, 0.05, 0.04));
    const start = f.core.position.clone();
    impact(f, bout.you, kind, { body: head, point }, { x: 0, z: 1 });
    const speed = f.core.velocity.length(),
      spin = f.core.angularVelocity.y;
    assert.ok(head.velocity.distanceTo(f.core.velocity) > 0.6);
    let tilt = 1,
      travel = 0;
    for (let i = 0; i < 210; i++) {
      bout.tick(still);
      travel = Math.max(travel, Math.hypot(f.core.position.x - start.x, f.core.position.z - start.z));
      tilt = Math.min(tilt, f.upright);
    }
    return { tilt, travel, speed, spin, finalTilt: f.upright, winner: bout.winner };
  }
  const fist = trial('fist'),
    other = trial('fist', -1),
    branch = trial('branch'),
    heavy = trial('heavy');
  assert.ok(fist.spin * other.spin < 0);
  assert.ok(branch.speed > fist.speed && heavy.speed > branch.speed);
  assert.ok(branch.travel > fist.travel + 0.7);
  assert.ok(branch.tilt < 0.45 && branch.finalTilt > 0.9);
  assert.equal(branch.winner, null);
});

test('a thrown stone travels under gravity, hits a body once, lands, and is recovered through the pickup command', () => {
  const bout = quietBout();
  bout.you.inventory.take('stone');
  bout.tick({ ...still, commands: ['attack'] });
  let up = false,
    down = false;
  for (let i = 0; i < 160; i++) {
    bout.tick(still);
    const r = bout.projectiles[0];
    if (r?.body.velocity.y > 1) up = true;
    if (r?.body.velocity.y < -1) down = true;
    if (r?.landed) break;
  }
  assert.ok(up && down);
  assert.equal(bout.hits.filter((h) => h.kind === 'stone' && !h.onPlayer).length, 1);
  const rock = bout.projectiles[0];
  assert.ok(rock.landed);
  assert.equal(bout.you.stones, 0);
  assert.notEqual(bout.nearestPickup(bout.you)?.item, rock);
  place(bout.you, rock.body.position.x, RING_DECK.y + 0.88, rock.body.position.z - 0.38);
  bout.tick({ ...still, commands: ['pickup'] });
  assert.equal(bout.you.stones, 1);
  assert.equal(bout.projectiles.length, 0);
  assert.equal(bout.world.bodies.includes(rock.body), false);
});

test('walking past the painted line in the air is recoverable; an actual fall or simultaneous fall decides the bout', () => {
  const bout = quietBout();
  place(bout.you, RING_DECK.x0 - 0.2, RING_DECK.y + 2.5, RING_Z);
  bout.tick(still);
  assert.equal(bout.phase, 'fight');
  place(bout.you, RING_X, RING_DECK.y + 1.4, RING_Z);
  for (let i = 0; i < 70; i++) bout.tick(still);
  assert.equal(bout.phase, 'fight');
  place(bout.you, RING_DECK.x0 - 2, RING_DECK.y - 0.6, RING_Z);
  place(bout.bot, RING_DECK.x1 + 2, RING_DECK.y - 0.6, RING_Z);
  bout.tick(still);
  assert.equal(bout.winner, 'draw');
});

test('fixed physics steps agree across frame rates and preserve a short command between frames', () => {
  const run = (rate) => {
    const bout = new RingBout();
    for (let i = 0; i < rate * 3; i++) bout.advance(still, 1 / rate);
    return bout;
  };
  const slow = run(30),
    fast = run(120);
  assert.ok(slow.bot.core.position.distanceTo(fast.bot.core.position) < 0.0001);
  const bout = quietBout();
  bout.you.inventory.take('branch');
  bout.advance({ ...still, commands: ['attack'] }, STEP / 3);
  assert.equal(bout.you.attack, null);
  bout.advance(still, STEP * 0.7);
  assert.equal(bout.you.attack.kind, 'branch');
});

test('the long dinosaur hood has two extended square jaw tips and preserves other equipped items', () => {
  const body = new THREE.Group(), outfit = makeWearer(body);
  outfit.wear('432');
  const shortHood = body.getObjectByName('恐龙头套');
  const shortReach = new THREE.Box3().setFromObject(shortHood).max.z;
  const glasses = body.getObjectByName('黄铜圆镜'), buoy = body.getObjectByName('救生圈');
  outfit.wear('632');
  const hood = body.getObjectByName('恐龙头套2');
  assert.equal(shortHood.parent, null);
  assert.equal(body.getObjectByName('黄铜圆镜'), glasses);
  assert.equal(body.getObjectByName('救生圈'), buoy);
  hood.updateWorldMatrix(true, true);
  for (const y of [1.77, 1.49]) {
    const tips = [-0.19, 0, 0.19].map(x => {
      const ray = new THREE.Raycaster(new THREE.Vector3(x, y, 1.4), new THREE.Vector3(0, 0, -1));
      return ray.intersectObject(hood)[0].point.z;
    });
    assert.ok(Math.min(...tips) > 2 * shortReach);
    assert.ok(Math.max(...tips) - Math.min(...tips) < 0.015);
  }
});

test('the actual YS photo skin and plain AI mesh follow separate articulated bodies', async (t) => {
  const oldSelf = globalThis.self,
    oldBitmap = globalThis.createImageBitmap;
  globalThis.self = globalThis;
  globalThis.createImageBitmap = async () => ({ width: 2048, height: 2048, close() {} });
  t.after(() => {
    if (oldSelf === undefined) delete globalThis.self;
    else globalThis.self = oldSelf;
    if (oldBitmap === undefined) delete globalThis.createImageBitmap;
    else globalThis.createImageBitmap = oldBitmap;
  });
  const bytes = await readFile(new URL('../photo-doll.glb', import.meta.url));
  const actor = await makeActor(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
  actor.outfit.wear('132');
  const scene = new THREE.Scene(),
    bout = quietBout(),
    view = makeRingView(scene, actor, false);
  for (const [code, name] of [['432', '恐龙头套'], ['532', '南瓜头套']]) {
    actor.outfit.wear(code);
    view.you.outfit.wear(code);
    const hood = view.you.bones.head.getObjectByName(name);
    assert.equal(hood.children[0].geometry, actor.body.getObjectByName(name).children[0].geometry);
    assert.ok(view.you.bones.head.getObjectByName('黄铜圆镜'));
    assert.ok(view.you.bones.trunk.getObjectByName('救生圈'));
    assert.equal(view.bot.root.getObjectByName(name), undefined);
    hood.updateWorldMatrix(true, true);
    for (const x of [-0.22, 0, 0.22]) {
      const ray = new THREE.Raycaster(new THREE.Vector3(x, 1.65, 0.8), new THREE.Vector3(0, 0, -1), 0, 0.64);
      assert.equal(ray.intersectObject(hood).length, 0, 'the hood opening must clear the face and lenses');
    }
  }
  actor.outfit.wear('132');
  const dockHat = actor.body.getObjectByName('工班安全帽');
  actor.outfit.wear('130');
  assert.equal(actor.body.getObjectByName('工班安全帽'), dockHat);
  assert.equal(actor.body.getObjectByName('救生圈'), undefined);
  view.you.outfit.wear('132');
  const hat = view.you.bones.head.getObjectByName('工班安全帽');
  const buoy = view.you.bones.trunk.getObjectByName('救生圈');
  assert.ok(view.you.bones.head.getObjectByName('黄铜圆镜'));
  assert.equal(view.bot.root.getObjectByName('工班安全帽'), undefined);
  assert.notEqual(hat, dockHat);
  assert.equal(hat.children[0].geometry, dockHat.children[0].geometry);
  assert.ok(hat.getWorldPosition(new THREE.Vector3()).distanceTo(actor.body.worldToLocal(dockHat.getWorldPosition(new THREE.Vector3()))) < 1e-6);
  const restHat = hat.position.clone(), restBuoy = buoy.position.clone();
  view.sync(bout, STEP);
  const mesh = (doll) => doll.root.children.find((node) => node.isSkinnedMesh);
  const player = mesh(view.you),
    bot = mesh(view.bot);
  assert.ok(player.material.map);
  assert.equal(bot.material.map, null);
  assert.equal(player.geometry, bot.geometry);
  assert.notEqual(player.skeleton, bot.skeleton);
  const weights = player.geometry.getAttribute('skinWeight');
  for (let i = 0; i < weights.count; i++)
    assert.ok(Math.abs(weights.getX(i) + weights.getY(i) + weights.getZ(i) + weights.getW(i) - 1) < 1e-5);
  const part = bout.bot.parts.leftArm;
  impact(bout.bot, bout.you, 'branch', { body: part, point: part.position.clone() }, { x: 1, z: 0.2 });
  for (let i = 0; i < 26; i++) {
    bout.advance(still, STEP);
    view.sync(bout, STEP);
  }
  scene.updateMatrixWorld(true);
  assert.ok(hat.getWorldPosition(new THREE.Vector3()).distanceTo(view.you.bones.head.localToWorld(restHat)) < 1e-6);
  assert.ok(buoy.getWorldPosition(new THREE.Vector3()).distanceTo(view.you.bones.trunk.localToWorld(restBuoy)) < 1e-6);
  assert.ok(view.bot.bones.leftArm.position.distanceTo(part.previousPosition) < 0.001);
  const arm = view.bot.bones.leftArm.quaternion,
    trunk = view.bot.bones.trunk.quaternion;
  assert.ok(arm.angleTo(trunk) > 0.15);
  const worldVertex = bot.getVertexPosition(0, new THREE.Vector3());
  assert.ok(worldVertex.distanceTo(bout.bot.core.position) < 2.5);

  const equipment = quietBout();
  view.sync(equipment, STEP);
  const aura = view.you.root.getObjectByName('Golden energy aura'),
    can = view.you.root.getObjectByName('Energy drink');
  assert.ok(scene.getObjectByName('Wheelchair'));
  assert.ok(!can.visible && !aura.visible);
  const pickupCount = () => scene.children.filter((node) => node.name === 'Drink pickup').length;
  assert.equal(pickupCount(), equipment.drinks.cans.length);
  equipment.advance({ ...still, commands: ['pickup', 'attack'], attackHeld: true }, STEP);
  for (let i = 0; i < 118; i++) equipment.advance({ ...still, attackHeld: true }, STEP);
  view.sync(equipment, STEP);
  assert.ok(can.visible && !aura.visible && can.position.distanceTo(view.you.bones.head.position) < 0.68);
  assert.equal(pickupCount(), 1);
  for (let i = 0; i < 450 && equipment.you.drinking; i++)
    equipment.advance({ ...still, attackHeld: true }, STEP);
  view.sync(equipment, STEP);
  assert.ok(!can.visible && aura.visible && aura.position.distanceTo(view.you.bones.trunk.position) < 1);
  const before = aura.children[0].geometry.getAttribute('position').version;
  view.sync(equipment, STEP);
  assert.ok(aura.children[0].geometry.getAttribute('position').version > before);
  const chair = equipment.chair,
    shin = view.you.root.getObjectByName('rightShin');
  const p = chair.body.position;
  place(equipment.you, p.x - 1.12, RING_DECK.y + 0.88, p.z);
  assert.ok(chair.toggle(equipment.you, equipment.bot));
  for (let i = 0; i < 38; i++) equipment.advance(still, STEP);
  view.sync(equipment, STEP);
  assert.ok(shin.quaternion.angleTo(view.you.bones.rightLeg.quaternion) > 1.1);
  assert.ok(chair.toggle(equipment.you, equipment.bot));
  view.sync(equipment, STEP);
  assert.ok(shin.quaternion.angleTo(view.you.bones.rightLeg.quaternion) < 1e-5);
  equipment.reset();
  view.sync(equipment, STEP);
  assert.equal(aura.visible, false);
});
