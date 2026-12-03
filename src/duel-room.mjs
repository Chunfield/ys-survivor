import { Match } from '../server/match.mjs';
import { startMatchClock } from './match-clock.mjs';
import { WIN_SCORE } from './match-rules.mjs';

export const DUEL_CAPACITY = 2;
const CHANNEL = 'ys-brawl-duel-v1';
const CONNECTION_TIMEOUT = 20000;

async function createPeer(id) {
  const { Peer, util } = await import('peerjs');
  const defaults = util.defaultConfig;
  return new Peer(id, { config: { ...defaults,
    iceServers: [{ urls: 'stun:stun.cloudflare.com:3478' }, ...defaults.iceServers] } });
}

export function openDuel({ room, role, look, slots }, { message, failure, status }, makePeer = createPeer) {
  const hosting = role === 'host', hostId = CHANNEL + '-' + room;
  let peer, remote, match, ownSlot, stopClock, reconnectTimer;
  let closed = false;
  const deadline = setTimeout(() => fail(hosting ? '配对服务连接超时，请重试。' :
    '连接房主超时。请确认房主仍在房内，或更换网络后重试。'), CONNECTION_TIMEOUT);

  function close() {
    if (closed) return;
    closed = true;
    clearTimeout(deadline); clearTimeout(reconnectTimer);
    stopClock?.();
    peer?.destroy();
  }
  function fail(reason) {
    if (closed) return;
    close();
    failure(reason);
  }
  function welcome(slot) {
    return { type: 'welcome', room, slot, capacity: DUEL_CAPACITY, winScore: WIN_SCORE };
  }
  function publish() {
    const state = match.snapshot();
    message(state);
    if (remote?.open && !remote.bufferSize && remote.dataChannel.bufferedAmount < 64 * 1024) remote.send(state);
  }
  function accept(link) {
    if (!hosting || link.label !== CHANNEL) { link.close(); return; }
    let slot;
    function leave() {
      if (closed || remote !== link) return;
      remote = null;
      match.leave(slot);
      publish();
      if (peer.disconnected) fail('朋友已离开，配对服务已断开。请重试以重新开放房间。');
    }
    link.on('close', leave);
    link.on('error', () => { leave(); link.close(); });
    link.on('data', input => {
      if (remote === link && !closed) match.receive(slot, input);
    });
    link.on('open', () => {
      if (closed || !match) { link.close(); return; }
      // Reserve the second seat only after ICE succeeds. A stalled offer cannot block a friend.
      if (remote) {
        link.send({ type: 'error', code: 'full' });
        link.close({ flush: true });
        return;
      }
      remote = link;
      slot = match.join(link.metadata?.look, link.metadata?.slots);
      link.send(welcome(slot));
      publish();
    });
  }
  function joinHost() {
    status('正在连接房主…');
    remote = peer.connect(hostId, { label: CHANNEL, serialization: 'json', reliable: true, metadata: { look, slots } });
    if (!remote) { fail('无法发起连接，请重试。'); return; }
    remote.on('data', packet => {
      if (closed) return;
      if (packet?.type === 'error' && packet.code === 'full') {
        fail('房间 ' + room + ' 已满，两位玩家正在对战。');
      } else if (packet?.type === 'welcome' && packet.room === room && packet.slot === 2 && !ownSlot) {
        clearTimeout(deadline);
        ownSlot = packet.slot;
        message(packet);
      } else if (ownSlot && packet?.type === 'state') message(packet);
    });
    remote.on('close', () => fail('房主已离开或连接中断。可以重试或创建新房间。'));
    remote.on('error', () => fail('与房主的游戏连接失败，请确认双方网络后重试。'));
  }
  function ready() {
    if (closed) return;
    if (!hosting) { if (!remote) joinHost(); return; }
    if (match) return; // The signaling service can reconnect during a live match.
    clearTimeout(deadline);
    match = new Match();
    ownSlot = match.join(look, slots);
    message(welcome(ownSlot));
    publish();
    stopClock = startMatchClock(dt => match.step(dt), publish);
  }
  function peerError(error) {
    if (closed) return;
    if (error.type === 'unavailable-id') return fail('这个房间号已被使用。请新建房间。');
    if (error.type === 'peer-unavailable') {
      if (!hosting && !ownSlot) fail('找不到房间 ' + room + '。请核对号码，并确认房主已打开房间。');
      return;
    }
    if (error.type === 'browser-incompatible') return fail('当前浏览器不支持 WebRTC 数据连接，请使用支持 WebRTC 的浏览器。');
    if (error.type === 'webrtc') {
      if (!hosting && !ownSlot) fail('两端未能建立游戏连接，请确认房主在线或更换网络后重试。');
      return;
    }
    // Once connected, gameplay uses the data channel independently of signaling.
    if (ownSlot && remote?.open) return;
    fail('无法连接配对服务，请检查网络后重试。');
  }
  async function connect() {
    const endpoint = await makePeer(hosting ? hostId : undefined);
    if (closed) { endpoint.destroy(); return; }
    peer = endpoint;
    peer.on('error', peerError);
    peer.on('connection', accept);
    peer.on('open', ready);
    peer.on('close', () => fail('房间连接已关闭，请重试。'));
    peer.on('disconnected', () => {
      if (closed || !hosting || !match) return;
      clearTimeout(reconnectTimer);
      reconnectTimer = setTimeout(() => {
        if (!closed && peer.disconnected && !peer.destroyed) peer.reconnect();
      }, 1200);
    });
  }
  connect().catch(() => fail('双人联机启动失败，请检查浏览器和网络后重试。'));
  return {
    close,
    send(input) {
      if (!ownSlot || closed) return;
      if (hosting) match.receive(ownSlot, input);
      else if (remote?.open) remote.send(input);
    },
  };
}
