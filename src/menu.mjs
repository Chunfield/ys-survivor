import { roomCode } from './match-rules.mjs';
import { sparringCount } from './world.mjs';
import { campaignStage } from './campaign.mjs';

const LOCAL_SERVER = 'http://127.0.0.1:4173/';
const PAGES = 'https://chunfield.github.io/ys-survivor/';
const isHttp = url => url.protocol === 'http:' || url.protocol === 'https:';

export function gameRoute(href, pageState) {
  const url = new URL(href);
  const room = isHttp(url) ? roomCode(url.searchParams.get('room')) : null;
  if (url.searchParams.get('mode') === 'duel') {
    if (!room || !isDuelCode(room)) return { mode: 'menu', room: null };
    const host = url.hash === '#host' || pageState?.duelHost === room;
    return { mode: 'online', room, duelRole: host ? 'host' : 'guest' };
  }
  if (room) return { mode: 'online', room };
  if (url.searchParams.get('mode') === 'solo') {
    const area = url.searchParams.get('area');
    // Carry old sparring bookmarks with an explicit opponent count into practice.
    if (area === 'dock' || (area !== 'campaign' && url.searchParams.has('bots'))) return { mode: 'solo', area: 'dock', room: null };
    return { mode: 'solo', area: 'campaign', level: campaignStage(url.searchParams.get('level')).number, room: null };
  }
  return { mode: 'menu', room: null };
}

export function menuURL(href) {
  const url = new URL(href);
  url.search = '';
  url.hash = '';
  return url;
}

export function soloURL(href, opponents = 1, area = 'ring') {
  const url = menuURL(href);
  url.searchParams.set('mode', 'solo');
  if (area === 'dock') url.searchParams.set('area', 'dock');
  else {
    const count = sparringCount(opponents);
    if (count !== 1) url.searchParams.set('bots', String(count));
  }
  return url;
}

export function campaignURL(href, level = 1) {
  const url = menuURL(href);
  url.searchParams.set('mode', 'solo');
  url.searchParams.set('area', 'campaign');
  url.searchParams.set('level', String(campaignStage(level).number));
  return url;
}

export function roomURL(href, code) {
  const normalized = roomCode(code);
  if (!normalized) throw new TypeError('无效的房间号');
  const base = menuURL(href);
  const url = isHttp(base) ? base : new URL(LOCAL_SERVER);
  url.searchParams.set('room', normalized);
  return url;
}

export function newRoomCode() {
  return 'YS-' + crypto.getRandomValues(new Uint32Array(1))[0].toString(36).toUpperCase();
}

function isDuelCode(value) {
  return typeof value === 'string' && /^[0-9]{6}$/.test(value);
}

export function duelURL(href, code, role = 'guest') {
  if (!isDuelCode(code)) throw new TypeError('请输入六位数字房间号');
  const url = roomURL(isHttp(new URL(href)) ? href : PAGES, code);
  url.searchParams.set('mode', 'duel');
  if (role === 'host') url.hash = 'host';
  return url;
}

export function duelInviteURL(href, code) {
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(new URL(href).hostname);
  return duelURL(local ? PAGES : href, code);
}

export function newDuelURL(href) {
  const number = crypto.getRandomValues(new Uint32Array(1))[0] % 1000000;
  return duelURL(href, String(number).padStart(6, '0'), 'host');
}

export function setupPlayMenu(solo, onOpen) {
  const dialog = document.getElementById('play-menu');
  const opener = document.getElementById('play-menu-open');
  const resume = document.getElementById('play-resume');
  if (!solo) {
    document.getElementById('play-menu-title').textContent = '对局菜单';
    document.getElementById('play-menu-online').hidden = false;
  }
  function open() {
    if (document.querySelector('dialog[open]')) return;
    dialog.showModal();
    onOpen();
    opener.setAttribute('aria-expanded', 'true');
    resume.focus({ preventScroll: true });
  }
  opener.addEventListener('click', open);
  resume.addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => {
    if (dialog.open) return;
    opener.setAttribute('aria-expanded', 'false');
    const result = document.getElementById('bout-result');
    document.getElementById(result.hidden ? 'game' : 'bout-again').focus({ preventScroll: true });
  });
  window.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing ||
        event.altKey || event.ctrlKey || event.metaKey) return;
    // Native dialogs such as room invitations handle their own Escape key.
    if (!dialog.open && document.querySelector('dialog[open]')) return;
    event.preventDefault();
    if (event.repeat) return;
    if (dialog.open) dialog.close();
    else open();
  });
  return {
    get open() { return dialog.open; },
    get paused() { return solo && dialog.open; },
  };
}

export function setupMenu(href, navigate = url => location.assign(url.href)) {
  const byId = id => document.getElementById(id);
  const multiplayer = byId('choose-online'), lobby = byId('room-lobby');
  const form = byId('join-form'), code = byId('join-code'), issue = byId('code-issue');
  const solo = byId('choose-solo'), practice = byId('choose-practice'), modes = byId('solo-menu');
  practice.href = soloURL(href, 0, 'dock').href;
  solo.addEventListener('click', () => {
    modes.showModal();
    practice.focus();
  });
  byId('solo-back').addEventListener('click', () => modes.close());
  modes.addEventListener('close', () => solo.focus());
  byId('choose-campaign').href = campaignURL(href).href;
  byId('local-host-help').hidden = isHttp(new URL(href));
  multiplayer.addEventListener('click', () => {
    if (multiplayer.disabled) return;
    issue.hidden = true;
    code.removeAttribute('aria-invalid');
    lobby.showModal();
    code.focus();
    code.select();
  });
  byId('lobby-back').addEventListener('click', () => lobby.close());
  lobby.addEventListener('close', () => multiplayer.focus());
  code.addEventListener('input', () => {
    issue.hidden = true;
    code.removeAttribute('aria-invalid');
  });
  form.addEventListener('submit', event => {
    event.preventDefault();
    const room = code.value.trim();
    if (!isDuelCode(room)) {
      issue.hidden = false;
      code.setAttribute('aria-invalid', 'true');
      code.focus();
      return;
    }
    lobby.close();
    navigate(duelURL(href, room));
  });
  byId('create-room').addEventListener('click', () => {
    lobby.close();
    navigate(newDuelURL(href));
  });
}
