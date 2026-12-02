import assert from 'node:assert/strict';
import { once } from 'node:events';
import test from 'node:test';
import { WebSocket } from 'ws';
import { Match } from '../server/match.mjs';
import { startArenaServer } from '../server/start.mjs';
import { MAX_HP, WIN_SCORE } from '../src/match-rules.mjs';

const step = (game, frames) => { for (let i = 0; i < frames; i++) game.step(1 / 60); };
const input = (game, slot, commands, x = 0, z = 0) => game.receive(slot, { type: 'input', x, z, commands });

test('a duel scores a knockout once, respawns the opponent and starts a fresh round at five points', () => {
  const game = new Match();
  const a = game.join(), b = game.join();
  step(game, 61);
  input(game, a, ['pickup'], 1, 0); step(game, 10);
  input(game, a, []); step(game, 10);
  for (let knockout = 1; knockout <= WIN_SCORE; knockout++) {
    for (let hit = 0; hit < 3; hit++) { input(game, a, ['attack']); step(game, 30); }
    assert.equal(game.players.get(b).hp, 0);
    assert.equal(game.players.get(a).score, knockout);
    if (knockout < WIN_SCORE) {
      step(game, 180);
      assert.equal(game.players.get(b).hp, MAX_HP);
    }
  }
  assert.equal(game.phase, 'finished');
  assert.equal(game.winner, a);
  step(game, 250);
  assert.equal(game.phase, 'playing');
  assert.equal(game.round, 2);
  assert.equal(game.players.get(a).score, 0);
  assert.equal(game.players.get(b).hp, MAX_HP);
});

test('movement timeout, range, facing and server-owned projectiles affect a real opponent', () => {
  const game = new Match(), a = game.join(), b = game.join();
  step(game, 60);
  input(game, a, ['attack']);
  step(game, 30);
  assert.equal(game.players.get(b).hp, MAX_HP);
  const originalIds = new Set(game.items.keys());
  const stone = [...game.items.values()].find(item => item.kind === 'stone');
  const body = game.players.get(a).mover.player;
  Object.assign(stone, { x: body.x, z: body.z });
  const branch = [...game.items.values()].find(item => item.kind === 'branch');
  branch.z += 1;
  input(game, a, ['pickup', 'attack']);
  step(game, 40);
  assert.equal(game.players.get(b).hp, 62);
  assert.deepEqual(game.players.get(a).inventory.slots, [null]);
  const landed = game.snapshot().items.find(item => !originalIds.has(item.id) && item.kind === 'stone' && !item.air);
  assert.ok(landed);
  Object.assign(body, { x: landed.x, z: landed.z });
  input(game, a, ['pickup']); step(game, 1);
  assert.deepEqual(game.players.get(a).inventory.slots, ['stone']);
  input(game, a, ['discard'], -1, 0); step(game, 2);
  input(game, a, ['attack']); step(game, 30);
  assert.equal(game.players.get(b).hp, 62);
  input(game, a, [], 0, 1); step(game, 50);
  const z = game.players.get(a).mover.player.z;
  step(game, 35);
  assert.equal(game.players.get(a).mover.player.z, z);
  game.leave(b);
  assert.equal(game.phase, 'waiting');
  assert.equal(game.players.get(a).score, 0);
});

function connect(url) {
  const ws = new WebSocket(url), history = [], listeners = new Set();
  ws.on('message', data => {
    const message = JSON.parse(data.toString());
    history.push(message);
    for (const listener of [...listeners]) listener(message);
  });
  return {
    ws, history,
    wait(predicate) {
      const previous = history.find(predicate);
      if (previous) return Promise.resolve(previous);
      return new Promise((resolve, reject) => {
        const done = message => { if (predicate(message)) { clearTimeout(timeout); listeners.delete(done); resolve(message); } };
        const timeout = setTimeout(() => { listeners.delete(done); reject(Error('Timed out waiting for room state')); }, 4000);
        listeners.add(done);
      });
    },
  };
}

test('six WebSocket clients share motion, damage and score; a seventh is declined and a vacant slot can rejoin', async t => {
  const server = await startArenaServer({ port: 0 });
  t.after(() => server.close());
  const http = 'http://127.0.0.1:' + server.port;
  const root = await fetch(http, { redirect: 'manual' });
  assert.equal(root.status, 200);
  assert.equal(root.headers.get('location'), null);
  assert.match(await root.text(), /id="title-menu"/);
  const page = await (await fetch(http + '/?room=DOCK')).text();
  assert.match(page, /id="match-panel"/);
  assert.match(page, /id="supply-actor-data"/);
  const url = 'ws://127.0.0.1:' + server.port + '/arena?room=DOCK';
  const players = [];
  const looks = ['111', '621', '333', '430', '501', '000'];
  for (let i = 1; i <= 6; i++) {
    const peer = connect(url + '&look=' + (i === 6 ? '451' : looks[i - 1]) + (i === 3 ? '&slots=2' : ''));
    assert.equal((await peer.wait(m => m.type === 'welcome')).slot, i);
    players.push(peer);
  }
  const seventh = connect(url), closed = once(seventh.ws, 'close');
  assert.equal((await seventh.wait(m => m.type === 'error')).code, 'full');
  assert.equal((await closed)[0], 4004);
  const other = connect(url.replace('DOCK', 'COVE'));
  assert.equal((await other.wait(m => m.type === 'welcome')).slot, 1);
  const alone = await other.wait(m => m.type === 'state');
  assert.equal(alone.phase, 'waiting'); assert.equal(alone.players.length, 1);
  assert.equal(alone.players[0].look, '000');

  const get = (m, slot) => m.players.find(p => p.slot === slot);
  const ready = await Promise.all(players.map(peer => peer.wait(m => m.type === 'state' && m.players.length === 6 && !get(m, 2).shield)));
  for (const snapshot of ready) {
    assert.deepEqual(snapshot.players.map(player => player.look), looks);
    assert.deepEqual(snapshot.players.map(p => p.slots), [[null], [null], [null, null], [null], [null], [null]]);
  }
  const active = players[0], send = (x, z, commands) => active.ws.send(JSON.stringify({ type: 'input', x, z, commands }));
  send(1, 0, ['pickup']);
  await active.wait(m => m.type === 'state' && get(m, 1).x > -0.30);
  send(0, 0, []);
  for (const expected of [66, 32, 0]) {
    send(0, 0, ['attack']);
    const samples = await Promise.all(players.map(peer => peer.wait(m => m.type === 'state' && get(m, 2)?.hp === expected)));
    assert.ok(samples.every(m => get(m, 1).score === (expected === 0 ? 1 : 0)));
    const after = samples[0].time;
    await active.wait(m => m.type === 'state' && m.time > after && !get(m, 1).attack);
  }
  assert.ok(other.history.filter(m => m.type === 'state').every(m => m.players.length === 1));
  const fourth = players[3], left = once(fourth.ws, 'close');
  fourth.ws.close(); await left;
  await active.wait(m => m.type === 'state' && m.players.length === 5 && !get(m, 4));
  const replacement = connect(url + '&look=513');
  assert.equal((await replacement.wait(m => m.type === 'welcome')).slot, 4);
  const restored = await replacement.wait(m => m.type === 'state' && m.players.length === 6);
  assert.equal(get(restored, 4).hp, MAX_HP);
  assert.equal(get(restored, 4).look, '513');
  assert.equal(get(restored, 1).look, '111');
  assert.equal(get(restored, 1).score, 1);
});

test('the server synchronizes a thrown branch hit, the forced drop and a contested pickup without duplication', () => {
  const game = new Match(() => 0), a = game.join(), b = game.join('000', 2);
  step(game, 61);
  input(game, a, ['pickup']); input(game, b, ['pickup']); step(game, 1);
  const attacker = game.players.get(a), victim = game.players.get(b);
  assert.equal(attacker.inventory.weapon, 'branch');
  assert.equal(victim.inventory.weapon, 'stone');
  const extra = [...game.items.values()].find(item => item.kind === 'branch');
  Object.assign(extra, { x: victim.mover.player.x, z: victim.mover.player.z });
  input(game, b, ['pickup']); step(game, 1);
  const originals = new Set(game.items.keys());
  input(game, a, ['discard'], 1, 0); step(game, 1);
  input(game, a, []);
  step(game, 120);
  assert.equal(victim.hp, MAX_HP - 22);
  assert.deepEqual(game.snapshot().players.map(p => p.slots), [[null], ['stone', null]]);
  const drops = [...game.items.values()].filter(item => !originals.has(item.id));
  assert.deepEqual(drops.map(item => [item.kind, item.air, item.damaging]), [['branch', false, true], ['branch', false, false]]);
  for (const p of [attacker, victim]) Object.assign(p.mover.player, { x: drops[0].x, z: drops[0].z });
  input(game, a, ['pickup']); input(game, b, ['pickup']); step(game, 1);
  assert.equal(game.items.has(drops[0].id), false);
  const inventory = [...attacker.inventory.slots, ...victim.inventory.slots].filter(Boolean);
  assert.equal(inventory.length + game.items.size, 6);
});
