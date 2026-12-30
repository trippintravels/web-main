// scrollfade.js — horizontal-scroll affordance for the dense list tables.
//
// On a narrow screen a `.tt-scrollx` table is wider than the viewport and scrolls
// sideways. To signal that, we fade the content under a soft white gradient at whichever
// edge still has hidden content: a fade on the RIGHT while more is off-screen to the right,
// a fade on the LEFT once scrolled away from the start, both in the middle, and none when it
// fits or is scrolled fully to that end. The right fade disappears exactly at full-right
// scroll (and the left at the start), so the gradient always points toward real content.
//
// The fade itself is pure CSS: a `-webkit-mask`/`mask` on `.tt-scrollx` keyed to the
// `sx-l` / `sx-r` classes (see index.css). The mask is anchored to the element's visible
// box (not the scrolled content), so the gradient stays pinned to the left/right edges. All
// this module does is toggle those two classes from the live scroll position — no data, no
// layout, no change to any existing behaviour.
//
// Runs automatically after every render via one MutationObserver on #tt-main (like the date
// skin), so every screen's table is covered without touching the page modules.

function enhanceOne(el) {
  if (el.dataset.sxDone) return;
  el.dataset.sxDone = '1';

  const update = () => {
    // epsilon absorbs sub-pixel rounding / zoom so the edge state latches cleanly
    const max = el.scrollWidth - el.clientWidth;
    if (max <= 2) { el.classList.remove('sx-l', 'sx-r'); return; } // fits → no fade
    const x = el.scrollLeft;
    el.classList.toggle('sx-l', x > 1);
    el.classList.toggle('sx-r', x < max - 1);
  };

  el.__sxUpdate = update;                       // so the observer can re-check after content changes
  el.addEventListener('scroll', update, { passive: true });
  if (typeof ResizeObserver !== 'undefined') {
    const ro = new ResizeObserver(update);     // width changes (rotate, column reflow) re-evaluate
    ro.observe(el);
  }
  update();
}

export function enhanceScrollFades(root) {
  if (!root || root.nodeType !== 1) return;
  if (root.matches && root.matches('.tt-scrollx')) enhanceOne(root);
  if (root.querySelectorAll) root.querySelectorAll('.tt-scrollx').forEach(enhanceOne);
}

let observer = null;
// Call once with #tt-main: enhances what's there, then watches for every later render.
export function initScrollFades(main) {
  if (!main) return;
  enhanceScrollFades(main);
  if (observer) return; // one observer app-wide
  observer = new MutationObserver((muts) => {
    const touched = new Set();
    for (const mu of muts) {
      if (mu.addedNodes) mu.addedNodes.forEach((n) => enhanceScrollFades(n));
      // A scroller's content can arrive after it's enhanced (e.g. the dashboard activity
      // table is injected into an already-rendered wrapper). Re-evaluate its overflow when
      // anything inside it changes, so the fade appears without needing a scroll/resize.
      const host = mu.target && mu.target.closest ? mu.target.closest('.tt-scrollx') : null;
      if (host && host.__sxUpdate) touched.add(host);
    }
    if (touched.size) requestAnimationFrame(() => touched.forEach((h) => h.__sxUpdate()));
  });
  observer.observe(main, { childList: true, subtree: true });
}
