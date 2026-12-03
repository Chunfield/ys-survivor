import { YS_MODIFIERS } from './character-stats.mjs';

export const CAPACITY = 6;
export const WIN_SCORE = 5;
export const MAX_HP = 100;
export const SLOT_COLORS = ['#fcc879', '#89c2ff', '#e9a0cf', '#b0d58a', '#bfa8ff', '#70d8d4'];
export const CROSSBOW_FIRE_RATE_SCALE = 0.9, BOLT_IMPACT_GAIN = 1.32;
export const BOLT_SHOVE = 5.4 * BOLT_IMPACT_GAIN;
export const FIREBALL = { radius: 0.24, speed: 10.5, lifetime: 1.45, burstTime: 0.46, shove: 20, lift: 5.2, impulse: 100 };
export const CHANT_SECONDS = 2, CHANT_MOVE_SCALE = 0.2;
export const SHOVEL_CHARGE = Object.freeze({ seconds: 1.2, tapSeconds: 0.15, readyPhase: 0.29, knockback: 1.6, lift: 2 });

export function shovelCharge(heldSeconds = 0) {
  const { seconds, tapSeconds } = SHOVEL_CHARGE;
  if (heldSeconds + 1e-9 >= seconds) return 1;
  return Math.max(0, (heldSeconds - tapSeconds) / (seconds - tapSeconds));
}

export function shovelImpact(heldSeconds) {
  const charge = shovelCharge(heldSeconds);
  return { knockback: 1 + (SHOVEL_CHARGE.knockback - 1) * charge, lift: 1 + (SHOVEL_CHARGE.lift - 1) * charge };
}

export function usesAttackHold(kind) {
  return kind === 'spellbook' || kind === 'shovel';
}

export function advanceAttack(attack, duration, dt, animationDt = dt) {
  const rate = attack.kind === 'spellbook' && attack.age < CHANT_SECONDS ? 1 : YS_MODIFIERS.attackRate;
  attack.age += animationDt * rate;
  if (attack.charging) {
    attack.heldSeconds = Math.min(SHOVEL_CHARGE.seconds, (attack.heldSeconds ?? 0) + dt);
    attack.age = Math.min(attack.age, duration * SHOVEL_CHARGE.readyPhase);
  }
  return Math.min(1, attack.age / duration);
}
const CAST_CYCLE = CHANT_SECONDS + 0.42;
const CROSSBOW_CYCLE = 0.84 / CROSSBOW_FIRE_RATE_SCALE;
export const ATTACKS = {
  fist:   { duration: 0.30, from: 0.20, to: 0.65, damage: 25, reach: 0.95, impulse: 16 },
  branch: { duration: 0.48, from: 0.29, to: 0.70, damage: 34, reach: 1.55, impulse: 27 },
  stone:  { duration: 0.45, release: 0.52, damage: 38 },
  shovel: { duration: 0.70, from: 0.37, to: 0.71, damage: 39, reach: 1.82, impulse: 45 },
  crossbow: { duration: CROSSBOW_CYCLE, release: 0.252 / CROSSBOW_CYCLE, damage: 10 },
  spellbook: { duration: CAST_CYCLE, release: CHANT_SECONDS / CAST_CYCLE, damage: 32 },
  bajijia: { duration: 0.62, from: 0.34, to: 0.76, damage: 29, reach: 1.52, impulse: 30, shove: 7.6 },
};
// Wrist yaw for the wind-up, flick and follow-through of the flexible melee weapon.
export function bajijiaSwing(progress) {
  function ease(start, end) {
    const t = Math.max(0, Math.min(1, (progress - start) / (end - start)));
    return t * t * (3 - 2 * t);
  }
  return -0.32 - 0.98 * ease(0, 0.27) + 2.48 * ease(0.29, 0.61) - 1.50 * ease(0.67, 1);
}
export const BOLT_STACK_LIMIT = 6, BOLT_STACK_BONUS = 0.25;
export function chantProgress(kind, progress) {
  const release = ATTACKS.spellbook.release;
  return kind === 'spellbook' && progress + 1e-9 < release ? Math.max(0, progress / release) : null;
}
export const WEAPONS = {
  fist: { name: '徒手', action: '轻拳' },
  branch: {
    name: '树枝', action: '挥击', category: '近战',
    description: '出手轻快，树梢横扫身前。贴近对手时可以连续挥击。',
    center: 0.43, ground: 0.07, box: [0.075, 0.075, 0.52],
  },
  stone: {
    name: '石头', action: '投掷', category: '投掷',
    description: '把手里的石头投向对手。石头落地后可以再拾取。',
    center: 0, ground: 0.15,
  },
  shovel: {
    name: '铲子', action: '上挑', category: '近战',
    description: `轻点 J 普通上挑，按住 J 蓄力，松手出招。蓄力越久，推得越远，挑得越高。${SHOVEL_CHARGE.seconds} 秒蓄满，水平击退达到普通上挑的 ${SHOVEL_CHARGE.knockback} 倍，向上击飞力达到 ${SHOVEL_CHARGE.lift} 倍。蓄满后可继续按住等待出手。`,
    center: 0.50, ground: 0.09, box: [0.18, 0.08, 0.68],
  },
  crossbow: {
    name: '十字弩', action: '射箭', category: '远程',
    description: '移动中也能举弩射击，箭朝出手时的面向飞行。箭在远处轻微下坠，命中后留在角色身上。',
    center: 0.14, ground: 0.13, box: [0.45, 0.11, 0.38],
  },
  spellbook: {
    name: '魔法书', action: '长按吟唱', category: '魔法',
    description: `按住 J 吟唱 ${CHANT_SECONDS} 秒，期间可以缓步移动、转身瞄准。蓄满后向前发射火球，将对手向前上方击飞。提前松手会取消吟唱。饮料强化能加快吟唱，坐在轮椅上吟唱会自动刹车。`,
    center: 0.12, ground: 0.085, box: [0.31, 0.09, 0.21],
  },
  bajijia: {
    name: '八级甲', action: '甩击', category: '近战',
    description: '肉色硅胶假阳具，表面带有凸起的环纹和分叉纹路。挥腕横甩时，柔软的前端会慢半拍扫过，收手后还会回弹。',
    center: 0.50, ground: 0.178, box: [0.16, 0.16, 0.68],
  },
};
export const WEAPON_KINDS = Object.keys(WEAPONS).filter(kind => kind !== 'fist');

export function roomCode(value) {
  return typeof value === 'string' && /^[a-z0-9_-]{1,24}$/i.test(value) ? value.toUpperCase() : null;
}
