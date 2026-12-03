import { CHANT_SECONDS, WEAPONS } from './match-rules.mjs';

export function groundPickupLabel(kind, full, held) {
  if (!full) return '拾取' + WEAPONS[kind].name;
  if (held === 'fist') return '先选中要替换的武器';
  return '换成' + WEAPONS[kind].name;
}

export function makePickupPrompt(button) {
  const label = button.querySelector('.label'), hint = button.querySelector('.hold-hint');
  return function show(tap = '', heldName = '', canTap = true) {
    const drop = heldName ? '长按放下' + heldName : '';
    const primary = tap && drop && canTap ? '点按' + tap : tap || drop;
    const secondary = tap && drop ? drop : '';
    const disabled = !drop && !(tap && canTap);
    if (button.hidden !== !primary) button.hidden = !primary;
    if (button.disabled !== disabled) button.disabled = disabled;
    button.classList.toggle('can-drop', !!drop);
    if (label.textContent !== primary) label.textContent = primary;
    if (hint.textContent !== secondary) hint.textContent = secondary;
    if (hint.hidden !== !secondary) hint.hidden = !secondary;
  };
}

export function showAttackAction(button, label, action, { chant: charge, duration = CHANT_SECONDS, shovel } = {}) {
  button.classList.toggle('chanting', charge != null);
  button.classList.toggle('charging-shovel', shovel != null);
  if (shovel != null) {
    const percent = Math.floor(100 * shovel);
    button.style.setProperty('--shovel-charge', percent + '%');
    action = shovel === 1 ? '蓄满 · 松手上挑' : '蓄力 ' + percent + '%';
  } else if (charge != null) {
    button.style.setProperty('--chant', Math.floor(100 * charge) + '%');
    const elapsed = Math.floor(charge * duration * 10 + 1e-8) / 10;
    action = `吟唱 ${elapsed.toFixed(1)} / ${Number(duration.toFixed(1))} 秒`;
  }
  if (label.textContent !== action) label.textContent = action;
}

export function makeWeaponBelt(hud) {
  const cells = Array.from(hud.querySelectorAll('.slot'), button => ({
    button, icon: button.querySelector('.icon'), label: button.querySelector('.slot-name'),
  }));
  const notice = hud.querySelector('#weapon-loss');
  let seen = 0, until = 0;
  return function update({ slots, selected, lastDisarm }, locked) {
    const count = lastDisarm?.count ?? 0;
    if (seen !== count) {
      seen = count;
      until = count ? performance.now() + 1450 : 0;
      if (count) notice.textContent = WEAPONS[lastDisarm.kind].name + '被击落';
    }
    if (until && performance.now() >= until) until = 0;
    if (notice.hidden !== !until) notice.hidden = !until;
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
