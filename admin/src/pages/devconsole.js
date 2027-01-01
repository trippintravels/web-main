// Developers Console — the account-menu screen (above Logout). A single page with an
// underline tab strip (styled to match care_web's portal nav): "Audit logs" (the existing
// read-only activity feed) and "Global Export" (data export — built next). Each tab's content
// mounts into its own container, so the tab modules stay independent and unchanged otherwise.
//
// The active tab is kept in the URL as ?tab=<id> (default 'audit' stays clean), mirroring
// care_web's GroupWorkspace, so a link/refresh lands on the same tab.
import { I, svg } from '@/components/icons.js';
import { renderAuditLogs } from '@/pages/auditlogs.js';
import { renderGlobalExport } from '@/pages/globalexport.js';

const TABS = [
  { id: 'audit',  label: 'Audit logs',    icon: I.audit,    mount: renderAuditLogs },
  { id: 'export', label: 'Global Export', icon: I.dbexport, mount: renderGlobalExport },
];

function tabFromUrl() {
  const t = new URLSearchParams(location.search).get('tab');
  return TABS.some((x) => x.id === t) ? t : 'audit';
}

export function renderDevConsole(main) {
  const state = { tab: tabFromUrl() };

  // reflect the tab in the URL without adding history entries (default stays a clean path)
  function syncUrl() {
    const url = location.pathname + (state.tab === 'audit' ? '' : '?tab=' + state.tab);
    history.replaceState(history.state, '', url);
  }

  function mount() {
    const body = main.querySelector('#dc-body'); if (!body) return;
    (TABS.find((t) => t.id === state.tab) || TABS[0]).mount(body);
  }

  function render() {
    const tabs = TABS.map((t) =>
      '<button type="button" class="tt-tab' + (state.tab === t.id ? ' on' : '') + '" role="tab"'
      + ' aria-selected="' + (state.tab === t.id) + '" data-tab="' + t.id + '">'
      + svg(t.icon) + '<span>' + t.label + '</span></button>'
    ).join('');
    main.innerHTML =
      '<div class="tt-head"><div><h1 class="tt-h1">Developer\'s Console</h1>'
      + '<div class="tt-lede">Developer tools for the admin — activity logs and data export.</div></div></div>'
      + '<div class="tt-tabs" role="tablist" aria-label="Developer\'s Console">' + tabs + '</div>'
      + '<div id="dc-body"></div>';
    main.querySelectorAll('[data-tab]').forEach((b) => b.addEventListener('click', () => {
      const id = b.getAttribute('data-tab');
      if (id === state.tab) return;
      state.tab = id;
      syncUrl();
      render();   // repaint the strip (active state) + remount the new tab's content
    }));
    mount();
  }

  render();
}
