// customerlookup.js — the phone-first registry lookup shared by the travel & car
// booking forms. The phone field comes first: when a full 10-digit number is typed,
// we look the customer up in the registry (GET customers?phone=) and, on a hit, fill
// the name (only if it's still blank, so a typed name is never clobbered) and show a
// small "Existing / New customer" hint. Debounced; purely a convenience — the save
// path still sends { name, phone } and the Worker upserts by phone.
import { get } from '@/api/client.js';

export function wireCustomerLookup(main, { phoneSel, nameSel, hintSel } = {}){
  const phone = main.querySelector(phoneSel);
  const name = main.querySelector(nameSel);
  if (!phone || !name || phone.disabled) return;
  const hint = hintSel ? main.querySelector(hintSel) : null;
  let timer = null, last = '';
  const run = () => {
    const d = (phone.value || '').replace(/\D/g, '');
    if (d.length !== 10 || d === last) return;
    last = d;
    get('customers?phone=' + encodeURIComponent(d))
      .then(r => {
        const c = r && r.data;
        if (!c) { if (hint) hint.textContent = 'New customer — add the name below.'; return; }
        if (!(name.value || '').trim()) name.value = c.name || '';   // fill only when blank
        if (hint) hint.textContent = 'Existing customer' + (c.name ? ' · ' + c.name : '') + '.';
      })
      .catch(() => {});
  };
  phone.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(run, 300); });
  phone.addEventListener('blur', run);
}
