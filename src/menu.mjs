import { roomCode } from './match-rules.mjs';
import { sparringCount } from './world.mjs';

const LOCAL_SERVER = 'http://127.0.0.1:4173/';
const isHttp = url => url.protocol === 'http:' || url.protocol === 'https:';

export function gameRoute(href) {
  const url = new URL(href);
  const room = isHttp(url) ? roomCode(url.searchParams.get('room')) : null;
  if (room) return { mode: 'online', room };
  if (url.searchParams.get('mode') === 'solo') {
    return { mode: 'solo', area: url.searchParams.get('area') === 'dock' ? 'dock' : 'ring', room: null };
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
  const count = sparringCount(opponents);
  if (count > 1) url.searchParams.set('bots', String(count));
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
    // Leave Escape to the supply dialog or room invitation when either is open.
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
  const opponents = byId('sparring-count'), solo = byId('choose-solo'), practice = byId('choose-practice');
  const updateSolo = () => {
    solo.href = soloURL(href, opponents.value).href;
    practice.href = soloURL(href, opponents.value, 'dock').href;
  };
  opponents.addEventListener('change', updateSolo);
  updateSolo();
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
    const room = roomCode(code.value.trim());
    if (!room) {
      issue.hidden = false;
      code.setAttribute('aria-invalid', 'true');
      code.focus();
      return;
    }
    lobby.close();
    navigate(roomURL(href, room));
  });
  byId('create-room').addEventListener('click', () => {
    lobby.close();
    navigate(roomURL(href, newRoomCode()));
  });
}
