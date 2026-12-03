import { duelInviteURL, roomURL } from './menu.mjs';

export function setupInvite(room, resetInput, duelRole) {
  const byId = id => document.getElementById(id);
  const dialog = byId('invite-dialog'), field = byId('room-url'), copy = byId('copy-room');
  const copyCode = byId('copy-room-code');
  copyCode.hidden = !duelRole;
  const url = duelRole ? duelInviteURL(location.href, room) : roomURL(location.href, room);
  byId('invite-open').addEventListener('click', () => {
    resetInput();
    const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
    byId('invite-info').textContent = duelRole
      ? '房间号 ' + room + '。朋友可以在主菜单输入号码，也可以打开下方链接加入。'
      : loopback
      ? '在本机另一个窗口打开此链接即可加入。其他设备使用终端显示的局域网地址。'
      : '在同一网络的其他设备或本机新窗口打开此链接即可加入。';
    field.value = url.href;
    copy.textContent = '复制链接';
    copyCode.textContent = '复制房间号';
    dialog.showModal();
  });
  byId('invite-close').addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', resetInput);
  field.addEventListener('click', () => field.select());
  copyCode.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(room);
      copyCode.textContent = '已复制房间号';
    } catch {
      field.focus();
      const start = url.href.indexOf('room=' + room) + 'room='.length;
      field.setSelectionRange(start, start + room.length);
      copyCode.textContent = '已选中房间号';
    }
  });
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
