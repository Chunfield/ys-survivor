// The three digits are stable equipment IDs in head, face, back order.
// The same code is used in local saves and multiplayer snapshots.
export const ORIGINAL_LOOK = '000';
export const LOOK_SLOTS = [
  { id: 'head', label: '头饰1', items: ['无', '工班安全帽', '救援鸭舌帽', '远洋水手帽', '恐龙头套', '南瓜头套', '恐龙头套2'] },
  { id: 'face', label: '面饰', items: ['无', '烟灰护目镜', '潜水泳镜', '黄铜圆镜'] },
  { id: 'back', label: '背饰', items: ['无', '帆布工具包', '救生圈', '斜背海图筒'] },
];
export const OUTFITS = [
  { code: ORIGINAL_LOOK, name: '原装 YS', colors: ['#aaa595', '#626b63', '#dbd1b6'] },
  { code: '111', name: '码头工班', colors: ['#f5b839', '#354b50', '#9e7044'] },
  { code: '222', name: '海湾救援', colors: ['#ea6447', '#328f95', '#fff0d2'] },
  { code: '333', name: '远洋领航', colors: ['#f1e6c9', '#263e58', '#bd9458'] },
];

const storageKey = 'ys-survivor.look.v1';
function valid(value) {
  return typeof value === 'string' && value.length === LOOK_SLOTS.length &&
    /^[0-9]+$/.test(value) && LOOK_SLOTS.every((slot, i) => Number(value[i]) < slot.items.length);
}

export function normalizeLook(value) {
  return valid(value) ? value : ORIGINAL_LOOK;
}

export function lookName(code) {
  return OUTFITS.find(outfit => outfit.code === code)?.name ?? '自定义搭配';
}

export function readLook() {
  for (const key of ['sessionStorage', 'localStorage']) {
    try {
      const value = globalThis[key].getItem(storageKey);
      if (valid(value)) return value;
    } catch { /* Storage may be restricted for offline files. */ }
  }
  return ORIGINAL_LOOK;
}

export function saveLook(code) {
  if (!valid(code)) return false;
  try {
    globalThis.localStorage.setItem(storageKey, code);
    try { globalThis.sessionStorage.removeItem(storageKey); } catch { /* Optional fallback. */ }
    return true;
  } catch {
    try { globalThis.sessionStorage.setItem(storageKey, code); return true; }
    catch { return false; }
  }
}
