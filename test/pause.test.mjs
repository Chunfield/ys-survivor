import assert from 'node:assert/strict';
import test from 'node:test';
import { makeFrameLoop } from '../src/frame-loop.mjs';
import { makeInput } from '../src/input.mjs';
import { setupPlayMenu } from '../src/menu.mjs';
import { RingBout } from '../src/ring-bout.mjs';
import { seededRandom } from '../src/world.mjs';

class Control extends EventTarget {
  hidden = true;
  open = false;
  attributes = new Map();
  setAttribute(name, value) { this.attributes.set(name, value); }
  showModal() { this.open = true; }
  close() { this.open = false; this.dispatchEvent(new Event('close')); }
  focus() { document.activeElement = this; }
  click() { this.dispatchEvent(new Event('click')); }
}

function controls(t) {
  const previousWindow = globalThis.window, previousDocument = globalThis.document;
  const win = globalThis.window = new EventTarget();
  const doc = globalThis.document = new EventTarget();
  t.after(() => {
    if (previousWindow === undefined) delete globalThis.window; else globalThis.window = previousWindow;
    if (previousDocument === undefined) delete globalThis.document; else globalThis.document = previousDocument;
  });
  const nodes = new Map();
  const get = doc.getElementById = id => {
    if (!nodes.has(id)) nodes.set(id, new Control());
    return nodes.get(id);
  };
  doc.querySelector = selector => {
    assert.equal(selector, 'dialog[open]');
    return [...nodes.values()].find(node => node.open) ?? null;
  };
  const pad = Object.assign(new Control(), {
    querySelector: () => ({style: {}}), classList: {remove() {}},
  });
  function key(code, type = 'keydown', repeat = false) {
    const event = Object.assign(new Event(type, {cancelable: true}), {key: code, code, repeat});
    win.dispatchEvent(event);
    return event;
  }
  return {get, key, pad};
}

test('solo pause freezes the live bout and long-press timers, with no catch-up or commands from the menu', t => {
  const {get, key, pad} = controls(t);
  const bout = new RingBout(seededRandom(591));
  const menu = setupPlayMenu(true, () => { loop.resetTime(); input.pause(); });
  const input = makeInput(pad, [], () => menu.open || bout.phase !== 'fight', true);
  const loop = makeFrameLoop(() => menu.paused, dt => bout.advance(input.read(), dt));
  let now = 0;
  function frames(count) {
    for (let i = 0; i < count; i++) loop.frame(now += 1000 / 60);
  }
  frames(24);
  const countdown = bout.timer;
  key('Escape');
  key('Escape', 'keydown', true);
  assert.ok(menu.paused && document.activeElement === get('play-resume'));
  frames(120);
  assert.equal(bout.timer, countdown);
  get('play-resume').click();
  frames(1);
  assert.equal(bout.timer, countdown);
  frames(90);
  assert.equal(bout.phase, 'fight');
  key('KeyE'); key('KeyE', 'keyup'); key('KeyJ');
  frames(38);
  assert.ok(bout.you.drinking && bout.you.sipTime > 0.5);
  const snapshot = () => [bout.world.time, bout.you.sipTime, bout.brain.time, bout.drinks.delay,
    ...bout.you.core.position.toArray(), ...bout.bot.core.position.toArray(), ...bout.chair.body.position.toArray()];
  const before = snapshot();
  get('play-menu-open').click();
  key('KeyK'); key('KeyK', 'keyup'); key('KeyD');
  now += 30000;
  frames(2);
  assert.deepEqual(snapshot(), before);
  key('Escape');
  assert.equal(get('play-menu-open').attributes.get('aria-expanded'), 'false');
  assert.equal(document.activeElement, get('game'));
  key('KeyD', 'keydown', true);
  assert.equal(input.read().x, 0);
  frames(1);
  assert.deepEqual(snapshot(), before);
  frames(4);
  assert.ok(bout.you.drinking && bout.you.sipTime > before[1] && bout.you.sipTime < before[1] + 0.09);
  assert.equal(bout.you.attack, null);

  get('play-menu-open').click();
  key('KeyJ', 'keyup');
  now += 60000; // No animation callback between opening and closing.
  get('play-resume').click();
  const frozenTime = bout.world.time;
  frames(1);
  assert.equal(bout.world.time, frozenTime);
  frames(2);
  assert.ok(bout.you.hasDrink && !bout.you.drinking && !bout.you.attack);
});

test('pausing in flight freezes fuel and momentum, and resuming requires a fresh press to thrust', t => {
  const { key, pad } = controls(t), bout = new RingBout(seededRandom(615));
  bout.brain.think = () => ({ x: 0, z: 0, commands: [] });
  const menu = setupPlayMenu(true, () => { loop.resetTime(); input.pause(); });
  const input = makeInput(pad, [], () => menu.open || bout.phase !== 'fight', true);
  const loop = makeFrameLoop(() => menu.paused, dt => bout.advance(input.read(), dt));
  let now = 0;
  function frames(n) { for (let i = 0; i < n; i++) loop.frame(now += 1000 / 60); }
  frames(110);
  bout.jetpack.position = { ...bout.you.player };
  key('KeyF'); frames(2); key('KeyF', 'keyup');
  key('Space'); frames(35);
  assert.ok(bout.jetpack.thrusting && !bout.you.grounded);
  const snapshot = () => [bout.jetpack.fuel, bout.you.player.y, bout.you.core.velocity.y];
  const frozen = snapshot();
  key('Escape'); frames(180);
  assert.deepEqual(snapshot(), frozen);
  key('Escape'); frames(2);
  assert.equal(bout.jetpack.fuel, frozen[0]);
  assert.equal(bout.jetpack.thrusting, false);
  key('Space', 'keyup'); key('Space'); frames(18);
  assert.ok(bout.jetpack.thrusting && bout.jetpack.fuel < frozen[0]);
});

test('Escape respects other dialogs, and the online match keeps ticking behind its menu', t => {
  const {get, key} = controls(t);
  let frames = 0;
  const menu = setupPlayMenu(false, () => {});
  const loop = makeFrameLoop(() => menu.paused, () => frames++);
  get('invite-dialog').showModal();
  assert.equal(key('Escape').defaultPrevented, false);
  assert.equal(menu.open, false);
  get('invite-dialog').close();
  key('Escape');
  assert.ok(menu.open && !menu.paused);
  assert.equal(get('play-menu-online').hidden, false);
  loop.frame(1000); loop.frame(1020);
  assert.equal(frames, 2);
  key('Escape');
  assert.equal(menu.open, false);
});

test('E taps interact on release and a 400 ms hold drops exactly once, even between frames', t => {
  const { pad, key } = controls(t), input = makeInput(pad, []);
  let now = 0;
  t.mock.method(performance, 'now', () => now);
  for (const code of ['Digit1', 'Digit2', 'Digit3', 'KeyL']) {
    key(code); key(code, 'keydown', true); key(code, 'keyup');
  }
  assert.deepEqual(input.read().commands, ['slot1', 'slot2', 'slot3']);

  key('KeyE'); now += 399;
  assert.deepEqual(input.read().commands, []);
  key('KeyE', 'keyup');
  assert.deepEqual(input.read().commands, ['pickup']);

  key('KeyE'); now += 200; key('KeyE', 'keydown', true); now += 200;
  assert.deepEqual(input.read().commands, ['discard']);
  now += 1200; key('KeyE', 'keydown', true);
  assert.deepEqual(input.read().commands, []);
  key('KeyE', 'keyup');
  assert.deepEqual(input.read().commands, []);

  key('KeyE'); now += 425; key('KeyE', 'keyup');
  assert.deepEqual(input.read().commands, ['discard']);
});

test('the E button shares its hold with the keyboard, shows progress and consumes the resulting click', t => {
  const { pad, key, get } = controls(t), button = get('pickup');
  let now = 10;
  t.mock.method(performance, 'now', () => now);
  const style = new Map();
  Object.assign(button, { dataset: { command: 'pickup' }, setPointerCapture() {},
    style: { setProperty: (k, v) => style.set(k, v), removeProperty: k => style.delete(k) } });
  const input = makeInput(pad, [button]);
  const pointer = (type, target = button) => target.dispatchEvent(Object.assign(new Event(type, { cancelable: true }),
    { button: 0, pointerType: 'touch', pointerId: 3, detail: type === 'click' ? 1 : 0 }));

  pointer('pointerdown'); now += 200;
  assert.deepEqual(input.read().commands, []); assert.equal(style.get('--hold-fill'), '50%');
  key('KeyE'); pointer('pointerup', window); now += 200;
  assert.deepEqual(input.read().commands, ['discard']);
  key('KeyE', 'keyup'); pointer('lostpointercapture'); pointer('click');
  assert.deepEqual(input.read().commands, []);
  assert.equal(style.has('--hold-fill'), false);

  pointer('pointerdown'); now += 100; pointer('pointerup'); pointer('click');
  assert.deepEqual(input.read().commands, ['pickup']);
  pointer('pointerdown'); now += 400;
  assert.deepEqual(input.read().commands, ['discard']);
  pointer('pointerup'); pointer('click');
  assert.deepEqual(input.read().commands, []);
  pointer('pointerdown'); now += 360; pointer('pointercancel', window);
  now += 60; pointer('lostpointercapture'); pointer('pointerup');
  assert.deepEqual(input.read().commands, []);
  button.click();
  assert.deepEqual(input.read().commands, ['pickup']);
});

test('a pending E press is cancelled by pause, blur, loss of visibility or a blocked session', t => {
  const { pad, key } = controls(t);
  let now = 0, blocked = false;
  t.mock.method(performance, 'now', () => now);
  const input = makeInput(pad, [], () => blocked);
  for (const interrupt of [
    () => input.pause(),
    () => window.dispatchEvent(new Event('blur')),
    () => { document.hidden = true; document.dispatchEvent(new Event('visibilitychange')); },
    () => { blocked = true; input.read(); },
  ]) {
    key('KeyE'); now += 300; interrupt(); now += 1000;
    blocked = false; document.hidden = false;
    key('KeyE', 'keydown', true); key('KeyE', 'keyup');
    assert.deepEqual(input.read().commands, []);
  }
  key('KeyE'); key('KeyE', 'keyup');
  assert.deepEqual(input.read().commands, ['pickup']);
});
