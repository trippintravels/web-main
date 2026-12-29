// bookingpdf.js — the "Do you want a PDF for this booking?" flow, shared by the
// Travel and Car booking screens. After a booking is saved, promptBookingPdf() opens
// a two-step modal: (1) yes/no, (2) a field checklist (customer-facing fields ON,
// business-sensitive OFF by default) → builds a customer-facing PDF via the shared
// letterhead (pdf.js buildDoc, confidential:false). Checked fields ALWAYS render,
// even when blank (shown as "—") — nothing is skipped.

import { get } from '@/api/client.js';
import { buildDoc, downloadPdf, PDF } from '@/pdf/pdf.js';
import { openModal } from '@/components/formmodal.js';

const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
// "Rs " (not the ₹ glyph) — pdfmake's bundled Roboto lacks ₹, same as settlepdf.js.
const money = (n) => (n < 0 ? '-Rs ' : 'Rs ') + Math.abs(Math.round(n || 0)).toLocaleString('en-IN');
// ' to ' (ASCII) — pdfmake's bundled Roboto renders an en-dash as tofu.
const fmtRange = (a, b) => [a, b].filter(Boolean).join(' to ') || 'Dates TBD';
const dash = (v) => (v == null || (typeof v === 'string' && !v.trim()) || v === '') ? '—' : String(v);
const f = (key, label, value, on) => ({ key, label, on: !!on, value: dash(value) });

// computed money mirrors dashlib/carbookings exactly
const carAmount = (c) => c.pricing_type === 'distance'
  ? (c.distance_km == null ? null : (c.base_fare || 0) + c.distance_km * (c.per_km_rate || 0))
  : (c.flat_fare || 0);
const carNet = (c) => { const a = carAmount(c); return a == null ? null : a - (c.commission || 0) - (c.toll || 0) - (c.driver_cost || 0); };
const travelNet = (b) => (b.booking_amount || 0) - (b.cost_except_car || 0) - (b.car_cost || 0) - (b.commission || 0);

const longDate = () => { const d = new Date(); return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }); };

// ---- field catalogs (the single place the customer-vs-sensitive split lives) ----
// exported for unit testing; the flow uses them internally
export function travelSections(d){
  const b = d.b || {}, lc = d.lc;
  const amount = b.booking_amount || 0, paid = d.paid || 0, balance = amount - paid;
  const own = b.car_included === 1 && lc;
  const ext = !own && (b.ext_car_no || b.ext_driver || b.ext_contact);
  const drv = own ? d.driver(lc.driver_id) : null;
  return [
    { title: 'Customer & trip', fields: [
      f('display_id', 'Booking ID', b.display_id, true),
      f('customer_name', 'Customer name', b.customer_name, true),
      f('customer_phone', 'Customer phone', b.customer_phone, true),
      f('dates', 'Trip dates', fmtRange(b.start_date, b.end_date), true),
      f('pax', 'Guests (pax)', b.pax, true),
    ] },
    { title: 'Itinerary', fields: [
      f('itinerary', 'Itinerary', b.itinerary, true),
      f('addons', 'Inclusions', b.addons, true),
      f('exclusions', 'Exclusions', b.exclusions, true),
    ] },
    { title: 'Hotels', fields: [
      f('hotels', 'Hotels', (b.hotels || []).map(h => [h.hotel_name, h.location].filter(Boolean).join(' — ')).filter(Boolean).join('\n'), true),
      f('hotel_contacts', 'Hotel contacts', (b.hotels || []).map(h => h.contact).filter(Boolean).join('\n'), false),
    ] },
    { title: 'Payment', fields: [
      f('amount', 'Total amount', money(amount), true),
      f('paid', 'Advance / paid', money(paid), true),
      f('balance', 'Balance due', money(balance), true),
    ] },
    { title: 'Vehicle & driver', fields: [
      f('vehicle', 'Vehicle', own ? d.carName(lc.car_id) : (ext ? b.ext_car_no : ''), true),
      f('driver', 'Driver', own ? (drv ? drv.name : '') : (ext ? b.ext_driver : ''), true),
      f('driver_contact', 'Driver contact', own ? (drv ? drv.contact : '') : (ext ? b.ext_contact : ''), false),
    ] },
    { title: 'Internal — not for customer', fields: [
      f('cost_except_car', 'Cost except car', money(b.cost_except_car || 0), false),
      f('car_cost', 'Car cost (internal transfer)', money(b.car_cost || 0), false),
      f('commission', 'Commission', money(b.commission || 0), false),
      f('toll', 'Car toll', money(lc ? lc.toll : 0), false),
      f('driver_cost', 'Driver cost', money(lc ? lc.driver_cost : 0), false),
      f('net', 'Net (internal)', money(travelNet(b)), false),
      f('vendor_name', 'Vendor / source', b.vendor_name, false),
      f('vendor_contact', 'Vendor contact', b.vendor_contact, false),
      f('comments', 'Internal comments', b.comments, false),
    ] },
  ];
}

export function carSections(d){
  const b = d.b || {};
  const amt = carAmount(b), paid = d.paid || 0, balance = (amt || 0) - paid;
  const drv = d.driver(b.driver_id);
  const dist = b.pricing_type === 'distance';
  return [
    { title: 'Booking', fields: [
      f('display_id', 'Booking ID', b.display_id, true),
      f('customer_name', 'Passenger', b.customer_name, true),
      f('customer_phone', 'Passenger phone', b.customer_phone, true),
      f('dates', 'Dates', fmtRange(b.start_date, b.end_date), true),
      f('duty_type', 'Duty type', b.duty_type, true),
      f('route', 'Route', b.route, true),
    ] },
    { title: 'Vehicle & driver', fields: [
      f('vehicle', 'Vehicle', d.carName(b.car_id), true),
      f('driver', 'Driver', drv ? drv.name : '', true),
      f('driver_contact', 'Driver contact', drv ? drv.contact : '', false),
    ] },
    { title: 'Pricing', fields: [
      f('amount', 'Fare / amount', amt == null ? 'Pending' : money(amt), true),
      f('pricing_type', 'Pricing type', b.pricing_type, true),
      f('base_fare', 'Base fare', dist ? money(b.base_fare || 0) : '', true),
      f('per_km_rate', 'Per-km rate', dist ? money(b.per_km_rate || 0) : '', true),
      f('distance_km', 'Distance (km)', dist ? b.distance_km : '', true),
    ] },
    { title: 'Payment', fields: [
      f('paid', 'Advance / paid', money(paid), true),
      f('balance', 'Balance due', amt == null ? '—' : money(balance), true),
    ] },
    { title: 'Internal — not for customer', fields: [
      f('vendor_name', 'Vendor / source', b.vendor_name, false),
      f('vendor_contact', 'Vendor contact', b.vendor_contact, false),
      f('commission', 'Commission', money(b.commission || 0), false),
      f('toll', 'Toll', money(b.toll || 0), false),
      f('driver_cost', 'Driver cost', money(b.driver_cost || 0), false),
      f('net', 'Net (internal)', carNet(b) == null ? '—' : money(carNet(b)), false),
      f('remarks', 'Remarks', b.remarks, false),
    ] },
  ];
}

// fetch the canonical saved row + payments; resolve car/driver names from the caller's loaded lists
async function loadData(kind, id, ctx){
  const carName = (cid) => { const c = (ctx.cars || []).find(x => String(x.id) === String(cid)); return c ? [c.make, c.model].filter(Boolean).join(' ') + (c.registration_no ? ' · ' + c.registration_no : '') : ''; };
  const driver = (did) => (ctx.drivers || []).find(x => String(x.id) === String(did)) || null;
  if (kind === 'travel'){
    const [tb, cb, pay] = await Promise.all([get('travel-bookings'), get('car-bookings'), get('payments')]);
    const b = (tb.data || []).find(x => x.id === id);
    const lc = (cb.data || []).find(x => x.travel_booking_id === id && x.origin === 'travel') || null;
    const paid = (pay.data || []).filter(p => p.travel_booking_id === id).reduce((s, p) => s + (p.amount || 0), 0);
    return { b, lc, paid, carName, driver };
  }
  const [cb, pay] = await Promise.all([get('car-bookings'), get('payments')]);
  const b = (cb.data || []).find(x => x.id === id);
  const paid = (pay.data || []).filter(p => p.car_booking_id === id).reduce((s, p) => s + (p.amount || 0), 0);
  return { b, paid, carName, driver };
}

// ---- PDF content from the chosen fields (checked fields always render, blanks as "—") ----
export function pdfContent(sections, chosen){
  const out = [];
  sections.forEach(sec => {
    const rows = sec.fields.filter(x => chosen.has(x.key));
    if (!rows.length) return;
    out.push({ text: sec.title, style: 'sectionH' });
    out.push({
      table: { widths: ['34%', '66%'], body: rows.map(x => [{ text: x.label, bold: true, color: PDF.ink }, { text: x.value }]) },
      layout: {
        hLineWidth: (i, node) => (i === 0 || i === node.table.body.length) ? 0 : 0.5,
        vLineWidth: () => 0, hLineColor: () => PDF.rule,
        paddingTop: () => 5, paddingBottom: () => 5, paddingLeft: () => 0, paddingRight: () => 8,
      },
      margin: [0, 0, 0, 4],
    });
  });
  return out;
}

async function generate(kind, sections, chosen){
  const b = sections._b || {};
  const title = 'Booking Confirmation — ' + (b.display_id || '');
  const subtitle = kind === 'travel'
    ? [b.customer_name, fmtRange(b.start_date, b.end_date)].filter(Boolean).join('  ·  ')
    : [b.customer_name || b.route || b.duty_type, fmtRange(b.start_date, b.end_date)].filter(Boolean).join('  ·  ');
  const doc = await buildDoc({ title, subtitle, meta: ['Generated ' + longDate()], confidential: false, content: pdfContent(sections, chosen) });
  await downloadPdf(doc, 'TrippinTravels-' + (b.display_id || 'booking') + '.pdf');
}

// ---- modal flow ----
// ctx: { cars, drivers, onClose?, direct? } — direct:true (re-download from a list row)
// skips the yes/no step and opens the field picker straight away.
export function promptBookingPdf(kind, id, ctx){
  ctx = ctx || {};
  // Uses the shared form-modal shell (openModal) — same look as the booking form, and
  // opened only after that form has closed, so the two never stack. Steps swap in place
  // inside the one overlay.
  const modal = openModal({
    title: 'Booking saved ✓',
    body: '<p class="tt-fm-lead">Do you want a PDF for this booking? You’ll pick which details to include before it’s generated.</p>',
    footer: '<button type="button" class="tt-btn ghost" data-pp="no">No, just save</button><button type="button" class="tt-btn prim" data-pp="yes">Yes, choose fields</button>',
    onClose: ctx.onClose,
  });
  const ov = modal.el;
  const finish = () => modal.close();

  // direct re-download (from a list row) jumps straight to the picker
  if (ctx.direct) { step2(); }
  else {
    ov.querySelector('[data-pp="no"]').addEventListener('click', finish);
    ov.querySelector('[data-pp="yes"]').addEventListener('click', () => step2());
    const no = ov.querySelector('[data-pp="no"]'); if (no) no.focus();
  }

  function showMsg(hd, msg){
    modal.setContent(hd, '<p class="tt-fm-lead">' + msg + '</p>', '<button type="button" class="tt-btn prim" data-pp="close">Close</button>');
    ov.querySelector('[data-pp="close"]').addEventListener('click', finish);
  }

  async function step2(){
    modal.setContent('Preparing…', '<p class="tt-fm-lead">Loading booking details…</p>', '');
    let data;
    try { data = await loadData(kind, id, ctx); }
    catch (e) { showMsg('Couldn’t load', esc(e && e.message || e)); return; }
    if (!data.b){ showMsg('Booking not found', 'The saved booking could not be read back.'); return; }
    const sections = (kind === 'travel' ? travelSections(data) : carSections(data));
    sections._b = data.b;
    renderPicker(sections);
  }

  function renderPicker(sections){
    const list = sections.map((sec, si) => '<div class="tt-pdfsec">'
      + '<label class="tt-pdfsec-h"><input type="checkbox" data-secall="' + si + '"' + (sec.fields.every(x => x.on) ? ' checked' : '') + '><span>' + esc(sec.title) + '</span></label>'
      + sec.fields.map(x => '<label class="tt-pdfrow"><input type="checkbox" data-fk="' + esc(x.key) + '"' + (x.on ? ' checked' : '') + '><span class="tt-pdfk">' + esc(x.label) + '</span><span class="tt-pdfv">' + esc(x.value) + '</span></label>').join('')
      + '</div>').join('');
    const body = '<p class="tt-fm-lead">Unchecked fields are left out. Business-sensitive fields are off by default, so the PDF is safe to share with the customer.</p>' + list;
    const footer = '<div class="tt-ferr" id="pp-err"></div>'
      + '<button type="button" class="tt-btn ghost" data-pp="cancel">Cancel</button>'
      + '<button type="button" class="tt-btn prim" data-pp="gen">Generate PDF</button>';
    modal.setContent('Choose what to include', body, footer);
    // section select-all
    ov.querySelectorAll('[data-secall]').forEach(sa => sa.addEventListener('change', () => {
      const sec = ov.querySelectorAll('.tt-pdfsec')[Number(sa.getAttribute('data-secall'))];
      sec.querySelectorAll('[data-fk]').forEach(cb => { cb.checked = sa.checked; });
    }));
    ov.querySelector('[data-pp="cancel"]').addEventListener('click', finish);
    const gen = ov.querySelector('[data-pp="gen"]');
    gen.addEventListener('click', async () => {
      const chosen = new Set(Array.from(ov.querySelectorAll('[data-fk]:checked')).map(cb => cb.getAttribute('data-fk')));
      if (!chosen.size){ ov.querySelector('#pp-err').textContent = 'Pick at least one field to include.'; return; }
      gen.disabled = true; gen.textContent = 'Generating…';
      try { await generate(kind, sections, chosen); finish(); }
      catch (e){ gen.disabled = false; gen.textContent = 'Generate PDF'; ov.querySelector('#pp-err').textContent = 'Could not generate the PDF: ' + (e && e.message || e); }
    });
  }
}
