// ###################
// lockScroll(locked = true) -> unlock
// Stops the page from scrolling. Locks are counted: the page scrolls again only when every lock is
// released, in any order (two modals open at once). lockScroll(false) releases all of them.
// ###################
let locks = 0;
let saved = null;
let epoch = 0; // lockScroll(false) starts a new one: an unlock from an older one does nothing

const release = () => {
  if (!saved) return;
  document.body.style.overflow = saved.overflow;
  document.body.style.paddingRight = saved.padding;
  saved = null;
};

export function lockScroll(locked = true) {
  if (typeof document === "undefined" || !document.body) return () => {};

  if (!locked) {
    epoch++;
    locks = 0;
    release();
    return () => {};
  }

  if (locks === 0) {
    const body = document.body;
    const scrollbarWidth = window.innerWidth - document.documentElement.clientWidth;
    saved = { overflow: body.style.overflow, padding: body.style.paddingRight };
    body.style.overflow = "hidden";
    if (scrollbarWidth > 0) body.style.paddingRight = `${scrollbarWidth}px`;
  }
  locks++;

  const mine = epoch;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    // lockScroll(false) already cleared everything, and a lock made after it is not ours to release
    if (mine !== epoch || locks === 0) return;
    locks--;
    if (locks === 0) release();
  };
}
