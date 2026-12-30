// formmodal.js — the shared modal shell for every admin add/edit form.
// Desktop → right-side drawer (480px; 720px when wide); mobile → bottom drawer
// (grab-handle + swipe-down).
//
// The form markup is rendered INSIDE the screen's own `main` (#tt-main) container,
// just wrapped in this fixed-position overlay. That is deliberate: every screen reads
// its fields with `main.querySelector('[data-f]')`, so keeping the form inside `main`
// means none of the existing read/sync/save/validation logic has to change — this
// module only changes layout + close behaviour. (#tt-main is position:relative with no
// transform/filter, so position:fixed still anchors to the viewport.)
//
// Close model (product decision): Esc, the header ×, the form's own Cancel button, and a
// click on the dim backdrop (anywhere outside the dialog) all close + discard; on mobile
// the drawer can also be swiped down past a threshold.

const X_SVG = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>';

// The inner dialog markup (header + scroll body + sticky footer), shared by the
// render-driven form modals and the imperative openModal() below.
function dialogHtml(title, body, footer, wide) {
  return '<div class="tt-fm' + (wide ? ' tt-fm-wide' : '') + '" role="dialog" aria-modal="true" aria-labelledby="tt-fm-title">' +
      '<div class="tt-fm-grab" data-fm-grab aria-hidden="true"></div>' +
      '<div class="tt-fm-hd"><h2 id="tt-fm-title">' + title + '</h2>' +
        '<button type="button" class="tt-fm-x" data-fm-x aria-label="Close">' + X_SVG + '</button></div>' +
      '<div class="tt-fm-bd" data-fm-bd>' + body + '</div>' +
      (footer ? '<div class="tt-fm-ft">' + footer + '</div>' : '') +
    '</div>';
}

// Wrap a form in the overlay + dialog markup.
//   title  — header text
//   body   — the scrollable field markup
//   footer — the action buttons (kept with their existing ids so screen wiring finds
//            them); put the form's error element here too so it's always visible.
//   wide   — true for the content-rich booking forms → 720px drawer (default 480px).
export function formModal({ title, body, footer, wide }) {
  return '<div class="tt-fm-ov" data-fm-ov>' + dialogHtml(title, body, footer, wide) + '</div>';
}

// Imperative modal for standalone flows not driven by a screen's render loop — e.g. the
// post-save PDF prompt. Same shell/look/behaviour as the form modals (Esc + × + backdrop
// click close, scroll-lock, mobile swipe-down). Returns { el, setContent, close }:
// multi-step flows call setContent(title, body, footer) to swap steps IN PLACE, so it is
// always one overlay, never stacked. Opened after the form modal has closed.
export function openModal({ title, body, footer, onClose }) {
  const host = document.getElementById('dash-root') || document.body;
  const ov = document.createElement('div');
  ov.className = 'tt-fm-ov';
  ov.innerHTML = dialogHtml(title, body, footer || '');
  host.appendChild(ov);
  document.documentElement.classList.add('tt-fm-lock');

  let closed = false;
  const close = () => {
    if (closed) return; closed = true;
    document.removeEventListener('keydown', onKey);
    if (ov.parentNode) ov.parentNode.removeChild(ov);
    document.documentElement.classList.remove('tt-fm-lock');
    if (onClose) onClose();
  };
  const onKey = (e) => { if (e.key === 'Escape') { e.preventDefault(); close(); } };
  document.addEventListener('keydown', onKey);
  // A click on the dim backdrop (outside the dialog) closes too, matching the form modals.
  // Guarded to e.target === ov; setContent() rewrites ov's innerHTML, not ov itself, so
  // this listener (bound to the stable ov element) survives step swaps.
  ov.addEventListener('click', (e) => { if (e.target === ov) close(); });

  const wire = () => {
    const x = ov.querySelector('[data-fm-x]'); if (x) x.onclick = (e) => { e.preventDefault(); close(); };
    wireSwipe(ov, close);
  };
  wire();
  return {
    el: ov,
    setContent: (t, b, f) => {
      ov.innerHTML = dialogHtml(t, b, f || '');
      const d = ov.querySelector('.tt-fm'); if (d) d.style.animation = 'none';  // step swaps don't replay the slide-in
      wire();
    },
    close,
  };
}

// Only one form modal is ever open app-wide at a time, so this module-singleton state
// is safe.
let escHandler = null;
let wasOpen = false;
let savedScroll = 0;

// Call once per screen render, whether or not a modal is present. When a modal is in
// `main`: wires close behaviour, locks background scroll, focuses the first field on the
// INITIAL open only (so structural re-renders don't steal focus mid-edit), and restores
// body scroll across those re-renders. When none is present: tears all of that down.
// Idempotent — safe to re-run after every render.
export function syncFormModal(main, opts) {
  opts = opts || {};
  const onClose = opts.onClose || function () {};
  if (escHandler) { document.removeEventListener('keydown', escHandler); escHandler = null; }

  const ov = main.querySelector('[data-fm-ov]');
  if (!ov) {
    document.documentElement.classList.remove('tt-fm-lock');
    wasOpen = false;
    return;
  }
  document.documentElement.classList.add('tt-fm-lock');

  // Esc closes (desktop).
  escHandler = function (e) { if (e.key === 'Escape') { e.preventDefault(); onClose(); } };
  document.addEventListener('keydown', escHandler);

  // A click on the dim backdrop (outside the dialog) closes + discards, like Esc / ×.
  // Guarded to e.target === ov so clicks inside the dialog never close it; ov is recreated
  // on each structural re-render, so (re)binding here every call keeps the live element wired.
  ov.onclick = function (e) { if (e.target === ov) onClose(); };

  // Header × (the screen wires its own Cancel button to the same close).
  const x = ov.querySelector('[data-fm-x]');
  if (x) x.onclick = function (e) { e.preventDefault(); onClose(); };

  const bd = ov.querySelector('[data-fm-bd]');
  const firstOpen = !wasOpen;
  wasOpen = true;
  // A structural re-render rebuilds main.innerHTML, recreating this dialog element — which
  // would replay the slide-in animation and read as a flash (e.g. toggling a car type, or a
  // dependent Make→Model re-render). Animate only the first open; kill it on re-renders.
  // This runs in the same synchronous tick as the innerHTML write (before paint), so no flash.
  const dialog = ov.querySelector('.tt-fm');
  if (dialog && !firstOpen) dialog.style.animation = 'none';
  if (firstOpen) {
    savedScroll = 0;
    if (bd) {
      const el = bd.querySelector('input:not([type=hidden]):not([disabled]), select:not([disabled]), textarea:not([disabled])');
      if (el) setTimeout(function () { try { el.focus(); } catch (_) {} }, 30);
    }
  } else if (bd) {
    bd.scrollTop = savedScroll; // keep place across structural re-renders
  }
  if (bd) bd.addEventListener('scroll', function () { savedScroll = bd.scrollTop; }, { passive: true });

  wireSwipe(ov, onClose);
}

// Mobile drawer: drag the grab-handle / header down; past ~110px it dismisses. Attached
// to the handle + header only (never the scroll body), so body scrolling is unaffected.
// On desktop there are no touch events, so these listeners simply never fire.
function wireSwipe(ov, onClose) {
  const dialog = ov.querySelector('.tt-fm');
  const grab = ov.querySelector('[data-fm-grab]');
  const hd = ov.querySelector('.tt-fm-hd');
  if (!dialog) return;
  let startY = 0, dy = 0, dragging = false;
  const start = function (e) { if (!e.touches || !e.touches[0]) return; startY = e.touches[0].clientY; dy = 0; dragging = true; dialog.style.transition = 'none'; };
  const move = function (e) { if (!dragging || !e.touches[0]) return; dy = Math.max(0, e.touches[0].clientY - startY); dialog.style.transform = 'translateY(' + dy + 'px)'; };
  const end = function () { if (!dragging) return; dragging = false; dialog.style.transition = ''; dialog.style.transform = ''; if (dy > 110) onClose(); };
  [grab, hd].forEach(function (el) {
    if (!el) return;
    el.addEventListener('touchstart', start, { passive: true });
    el.addEventListener('touchmove', move, { passive: true });
    el.addEventListener('touchend', end);
  });
}
