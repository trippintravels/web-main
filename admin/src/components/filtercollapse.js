// filtercollapse.js — collapse the filter bar behind a chevron on narrow screens.
//
// Every list screen renders a filter block as a `.tt-fhdr` ("Filters (N of M)") directly
// followed by its sibling `.tt-fbar` (the controls). On a phone that bar is tall — it stacks
// one control per row — and pushes the actual table far down the page. So on mobile we hide
// the bar by DEFAULT and turn the header into a toggle with a chevron on its right; desktop is
// untouched (the chevron is CSS-hidden and the bar always shows — see index.css, ≤640 block).
//
// The open/closed choice is a single module-level flag, not DOM state: a filter change (select,
// date, More filters) re-renders the whole block from scratch, so a class on the old header would
// be lost. We re-apply `open` to each freshly-rendered header instead, exactly like datepicker /
// scrollfade re-enhance after every render. One filter bar per screen, so one flag is enough.
//
// Toggling only does anything at phone width (the chevron is the only affordance, and it's hidden
// above the breakpoint); a stray header click on desktop is ignored.

const MOBILE = typeof matchMedia !== 'undefined' ? matchMedia('(max-width:640px)') : { matches: false };
let open = false; // start collapsed; the flag survives re-renders

const CHEV = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>';

function apply(hdr) {
  hdr.classList.toggle('is-fcollapsed', !open);
  hdr.setAttribute('aria-expanded', open ? 'true' : 'false');
}

function enhanceOne(hdr) {
  if (hdr.dataset.fcDone) return;
  // only a header that actually labels a filter bar (its next sibling) gets the toggle
  const bar = hdr.nextElementSibling;
  if (!bar || !bar.classList || !bar.classList.contains('tt-fbar')) return;
  hdr.dataset.fcDone = '1';

  const chev = document.createElement('button');
  chev.type = 'button';
  chev.className = 'tt-fchev';
  chev.setAttribute('aria-label', 'Show or hide filters');
  chev.setAttribute('tabindex', '-1'); // the header itself is the control; skip a 2nd tab stop
  chev.innerHTML = CHEV;
  hdr.appendChild(chev);

  hdr.addEventListener('click', () => {
    if (!MOBILE.matches) return; // no collapse above the breakpoint
    open = !open;
    apply(hdr);
  });
  apply(hdr);
}

export function enhanceFilterCollapse(root) {
  if (!root || root.nodeType !== 1) return;
  if (root.matches && root.matches('.tt-fhdr')) enhanceOne(root);
  if (root.querySelectorAll) root.querySelectorAll('.tt-fhdr').forEach(enhanceOne);
}

let observer = null;
// Call once with #tt-main: enhances what's there, then re-applies on every later render.
export function initFilterCollapse(main) {
  if (!main) return;
  enhanceFilterCollapse(main);
  if (observer) return; // one observer app-wide
  observer = new MutationObserver((muts) => {
    for (const mu of muts) {
      if (mu.addedNodes) mu.addedNodes.forEach((n) => enhanceFilterCollapse(n));
    }
  });
  observer.observe(main, { childList: true, subtree: true });
}
