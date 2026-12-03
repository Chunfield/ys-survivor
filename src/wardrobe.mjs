import { LOOK_SLOTS, OUTFITS, lookName, readLook, saveLook } from './appearance.mjs';
import { YS_STATS, STAT_LABELS } from './character-stats.mjs';

export function setupWardrobe(createPreview) {
  const byId = id => document.getElementById(id);
  const opener = byId('choose-outfit'), dialog = byId('wardrobe'), equipped = byId('equipped-look');
  const turn = byId('turn-outfit'), notice = byId('preview-notice'), message = byId('wardrobe-message');
  const sets = [], slots = [];
  let saved = readLook(), draft = saved, back = false, preview, loading = false;
  equipped.textContent = lookName(saved);

  function refresh() {
    byId('fitting-name').textContent = lookName(draft);
    sets.forEach((button, i) => button.setAttribute('aria-pressed', String(OUTFITS[i].code === draft)));
    slots.forEach(({ buttons }, i) => buttons.forEach((button, j) => {
      button.setAttribute('aria-pressed', String(Number(draft[i]) === j));
    }));
    preview?.wear(draft);
  }
  function choose(code) {
    draft = code;
    message.textContent = '';
    refresh();
    preview?.side(back);
  }
  function button(name, click) {
    const element = document.createElement('button');
    element.type = 'button';
    element.textContent = name;
    element.addEventListener('click', click);
    return element;
  }
  function showSlot(index) {
    slots.forEach(({ tab, panel }, i) => {
      const active = i === index;
      tab.setAttribute('aria-selected', String(active));
      tab.tabIndex = active ? 0 : -1;
      panel.hidden = !active;
    });
    back = LOOK_SLOTS[index].id === 'back';
    preview?.side(back);
  }
  function tabKey(event, index) {
    const last = slots.length - 1;
    const targets = { ArrowRight: (index + 1) % slots.length, ArrowLeft: (index + last) % slots.length, Home: 0, End: last };
    const next = targets[event.key];
    if (typeof next !== 'number') return;
    event.preventDefault();
    showSlot(next);
    slots[next].tab.focus();
  }
  function buildChoices() {
    const stats = byId('ys-stats');
    for (const [key, value] of Object.entries(YS_STATS)) {
      const stat = document.createElement('div'), name = document.createElement('dt'), points = document.createElement('dd');
      name.textContent = STAT_LABELS[key]; points.textContent = String(value);
      stat.append(name, points); stats.append(stat);
    }
    for (const outfit of OUTFITS) {
      const choice = button(outfit.name, () => choose(outfit.code));
      const colors = document.createElement('span');
      colors.className = 'outfit-swatches'; colors.setAttribute('aria-hidden', 'true');
      for (const color of outfit.colors) {
        const chip = document.createElement('i'); chip.style.backgroundColor = color; colors.append(chip);
      }
      choice.prepend(colors);
      byId('outfit-presets').append(choice);
      sets.push(choice);
    }
    LOOK_SLOTS.forEach((slot, i) => {
      const tab = button(slot.label, () => showSlot(i));
      const panel = document.createElement('div');
      tab.id = 'outfit-tab-' + slot.id;
      panel.id = 'outfit-panel-' + slot.id;
      panel.className = 'outfit-options';
      tab.setAttribute('role', 'tab');
      tab.setAttribute('aria-controls', panel.id);
      panel.setAttribute('role', 'tabpanel');
      panel.setAttribute('aria-labelledby', tab.id);
      tab.addEventListener('keydown', event => tabKey(event, i));
      const buttons = slot.items.map((name, j) => {
        const choice = button(name, () => choose(draft.slice(0, i) + j + draft.slice(i + 1)));
        panel.append(choice);
        return choice;
      });
      byId('outfit-tabs').append(tab);
      byId('outfit-slots').append(panel);
      slots.push({ tab, panel, buttons });
    });
  }
  async function showPreview() {
    if (preview) { preview.open(draft, back); return; }
    if (loading) return;
    loading = true;
    notice.hidden = false;
    notice.textContent = '正在载入试戴模型…';
    try {
      preview = await createPreview(byId('outfit-model'));
      notice.hidden = true;
      turn.disabled = false;
      if (dialog.open) preview.open(draft, back);
    } catch {
      notice.textContent = '3D 试戴未能载入，仍可选择并穿戴饰品。';
    } finally { loading = false; }
  }
  function syncSaved() {
    saved = readLook();
    equipped.textContent = lookName(saved);
  }
  opener.addEventListener('click', () => {
    syncSaved();
    draft = saved;
    if (!sets.length) buildChoices();
    message.textContent = '';
    dialog.showModal();
    showSlot(0);
    refresh();
    showPreview();
  });
  turn.addEventListener('click', () => preview?.turn());
  for (const id of ['wardrobe-cancel', 'wardrobe-close']) byId(id).addEventListener('click', () => dialog.close());
  byId('wear-outfit').addEventListener('click', () => {
    if (!saveLook(draft)) {
      message.textContent = '装扮未保存。请允许此页面使用本地存储后重试。';
      return;
    }
    syncSaved();
    dialog.close();
  });
  dialog.addEventListener('close', () => {
    if (dialog.open) return;
    preview?.close();
    opener.focus({ preventScroll: true });
  });
  globalThis.addEventListener?.('pageshow', syncSaved);
  globalThis.addEventListener?.('storage', syncSaved);
}
