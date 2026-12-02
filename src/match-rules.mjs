export const CAPACITY = 6;
export const WIN_SCORE = 5;
export const MAX_HP = 100;
export const START_STONES = 3;
export const SLOT_COLORS = ['#fcc879', '#89c2ff', '#e9a0cf', '#b0d58a', '#bfa8ff', '#70d8d4'];
export const ATTACKS = {
  fist:   { duration: 0.30, from: 0.20, to: 0.65, damage: 25, reach: 0.95 },
  branch: { duration: 0.48, from: 0.29, to: 0.70, damage: 34, reach: 1.55 },
  stone:  { duration: 0.45, release: 0.52, damage: 38 },
};

export function roomCode(value) {
  return typeof value === 'string' && /^[a-z0-9_-]{1,24}$/i.test(value) ? value.toUpperCase() : null;
}
