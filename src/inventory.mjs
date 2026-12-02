import { WEAPON_KINDS } from './match-rules.mjs';

export const MAX_WEAPON_SLOTS = 3;
export const IMPACT_COOLDOWN = 0.32;
export const SLOT_COMMANDS = ['slot1', 'slot2', 'slot3'];
export const isWeapon = kind => WEAPON_KINDS.includes(kind);

export function weaponCapacity(value) {
  const number = Number(value);
  return Number.isInteger(number) ? Math.max(1, Math.min(MAX_WEAPON_SLOTS, number)) : 1;
}

export class WeaponInventory {
  constructor(capacity = 1) {
    this.slots = Array(weaponCapacity(capacity)).fill(null);
    this.selected = -1;
    this.lastDisarm = null;
  }
  get weapon() { return this.slots[this.selected] ?? 'fist'; }
  get full() { return !this.slots.includes(null); }
  take(kind) {
    const empty = this.slots.indexOf(null);
    if (empty < 0 || !isWeapon(kind)) return false;
    this.slots[empty] = kind;
    this.selected = empty;
    return true;
  }
  // Ground pickups can exchange the selected slot. A holstered loadout has no exchange target.
  collectGround(kind) {
    if (this.take(kind)) return null;
    if (this.selected < 0 || !isWeapon(kind)) return undefined;
    const previous = this.weapon;
    this.slots[this.selected] = kind;
    return previous;
  }
  select(command) {
    if (command === 'fist') { this.selected = -1; return; }
    const index = SLOT_COMMANDS.indexOf(command);
    if (index >= 0 && this.slots[index]) this.selected = index === this.selected ? -1 : index;
    else if (isWeapon(command) && this.slots.includes(command)) this.selected = this.slots.indexOf(command);
  }
  release(disarmed = false) {
    if (this.selected < 0) return null;
    const kind = this.slots[this.selected];
    if (disarmed) this.lastDisarm = { kind, count: (this.lastDisarm?.count ?? 0) + 1 };
    this.slots[this.selected] = null;
    this.selected = -1;
    return kind;
  }
}

// Damage is measured in attack points, impulse in the arena's momentum units.
export function disarmChance(damage, impulse) {
  return Math.min(0.85, Math.max(0, damage) * 0.003 + Math.max(0, impulse) * 0.004);
}
