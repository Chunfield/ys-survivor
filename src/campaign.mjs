import { BOUT_SURFACES, JUMP_ISLAND, RING_X, RING_Z, floorAt } from './world.mjs';
import { weaponCapacity } from './inventory.mjs';

function spawn(kind, offsetX, offsetZ) {
  const x = RING_X + offsetX, z = RING_Z + offsetZ;
  return { kind, x, z, y: floorAt(x, z, BOUT_SURFACES) };
}
const branch = (x, z) => spawn('branch', x, z);
const stone = (x, z) => spawn('stone', x, z);
const shovel = (x, z) => spawn('shovel', x, z);
const crossbow = (x, z) => spawn('crossbow', x, z);
const spellbook = (x, z) => spawn('spellbook', x, z);
const bajijia = (x, z) => spawn('bajijia', x, z);
const chair = (x, z) => spawn('wheelchair', x, z);
const jetpack = (x, z) => spawn('jetpack', x, z);
const islandX = (JUMP_ISLAND.x0 + JUMP_ISLAND.x1) / 2 - RING_X;

// All positions use the same walkable surfaces as the fighters and the minimap.
export const CAMPAIGN = [
  { name: '初次交手', weapons: [branch(-1.3, -2.5), branch(4.5, 1)], vehicles: [] },
  { name: '投石交锋', weapons: [stone(-3.3, -2), branch(1, 0), stone(6, -2.6), shovel(2.3, -2.3), stone(islandX, 0), bajijia(-3.9, 2.25)], vehicles: [] },
  { name: '车轮突围', weapons: [branch(-5, -2), stone(-1, -5), stone(5.5, -2), shovel(1.2, 1.8), crossbow(-2.4, 0.8), branch(islandX, 0), bajijia(3.7, -0.6)], vehicles: [chair(6.7, 1.5)] },
  { name: '高台争夺', weapons: [stone(-4, -1.5), branch(3.6, 2.8), stone(5, -5), branch(-7, 5), shovel(-3.3, 0.9), crossbow(islandX, -0.7), stone(islandX, 0.8), spellbook(2.5, -2), bajijia(-1.4, -2.1)], vehicles: [chair(-8.4, -2), jetpack(-4.7, 0.3)] },
  { name: '全员上阵', weapons: [branch(-4, 0.4), stone(-2.8, -3), shovel(4, 2.8), crossbow(5, -5), stone(-7, 5), crossbow(islandX, 0.8), shovel(-1.2, 2.1), stone(islandX, -0.8), spellbook(-2.4, 0.8), bajijia(-4.4, 2.6)], vehicles: [chair(8.5, -0.8), jetpack(-4.7, -1.3)] },
].map((stage, i) => ({
  ...stage, number: i + 1,
  enemy: {
    attackInterval: (124 - 3 * i) / 100,
    moveSpeed: (92 + i) / 100,
    power: (90 + i) / 100,
  },
}));

export function campaignStage(value = 1) {
  const n = Number(value);
  return CAMPAIGN[Number.isInteger(n) ? Math.max(0, Math.min(CAMPAIGN.length - 1, n - 1)) : 0];
}

export function stageCapacity(level) {
  return weaponCapacity(Math.ceil(level / 2));
}

const capacityKey = 'ys-brawl.weapon-slots.v1';
export function readUnlockedSlots() {
  let slots = 1;
  for (const name of ['localStorage', 'sessionStorage']) {
    try { slots = Math.max(slots, weaponCapacity(globalThis[name].getItem(capacityKey))); }
    catch { /* Offline files may restrict storage. */ }
  }
  return slots;
}

export function rewardWeaponSlots(level) {
  const slots = Math.max(readUnlockedSlots(), stageCapacity(level + 1));
  for (const name of ['localStorage', 'sessionStorage']) {
    try { globalThis[name].setItem(capacityKey, String(slots)); break; }
    catch { /* Try session storage if persistent storage is unavailable. */ }
  }
  return slots;
}

export function afterBattle(stage, winner) {
  if (winner !== 'you') return { level: stage.number, action: '重试本关', title: winner === 'draw' ? '同时出界' : 'YS 掉下了浮台' };
  if (stage.number === CAMPAIGN.length) return { level: 1, action: '再战第一关', title: '五关全部通关！' };
  return { level: stage.number + 1, action: '进入下一关', title: '第 ' + stage.number + ' 关胜利' };
}
