import assert from 'node:assert/strict';
import test from 'node:test';
import { WeaponInventory, disarmChance } from '../src/inventory.mjs';
import { CAMPAIGN, readUnlockedSlots, rewardWeaponSlots, stageCapacity } from '../src/campaign.mjs';

test('physical slots keep duplicate weapons separate, preserve holes and cannot overflow', () => {
  const inventory = new WeaponInventory(9);
  assert.deepEqual(inventory.slots, [null, null, null]);
  for (const kind of ['branch', 'stone', 'stone']) assert.ok(inventory.take(kind));
  assert.ok(inventory.full && !inventory.take('branch'));
  inventory.select('slot2');
  assert.equal(inventory.release(), 'stone');
  assert.deepEqual(inventory.slots, ['branch', null, 'stone']);
  assert.equal(inventory.release(), null);
  inventory.select('slot3');
  inventory.select('slot3');
  assert.equal(inventory.weapon, 'fist');
  assert.ok(!inventory.take('fist'));
  assert.ok(inventory.take('branch'));
  assert.equal(inventory.selected, 1);
  assert.deepEqual(inventory.slots, ['branch', 'branch', 'stone']);
  assert.deepEqual(new WeaponInventory().slots, [null]);
});

test('ground pickups fill empty slots first and exchange exactly the selected physical copy when full', () => {
  const belt = new WeaponInventory(3);
  assert.equal(belt.collectGround('stone'), null);
  assert.equal(belt.collectGround('branch'), null);
  assert.equal(belt.collectGround('stone'), null);
  belt.select('slot1');
  assert.equal(belt.collectGround('crossbow'), 'stone');
  assert.equal(belt.selected, 0);
  assert.deepEqual(belt.slots, ['crossbow', 'branch', 'stone']);
  belt.select('slot1');
  assert.equal(belt.collectGround('shovel'), undefined);
  assert.deepEqual(belt.slots, ['crossbow', 'branch', 'stone']);
  belt.select('slot2'); belt.release(); belt.select('slot1');
  assert.equal(belt.collectGround('spellbook'), null);
  assert.equal(belt.selected, 1);
  assert.deepEqual(belt.slots, ['crossbow', 'spellbook', 'stone']);
  assert.equal(belt.lastDisarm, null);
});

test('campaign unlocks survive new sessions, persist after earlier stages and fall back to session storage', t => {
  for (const name of ['localStorage', 'sessionStorage']) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, name), data = new Map();
    Object.defineProperty(globalThis, name, { configurable: true, value: {
      getItem: key => data.get(key) ?? null,
      setItem: (key, value) => data.set(key, value),
    } });
    t.after(() => {
      if (previous) Object.defineProperty(globalThis, name, previous);
      else delete globalThis[name];
    });
  }
  assert.deepEqual(CAMPAIGN.map(stage => stageCapacity(stage.number)), [1, 1, 2, 2, 3]);
  assert.equal(readUnlockedSlots(), 1);
  assert.equal(rewardWeaponSlots(1), 1);
  assert.equal(rewardWeaponSlots(2), 2);
  assert.equal(readUnlockedSlots(), 2);
  globalThis.localStorage.setItem = () => { throw Error('unavailable'); };
  assert.equal(rewardWeaponSlots(4), 3);
  assert.equal(rewardWeaponSlots(1), 3);
  assert.equal(readUnlockedSlots(), 3);
});

test('disarm odds independently increase with damage and impulse, with a chance to keep the weapon', () => {
  assert.equal(disarmChance(0, 0), 0);
  assert.ok(disarmChance(25, 0) > disarmChance(10, 0));
  assert.ok(disarmChance(0, 50) > disarmChance(0, 10));
  assert.ok(disarmChance(25, 50) > disarmChance(25, 10));
  assert.ok(disarmChance(1000, 1000) < 1);
});
