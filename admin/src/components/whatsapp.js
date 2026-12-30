// The WhatsApp reach-out launcher (DOM side; the pure link/number/template logic is in
// lib/whatsapp.js). One entry point — launchWhatsApp() — handles every platform:
//   • Desktop → opens wa.me (WhatsApp Desktop app if installed, else WhatsApp Web).
//   • iOS     → opens wa.me; iOS shows its OWN app chooser when both WhatsApp and
//               WhatsApp Business are installed, so no custom UI is needed.
//   • Android → no reliable OS chooser (it remembers a default), so we show our own
//               bottom-sheet with WhatsApp / WhatsApp Business, each firing an explicit
//               intent:// for that package (with a wa.me fallback if it isn't installed).
// It also fires a fire-and-forget audit ping so the reach-out lands in the Audit log.

import { waLink, waIntent, waNumber } from '@/lib/whatsapp.js';
import { I, svg } from '@/components/icons.js';
import { post } from '@/api/client.js';

function platform() {
  const ua = (typeof navigator !== 'undefined' && navigator.userAgent) || '';
  if (/android/i.test(ua)) return 'android';
  if (/iphone|ipad|ipod/i.test(ua)) return 'ios';
  // iPadOS 13+ reports as a Mac but is touch-capable — still has the WhatsApp apps + chooser.
  if (/macintosh/i.test(ua) && typeof navigator !== 'undefined' && navigator.maxTouchPoints > 1) return 'ios';
  return 'desktop';
}

// Record "Contacted (WhatsApp)" in the audit trail. Best-effort: never blocks the chat.
function ping(audit) {
  if (!audit) return;
  try { Promise.resolve(post('audit/outreach', audit)).catch(() => {}); } catch { /* ignore */ }
}

// Android-only: a bottom-sheet asking which app to open.
function androidChooser(num, text) {
  const mount = document.getElementById('dash-root') || document.body; // tokens are scoped to #dash-root
  const ov = document.createElement('div');
  ov.className = 'tt-wa-ov';
  ov.innerHTML =
    '<div class="tt-wa-sheet" role="dialog" aria-modal="true" aria-label="Open WhatsApp with">'
    + '<div class="tt-wa-sheet-h">Open with</div>'
    + '<button type="button" class="tt-wa-opt" data-wa="app">' + svg(I.whatsapp, 'tt-wa-ic') + '<span>WhatsApp</span></button>'
    + '<button type="button" class="tt-wa-opt" data-wa="business">' + svg(I.whatsapp, 'tt-wa-ic') + '<span>WhatsApp Business</span></button>'
    + '<button type="button" class="tt-wa-cancel" data-wa="cancel">Cancel</button>'
    + '</div>';
  mount.appendChild(ov);

  const close = () => {
    ov.remove();
    document.removeEventListener('keydown', onKey);
  };
  function onKey(e) { if (e.key === 'Escape') close(); }
  document.addEventListener('keydown', onKey);

  ov.addEventListener('click', (e) => {
    if (e.target === ov) return close();                 // backdrop
    const btn = e.target.closest('[data-wa]');
    if (!btn) return;
    const which = btn.getAttribute('data-wa');
    if (which === 'cancel') return close();
    window.location.href = waIntent(num, text, which);   // intent:// (user gesture)
    close();
  });

  // Animate in on the next frame.
  requestAnimationFrame(() => ov.classList.add('open'));
}

// opts: { phone, country, text, audit }
//   phone   — raw phone (10-digit Indian or already-coded); normalised here.
//   text    — pre-filled message (optional).
//   audit   — { entity, entity_id, entity_label, to } for the audit ping (optional).
export function launchWhatsApp(opts) {
  const o = opts || {};
  const num = waNumber(o.phone, o.country);
  if (!num) return false;                                 // no dialable number → no-op
  ping(o.audit);
  if (platform() === 'android') { androidChooser(num, o.text || ''); return true; }
  // desktop + iOS: the OS / app layer handles the app choice (incl. the iOS chooser).
  window.open(waLink(num, o.text || ''), '_blank', 'noopener');
  return true;
}

// Convenience: does this phone yield a dialable WhatsApp number? Screens use it to decide
// whether to render the button at all.
export function canWhatsApp(phone, country) { return !!waNumber(phone, country); }
