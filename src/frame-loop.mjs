export function makeFrameLoop(suspended, advance) {
  let previous = null;
  function resetTime() { previous = null; }
  function frame(now) {
    if (suspended()) {
      resetTime();
      return;
    }
    const dt = previous === null ? 0 : Math.min(0.075, Math.max(0, (now - previous) / 1000));
    previous = now;
    advance(dt);
  }
  return { frame, resetTime };
}
