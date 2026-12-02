import { CAPACITY, WIN_SCORE, MAX_HP, SLOT_COLORS, chantProgress } from './match-rules.mjs';
import { makeMatchView } from './match-view.mjs';
import { WEAPONS } from './weapons.mjs';
import { groundPickupLabel, makePickupPrompt, makeWeaponBelt, showAttackAction } from './weapon-belt.mjs';
import { newRoomCode, roomURL } from './menu.mjs';

import { readUnlockedSlots } from './campaign.mjs';

const byId = id => document.getElementById(id);
function text(node, value) { if (node.textContent !== value) node.textContent = value; }

function makeMatchHud(room, hud) {
  const panel = byId('match-panel'), notice = byId('match-notice'), size = byId('room-size');
  const vitality = byId('self-health'), sizeText = byId('health-text'), selfLabel = byId('self-label');
  const updateBelt = makeWeaponBelt(hud), attack = byId('attack');
  const attackLabel = attack.querySelector('.label'), showPickup = makePickupPrompt(byId('pickup'));
  const scores = byId('score-list');
  let scoreKey = '';
  panel.hidden = false;
  vitality.max = MAX_HP;
  byId('room-label').textContent = room;
  byId('scoreboard').open = window.matchMedia('(min-width:850px) and (min-height:600px)').matches;
  function waiting() {
    text(notice, '正在连接房间…'); text(size, '0/' + CAPACITY);
    vitality.value = 0; text(selfLabel, 'YS'); text(sizeText, '—');
    scores.replaceChildren(); scoreKey = '';
    showPickup(); attack.disabled = true;
    updateBelt({ slots: Array(readUnlockedSlots()).fill(null), selected: -1 }, true);
  }
  function apply(state, own) {
    const p = state.players.find(person => person.slot === own);
    if (!p) return;
    text(size, state.players.length + '/' + CAPACITY);
    text(selfLabel, '你 · ' + own + 'P');
    selfLabel.style.color = SLOT_COLORS[own - 1];
    vitality.value = p.hp; text(sizeText, String(p.hp));
    const resurrection = !p.hp ? Math.ceil(p.revive) + ' 秒后复活' : '';
    const message = state.phase === 'waiting' ? '等待第 2 名玩家，可继续移动' :
      state.phase === 'finished' ? state.winner + 'P 获胜 · ' + Math.ceil(state.nextRound) + ' 秒后再战' :
      resurrection || '自由对战 · 先得 ' + WIN_SCORE + ' 分';
    text(notice, message);
    const active = !!p.hp && state.phase !== 'finished';
    attack.disabled = !active || state.phase !== 'playing';
    attack.classList.toggle('striking', !!p.attack);
    showAttackAction(attack, attackLabel, WEAPONS[p.weapon].action, chantProgress(p.attack?.kind, p.attack?.progress));
    updateBelt(p, !active || !!p.attack);
    if (active && !p.attack) {
      const full = p.slots.every(Boolean), near = p.pickup;
      const tap = !near ? '' : near === 'full' ? '武器栏已满' : near === 'refill' ? '补充石头' : groundPickupLabel(near, full, p.weapon);
      showPickup(tap, p.weapon === 'fist' ? '' : WEAPONS[p.weapon].name, near !== 'full' && !(full && p.weapon === 'fist'));
    } else showPickup();
    const ranked = [...state.players].sort((a, b) => b.score - a.score || a.slot - b.slot);
    const key = ranked.map(p => p.slot + '.' + p.score).join('-');
    if (key !== scoreKey) {
      scoreKey = key;
      scores.replaceChildren(...ranked.map(p => {
        const row = document.createElement('li'), name = document.createElement('b'), points = document.createElement('span');
        row.style.setProperty('--fighter-color', SLOT_COLORS[p.slot - 1]);
        name.textContent = 'YS ' + p.slot + 'P' + (p.slot === own ? '（你）' : '');
        points.textContent = p.score + ' 分'; row.append(name, points); return row;
      }));
    }
  }
  return { apply, waiting };
}

export function makeOnlineSession({ scene, actor, createActor, resident, hud, room, resetInput, look }) {
  const view = makeMatchView(scene, actor, createActor, resident, hud), board = makeMatchHud(room, hud);
  const errorBox = byId('match-error'), errorText = byId('match-error-text');
  let socket, own = 0, connected = false, full = false, lastSent = 0, lastX = 0, lastZ = 0, lastHeld = false;
  function failure(message) {
    connected = false; resetInput(); view.reset(0); board.waiting();
    text(byId('match-notice'), '连接已断开');
    errorText.textContent = message;
    errorBox.hidden = false;
  }
  function connect() {
    const address = new URL('/arena', location.href);
    address.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
    address.searchParams.set('room', room);
    address.searchParams.set('slots', String(readUnlockedSlots()));
    if (look) address.searchParams.set('look', look);
    const previous = socket;
    socket = null;
    previous?.close();
    full = false; own = 0; connected = false; lastSent = 0; lastX = lastZ = 0; lastHeld = false;
    errorBox.hidden = true;
    board.waiting(); view.reset(0);
    let ws;
    try { ws = new WebSocket(address); } catch { failure('无法连接房间，请确认本地游戏服务器正在运行。'); return; }
    socket = ws;
    ws.addEventListener('message', event => {
      if (socket !== ws) return;
      const msg = JSON.parse(event.data);
      if (msg.type === 'welcome') { own = msg.slot; connected = true; view.reset(own); }
      else if (msg.type === 'state' && own) { view.apply(msg); board.apply(msg, own); }
      else if (msg.type === 'error' && msg.code === 'full') {
        full = true; failure('房间 ' + room + ' 已有 6 名玩家。可重试或新建房间。');
      }
    });
    ws.addEventListener('close', () => {
      if (socket === ws && !full) failure('与房间的连接已断开，服务器可用后可以重试。');
    });
  }
  function send(x, z, commands, attackHeld, force = false) {
    if (!connected || socket?.readyState !== WebSocket.OPEN) return;
    const now = performance.now();
    const changed = Math.abs(x - lastX) > 0.015 || Math.abs(z - lastZ) > 0.015;
    if (!force && attackHeld === lastHeld && !commands.length && !(changed && now - lastSent >= 15) && now - lastSent < 100) return;
    socket.send(JSON.stringify({ type: 'input', x, z, commands, attackHeld }));
    lastSent = now; lastX = x; lastZ = z; lastHeld = attackHeld;
  }
  const stopMoving = () => send(0, 0, ['cancelHold'], false, true);
  window.addEventListener('blur', stopMoving);
  document.addEventListener('visibilitychange', () => { if (document.hidden) stopMoving(); });
  window.addEventListener('pagehide', () => { const ws = socket; socket = null; connected = false; ws?.close(); });
  window.addEventListener('pageshow', event => { if (event.persisted) connect(); });
  byId('match-retry').addEventListener('click', connect);
  byId('new-room').addEventListener('click', () => {
    location.assign(roomURL(location.href, newRoomCode()).href);
  });
  connect();
  return {
    player: view.local, items: view.groundItems, peers: view.peers,
    get blocked() { return !connected; },
    step(intent, dt) { send(intent.x, intent.z, intent.commands, !!intent.attackHeld); view.animate(dt); },
    update(dt, camera, w, h) { view.labels(camera, w, h); },
  };
}
