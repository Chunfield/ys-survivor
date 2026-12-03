import { CAPACITY, WIN_SCORE, MAX_HP, SLOT_COLORS, chantProgress, shovelCharge } from './match-rules.mjs';
import { makeMatchView } from './match-view.mjs';
import { WEAPONS } from './weapons.mjs';
import { groundPickupLabel, makePickupPrompt, makeWeaponBelt, showAttackAction } from './weapon-belt.mjs';
import { newDuelURL, newRoomCode, roomURL } from './menu.mjs';
import { DUEL_CAPACITY, openDuel } from './duel-room.mjs';

import { readUnlockedSlots } from './campaign.mjs';

const byId = id => document.getElementById(id);
function text(node, value) { if (node.textContent !== value) node.textContent = value; }

function makeMatchHud(room, hud, duelRole) {
  const panel = byId('match-panel'), notice = byId('match-notice'), size = byId('room-size');
  const vitality = byId('self-health'), sizeText = byId('health-text'), selfLabel = byId('self-label');
  const updateBelt = makeWeaponBelt(hud), attack = byId('attack');
  const attackLabel = attack.querySelector('.label'), showPickup = makePickupPrompt(byId('pickup'));
  const scores = byId('score-list');
  const capacity = duelRole ? DUEL_CAPACITY : CAPACITY, invite = byId('invite-open');
  let scoreKey = '';
  panel.hidden = false;
  vitality.max = MAX_HP;
  byId('room-label').textContent = duelRole ? '房间 ' + room : room;
  invite.hidden = duelRole === 'guest';
  byId('scoreboard').open = window.matchMedia('(min-width:850px) and (min-height:600px)').matches;
  function waiting() {
    text(notice, duelRole === 'host' ? '正在创建房间…' : '正在连接房间…'); text(size, '0/' + capacity);
    invite.disabled = true;
    vitality.value = 0; text(selfLabel, 'YS'); text(sizeText, '—');
    scores.replaceChildren(); scoreKey = '';
    showPickup(); attack.disabled = true;
    updateBelt({ slots: Array(readUnlockedSlots()).fill(null), selected: -1 }, true);
  }
  function apply(state, own) {
    const p = state.players.find(person => person.slot === own);
    if (!p) return;
    text(size, state.players.length + '/' + capacity);
    invite.disabled = state.players.length >= capacity;
    text(selfLabel, (duelRole === 'host' ? '房主' : '你') + ' · ' + own + 'P');
    selfLabel.style.color = SLOT_COLORS[own - 1];
    vitality.value = p.hp; text(sizeText, String(p.hp));
    const resurrection = !p.hp ? Math.ceil(p.revive) + ' 秒后复活' : '';
    const message = state.phase === 'waiting' ? (duelRole ? '等待朋友输入房间号加入' : '等待第 2 名玩家，可继续移动') :
      state.phase === 'finished' ? state.winner + 'P 获胜 · ' + Math.ceil(state.nextRound) + ' 秒后再战' :
      resurrection || '自由对战 · 先得 ' + WIN_SCORE + ' 分';
    text(notice, message);
    const active = !!p.hp && state.phase !== 'finished';
    attack.disabled = !active || state.phase !== 'playing';
    attack.classList.toggle('striking', !!p.attack);
    showAttackAction(attack, attackLabel, WEAPONS[p.weapon].action, {
      chant: chantProgress(p.attack?.kind, p.attack?.progress),
      shovel: p.attack?.charging ? shovelCharge(p.attack.heldSeconds) : null,
    });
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

function openServerRoom({ room, look, slots }, { message, failure }) {
  const address = new URL('/arena', location.href);
  address.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
  address.searchParams.set('room', room);
  address.searchParams.set('slots', String(slots));
  if (look) address.searchParams.set('look', look);
  const ws = new WebSocket(address);
  let closed = false;
  ws.addEventListener('message', event => {
    if (closed) return;
    const packet = JSON.parse(event.data);
    if (packet.type === 'error' && packet.code === 'full') {
      closed = true;
      failure('房间 ' + room + ' 已满，可重试或新建房间。');
    } else message(packet);
  });
  ws.addEventListener('close', () => {
    if (!closed) failure('与房间的连接已断开，服务器可用后可以重试。');
  });
  return {
    send(input) { if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(input)); },
    close() { closed = true; ws.close(); },
  };
}

export function makeOnlineSession({ scene, actor, createActor, resident, hud, room, duelRole, resetInput, look }) {
  const view = makeMatchView(scene, actor, createActor, resident, hud), board = makeMatchHud(room, hud, duelRole);
  const errorBox = byId('match-error'), errorText = byId('match-error-text');
  let connection, own = 0, lastSent = 0, lastX = 0, lastZ = 0, lastHeld = false;
  function status(value) { text(byId('match-notice'), value); }
  function failure(reason) {
    own = 0; resetInput(); view.reset(0); board.waiting();
    status('连接已断开');
    errorText.textContent = reason;
    errorBox.hidden = false;
  }
  function message(packet) {
    if (packet.type === 'welcome') { own = packet.slot; view.reset(own); }
    else if (packet.type === 'state' && own) { view.apply(packet); board.apply(packet, own); }
  }
  function connect() {
    connection?.close();
    own = 0; lastSent = 0; lastX = lastZ = 0; lastHeld = false;
    errorBox.hidden = true;
    board.waiting(); view.reset(0);
    const open = duelRole ? openDuel : openServerRoom;
    try {
      connection = open({ room, role: duelRole, look, slots: readUnlockedSlots() }, { message, failure, status });
    } catch { failure('无法连接房间，请检查网络后重试。'); }
  }
  function send(x, z, commands, attackHeld, force = false) {
    if (!own) return;
    const now = performance.now();
    const changed = Math.abs(x - lastX) > 0.015 || Math.abs(z - lastZ) > 0.015;
    if (!force && attackHeld === lastHeld && !commands.length && !(changed && now - lastSent >= 15) && now - lastSent < 100) return;
    connection.send({ type: 'input', x, z, commands, attackHeld });
    lastSent = now; lastX = x; lastZ = z; lastHeld = attackHeld;
  }
  const stopMoving = () => send(0, 0, ['cancelHold'], false, true);
  window.addEventListener('blur', stopMoving);
  document.addEventListener('visibilitychange', () => { if (document.hidden) stopMoving(); });
  window.addEventListener('pagehide', () => { own = 0; connection?.close(); });
  window.addEventListener('pageshow', event => { if (event.persisted) connect(); });
  byId('match-retry').addEventListener('click', connect);
  byId('new-room').addEventListener('click', () => {
    location.assign((duelRole ? newDuelURL(location.href) : roomURL(location.href, newRoomCode())).href);
  });
  connect();
  return {
    player: view.local, items: view.groundItems, peers: view.peers,
    get blocked() { return !own; },
    step(intent, dt) { send(intent.x, intent.z, intent.commands, !!intent.attackHeld); view.animate(dt); },
    update(dt, camera, w, h) { view.labels(camera, w, h); },
  };
}
