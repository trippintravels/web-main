// Dashboard markup + logic, ported verbatim from the Claude Design artifact.
// Step A: runs with the design's placeholder data. Step B wires it to the API.

import { get, post, patch } from '@/api/client.js';
import { computeD } from '@/lib/dashlib.js';
import { tileDetail } from '@/lib/tiledetail.js';
import { formatHouse } from '@/lib/datefmt.js';
import { I, svg } from '@/components/icons.js';
import { openModal } from '@/components/formmodal.js';

// Recolour the canvas charts when the theme flips, from already-loaded data (no refetch,
// no state loss). app.js calls redrawDashboardTheme() on toggle, only while on this screen.
// Points at the latest mounted dashboard's redraw; guarded so a stale/absent one is a no-op.
let _themeRedraw = null;
export function redrawDashboardTheme(){ if (_themeRedraw) _themeRedraw(); }

const DASH_MAIN = `
      <div class="tt-loader" id="tt-loader"><div class="tt-spin"></div><div class="tt-loadtxt">brewing...</div></div>
      <div class="tt-head">
        <div>
          <h1 class="tt-h1">Dashboard</h1>
          <div class="tt-lede" id="lede"></div>
        </div>
        <div class="tt-actions">
          <div class="tt-apill" id="action-pill"></div>
        </div>
      </div>

      <div class="tt-group"><h3>Operations</h3><span class="rule"></span></div>
      <div class="tt-monthbar" id="month-bar"></div>
      <div class="tt-primes" id="primes"></div>

      <div class="tt-group"><h3>Fleet, people &amp; money</h3><span class="rule"></span></div>
      <div class="tt-stats" id="stats"></div>

      <!-- ACTION REQUIRED -->
      <div class="tt-card tt-ac" id="ac-card" style="margin-top:22px;">
        <div class="tt-cardhd">
          <h2>Action required <span class="tt-count" id="ac-count">0</span></h2>
          <span class="tt-link" id="ac-mark">Snooze all</span>
        </div>
        <div class="tt-filters" id="ac-filters"></div>
        <div id="ac-list"></div>
      </div>

      <div class="tt-row">
        <div class="tt-card">
          <div class="tt-cardhd"><h2>Bookings</h2><span class="meta">Last 8 weeks</span></div>
          <div class="tt-legend">
            <span><i style="background:var(--tt-terra)"></i>Travel</span>
            <span><i style="background:var(--tt-sky)"></i>Car</span>
          </div>
          <div class="tt-chartwrap" id="bk-wrap">
            <svg id="bk-chart" width="100%" viewBox="0 0 660 230" preserveAspectRatio="xMidYMid meet" role="img" aria-label="Weekly bookings"></svg>
            <div class="tt-tip" id="bk-tip"></div>
          </div>
        </div>
        <div class="tt-card">
          <div class="tt-cardhd"><h2>Monthly revenue</h2><span class="meta">Gross</span></div>
          <div class="tt-chartwrap" id="rev-wrap" style="margin-top:6px;">
            <svg id="rev-chart" width="100%" viewBox="0 0 360 190" preserveAspectRatio="xMidYMid meet" role="img" aria-label="Monthly revenue"></svg>
            <div class="tt-tip" id="rev-tip"></div>
          </div>
          <div class="tt-revnote">
            <span>October gross <b id="rev-gross">—</b></span>
            <span>Net after costs <b id="rev-net">—</b></span>
          </div>
        </div>
      </div>

      <div class="tt-row">
        <div class="tt-card">
          <div class="tt-cardhd"><h2>Recent activity</h2><span class="tt-link" data-nav="travel">All bookings</span></div>
          <div class="tt-scrollx" style="margin-top:12px;"><div id="activity"></div></div>
        </div>
        <div class="tt-card">
          <div class="tt-cardhd"><h2>Upcoming departures</h2></div>
          <div id="dep" style="margin-top:6px;"></div>
        </div>
      </div>

      <div class="tt-toastwrap" id="toastwrap"></div>
    `;

async function initDashboard(){
var root = document.getElementById('dash-root'); if(!root) return;
  var $ = function(id){ return document.getElementById(id); };

  function money(n){ return '₹'+n.toLocaleString('en-IN'); }

  /* ---------- live data (computed from the API) ---------- */
  var D = null, rawData = null, pendingTotal = 0, pendingCount = 0;
  function todayISO(){ return new Date().toISOString().slice(0,10); }

  /* ---------- sidebar ---------- */

  /* ---------- helpers ---------- */
  function arrow(dir){ return dir==='up'?'▲':dir==='down'?'▼':'·'; }
  // Read a design token off #dash-root so chart colours follow the theme (light values
  // match the old literals exactly; re-reads on each render, so a theme flip recolours).
  function cssVar(n, fb){ try { var v = getComputedStyle(document.getElementById('dash-root')).getPropertyValue(n).trim(); return v || fb; } catch(e){ return fb; } }
  function sparkline(series, color){
    var w=62,h=22,pad=2, mn=Math.min.apply(null,series), mx=Math.max.apply(null,series), rng=(mx-mn)||1;
    var pts=series.map(function(v,i){ var x=pad+i*((w-2*pad)/(series.length-1)); var y=h-pad-((v-mn)/rng)*(h-2*pad); return x.toFixed(1)+','+y.toFixed(1); });
    var last=pts[pts.length-1].split(',');
    return '<svg class="tt-spark" viewBox="0 0 '+w+' '+h+'" preserveAspectRatio="none"><polyline points="'+pts.join(' ')+'" fill="none" stroke="'+color+'" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/><circle cx="'+last[0]+'" cy="'+last[1]+'" r="1.9" fill="'+color+'"/></svg>';
  }
  var sparkColor={terra:cssVar('--tt-chart-travel','#2563C9'),sky:cssVar('--tt-chart-car','#0EA5A5'),gold:cssVar('--tt-chart-gold','#D9961F'),olive:cssVar('--tt-chart-olive','#1EA86A'),ink:cssVar('--tt-chart-axis-2','#6B7689')};

  function buildPrimes(){
    $('primes').innerHTML = D.primes.map(function(m){
      // custom-range primes carry no 6-month series or vs-last-month delta — hide both.
      return '<div class="tt-prime tt-prime-click" data-tile="'+(m.det||'')+'" role="button" tabindex="0" aria-label="'+m.label+' — details">'+(m.series?sparkline(m.series, sparkColor[m.cls]):'')
        +'<div class="cap"><span class="tt-ic '+m.cls+'">'+svg(I[m.ic])+'</span>'+m.label+'</div>'
        +'<div class="tt-num'+(m.neg?' neg':'')+'">'+m.value+'</div>'
        +'<div class="tt-meta"><span class="tt-sub">'+m.sub+'</span>'+(m.delta!=null?'<span class="tt-delta '+m.dir+'">'+arrow(m.dir)+' '+m.delta+'</span>':'')+'</div></div>';
    }).join('');
    // each tile opens a read-only detail drawer, scoped to the active month/range.
    $('primes').querySelectorAll('[data-tile]').forEach(function(el){
      var open=function(){ openTileDrawer(el.getAttribute('data-tile')); };
      el.addEventListener('click', open);
      el.addEventListener('keydown', function(e){ if(e.key==='Enter'||e.key===' '){ e.preventDefault(); open(); } });
    });
  }
  var TILE_TITLE={ travel:'Travel bookings', carb:'Car bookings', revenue:'Revenue', net:'Net profit', netexp:'Net after expenses', cash:'Cash collected' };
  function openTileDrawer(which){
    if(!which || !rawData) return;
    var scope = D.primeRange ? { from:D.primeRange.from, to:D.primeRange.to } : { month: D.primeMonth && D.primeMonth.sel };
    var label = D.primeRange ? (D.primeRange.all ? 'All time' : (formatHouse(D.primeRange.from)+' – '+formatHouse(D.primeRange.to))) : (D.primeMonth ? D.primeMonth.label : '');
    openModal({ title:(TILE_TITLE[which]||'Details')+' · '+label, body:tileDetailBody(tileDetail(rawData, scope, which)) });
  }
  function tileDetailBody(d){
    var esc=function(s){ return String(s==null?'':s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;'); };
    var sgn=function(n){ n=Math.round(n||0); var s='₹'+Math.abs(n).toLocaleString('en-IN'); return (n<0?'−':'')+s; };
    var row=function(id,who,sub,amt,opts){ opts=opts||{};
      return '<div class="tt-td-row'+(opts.off?' off':'')+'"><div class="tt-td-main"><span class="tt-td-id">'+esc(id)+'</span> '+esc(who)
        +(opts.badge?' <span class="tt-td-x">'+esc(opts.badge)+'</span>':'')+'<div class="tt-td-sub">'+esc(sub)+'</div></div>'
        +'<div class="tt-td-amt'+(amt!=null&&amt<0?' neg':'')+'">'+(amt==null?'—':sgn(amt))+'</div></div>'; };
    if(d.kind==='list'){
      if(!d.rows.length) return '<div class="tt-td-empty">No '+d.noun+' in this period.</div>';
      return '<div class="tt-td-count">'+d.count+' '+d.noun+'</div>'
        +d.rows.map(function(r){ return row(r.id,r.who,r.sub,r.amount,{ off:r.cancelled, badge:r.cancelled?'Cancelled':'' }); }).join('');
    }
    if(d.kind==='cash'){
      if(!d.rows.length) return '<div class="tt-td-empty">No payments received in this period.</div>';
      return '<div class="tt-td-formula">'+esc(d.formula)+'</div>'
        +'<div class="tt-td-count">'+d.count+' payment'+(d.count===1?'':'s')+'</div>'
        +d.rows.map(function(r){ return row(r.id,r.who,r.sub,r.amount); }).join('')
        +'<div class="tt-td-total"><span>Total</span><span>'+sgn(d.total)+'</span></div>';
    }
    var body='<div class="tt-td-formula">'+esc(d.formula)+'</div>';
    body += d.rows.length ? d.rows.map(function(r){ return row(r.id,r.who,r.sub,r.amount); }).join('')
                          : '<div class="tt-td-empty">No bookings fully paid in this period.</div>';
    if(d.which==='netexp'){
      body += '<div class="tt-td-sub2">Net after trip costs<span class="tt-td-amt">'+sgn(d.netSubtotal)+'</span></div>';
      if(d.expenses.length){
        body += '<div class="tt-td-sec">Expenses</div>'
          + d.expenses.map(function(e){ return row(e.id,e.who,e.sub,e.amount); }).join('');
      } else {
        body += '<div class="tt-td-sub2 muted">No expenses in this period<span class="tt-td-amt">₹0</span></div>';
      }
    }
    body += '<div class="tt-td-total"><span>Total</span><span class="'+(d.total<0?'neg':'')+'">'+sgn(d.total)+'</span></div>';
    return body;
  }
  // The prime tiles scope to ONE of three modes, never more than one at a time: a single month
  // (◀ ▶ stepper), a custom date range, or ALL TIME. customRange holds {from,to} while a range
  // is active; scopeAll is true in all-time mode; selMonthKey is the month shown in month-mode
  // (undefined = current), remembered so clearing a range/all returns to it. All-time is just an
  // unbounded range ({all:true} + sentinel bounds), so it rides the same range plumbing. Only the
  // top tiles rescope; the lower stats + charts stay live/current.
  var customRange = null, scopeAll = false, selMonthKey;
  var ALL_FROM = '0000-01-01', ALL_TO = '9999-12-31';  // sentinels: bound every real + future date
  function buildMonthBar(){
    var pm = D.primeMonth, el = $('month-bar'); if(!el) return;
    var on = !!(customRange && customRange.from && customRange.to);
    var allOn = !!scopeAll;
    var h = '<div class="tt-mb-month'+(on||allOn?' off':'')+'">'
      +'<button class="tt-mb-nav" id="mb-prev"'+((pm&&pm.prev)?'':' disabled')+' aria-label="Previous month">◀</button>'
      +'<span class="tt-mb-label">'+(pm?pm.label:'')+'</span>'
      +'<button class="tt-mb-nav" id="mb-next"'+((pm&&pm.next)?'':' disabled')+' aria-label="Next month">▶</button>'
      +(on ? '<span class="tt-mb-hint">paused</span>'
           : (pm&&pm.isCurrent ? '<span class="tt-mb-hint">Showing this month</span>'
                               : '<button class="tt-mb-reset" id="mb-now">Back to this month</button>'))
      +'</div>';
    h += '<div class="tt-mb-custom'+(on||allOn?' on':'')+'">'
      +'<span class="tt-mb-clabel">'+(allOn?'Showing all time':(on?'Showing custom range':'Custom range'))+'</span>'
      +'<input type="date" class="tt-mb-date" id="mb-from" aria-label="From date"'+(customRange&&customRange.from?' value="'+customRange.from+'"':'')+'>'
      +'<span class="tt-mb-dash">–</span>'
      +'<input type="date" class="tt-mb-date" id="mb-to" aria-label="To date"'+(customRange&&customRange.to?' value="'+customRange.to+'"':'')+'>'
      +'<button class="tt-mb-apply" id="mb-apply">'+(on?'Update':'Apply')+'</button>'
      +'<button class="tt-mb-all'+(allOn?' on':'')+'" id="mb-all" aria-pressed="'+(allOn?'true':'false')+'">All time</button>'
      +((on||allOn)?'<button class="tt-mb-clear" id="mb-clear" aria-label="Clear scope">✕</button>':'')
      +'<span class="tt-mb-err" id="mb-err"></span>'
      +'</div>';
    if(on||allOn) h += '<div class="tt-mb-note">Sparkline and delta from previous months are only shown with the month picker.</div>';
    el.innerHTML = h;
    var p=$('mb-prev'); if(p && pm && pm.prev) p.addEventListener('click', function(){ setMonth(pm.prev); });
    var nx=$('mb-next'); if(nx && pm && pm.next) nx.addEventListener('click', function(){ setMonth(pm.next); });
    var nw=$('mb-now'); if(nw) nw.addEventListener('click', function(){ setMonth(pm.current); });
    var ap=$('mb-apply'); if(ap) ap.addEventListener('click', applyRange);
    var cl=$('mb-clear'); if(cl) cl.addEventListener('click', function(){ setMonth(selMonthKey); });
    var al=$('mb-all'); if(al) al.addEventListener('click', function(){ if(scopeAll) setMonth(selMonthKey); else setAll(); });
    // Keep From <= To by auto-adjusting rather than erroring: picking From past To drags To
    // up to it (and vice-versa). Dispatch 'input' so the skinned face repaints; that won't
    // re-fire these 'change' handlers, so there's no loop.
    var fromEl=$('mb-from'), toEl=$('mb-to');
    function fixOrder(which){
      if(!fromEl || !toEl || !fromEl.value || !toEl.value || fromEl.value <= toEl.value) return;
      var move = which==='from' ? toEl : fromEl, val = which==='from' ? fromEl.value : toEl.value;
      move.value = val; move.dispatchEvent(new Event('input', { bubbles:true }));
    }
    if(fromEl) fromEl.addEventListener('change', function(){ fixOrder('from'); });
    if(toEl) toEl.addEventListener('change', function(){ fixOrder('to'); });
  }
  function applyRange(){
    var f=$('mb-from'), t=$('mb-to'), err=$('mb-err'); if(!f||!t) return;
    var from=f.value, to=t.value;
    if(!from || !to){ if(err) err.textContent='Pick both dates'; return; }
    if(from>to) to=from;   // safety; the change handlers normally keep them ordered
    if(err) err.textContent='';
    setRange(from, to);
  }
  // recompute the primes from cached data (no refetch); the rest of D is untouched.
  function setMonth(key){
    selMonthKey = key; customRange = null; scopeAll = false;
    var nd = computeD(rawData, key);
    D.primes = nd.primes; D.primeMonth = nd.primeMonth; D.primeRange = null;
    buildPrimes(); buildMonthBar();
  }
  function setRange(from, to){
    customRange = { from:from, to:to }; scopeAll = false;
    var nd = computeD(rawData, selMonthKey, customRange);
    D.primes = nd.primes; D.primeMonth = nd.primeMonth; D.primeRange = nd.primeRange;
    buildPrimes(); buildMonthBar();
  }
  // All time = an unbounded range; reuses the range path (no sparkline/delta), label "All time".
  function setAll(){
    scopeAll = true; customRange = null;
    var nd = computeD(rawData, selMonthKey, { from:ALL_FROM, to:ALL_TO, all:true });
    D.primes = nd.primes; D.primeMonth = nd.primeMonth; D.primeRange = nd.primeRange;
    buildPrimes(); buildMonthBar();
  }
  function buildStats(){
    $('stats').innerHTML = D.stats.map(function(s){
      return '<div class="tt-stat'+(s.alert?' alert':'')+(s.money?' money':'')+'">'
        +'<span class="tt-ic '+s.cls+'">'+svg(I[s.ic])+'</span>'
        +'<div><div class="v"'+(s.id?' id="'+s.id+'-v"':'')+'>'+s.v+'</div><div class="l">'+s.l+'</div><div class="h"'+(s.id?' id="'+s.id+'-h"':'')+'>'+s.h+'</div></div></div>';
    }).join('');
  }

  /* ---------- action center ---------- */
  var activeFilter='all';
  var resolved={}; // id -> true

  function acActiveItems(){ return D.actions.filter(function(a){ return !resolved[a.id]; }); }
  function acVisible(){ return acActiveItems().filter(function(a){ return activeFilter==='all'||a.cat===activeFilter; }); }

  function buildFilters(){
    $('ac-filters').innerHTML = D.filters.map(function(f){
      var n = f.k==='all' ? acActiveItems().length : acActiveItems().filter(function(a){return a.cat===f.k;}).length;
      if(f.k!=='all' && n===0) return '';
      return '<button class="tt-fchip'+(activeFilter===f.k?' on':'')+'" data-f="'+f.k+'">'+f.l+' <span class="c">'+n+'</span></button>';
    }).join('');
    var chips=$('ac-filters').querySelectorAll('.tt-fchip');
    for(var i=0;i<chips.length;i++){ chips[i].addEventListener('click', function(){ activeFilter=this.getAttribute('data-f'); renderAC(); }); }
  }
  function actionControl(a){
    if(a.act.k==='received') return '<button class="tt-abtn soft" data-act="received" data-id="'+a.id+'">Received remaining '+money(a.act.amt)+'?</button>';
    if(a.act.k==='distance') return '<button class="tt-abtn soft" data-act="distance" data-id="'+a.id+'">Enter distance</button>';
    return '<button class="tt-abtn soft" data-act="link" data-id="'+a.id+'">'+a.act.l+'</button>';
  }
  function itemRow(a){
    return '<div class="tt-aitem sev-'+a.sev+'" id="ai-'+a.id+'">'
      +'<span class="tt-aic">'+svg(I[a.ic])+'</span>'
      +'<div class="tt-abody"><div class="tt-atitle">'+a.t+'</div><div class="tt-asub">'+a.s+'</div></div>'
      +'<span class="tt-atag">'+a.tag+'</span>'
      +'<span class="tt-aact">'+actionControl(a)+'</span></div>';
  }
  function renderAC(){
    var vis=acVisible();
    $('ac-list').innerHTML = vis.length ? vis.map(itemRow).join('')
      : '<div class="tt-empty">Nothing here — you’re all caught up in this group. ✦</div>';
    $('ac-count').textContent = acActiveItems().length;
    buildFilters();
    wireActions();
  }
  function wireActions(){
    var btns=$('ac-list').querySelectorAll('[data-act]');
    for(var i=0;i<btns.length;i++){
      btns[i].addEventListener('click', function(){
        var kind=this.getAttribute('data-act'), id=this.getAttribute('data-id');
        if(kind==='received'){ resolveReceived(id); }
        else if(kind==='distance'){ promptDistance(id, this); }
        else { var a=find(id); go(linkTarget(a)); }
      });
    }
  }
  function find(id){ for(var i=0;i<D.actions.length;i++){ if(D.actions[i].id===id) return D.actions[i]; } }
  function go(key){ document.dispatchEvent(new CustomEvent('tt-nav', { detail: key })); }
  // route an action-centre "link" button to the right screen
  function linkTarget(a){
    if(!a) return 'dashboard';
    if(a.cat==='document') return a.ic==='driver' ? 'drivers' : 'cars';  // renew driver licence vs car doc
    if(a.cat==='fleet') return 'carb';                                    // assign driver on a car booking
    if(a.cat==='payment') return 'payments';
    return 'dashboard';
  }

  // the action-centre "Received remaining" button writes a payment in one click, so
  // guard it behind a confirm pop-up (an accidental click once recorded a stray ₹200).
  // doReceive holds the actual write; only an explicit Confirm reaches it.
  function resolveReceived(id){
    var a=find(id); if(!a) return;
    confirmReceive(a);
  }
  function bookingLabel(a){ return a.t.indexOf('—')>=0 ? a.t.split('—')[1].trim() : a.t; }
  function confirmReceive(a){
    var dateLabel=new Date().toLocaleDateString('en-IN',{ day:'numeric', month:'short', year:'numeric' });
    var body=''
      +'<p class="tt-fm-lead">This adds a new entry to the <b>Payments</b> ledger. Please confirm the details before recording.</p>'
      +'<div class="tt-dconfirm-rows">'
        +'<div><span>Booking</span><b>'+bookingLabel(a)+'</b></div>'
        +'<div><span>Amount</span><b>'+money(a.act.amt)+'</b></div>'
        +'<div><span>Received on</span><b>'+dateLabel+'</b></div>'
      +'</div>';
    var footer=''
      +'<button type="button" class="tt-btn ghost" data-dcf="cancel">Cancel</button>'
      +'<button type="button" class="tt-btn prim" data-dcf="ok">Confirm &amp; record</button>';
    // same shared modal shell as the forms/PDF prompt (desktop dialog, mobile drawer)
    var modal=openModal({ title:'Record this payment?', body:body, footer:footer });
    var ov=modal.el;
    ov.querySelector('[data-dcf="cancel"]').addEventListener('click', modal.close);
    ov.querySelector('[data-dcf="ok"]').addEventListener('click', function(){ modal.close(); doReceive(a); });
    var c=ov.querySelector('[data-dcf="cancel"]'); if(c) c.focus();                         // safe default so a stray Enter cancels
  }
  async function doReceive(a){
    var id=a.id;
    var payload={ amount:a.act.amt, received_on:todayISO() };
    payload[(a.act.bt==='car'?'car_booking_id':'travel_booking_id')]=a.act.bid;
    try{ await post('payments', payload); }
    catch(e){ toast('Could not save payment: '+(e&&e.message||e), false); return; }
    pendingTotal=Math.max(0,pendingTotal-a.act.amt); pendingCount=Math.max(0,pendingCount-1);
    var pv=$('stat-pending-v'), ph=$('stat-pending-h');
    if(pv) pv.textContent=money(pendingTotal); if(ph) ph.textContent=pendingCount+' bookings';
    markDone(id, 'Payment settled · '+money(a.act.amt)+' received');
    toast(money(a.act.amt)+' marked received — '+bookingLabel(a), true);
  }
  function promptDistance(id, btn){
    var wrap=btn.parentNode;
    wrap.innerHTML='<span class="tt-dinput"><input type="number" min="0" placeholder="km" id="din-'+id+'"><button class="tt-abtn" data-save="'+id+'">Save</button></span>';
    var inp=$('din-'+id); inp.focus();
    wrap.querySelector('[data-save]').addEventListener('click', function(){ saveDistance(id, inp.value); });
    inp.addEventListener('keydown', function(e){ if(e.key==='Enter') saveDistance(id, inp.value); });
  }
  async function saveDistance(id, val){
    var km=Number(val); if(!km||km<=0){ var inp=$('din-'+id); if(inp){ inp.focus(); inp.style.borderColor='var(--tt-bad)'; } return; }
    var a=find(id);
    try{ await patch('car-bookings/'+a.act.bid, { distance_km: km }); }
    catch(e){ toast('Could not save distance: '+(e&&e.message||e), false); return; }
    markDone(id, 'Distance '+km+' km saved · fare now computed');
    toast('Distance saved for '+a.t.split('—')[1].trim()+' — amount computed', true);
  }
  function markDone(id, label){
    resolved[id]=true;
    var el=$('ai-'+id); if(!el) return;
    el.className='tt-aitem done';
    el.querySelector('.tt-aic').innerHTML=svg(I.check);
    el.querySelector('.tt-atag').style.display='none';
    el.querySelector('.tt-aact').innerHTML='<span class="tt-done-lab">'+svg(I.check)+label+'</span>';
    $('ac-count').textContent=acActiveItems().length;
    setTimeout(function(){
      if(el && el.parentNode){ el.style.transition='opacity .4s, transform .4s'; el.style.opacity='0'; el.style.transform='translateX(10px)';
        setTimeout(renderAC, 420); }
    }, 1400);
  }

  /* ---------- toast ---------- */
  function toast(msg, good){
    var t=document.createElement('div'); t.className='tt-toast';
    t.innerHTML=(good?'<span class="ck">'+svg(I.check)+'</span>':'')+msg;
    $('toastwrap').appendChild(t);
    requestAnimationFrame(function(){ t.classList.add('show'); });
    setTimeout(function(){ t.classList.remove('show'); setTimeout(function(){ if(t.parentNode) t.parentNode.removeChild(t); }, 240); }, 2600);
  }

  /* ---------- recent activity + departures ---------- */
  function buildActivity(){
    var rows=D.activity.map(function(r){
      return '<tr><td class="tt-ref">'+r.ref+'</td>'
        +'<td><span class="tt-type '+r.type.toLowerCase()+'">'+r.type+'</span></td>'
        +'<td><span class="tt-who">'+r.who+'</span><div style="font-size:12px;color:var(--tt-muted);margin-top:1px;">'+r.detail+'</div></td>'
        +'<td class="tt-amt">'+r.amt+'</td>'
        +'<td><span class="tt-badge '+r.badge+'">'+r.bl+'</span></td>'
        +'<td style="color:var(--tt-muted);font-size:12px;white-space:nowrap;">'+r.when+'</td></tr>';
    }).join('');
    $('activity').innerHTML='<table class="tt-t"><thead><tr><th>Ref</th><th>Type</th><th>Guest</th><th>Amount</th><th>Status</th><th>When</th></tr></thead><tbody>'+rows+'</tbody></table>';
  }
  function buildDep(){
    $('dep').innerHTML=D.departures.map(function(d){
      return '<div class="tt-dep"><div class="tt-when"><div class="d">'+d.d+'</div><div class="m">'+d.m+'</div></div>'
        +'<div class="dinfo"><div class="place">'+d.place+'</div><div class="guests">'+d.guests+'</div></div>'
        +'<div class="dstat"><span class="tt-badge '+d.stat+'">'+d.sl+'</span></div></div>';
    }).join('');
  }

  /* ---------- bookings chart (grouped bars) ---------- */
  function drawBookings(){
    var el=$('bk-chart'); if(!el) return;
    var W=660,H=230,L=34,R=14,T=14,B=34, d=D.trend, n=d.labels.length;
    var ymax=Math.max(5, Math.ceil(Math.max.apply(null,d.travel.concat(d.car))/5)*5), iw=W-L-R, ih=H-T-B, band=iw/n, bw=Math.min(24,band*0.5), gap=3;
    function y(v){ return T+ih-(v/ymax)*ih; }
    var cGrid=cssVar('--tt-chart-grid','#E3E9F3'), cAxis=cssVar('--tt-chart-axis','#9AA3B4'), cAx2=cssVar('--tt-chart-axis-2','#6B7689'), cTravel=cssVar('--tt-chart-travel','#2563C9'), cCar=cssVar('--tt-chart-car','#0EA5A5');
    var g='';
    for(var t=0;t<=ymax;t+=ymax/4){ var yy=y(t); g+='<line x1="'+L+'" x2="'+(W-R)+'" y1="'+yy.toFixed(1)+'" y2="'+yy.toFixed(1)+'" stroke="'+cGrid+'"/>'+'<text x="'+(L-8)+'" y="'+(yy+3.5).toFixed(1)+'" text-anchor="end" font-size="10" fill="'+cAxis+'">'+t+'</text>'; }
    for(var i=0;i<n;i++){
      var cx=L+band*i+band/2, x1=cx-bw-gap/2, x2=cx+gap/2, tv=d.travel[i], cv=d.car[i];
      g+='<rect class="tt-bar" data-i="'+i+'" x="'+x1.toFixed(1)+'" y="'+y(tv).toFixed(1)+'" width="'+bw+'" height="'+(ih-(y(tv)-T)).toFixed(1)+'" rx="3" fill="'+cTravel+'"/>';
      g+='<rect class="tt-bar" data-i="'+i+'" x="'+x2.toFixed(1)+'" y="'+y(cv).toFixed(1)+'" width="'+bw+'" height="'+(ih-(y(cv)-T)).toFixed(1)+'" rx="3" fill="'+cCar+'"/>';
      g+='<text x="'+cx.toFixed(1)+'" y="'+(H-12)+'" text-anchor="middle" font-size="10" fill="'+cAx2+'">'+d.labels[i]+'</text>';
      g+='<rect class="tt-hz" data-i="'+i+'" x="'+(L+band*i).toFixed(1)+'" y="'+T+'" width="'+band.toFixed(1)+'" height="'+ih+'" fill="transparent"/>';
    }
    el.innerHTML=g;
    var wrap=$('bk-wrap'), tip=$('bk-tip');
    hoverBars(el,wrap,tip,function(i){ return '<b>'+d.labels[i]+'</b><br><span class="t">■</span> Travel '+d.travel[i]+'  <span class="c">■</span> Car '+d.car[i]; });
  }
  function drawRevenue(){
    var el=$('rev-chart'); if(!el) return;
    var W=360,H=190,L=30,R=10,T=12,B=30, d=D.revenue, n=d.labels.length;
    var ymax=Math.max(1, Math.ceil(Math.max.apply(null,d.gross))), iw=W-L-R, ih=H-T-B, band=iw/n, bw=Math.min(30,band*0.56);
    function y(v){ return T+ih-(v/ymax)*ih; }
    var cGrid=cssVar('--tt-chart-grid','#E3E9F3'), cAxis=cssVar('--tt-chart-axis','#9AA3B4'), cAx2=cssVar('--tt-chart-axis-2','#6B7689'), cTravel=cssVar('--tt-chart-travel','#2563C9'), cDim=cssVar('--tt-chart-dim','#CBD8EE');
    var g='';
    for(var t=0;t<=ymax;t+=ymax/3){ var yy=y(t); g+='<line x1="'+L+'" x2="'+(W-R)+'" y1="'+yy.toFixed(1)+'" y2="'+yy.toFixed(1)+'" stroke="'+cGrid+'"/>'+'<text x="'+(L-7)+'" y="'+(yy+3.5).toFixed(1)+'" text-anchor="end" font-size="9.5" fill="'+cAxis+'">'+(Math.round(t*100)/100)+'L</text>'; }
    for(var i=0;i<n;i++){
      var cx=L+band*i+band/2, x=cx-bw/2, last=(i===n-1);
      g+='<rect class="tt-bar" data-i="'+i+'" x="'+x.toFixed(1)+'" y="'+y(d.gross[i]).toFixed(1)+'" width="'+bw+'" height="'+(ih-(y(d.gross[i])-T)).toFixed(1)+'" rx="3" fill="'+(last?cTravel:cDim)+'"/>';
      g+='<text x="'+cx.toFixed(1)+'" y="'+(H-10)+'" text-anchor="middle" font-size="9.5" fill="'+cAx2+'">'+d.labels[i]+'</text>';
      g+='<rect class="tt-hz" data-i="'+i+'" x="'+(L+band*i).toFixed(1)+'" y="'+T+'" width="'+band.toFixed(1)+'" height="'+ih+'" fill="transparent"/>';
    }
    el.innerHTML=g;
    var wrap=$('rev-wrap'), tip=$('rev-tip');
    hoverBars(el,wrap,tip,function(i){ return '<b>'+d.labels[i]+'</b> &nbsp;₹'+d.gross[i].toFixed(2)+'L gross'; });
    $('rev-gross').textContent='₹'+d.gross[n-1].toFixed(2)+'L';
    $('rev-net').textContent='₹'+d.net.toFixed(1)+'L';
  }
  function hoverBars(el,wrap,tip,fmt){
    var zones=el.querySelectorAll('.tt-hz');
    for(var z=0;z<zones.length;z++){ (function(zone){
      zone.addEventListener('mousemove', function(e){
        var i=+zone.getAttribute('data-i'); var r=wrap.getBoundingClientRect();
        tip.style.left=(e.clientX-r.left)+'px'; tip.style.top='12px'; tip.innerHTML=fmt(i); tip.style.opacity='1';
        var bars=el.querySelectorAll('.tt-bar'); for(var b=0;b<bars.length;b++){ bars[b].style.opacity=(bars[b].getAttribute('data-i')==''+i)?'1':'0.35'; }
      });
      zone.addEventListener('mouseleave', function(){ tip.style.opacity='0'; var bars=el.querySelectorAll('.tt-bar'); for(var b=0;b<bars.length;b++){ bars[b].style.opacity='1'; } });
    })(zones[z]); }
  }

  /* ---------- nav / misc clicks ---------- */
  function wireNav(){
    var ns=root.querySelectorAll('[data-nav]');
    for(var i=0;i<ns.length;i++){ ns[i].addEventListener('click', function(){ go(this.getAttribute('data-nav')); }); }
    $('ac-mark').addEventListener('click', function(){ toast('Snoozed today’s alerts', false); });
  }
  function dateStr(){ var dt=new Date(), days=['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'], mon=['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
    return days[dt.getDay()]+', '+dt.getDate()+' '+mon[dt.getMonth()]; }

  /* ---------- init ---------- */
  try{
    var res = await Promise.all(['travel-bookings','car-bookings','cars','drivers','users','payments','expenses'].map(function(p){ return get(p); }));
    rawData = { travel:res[0].data, car:res[1].data, cars:res[2].data, drivers:res[3].data, users:res[4].data, payments:res[5].data, expenses:res[6].data };
    D = computeD(rawData);
    pendingTotal = D._pendingTotal; pendingCount = D._pendingCount;
  }catch(e){
    var _ld=$('tt-loader'); if(_ld) _ld.innerHTML='<div class="tt-loadtxt">Could not load — '+(e&&e.message||e)+'</div>';
    return;
  }
  buildPrimes();
  buildMonthBar();
  buildStats();
  $('lede').innerHTML = dateStr()+' · <b>'+D.actions.length+' items</b> need action · <b>'+money(pendingTotal)+'</b> pending across '+pendingCount+' bookings.';
  // Status pill (top-right) — danger + count when items need action, else a green "All set".
  var _ac = D.actions.length, _pill = $('action-pill');
  if(_pill){
    _pill.className = 'tt-apill ' + (_ac ? 'danger' : 'ok');
    _pill.innerHTML = _ac
      ? svg(I.alert) + '<span>'+_ac+' action'+(_ac===1?'':'s')+' required</span>'
      : svg(I.check) + '<span>All set</span>';
    _pill.setAttribute('role','button'); _pill.setAttribute('tabindex','0');
    _pill.setAttribute('aria-label', _ac ? ('Jump to '+_ac+' action'+(_ac===1?'':'s')+' required') : 'All caught up — jump to Action required');
    var _jumpAC = function(){ var c=$('ac-card'); if(c) c.scrollIntoView({ behavior:'smooth', block:'start' }); };
    _pill.onclick = _jumpAC;
    _pill.onkeydown = function(e){ if(e.key==='Enter'||e.key===' '){ e.preventDefault(); _jumpAC(); } };
  }
  renderAC();
  buildActivity();
  buildDep();
  drawBookings();
  drawRevenue();
  // Re-read the chart tokens and repaint in place when the theme changes (charts are the
  // only JS-set colours; every CSS-token surface recolours on its own via the attribute).
  _themeRedraw = function(){
    try {
      sparkColor = {terra:cssVar('--tt-chart-travel','#2563C9'),sky:cssVar('--tt-chart-car','#0EA5A5'),gold:cssVar('--tt-chart-gold','#D9961F'),olive:cssVar('--tt-chart-olive','#1EA86A'),ink:cssVar('--tt-chart-axis-2','#6B7689')};
      buildPrimes(); drawBookings(); drawRevenue();
    } catch (_) {}
  };
  wireNav();
  var _ld2=$('tt-loader'); if(_ld2) _ld2.style.display='none';
}

export function renderDashboard(main){
  main.innerHTML = DASH_MAIN;
  initDashboard();
}
