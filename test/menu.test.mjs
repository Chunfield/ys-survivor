import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { campaignURL, duelInviteURL, duelURL, gameRoute, menuURL, newDuelURL, roomURL, setupMenu, soloURL } from '../src/menu.mjs';
import { readLook } from '../src/appearance.mjs';
import { setupWardrobe } from '../src/wardrobe.mjs';

const local = 'file:///Users/test/Personal%20Game%20Projects/YS-Survivor.html';
const server = 'http://127.0.0.1:4173/';
const lan = 'http://192.168.1.20:4174/index.html';

test('the two solo scenes have direct routes on file, localhost, LAN and GitHub Pages', () => {
  for (const entry of [local, server, lan, 'https://chunfield.github.io/ys-survivor/']) {
    assert.deepEqual(gameRoute(entry), { mode: 'menu', room: null });
    const solo = soloURL(entry);
    assert.equal(solo.pathname, new URL(entry).pathname);
    assert.deepEqual(gameRoute(solo), { mode: 'solo', area: 'campaign', level: 1, room: null });
    assert.deepEqual(gameRoute(soloURL(entry, 4)), { mode: 'solo', area: 'dock', room: null });
    assert.equal(menuURL(solo).href, entry);
    const dock = soloURL(solo, 4, 'dock');
    assert.deepEqual(gameRoute(dock), { mode: 'solo', area: 'dock', room: null });
    assert.equal(menuURL(dock).href, entry);
    for (let level = 1; level <= 5; level++) {
      const campaign = campaignURL(dock, level);
      assert.deepEqual(gameRoute(campaign), { mode: 'solo', area: 'campaign', level, room: null });
      assert.equal(campaign.searchParams.has('bots'), false);
      assert.equal(menuURL(campaign).href, entry);
    }
    assert.equal(dock.searchParams.has('bots'), false);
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

test('six-digit duel invites preserve the Pages path and never carry the host role to another tab', () => {
  const pages = 'https://chunfield.github.io/ys-survivor/';
  const created = newDuelURL(pages);
  assert.match(created.searchParams.get('room'), /^\d{6}$/);
  assert.equal(gameRoute(created).duelRole, 'host');
  const invitation = duelURL(created, '012345');
  assert.equal(invitation.pathname, '/ys-survivor/'); assert.equal(invitation.hash, '');
  assert.equal(duelInviteURL(server, '012345').href, invitation.href);
  assert.deepEqual(gameRoute(invitation), { mode: 'online', room: '012345', duelRole: 'guest' });
  assert.equal(gameRoute(invitation, { duelHost: '012345' }).duelRole, 'host');
  assert.equal(gameRoute(invitation, { duelHost: '123456' }).duelRole, 'guest');
  assert.equal(gameRoute(pages + '?room=123&mode=duel').mode, 'menu');
});

class Control extends EventTarget {
  hidden = false;
  open = false;
  disabled = false;
  value = 'DOCK';
  attributes = new Map();
  children = [];
  style = {};
  append(...nodes) { this.children.push(...nodes); }
  prepend(...nodes) { this.children.unshift(...nodes); }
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
  return { getElementById, querySelector: selector => getElementById(selector.slice(1)), createElement: () => new Control() };
}

test('the fitting room previews drafts, mixes individual items and only equips explicitly saved looks', async t => {
  const doc = menuDocument(), saved = new Map();
  const storage = { getItem: key => saved.get(key), setItem: (key, value) => saved.set(key, value) };
  for (const [key, value] of Object.entries({ document: doc, localStorage: storage, sessionStorage: undefined })) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { value, configurable: true });
    t.after(() => { if (previous) Object.defineProperty(globalThis, key, previous); else delete globalThis[key]; });
  }
  const get = doc.getElementById, click = node => node.dispatchEvent(new Event('click'));
  let loads = 0, current, rear, turns = 0;
  setupWardrobe(async () => {
    loads++;
    return {
      open(code, back) { current = code; rear = back; }, wear(code) { current = code; },
      side(back) { rear = back; }, turn() { turns++; }, close() { current = null; },
    };
  });
  assert.equal(loads, 0);
  click(get('choose-outfit'));
  const presets = get('outfit-presets').children, parts = get('outfit-slots').children;
  assert.deepEqual(get('ys-stats').children.map(stat => stat.children.map(n => n.textContent)),
    ['力量', '灵巧', '移速', '空控', '韧性'].map(name => [name, '5']));
  const tabs = get('outfit-tabs').children;
  const part = (slot, item) => parts[slot].children[item];
  const activeTab = index => {
    tabs.forEach((tab, i) => {
      assert.equal(tab.attributes.get('aria-selected'), String(i === index));
      assert.equal(tab.tabIndex, i === index ? 0 : -1);
      assert.equal(tab.attributes.get('aria-controls'), parts[i].id);
      assert.equal(parts[i].attributes.get('aria-labelledby'), tab.id);
      assert.equal(parts[i].hidden, i !== index);
    });
  };
  const pressKey = (index, key) => {
    const event = Object.assign(new Event('keydown', { cancelable: true }), { key });
    tabs[index].dispatchEvent(event);
    assert.equal(event.defaultPrevented, true);
  };
  assert.deepEqual(tabs.map(tab => tab.textContent), ['头饰1', '面饰', '背饰']);
  assert.deepEqual(parts[0].children.slice(4).map(b => b.textContent), ['恐龙头套', '南瓜头套', '恐龙头套2']);
  activeTab(0);
  // Change the draft while the model is still loading.
  click(presets[2]); click(tabs[2]); click(part(2, 3)); activeTab(2);
  await Promise.resolve();
  assert.equal(current, '223'); assert.equal(rear, true);
  assert.equal(presets.filter(p => p.attributes.get('aria-pressed') === 'true').length, 0);
  assert.equal(part(2, 3).attributes.get('aria-pressed'), 'true');
  click(get('turn-outfit')); assert.equal(turns, 1);
  click(get('wardrobe-cancel'));
  assert.equal(current, null); assert.equal(readLook(), '000');
  click(get('choose-outfit')); assert.equal(current, '000');
  activeTab(0);
  click(presets[1]); click(part(0, 4)); assert.equal(current, '411');
  pressKey(0, 'ArrowLeft'); activeTab(2); assert.equal(rear, true); assert.equal(current, '411');
  pressKey(2, 'Home'); activeTab(0);
  pressKey(0, 'ArrowRight'); activeTab(1); assert.equal(rear, false); assert.equal(tabs[1].focused, true);
  click(part(1, 0)); pressKey(1, 'End'); click(part(2, 2));
  click(get('wear-outfit'));
  assert.equal(readLook(), '402'); assert.equal(get('equipped-look').textContent, '自定义搭配');
  click(get('choose-outfit')); assert.equal(current, '402');
  click(part(0, 5)); assert.equal(current, '502'); get('wardrobe').close();
  assert.equal(readLook(), '402');
  click(get('choose-outfit')); click(part(0, 5)); click(get('wear-outfit'));
  assert.equal(readLook(), '502');
  click(get('choose-outfit')); click(tabs[1]); click(part(1, 3));
  click(tabs[0]); click(part(0, 6)); assert.equal(current, '632');
  click(get('wear-outfit')); assert.equal(readLook(), '632');
  click(get('choose-outfit')); assert.equal(current, '632');
  click(presets[0]); click(get('wear-outfit'));
  assert.equal(readLook(), '000'); assert.equal(get('equipped-look').textContent, '原装 YS');
  assert.equal(loads, 1); assert.equal(presets.length, 4); assert.equal(parts.length, 3);
});

test('the enabled lobby can be cancelled, validates room codes, joins a shared room and creates a new room', t => {
  const original = globalThis.document;
  const doc = menuDocument();
  globalThis.document = doc;
  t.after(() => { if (original) globalThis.document = original; else delete globalThis.document; });
  const get = doc.getElementById, visited = [];
  setupMenu(local, url => visited.push(url));
  assert.equal(get('local-host-help').hidden, false);
  get('choose-solo').dispatchEvent(new Event('click'));
  assert.ok(get('solo-menu').open && get('choose-practice').focused);
  get('solo-back').dispatchEvent(new Event('click'));
  assert.ok(!get('solo-menu').open && get('choose-solo').focused);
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
  get('join-code').value = '  028471  ';
  get('join-code').dispatchEvent(new Event('input'));
  get('join-form').dispatchEvent(new Event('submit', { cancelable: true }));
  assert.equal(visited[0].href, 'https://chunfield.github.io/ys-survivor/?room=028471&mode=duel');
  assert.equal(get('room-lobby').open, false);
  get('choose-online').dispatchEvent(new Event('click'));
  get('create-room').dispatchEvent(new Event('click'));
  assert.match(visited[1].searchParams.get('room'), /^\d{6}$/);
  assert.equal(gameRoute(visited[1]).duelRole, 'host');
});

test('the compiled home menu opens the duel lobby without starting a renderer or a socket', async () => {
  const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  const script = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].at(-1)[1];
  const art = html.match(/data:image\/webp;base64,([A-Za-z0-9+/=]+)/);
  assert.ok(art);
  const poster = await readFile(new URL('../src/art/menu-brawl.webp', import.meta.url));
  assert.equal(poster.subarray(8,12).toString(), 'WEBP');
  assert.ok(poster.equals(Buffer.from(art[1], 'base64')), 'the menu embeds the current cover art');
  const titleSection = html.slice(html.indexOf('<section id="title-menu"'), html.indexOf('<dialog id="solo-menu"'));
  assert.doesNotMatch(titleSection, /货运码头|sparring-count/);
  assert.match(html, /<title>YS BRAWL · 主菜单<\/title>/);
  assert.match(titleSection, /<span>YS<\/span>\s+<span>BRAWL<\/span>/);
  assert.ok(!html.includes('__MENU_POSTER__'));
  const onlineButton = html.match(/<button\b[^>]*\bid="choose-online"[^>]*>/)[0];
  assert.match(html, /id="choose-practice" href="\?mode=solo&amp;area=dock"/);
  const modes = html.match(/<dialog id="solo-menu"[^>]*>([\s\S]*?)<\/dialog>/)[1];
  const guide = html.match(/<dialog id="weapon-guide"[^>]*>([\s\S]*?)<\/dialog>/)[1];
  assert.match(guide, /<kbd>J<\/kbd>/);
  assert.doesNotMatch(guide, /<kbd>[LE]<\/kbd>|丢弃|放下/);
  assert.doesNotMatch(html, /id="discard-action"|aria-keyshortcuts="L"/);
  assert.doesNotMatch(modes, /<select|<details|sparring-count/);
  assert.doesNotMatch(onlineButton, /\sdisabled[\s>]/);
  for (const href of [local, server, 'https://chunfield.github.io/ys-survivor/']) {
    const document = menuDocument(), errors = [];
    const get = document.getElementById;
    let contextCalls = 0, sockets = 0;
    get('game').getContext = () => { contextCalls++; throw Error('Unexpected renderer'); };
    class Socket { constructor() { sockets++; } }
    runInNewContext(script, { document, location: { href }, URL, WebSocket: Socket, console: { error: e => errors.push(e), warn() {} } });
    get('choose-online').dispatchEvent(new Event('click'));
    assert.equal(get('room-lobby').open, true);
    get('lobby-back').dispatchEvent(new Event('click'));
    get('choose-solo').dispatchEvent(new Event('click'));
    assert.equal(get('solo-menu').open, true);
    assert.ok(get('choose-practice').focused);
    assert.equal(get('choose-campaign').href, campaignURL(href).href);
    assert.equal(get('choose-practice').href, soloURL(href, 1, 'dock').href);
    assert.equal(get('local-host-help').hidden, href !== local);
    assert.deepEqual([contextCalls, sockets, errors.length], [0, 0, 0]);
  }
});

test('the weapon guide shows six weapons, the flexible melee model and the actual bolt stacking rule', async t => {
  const { setupWeaponGuide } = await import('../src/weapon-guide.mjs');
  const previous = globalThis.document, doc = menuDocument(), get = doc.getElementById;
  globalThis.document = doc;
  t.after(() => { if (previous) globalThis.document = previous; else delete globalThis.document; });
  const shown = []; let loads = 0, turns = 0, closes = 0;
  setupWeaponGuide(() => { loads++; return { show: kind => shown.push(kind), turn: () => turns++, close: () => closes++ }; });
  assert.equal(loads, 0);
  const click = button => button.dispatchEvent(new Event('click'));
  click(get('choose-guide'));
  assert.equal(get('weapon-guide').open, true);
  const choices = get('guide-choices').children;
  assert.deepEqual(choices.map(b => b.textContent), ['树枝', '石头', '铲子', '十字弩', '魔法书', '八级甲']);
  assert.equal(get('guide-action').textContent, '上挑'); assert.equal(get('guide-effect').hidden, true);
  assert.match(get('guide-description').textContent, /按住 J 蓄力.*松手.*1\.2 秒.*1\.6 倍.*2 倍/);
  click(choices[3]); assert.equal(choices[3].attributes.get('aria-pressed'), 'true');
  assert.equal(get('guide-effect').hidden, false);
  assert.match(get('guide-effect').textContent, /25%.*6 支/);
  assert.equal(get('guide-action').textContent, '射箭');
  click(choices[4]);
  assert.equal(get('guide-effect').hidden, true);
  assert.equal(get('guide-action').textContent, '长按吟唱');
  assert.match(get('guide-location').textContent, /第 4 关/);
  click(choices[5]);
  assert.equal(get('guide-action').textContent, '甩击');
  assert.equal(get('guide-type').textContent, '近战');
  assert.match(get('guide-location').textContent, /第 2 关/);
  click(get('guide-turn')); click(get('guide-back'));
  assert.equal(turns, 1); assert.equal(closes, 1); assert.equal(get('choose-guide').focused, true);
  click(get('choose-guide')); assert.deepEqual(shown, ['shovel', 'crossbow', 'spellbook', 'bajijia', 'bajijia']); assert.equal(loads, 1);
});
