import assert from 'node:assert/strict';
import { EventEmitter, once } from 'node:events';
import { setImmediate } from 'node:timers/promises';
import test from 'node:test';
import { openDuel } from '../src/duel-room.mjs';

const code = '024681';
function channel(label, metadata = {}) {
  return Object.assign(new EventEmitter(), {
    label, metadata, open: true, dataChannel: { bufferedAmount: 0 }, packets: [],
    send(packet) { this.packets.push(packet); },
    close() { this.open = false; this.emit('close'); },
  });
}

async function session(t, role) {
  const peer = new EventEmitter(), output = new EventEmitter();
  const seen = { peer, output };
  peer.destroy = () => { peer.destroyed = true; peer.emit('close'); };
  peer.connect = (id, options) => {
    seen.destination = id;
    seen.link = channel(options.label, options.metadata);
    return seen.link;
  };
  seen.session = openDuel({ room: code, role, look: '111', slots: 2 }, {
    message(p) { seen[p.type] = p; output.emit(p.type, p); },
    failure(reason) { seen.failure = reason; }, status() {},
  }, async id => { seen.id = id; return peer; });
  t.after(() => seen.session.close());
  await setImmediate();
  return seen;
}

test('the host registers one room, admits the first connected guest and reopens the seat after departure', async t => {
  const h = await session(t, 'host');
  h.peer.emit('open');
  assert.equal(h.welcome.slot, 1); assert.equal(h.welcome.capacity, 2);
  assert.equal(h.state.phase, 'waiting');
  const guest = await session(t, 'guest');
  guest.peer.emit('open');
  assert.equal(guest.destination, h.id);
  const slow = channel(guest.link.label), ready = channel(guest.link.label, { look: '222', slots: 3 });
  h.peer.emit('connection', slow); h.peer.emit('connection', ready);
  ready.emit('open');
  assert.equal(ready.packets[0].slot, 2);
  assert.deepEqual(h.state.players.map(p => [p.look, p.slots.length]), [['111', 2], ['222', 3]]);
  const round = h.state.round;
  slow.emit('open');
  assert.deepEqual(slow.packets, [{ type: 'error', code: 'full' }]);
  assert.equal(h.state.phase, 'playing');

  h.session.send({ type: 'input', commands: ['pickup'] });
  ready.emit('data', { type: 'input', slot: 1, commands: ['pickup'] });
  const [state] = await once(h.output, 'state');
  assert.deepEqual(state.players.map(p => p.weapon), ['branch', 'stone']);
  assert.deepEqual(ready.packets.at(-1), state);
  ready.close();
  assert.equal(h.state.phase, 'waiting'); assert.equal(h.state.players.length, 1);
  const next = channel(guest.link.label);
  h.peer.emit('connection', next); next.emit('open');
  assert.equal(next.packets[0].slot, 2); assert.equal(h.state.round, round + 1);
  ready.emit('close');
  assert.equal(h.state.phase, 'playing');
});

test('joining by code sends player input only after the correct host welcomes the guest', async t => {
  const g = await session(t, 'guest'), input = { type: 'input', x: 1, commands: ['attack'] };
  g.peer.emit('open');
  assert.equal(g.id, undefined); assert.deepEqual(g.link.metadata, { look: '111', slots: 2 });
  g.link.emit('data', { type: 'welcome', room: '111111', slot: 2 });
  g.session.send(input);
  assert.equal(g.link.packets.length, 0); assert.equal(g.welcome, undefined);
  g.link.emit('data', { type: 'welcome', room: code, slot: 2 });
  g.session.send(input);
  assert.deepEqual(g.link.packets, [input]);
  g.link.close();
  assert.match(g.failure, /房主/); assert.ok(g.peer.destroyed);
  g.link.emit('data', { type: 'state' }); assert.equal(g.state, undefined);
});

test('a missing room and an occupied host ID produce separate, retryable failures', async t => {
  for (const [role, type, hint] of [['guest', 'peer-unavailable', /找不到房间/], ['host', 'unavailable-id', /已被使用/]]) {
    const r = await session(t, role);
    r.peer.emit('error', { type });
    assert.match(r.failure, hint); assert.ok(r.peer.destroyed); assert.equal(r.welcome, undefined);
  }
});
