import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import * as THREE from 'three';
import { makeMover } from '../src/motion.mjs';
import { makeResident } from '../src/resident.mjs';
import { makeWeapons } from '../src/weapons.mjs';
import { START, GROUND, RESIDENT, floorAt } from '../src/world.mjs';

test('the cargo ramp and bridge are walkable, the open channel requires a jump', () => {
  const east = { x: 1, z: 0 }, north = { x: 0, z: -1 };
  function cross(x, z, input, frames, jump = false) {
    const mover = makeMover();
    Object.assign(mover.player, { x, z, y: floorAt(x, z) });
    if (jump) mover.requestJump();
    for (let i = 0; i < frames; i++) {
      if (mover.step(input, 1 / 60, 1, 0, 0).respawned) break;
    }
    return mover.player;
  }
  const ramp = cross(-3.35, 1.65, north, 52);
  assert.ok(ramp.grounded && ramp.z < -1.40 && ramp.y > GROUND + 1);
  const bridge = cross(3.65, 1.55, east, 39);
  assert.ok(bridge.grounded && bridge.x > 5.85 && bridge.y > GROUND);
  const jumping = cross(3.75, -0.25, east, 54, true);
  assert.ok(jumping.grounded && jumping.x > 5.85 && jumping.y === bridge.y);
  const falling = cross(3.75, -0.25, east, 100);
  assert.deepEqual([falling.x, falling.y, falling.z], [START.x, GROUND, START.z]);
});

test('the dock interaction key picks up weapons and opens the resident dialog without a bag store', async t => {
  class Element extends EventTarget {
    showModal() { this.open = true; }
    close() { this.open = false; this.dispatchEvent(new Event('close')); }
    focus() {}
  }
  const elements = new Map(['resident-dialog', 'resident-speech', 'claim-stone', 'resident-leave', 'resident-label', 'ys-label']
    .map(id => [id, new Element()]));
  const oldDocument = globalThis.document;
  globalThis.document = { getElementById: id => elements.get(id) ?? null };
  t.after(() => {
    if (oldDocument === undefined) delete globalThis.document;
    else globalThis.document = oldDocument;
  });
  const scene = new THREE.Scene(), weapons = makeWeapons(scene, new THREE.Group());
  const player = { ...START, y: GROUND };
  const character = () => ({ root: new THREE.Group(), height: 1.95 });
  const interaction = makeResident(scene, character(), character(), { player, weapons, busy: false }, () => {});
  interaction.interact();
  assert.equal(weapons.equipped, 'branch');
  Object.assign(player, { x: RESIDENT.x + 0.6, z: RESIDENT.z + 0.5 });
  interaction.interact();
  assert.equal(interaction.blocked, true);
  elements.get('claim-stone').dispatchEvent(new Event('click'));
  await Promise.resolve();
  assert.equal(weapons.count('stone'), 1);
  assert.equal(weapons.hasReserve, false);
  elements.get('resident-leave').dispatchEvent(new Event('click'));
  assert.equal(interaction.blocked, false);
});

test('the built dock page includes the weapon belt, both characters and the resident interaction', async () => {
  const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  assert.match(html, /aria-label="武器物品栏"/);
  for (const id of ['doll-bytes', 'supply-actor-data', 'resident-dialog', 'claim-stone']) {
    assert.ok(html.includes('id="' + id + '"'));
  }
  assert.doesNotMatch(html, /id="bag-(?:opener|panel)"/);
});
