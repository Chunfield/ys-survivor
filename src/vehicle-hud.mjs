import { JET_FUEL_CAPACITY } from './jetpack.mjs';

export function makeVehicleHud(hud) {
  const use = hud.querySelector('#vehicle-action'), useLabel = use.querySelector('.label');
  const jump = hud.querySelector('#jump-action').querySelector('.label');
  const dash = hud.querySelector('#dash-action'), dashLabel = dash.querySelector('.label');
  const fuel = hud.querySelector('#fuel-readout'), meter = hud.querySelector('#jet-fuel');
  const caption = fuel.querySelector('label'), value = hud.querySelector('#fuel-value');
  function label(node, text) { if (node.textContent !== text) node.textContent = text; }
  return (pack, vehicle, canUse) => {
    use.hidden = !vehicle;
    use.disabled = !canUse;
    if (vehicle) {
      const action = vehicle === pack ? (pack.equipped ? '卸下喷气背包' : '穿上喷气背包') :
        (vehicle.rider ? '下车' : '坐上轮椅');
      label(useLabel, action);
    }
    fuel.hidden = !pack?.equipped;
    const seated = Boolean(vehicle?.rider);
    label(dashLabel, seated ? '长按冲撞' : '短冲');
    dash.classList.toggle('mounted', seated);
    if (seated) dash.style.setProperty('--charge', Math.round(vehicle.charge * 100) + '%');
    label(jump, !pack?.equipped || pack.fuel <= 0 ? '跳跃' : pack.thrusting ? '喷射中' : '长按飞行');
    if (fuel.hidden) return;
    const percent = Math.ceil(100 * pack.fuel / JET_FUEL_CAPACITY);
    label(caption, percent ? '喷气燃料' : '燃料耗尽');
    meter.value = percent;
    fuel.classList.toggle('low', percent <= 25);
    label(value, percent + '%');
  };
}
