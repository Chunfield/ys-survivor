// Step combat at 60 Hz and publish the latest completed state at 20 Hz.
export function startMatchClock(step, publish) {
  const interval = 1 / 60;
  let previous = performance.now(), carry = 0, ticks = 0;
  const timer = setInterval(() => {
    const now = performance.now();
    carry += Math.min((now - previous) / 1000, 0.2);
    previous = now;
    let updated = false;
    while (carry >= interval) {
      step(interval);
      carry -= interval;
      if (++ticks % 3 === 0) updated = true;
    }
    if (updated) publish();
  }, 12);
  return () => clearInterval(timer);
}
