export function delay(fnOrMs, ms = 300) {
  const checkMs = (value) => {
    // setTimeout runs a wait above 2147483647 ms (about 24 days) at once, so it is refused
    if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > 2147483647) {
      throw new TypeError(`delay expected ms to be a number of 0 or more, up to 2147483647, got ${String(value)}`);
    }
  };

  // Promise sleep mode: await delay(1500)
  if (typeof fnOrMs === "number") {
    checkMs(fnOrMs);
    return new Promise((resolve) => setTimeout(resolve, fnOrMs));
  }

  if (typeof fnOrMs !== "function") {
    throw new TypeError(`delay expected a number of ms or a function, got ${typeof fnOrMs}`);
  }
  checkMs(ms);

  // Debounced function mode: delay(fn, 300)
  let timer = null;
  let lastArgs = null;

  const delayed = (...args) => {
    lastArgs = args;
    clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      fnOrMs(...lastArgs);
    }, ms);
  };

  delayed.cancel = () => {
    clearTimeout(timer);
    timer = null;
  };

  delayed.flush = () => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
      fnOrMs(...lastArgs);
    }
  };

  return delayed;
}