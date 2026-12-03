import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { WebSocket } from 'ws';
import { Match } from '../server/match.mjs';
import { startArenaServer } from '../server/start.mjs';
import { CHANT_SECONDS, MAX_HP, WIN_SCORE } from '../src/match-rules.mjs';
import { DOCK_SURFACES } from '../src/world.mjs';

const step = (game, frames) => { for (let i = 0; i < frames; i++) game.step(1 / 60); };
const input = (game, slot, commands, x = 0, z = 0) => game.receive(slot, { type: 'input', x, z, commands });

test('a full online loadout exchanges the selected slot and leaves its old weapon for another player', () => {
  const game = new Match(() => 0.5), a = game.join('000', 3), b = game.join();
  const one = game.players.get(a), two = game.players.get(b);
  const book = [...game.items.values()].find(item => item.kind === 'spellbook');
  for (const kind of ['branch', 'stone', 'shovel']) one.inventory.take(kind);
  one.inventory.select('slot2');
  Object.assign(one.mover.player, { x: book.x, z: book.z });
  const stock = game.items.size;
  assert.equal(game.snapshot().players[0].pickup, 'spellbook');
  input(game, a, ['pickup']); step(game, 1);
  assert.deepEqual(one.inventory.slots, ['branch', 'spellbook', 'shovel']);
  assert.equal(one.inventory.selected, 1);
  const old = [...game.items.values()].find(item => item.x === book.x && item.z === book.z);
  assert.ok(old.kind === 'stone' && !old.air);
  assert.equal(game.items.has(book.id), false); assert.equal(game.items.size, stock);
  input(game, a, ['slot2', 'pickup']); step(game, 1);
  assert.equal(one.inventory.selected, -1); assert.equal(game.items.size, stock);
  Object.assign(one.mover.player, { x: -3, z: 2 });
  Object.assign(two.mover.player, { x: old.x, z: old.z });
  input(game, b, ['pickup']); step(game, 1);
  assert.equal(two.inventory.weapon, 'stone');
  assert.equal(game.items.size, stock - 1);
});

test('the server allows slow turns during a chant and cancels on release, damage, lost input or a fall', () => {
  const game = new Match(() => 1), a = game.join(), b = game.join();
  const caster = game.players.get(a), target = game.players.get(b);
  caster.inventory.take('spellbook');
  step(game, 61);
  const send = (commands, held, x = 0) => game.receive(a, { type: 'input', commands, x, z: 0, attackHeld: held });
  const start = caster.mover.player.x;
  send(['attack'], true, 1); step(game, 10);
  const turn = caster.mover.player.x;
  assert.ok(turn - start > 0.13 && turn - start < 0.18);
  send(['jump', 'dash'], true, -1); step(game, 10);
  assert.ok(caster.attack.age > 0.3 && caster.mover.player.grounded);
  assert.ok(turn - caster.mover.player.x > 0.1 && turn - caster.mover.player.x < 0.18);
  assert.equal(game.snapshot().players.find(p => p.slot === a).heading, -Math.PI / 2);
  send(['attackUp'], false); step(game, 1); assert.equal(caster.attack, null);
  send(['attack'], true); step(game, 1);
  game.damage(caster, target, 1, 0, 1, 0); assert.equal(caster.attack, null);
  send(['attack'], true); step(game, 1); assert.ok(caster.attack);
  step(game, 23); assert.equal(caster.attack, null);
  const quay = DOCK_SURFACES[0];
  caster.mover.reposition({ x: quay.x1 - 0.001, z: 3.5 });
  for (let i = 0; i < Math.round(CHANT_SECONDS * 60) - 1; i++) {
    if (i % 6 === 0) send(i ? [] : ['attack'], true);
    step(game, 1);
  }
  assert.ok(caster.attack && !caster.attack.spent);
  send([], true, 1); step(game, 1);
  assert.ok(!caster.mover.player.grounded && !caster.attack);
  assert.equal(game.nextShot, 1); assert.equal(game.fireballs.length, 0);
});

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

test('the running server serves the latest completed build at both game URLs', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'ys-arena-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const pagePath = join(directory, 'index.html'), pending = join(directory, 'new.html');
  const first = '<title>YS Brawl</title>', latest = '<title>YS Brawl · 八级甲</title>';
  await writeFile(pagePath, first);
  const server = await startArenaServer({ port: 0, pagePath });
  t.after(() => server.close());
  const url = 'http://127.0.0.1:' + server.port;
  assert.equal(await (await fetch(url)).text(), first);
  await writeFile(pending, latest);
  await rename(pending, pagePath);
  for (const path of ['/', '/index.html?mode=solo']) {
    const page = await fetch(url + path);
    assert.equal(page.headers.get('cache-control'), 'no-store');
    assert.equal(await page.text(), latest);
    const head = await fetch(url + path, { method: 'HEAD' });
    assert.equal(head.status, 200);
    assert.equal(Number(head.headers.get('content-length')), Buffer.byteLength(latest));
    assert.equal(await head.text(), '');
  }
});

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

test('the server places voluntary drops at the feet, resolves contested pickups and still disarms on hits', () => {
  const game = new Match(() => 0), a = game.join(), b = game.join('000', 2);
  const stock = game.items.size;
  step(game, 61);
  input(game, a, ['pickup']); input(game, b, ['pickup']); step(game, 1);
  const attacker = game.players.get(a), victim = game.players.get(b);
  assert.equal(attacker.inventory.weapon, 'branch');
  assert.equal(victim.inventory.weapon, 'stone');
  for (const item of game.items.values()) Object.assign(item, { x: -4, z: 3 });
  const originals = new Set(game.items.keys());
  input(game, a, ['discard'], 1, 0); step(game, 1);
  const [drop] = [...game.items.values()].filter(item => !originals.has(item.id));
  assert.ok(drop.kind === 'branch' && !drop.air && !drop.damaging);
  const { x, z } = attacker.mover.player;
  assert.ok(Math.hypot(x - drop.x, z - drop.z) < 0.55);
  input(game, a, []);
  step(game, 30);
  assert.equal(victim.hp, MAX_HP);
  assert.equal(attacker.inventory.lastDisarm, null);
  for (const p of [attacker, victim]) Object.assign(p.mover.player, { x: drop.x, z: drop.z });
  input(game, a, ['pickup']); input(game, b, ['pickup']); step(game, 1);
  assert.equal(game.items.has(drop.id), false);
  assert.deepEqual(game.snapshot().players.map(p => p.slots), [['branch'], ['stone', null]]);
  Object.assign(attacker.mover.player, { x: 0, z: 2 }); Object.assign(victim.mover.player, { x: 1.1, z: 2 });
  attacker.heading = Math.PI / 2;
  input(game, a, ['attack']); step(game, 12);
  const forced = [...game.items.values()].find(item => !originals.has(item.id));
  assert.ok(forced.kind === 'stone' && forced.air && !forced.damaging);
  assert.equal(victim.inventory.lastDisarm.kind, 'stone');
  assert.equal(victim.hp, MAX_HP - 34);
  step(game, 110);
  assert.equal(forced.air, false);
  const inventory = [...attacker.inventory.slots, ...victim.inventory.slots].filter(Boolean);
  assert.equal(inventory.length + game.items.size, stock);
});
