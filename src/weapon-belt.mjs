import { WEAPONS } from './weapons.mjs';

export function makeWeaponBelt(hud) {
  const cells = Array.from(hud.querySelectorAll('.slot'), button => ({
    button, icon: button.querySelector('.icon'), label: button.querySelector('.slot-name'),
  }));
  const discard = hud.querySelector('#discard-action'), notice = hud.querySelector('#weapon-loss');
  let seen = 0, until = 0;
  return function update({ slots, selected, lastDisarm }, locked, holdingDrink = false) {
    const count = lastDisarm?.count ?? 0;
    if (seen !== count) {
      seen = count;
      until = count ? performance.now() + 1450 : 0;
      if (count) notice.textContent = WEAPONS[lastDisarm.kind].name + '被击落';
    }
    if (until && performance.now() >= until) until = 0;
    if (notice.hidden !== !until) notice.hidden = !until;
    const emptyHand = selected < 0 && !holdingDrink;
    if (discard.hidden !== emptyHand) discard.hidden = emptyHand;
    if (discard.disabled !== locked) discard.disabled = locked;
    for (const [index, cell] of cells.entries()) {
      const { button, icon, label } = cell;
      const kind = slots[index], active = !!kind && selected === index;
      const hidden = index >= slots.length, disabled = locked || !kind;
      if (button.hidden !== hidden) button.hidden = hidden;
      if (button.disabled !== disabled) button.disabled = disabled;
      if (cell.kind === kind && cell.active === active) continue;
      cell.kind = kind; cell.active = active;
      button.classList.toggle('empty', !kind);
      button.setAttribute('aria-pressed', String(active));
      button.setAttribute('aria-label', '第 ' + (index + 1) + ' 格，' + (kind ? WEAPONS[kind].name : '空栏位'));
      icon.className = kind ? 'icon icon-' + kind : 'icon';
      label.textContent = kind ? WEAPONS[kind].name : '';
    }
  };
}
