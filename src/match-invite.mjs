import { roomURL } from './menu.mjs';

export function setupInvite(room, resetInput) {
  const byId = id => document.getElementById(id);
  const dialog = byId('invite-dialog'), field = byId('room-url'), copy = byId('copy-room');
  const url = roomURL(location.href, room);
  byId('invite-open').addEventListener('click', () => {
    resetInput();
    const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
    byId('invite-info').textContent = loopback
      ? '在本机另一个窗口打开此链接即可加入。其他设备使用终端显示的局域网地址。'
      : '在同一网络的其他设备或本机新窗口打开此链接即可加入。';
    field.value = url.href;
    copy.textContent = '复制链接';
    dialog.showModal();
  });
  byId('invite-close').addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', resetInput);
  field.addEventListener('click', () => field.select());
  copy.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(url.href);
      copy.textContent = '已复制';
    } catch {
      field.focus();
      field.select();
      copy.textContent = '已选中链接';
    }
  });
  return dialog;
}
