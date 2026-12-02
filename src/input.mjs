const moves = new Set(['KeyW', 'ArrowUp', 'KeyS', 'ArrowDown', 'KeyA', 'ArrowLeft', 'KeyD', 'ArrowRight']);

const shortcuts = new Map([
  ['Space', 'jump'],
  ['ShiftLeft', 'dash'],
  ['ShiftRight', 'dash'],
  ['KeyJ', 'attack'],
  ['KeyK', 'heavy'],
  ['KeyE', 'pickup'],
  ['KeyF', 'ride'],
  ['KeyL', 'discard'],
  ['Digit1', 'slot1'],
  ['Digit2', 'slot2'],
  ['Digit3', 'slot3'],
]);

export function makeInput(pad, buttons, suspended = () => false, ringControls = false) {
  const held = new Set(),
    knob = pad.querySelector('.knob'),
    input = { x: 0, z: 0, commands: [] };
  let queued = [];
  // A key, mouse, and a second touch on the action pad can be held independently.
  const holds = { attack: new Set(), dash: new Set() };
  const keyActions = new Map();
  function press(action, token) {
    if (!ringControls || !holds[action]) {
      queued.push(action);
      return;
    }
    if (!holds[action].size) queued.push(action);
    holds[action].add(token);
  }
  function release(action, token, cancel = false) {
    if (holds[action]?.delete(token) && action === 'attack' && !holds.attack.size)
      queued.push(cancel || suspended() ? 'cancelHold' : 'attackUp');
  }
  let pointer = null,
    ax = 0,
    az = 0;
  window.addEventListener('keydown', (e) => {
    const buttonAction = e.target?.dataset?.command;
    const activating = e.code === 'Space' || e.code === 'Enter' || e.code === 'NumpadEnter';
    if (activating && !buttonAction && e.target?.closest?.('button, a[href]')) return;
    const focusedHold =
      ringControls &&
      (buttonAction === 'attack' || buttonAction === 'dash') &&
      activating;
    const action = focusedHold ? buttonAction : shortcuts.get(e.code);
    if (
      suspended() ||
      (!ringControls && (action === 'ride' || action === 'heavy')) ||
      (!moves.has(e.code) && !action) ||
      e.altKey ||
      e.ctrlKey ||
      e.metaKey
    )
      return;
    e.preventDefault();
    if (e.repeat) return;
    if (action && !held.has(e.code)) {
      press(action, e.code);
      keyActions.set(e.code, action);
    }
    held.add(e.code);
  });
  window.addEventListener('keyup', (e) => {
    held.delete(e.code);
    release(keyActions.get(e.code), e.code);
    keyActions.delete(e.code);
  });
  for (const button of buttons) {
    const command = button.dataset.command;
    const immediate = ['jump', 'dash', 'attack', 'heavy'].includes(command);
    if (immediate)
      button.addEventListener('pointerdown', (event) => {
        if (event.button !== 0 || suspended() || button.disabled) return;
        press(command, event.pointerId);
        if (ringControls && holds[command]) {
          // Keep keyboard focus on the game so Space still jumps after a pointer attack or dash.
          event.preventDefault();
          button.setPointerCapture(event.pointerId);
        }
      });
    if (ringControls && holds[command]) {
      button.addEventListener('contextmenu', (e) => e.preventDefault());
      for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'])
        button.addEventListener(type, (e) => release(command, e.pointerId, type !== 'pointerup'));
    }
    button.addEventListener('click', (event) => {
      if ((!immediate || !event.detail) && !suspended() && !button.disabled) {
        queued.push(command);
        if (ringControls && command === 'attack') queued.push('attackUp');
      }
    });
  }
  if (ringControls)
    for (const type of ['pointerup', 'pointercancel'])
      window.addEventListener(type, (e) => {
        release('attack', e.pointerId, type === 'pointercancel');
        release('dash', e.pointerId);
      });
  function recenter() {
    pointer = null;
    ax = az = 0;
    knob.style.transform = 'translate(0,0)';
    pad.classList.remove('active');
  }
  function reset() {
    const cancel = ringControls && holds.attack.size > 0;
    held.clear();
    keyActions.clear();
    holds.attack.clear();
    holds.dash.clear();
    queued = cancel ? ['cancelHold'] : [];
    recenter();
  }
  window.addEventListener('blur', reset);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) reset();
  });
  function aim(e) {
    const rect = pad.getBoundingClientRect(),
      range = rect.width * 0.32;
    if (range <= 0) return;
    const x = (e.clientX - rect.left - rect.width * 0.5) / range,
      z = (e.clientY - rect.top - rect.height * 0.5) / range;
    const len = Math.hypot(x, z),
      scale = Math.max(1, len);
    ax = len < 0.12 ? 0 : x / scale;
    az = len < 0.12 ? 0 : z / scale;
    knob.style.transform = 'translate(' + ax * range + 'px,' + az * range + 'px)';
  }
  pad.addEventListener('pointerdown', (e) => {
    if (suspended() || pointer !== null || e.button !== 0) return;
    e.preventDefault();
    pointer = e.pointerId;
    pad.setPointerCapture(pointer);
    pad.classList.add('active');
    aim(e);
  });
  pad.addEventListener('pointermove', (e) => {
    if (e.pointerId === pointer) aim(e);
  });
  for (const event of ['pointercancel', 'pointerup', 'lostpointercapture']) {
    pad.addEventListener(event, (e) => {
      if (e.pointerId === pointer) recenter();
    });
  }
  return {
    reset,
    pause() {
      // Discard queued taps and park the stick. Keys or action buttons held
      // before pausing can continue only if they stay down through the menu.
      queued = [];
      recenter();
    },
    read() {
      // Two equivalent keys held together count as one direction.
      const right = held.has('KeyD') || held.has('ArrowRight');
      const left = held.has('KeyA') || held.has('ArrowLeft');
      const down = held.has('KeyS') || held.has('ArrowDown');
      const up = held.has('KeyW') || held.has('ArrowUp');
      input.x = ax + Number(right) - Number(left);
      input.z = az + Number(down) - Number(up);
      input.attackHeld = holds.attack.size > 0;
      input.dashHeld = holds.dash.size > 0;
      input.commands = queued;
      queued = [];
      return input;
    },
  };
}
