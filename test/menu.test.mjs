import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { gameRoute, menuURL, roomURL, setupMenu, soloURL } from '../src/menu.mjs';

const local = 'file:///Users/test/Personal%20Game%20Projects/YS-Survivor.html';
const server = 'http://127.0.0.1:4173/';
const lan = 'http://192.168.1.20:4174/index.html';

test('the two solo scenes have direct routes on file, localhost, LAN and GitHub Pages', () => {
  for (const entry of [local, server, lan, 'https://chunfield.github.io/ys-survivor/']) {
    assert.deepEqual(gameRoute(entry), { mode: 'menu', room: null });
    const solo = soloURL(entry);
    assert.equal(solo.pathname, new URL(entry).pathname);
    assert.deepEqual(gameRoute(solo), { mode: 'solo', area: 'ring', room: null });
    assert.equal(menuURL(solo).href, entry);
    const dock = soloURL(solo, 4, 'dock');
    assert.deepEqual(gameRoute(dock), { mode: 'solo', area: 'dock', room: null });
    assert.equal(menuURL(dock).href, entry);
    assert.equal(soloURL(dock, dock.searchParams.get('bots')).href, soloURL(entry, 4).href);
    const invite = roomURL(solo, 'dock-2');
    assert.equal(invite.origin, new URL(entry === local ? server : entry).origin);
    assert.deepEqual(gameRoute(invite), { mode: 'online', room: 'DOCK-2' });
    assert.deepEqual(gameRoute(menuURL(invite)), { mode: 'menu', room: null });
  }
  assert.deepEqual(gameRoute(server + '?room=DOCK'), { mode: 'online', room: 'DOCK' });
  assert.equal(gameRoute(server + '?room=!').mode, 'menu');
  assert.equal(gameRoute(local + '?room=DOCK').mode, 'menu');
  assert.equal(soloURL(lan + '?room=DOCK#old').href, lan + '?mode=solo');
});

class Control extends EventTarget {
  hidden = false;
  open = false;
  disabled = false;
  value = 'DOCK';
  attributes = new Map();
  setAttribute(name, value) { this.attributes.set(name, value); }
  removeAttribute(name) { this.attributes.delete(name); }
  showModal() { this.open = true; }
  close() { this.open = false; this.dispatchEvent(new Event('close')); }
  focus() { this.focused = true; }
  select() { this.selected = true; }
}

function menuDocument() {
  const nodes = new Map();
  const getElementById = id => {
    if (!nodes.has(id)) nodes.set(id, new Control());
    return nodes.get(id);
  };
  return { getElementById, querySelector: selector => getElementById(selector.slice(1)) };
}

test('the enabled lobby can be cancelled, validates room codes, joins a shared room and creates a new room', t => {
  const original = globalThis.document;
  const doc = menuDocument();
  globalThis.document = doc;
  t.after(() => { if (original) globalThis.document = original; else delete globalThis.document; });
  const get = doc.getElementById, visited = [];
  setupMenu(local, url => visited.push(url));
  assert.equal(get('local-host-help').hidden, false);
  assert.equal(get('choose-solo').href, local + '?mode=solo');
  get('choose-online').dispatchEvent(new Event('click'));
  assert.equal(get('room-lobby').open, true);
  assert.equal(visited.length, 0);
  get('lobby-back').dispatchEvent(new Event('click'));
  assert.equal(get('room-lobby').open, false);
  assert.equal(visited.length, 0);
  get('choose-online').dispatchEvent(new Event('click'));
  get('join-code').value = 'abc def';
  get('join-form').dispatchEvent(new Event('submit', { cancelable: true }));
  assert.equal(get('room-lobby').open, true);
  assert.equal(get('code-issue').hidden, false);
  assert.equal(visited.length, 0);
  get('join-code').value = '  quay_2  ';
  get('join-code').dispatchEvent(new Event('input'));
  get('join-form').dispatchEvent(new Event('submit', { cancelable: true }));
  assert.equal(visited[0].href, server + '?room=QUAY_2');
  assert.equal(get('room-lobby').open, false);
  get('choose-online').dispatchEvent(new Event('click'));
  get('create-room').dispatchEvent(new Event('click'));
  assert.match(visited[1].searchParams.get('room'), /^YS-[A-Z0-9]+$/);
});

test('the compiled home menu offers solo and disables the multiplayer entry without starting a renderer or a socket', async () => {
  const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  const script = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].at(-1)[1];
  const art = html.match(/data:image\/webp;base64,([A-Za-z0-9+/=]+)/);
  assert.ok(art);
  assert.equal(Buffer.from(art[1], 'base64').subarray(8,12).toString(), 'WEBP');
  assert.doesNotMatch(html, /__HARBOR_ART__/);
  const onlineButton = html.match(/<button\b[^>]*\bid="choose-online"[^>]*>/)[0];
  assert.match(html, /id="choose-practice" href="\?mode=solo&amp;area=dock"/);
  assert.match(onlineButton, /\sdisabled[\s>]/);
  for (const href of [local, server]) {
    const document = menuDocument(), errors = [];
    const get = document.getElementById;
    let contextCalls = 0, sockets = 0;
    get('choose-online').disabled = true;
    get('game').getContext = () => { contextCalls++; throw Error('Unexpected renderer'); };
    class Socket { constructor() { sockets++; } }
    runInNewContext(script, { document, location: { href }, URL, WebSocket: Socket, console: { error: e => errors.push(e), warn() {} } });
    get('choose-online').dispatchEvent(new Event('click'));
    assert.equal(get('room-lobby').open, false);
    assert.equal(get('choose-solo').href, soloURL(href).href);
    assert.equal(get('choose-practice').href, soloURL(href, 1, 'dock').href);
    get('sparring-count').value = '5';
    get('sparring-count').dispatchEvent(new Event('change'));
    assert.equal(get('choose-solo').href, soloURL(href, 5).href);
    assert.equal(get('choose-practice').href, soloURL(href, 5, 'dock').href);
    assert.equal(get('local-host-help').hidden, href === server);
    assert.deepEqual([contextCalls, sockets, errors.length], [0, 0, 0]);
  }
});
