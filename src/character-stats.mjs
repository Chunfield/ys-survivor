export const YS_STATS = Object.freeze({
  strength: 5, dexterity: 5, speed: 5, airControl: 5, toughness: 5,
});

export const STAT_LABELS = {
  strength: '力量', dexterity: '灵巧', speed: '移速', airControl: '空控', toughness: '韧性',
};

// Five points reproduce the original movement and combat tuning.
export const YS_MODIFIERS = Object.freeze({
  power: 1 + (YS_STATS.strength - 5) * 0.05,
  attackRate: 1 + (YS_STATS.dexterity - 5) * 0.04,
  moveSpeed: 1 + (YS_STATS.speed - 5) * 0.04,
  airSteering: 1 + (YS_STATS.airControl - 5) * 0.06,
  hitTaken: 1 - (YS_STATS.toughness - 5) * 0.04,
});
