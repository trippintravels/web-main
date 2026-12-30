// WhatsApp click-to-chat helpers (free, no API). These build the "wa.me" link and the
// Android explicit-package deep link that open a chat with a customer and PRE-FILL a
// message — the agent reviews and taps send. A link can never auto-send (WhatsApp policy),
// which is exactly what we want for a personal, low-volume reach-out. See
// admin/docs-internal/ARCHITECTURE.md §8 (WhatsApp reach-out) for the product shape.
//
// Pure + unit-tested. The DOM launcher (platform detection + the Android app chooser +
// the audit ping) lives in components/whatsapp.js.

const BRAND = "Trippin' Travels";

// Android package names: the two apps register distinct packages, so an intent:// URL can
// target one specifically (a web page can't detect which are installed, so we offer both
// and let a browser_fallback_url cover the "not installed" case).
export const WA_PKG = { app: 'com.whatsapp', business: 'com.whatsapp.w4b' };

// Normalise a phone to WhatsApp's wa.me form: digits only, full international, no '+'/'0'.
// Our DB stores 10-digit Indian mobiles, so a bare 10-digit number gets '91'. A number that
// already carries a country code (longer) passes through after trunk/format cleanup. Returns
// '' when there aren't enough digits to dial — callers use that to hide/disable the button.
export function waNumber(phone /*, country */) {
  const d = String(phone == null ? '' : phone).replace(/\D/g, '');
  if (!d) return '';
  if (d.length === 10) return '91' + d;              // Indian mobile, no code
  if (d.length === 11 && d[0] === '0') return '91' + d.slice(1); // leading national trunk
  if (d.length < 10) return '';                      // too short to be a real number
  return d;                                          // already carries a country code
}

// The universal click-to-chat link. Opens WhatsApp Desktop/Web on a computer, and on a phone
// opens WhatsApp — or the OS app chooser when both WhatsApp and WhatsApp Business are present.
export function waLink(num, text) {
  if (!num) return '';
  const base = 'https://wa.me/' + num;
  return text ? base + '?text=' + encodeURIComponent(text) : base;
}

// Android-only deep link that opens a SPECIFIC app (which = 'app' | 'business'), falling back
// to wa.me (→ whichever WhatsApp exists) if that package isn't installed.
export function waIntent(num, text, which) {
  if (!num) return '';
  const pkg = WA_PKG[which] || WA_PKG.app;
  const q = 'phone=' + num + (text ? '&text=' + encodeURIComponent(text) : '');
  const fallback = encodeURIComponent(waLink(num, text));
  return 'intent://send?' + q + '#Intent;scheme=whatsapp;package=' + pkg
    + ';S.browser_fallback_url=' + fallback + ';end';
}

// First name for a greeting; 'there' when we have no name.
function firstName(full) {
  const n = String(full == null ? '' : full).trim();
  if (!n) return 'there';
  return n.split(/\s+/)[0];
}

// ── Per-screen pre-filled message templates ──────────────────────────────────────────────
// Short, warm, India-first. The agent edits before sending; these are a starting point.

export function enquiryTemplate(e) {
  const name = firstName(e && e.name);
  const dest = String(e && e.destination || '').trim();
  const about = dest ? ' about ' + dest : '';
  return `Hi ${name}, thanks for reaching out to ${BRAND}${about}. How can we help plan your trip?`;
}

export function travellerTemplate(c) {
  const name = firstName(c && c.name);
  return `Hi ${name}, this is ${BRAND}. `;
}

// kind: 'travel' | 'car' (reserved for future wording; the ref already disambiguates).
export function bookingTemplate(b /*, kind */) {
  const name = firstName(b && b.customer_name);
  const ref = b && b.display_id ? ' (' + b.display_id + ')' : '';
  return `Hi ${name}, this is ${BRAND} regarding your booking${ref}. `;
}
