// Self-contained resting appearance for native date inputs (cross-browser consistency).
//
// The admin's date fields are deeply wired: native showPicker(), dynamic min/max range
// linking (start <= end on bookings and the From/To filter), keyboard typing, and queries
// by `input[type="date"]`. So we KEEP the native input exactly as-is — its value, change,
// min/max, showPicker and query behaviour are all untouched — and only COVER its resting
// look with a skin that renders identically in every browser:
//
//   <label.tt-field><span>…</span>
//     <span.tt-date-skin>
//       <input type="date">                              ← unchanged (value / picker / events)
//       <span.tt-date-face>22 Dec 2026 [cal icon]</span> ← cosmetic cover, pointer-events:none
//     </span>
//   </label>
//
// CSS hides the face while the field is focused (:focus-within), so native typing and the
// native picker show through during editing. Re-parenting the input into the skin preserves
// its attributes, properties (incl. `_bound`), listeners and all descendant-selector matches
// ([data-f], [data-flt], `.tt-fm input[type="date"]`, …) — verified: no date logic depends
// on the input's position.
//
// Runs automatically after every render via one MutationObserver on #tt-main (initDatePickers),
// so filter bars, forms and standalone fields are all covered without touching screen modules.

import { formatHouse } from '@/lib/datefmt.js';

const CAL = '<svg class="tt-date-ic" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/></svg>';

function enhanceOne(inp) {
  if (inp.dataset.dsDone || !inp.parentNode) return;
  inp.dataset.dsDone = '1';
  const ph = inp.getAttribute('placeholder') || 'Choose date';

  const skin = document.createElement('span');
  skin.className = 'tt-date-skin';
  if (inp.disabled) skin.classList.add('is-disabled');
  const face = document.createElement('span');
  face.className = 'tt-date-face';
  face.setAttribute('aria-hidden', 'true');

  inp.parentNode.insertBefore(skin, inp); // skin takes the input's slot…
  skin.appendChild(inp);                   // …then adopts the input (listeners/props kept)
  skin.appendChild(face);

  const render = () => {
    const txt = formatHouse(inp.value);
    face.innerHTML = '<span class="tt-date-txt' + (txt ? '' : ' ph') + '">' + (txt || ph) + '</span>' + CAL;
  };
  render();
  inp.addEventListener('change', render);
  inp.addEventListener('input', render);
  // Click anywhere opens the native picker. Form dates already wire a click→showPicker
  // (that sets min/max just-in-time); a second call there is a caught no-op. Filter and
  // standalone dates get their open behaviour from here.
  inp.addEventListener('click', () => { try { if (inp.showPicker) inp.showPicker(); } catch (_) {} });
}

export function enhanceDates(root) {
  if (!root || root.nodeType !== 1) return;
  if (root.matches && root.matches('input[type="date"]')) enhanceOne(root);
  if (root.querySelectorAll) root.querySelectorAll('input[type="date"]').forEach(enhanceOne);
}

let observer = null;
// Call once with #tt-main: enhances what's there, then watches for every later render.
export function initDatePickers(main) {
  if (!main) return;
  enhanceDates(main);
  if (observer) return; // one observer app-wide
  observer = new MutationObserver((muts) => {
    for (const mu of muts) {
      if (mu.addedNodes) mu.addedNodes.forEach((n) => enhanceDates(n));
    }
  });
  observer.observe(main, { childList: true, subtree: true });
}
