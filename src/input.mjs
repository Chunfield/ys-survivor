const moves = new Set(['KeyW', 'ArrowUp', 'KeyS', 'ArrowDown', 'KeyA', 'ArrowLeft', 'KeyD', 'ArrowRight']);
const DROP_HOLD_MS = 400;

const shortcuts = new Map([
  ['Space', 'jump'],
  ['ShiftLeft', 'dash'],
  ['ShiftRight', 'dash'],
  ['KeyJ', 'attack'],
  ['KeyK', 'heavy'],
  ['KeyE', 'pickup'],
  ['KeyF', 'ride'],
  ['Digit1', 'slot1'],
  ['Digit2', 'slot2'],
  ['Digit3', 'slot3'],
]);

export function makeInput(pad, buttons, suspended = () => false, ringControls = false, vehicles = ringControls) {
  const held = new Set(),
    knob = pad.querySelector('.knob'),
    input = { x: 0, z: 0, commands: [] };
  let queued = [];
  // A key, mouse, and a second touch on the action pad can be held independently.
  const holds = { attack: new Set(), dash: new Set(), pickup: new Set(), jump: new Set() };
  const keyActions = new Map();
  const tracksHold = action => action === 'pickup' || action === 'attack' ||
    (vehicles && (action === 'jump' || action === 'dash'));
  let pickupButton, pickupStarted = null;
  function clearPickup() {
    if (pickupStarted === null) return;
    pickupStarted = null;
    pickupButton?.style.removeProperty('--hold-fill');
  }
  function updatePickup(released = false) {
    if (pickupStarted === null) return;
    if (!suspended()) {
      const elapsed = performance.now() - pickupStarted;
      if (elapsed >= DROP_HOLD_MS) queued.push('discard');
      else if (released) queued.push('pickup');
      else {
        pickupButton?.style.setProperty('--hold-fill', Math.floor(elapsed / DROP_HOLD_MS * 100) + '%');
        return;
      }
    }
    clearPickup();
  }
  function press(action, token) {
    if (!tracksHold(action)) {
      queued.push(action);
      return;
    }
    if (!holds[action].size) {
      if (action === 'pickup') pickupStarted = performance.now();
      else queued.push(action);
    }
    holds[action].add(token);
  }
  function release(action, token, cancel = false) {
    if (!holds[action]?.delete(token) || holds[action].size) return;
    if (action === 'pickup') {
      if (cancel) clearPickup(); else updatePickup(true);
    } else if (action === 'attack') queued.push(cancel || suspended() ? 'cancelHold' : 'attackUp');
  }
  let pointer = null,
    ax = 0,
    az = 0;
  window.addEventListener('keydown', (e) => {
    const buttonAction = e.target?.dataset?.command;
    const activating = e.code === 'Space' || e.code === 'Enter' || e.code === 'NumpadEnter';
    if (activating && !buttonAction && e.target?.closest?.('button, a[href]')) return;
    const focusedHold = tracksHold(buttonAction) && activating;
    const action = focusedHold ? buttonAction : shortcuts.get(e.code);
    if (
      suspended() ||
      (!vehicles && action === 'ride') || (!ringControls && action === 'heavy') ||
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
    if (command === 'pickup') pickupButton = button;
    const onPress = ['jump', 'dash', 'attack', 'heavy', 'pickup'].includes(command);
    if (onPress)
      button.addEventListener('pointerdown', (event) => {
        if (event.button !== 0 || suspended() || button.disabled) return;
        press(command, event.pointerId);
        if (tracksHold(command)) {
          // Keep keyboard focus on the game and receive the release even outside the button.
          event.preventDefault();
          button.setPointerCapture(event.pointerId);
        }
      });
    if (tracksHold(command)) {
      button.addEventListener('contextmenu', (e) => e.preventDefault());
      for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'])
        button.addEventListener(type, (e) => release(command, e.pointerId, type !== 'pointerup'));
    }
    button.addEventListener('click', (event) => {
      if ((!onPress || (!event.detail && !event.pointerType)) && !suspended() && !button.disabled) {
        queued.push(command);
        if (command === 'attack') queued.push('attackUp');
      }
    });
  }
  for (const type of ['pointerup', 'pointercancel'])
    window.addEventListener(type, (e) => {
      release('pickup', e.pointerId, type === 'pointercancel');
      release('attack', e.pointerId, type === 'pointercancel');
      release('dash', e.pointerId);
      release('jump', e.pointerId);
    });
  function recenter() {
    pointer = null;
    ax = az = 0;
    knob.style.transform = 'translate(0,0)';
    pad.classList.remove('active');
  }
  function reset() {
    const cancel = holds.attack.size > 0 || queued.includes('cancelHold');
    held.clear();
    keyActions.clear();
    holds.attack.clear();
    holds.dash.clear();
    holds.jump.clear();
    holds.pickup.clear();
    clearPickup();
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
      // Dropping and thrust require a fresh press after closing a menu.
      queued = [];
      holds.pickup.clear();
      holds.jump.clear();
      holds.dash.clear();
      clearPickup();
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
      input.jumpHeld = holds.jump.size > 0;
      updatePickup();
      input.commands = queued;
      queued = [];
      return input;
    },
  };
}
