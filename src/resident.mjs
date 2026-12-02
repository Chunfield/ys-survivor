import * as THREE from 'three';
import { RESIDENT, floorAt } from './world.mjs';
import { WEAPONS } from './weapons.mjs';

export function makeResident(scene, actor, resident, combat, resetInput) {
  const { player, weapons } = combat;
  const floor = floorAt(RESIDENT.x, RESIDENT.z);
  resident.root.rotation.y = 0.55;
  scene.add(resident.root);
  const dialog = document.getElementById('resident-dialog');
  const speech = document.getElementById('resident-speech'), gift = document.getElementById('claim-stone');
  const leave = document.getElementById('resident-leave');
  const npc = { id: 'resident', label: '与补给员交谈' };
  function nearest() {
    if (combat.busy || dialog.open) return null;
    const weapon = weapons.nearest(player);
    const distance = Math.hypot(player.x - RESIDENT.x, player.z - RESIDENT.z);
    if (Math.abs(player.y - floor) < 0.85 && distance < 1.65 &&
        (!weapon || distance < Math.hypot(weapon.marker.position.x - player.x, weapon.marker.position.z - player.z))) return npc;
    return weapon ? { id: weapon.id, label: '拾取' + WEAPONS[weapon.kind].name, weapon } : null;
  }
  function talk() {
    resetInput();
    gift.hidden = !weapons.hasReserve;
    speech.textContent = weapons.hasReserve
      ? 'YS，我给你留了一枚石头。'
      : '东边的装卸台上也有石头。走连接桥，或者从岸边跳过去。';
    dialog.showModal();
  }
  gift.addEventListener('click', () => {
    if (!dialog.open || !weapons.claimStone()) return;
    gift.hidden = true;
    speech.textContent = '石头拿好了。按 J 就能投出去。';
    leave.focus();
  });
  leave.addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', resetInput);
  const labels = [[actor, document.getElementById('ys-label')], [resident, document.getElementById('resident-label')]];
  const screen = new THREE.Vector3();
  function update(dt, camera, width, height) {
    const dx = player.x - RESIDENT.x, dz = player.z - RESIDENT.z;
    const facing = Math.hypot(dx,dz) < 2.9 ? Math.atan2(dx,dz) : 0.55;
    resident.tick(RESIDENT, floor, facing, 0, dt, 'fist', null);
    camera.updateMatrixWorld();
    for (const [character, label] of labels) {
      screen.copy(character.root.position);
      screen.y += character.height + 0.12;
      screen.project(camera);
      label.hidden = Math.abs(screen.x) > 1.03 || Math.abs(screen.y) > 1.03 || Math.abs(screen.z) > 1;
      if (!label.hidden) {
        const x = Math.round((screen.x+1) * width/2), y = Math.round((1-screen.y) * height/2);
        label.style.transform = 'translate(' + x + 'px,' + y + 'px) translate(-50%,-100%)';
      }
    }
  }
  function interact() {
    const choice = nearest();
    if (choice?.weapon) weapons.pickUp(player);
    else if (choice === npc) talk();
  }
  return { nearest, talk, interact, update, get blocked() { return dialog.open; } };
}
