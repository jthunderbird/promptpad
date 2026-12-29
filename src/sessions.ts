// Copy to session: inside swarmroom (loaded with ?host=1&send=1), a block can be sent to one of
// the coding sessions swarmroom shows. swarmroom types it into that session as a paste followed
// by a newline; it is never submitted (pressing Enter stays with you). Nowhere else is this
// offered: only swarmroom loads promptpad with send=1, and only it answers api/targets and api/send.
import { hostStore } from './platform';

export const canSend = hostStore && new URLSearchParams(location.search).has('send');

export interface Target {
  host: string; hostName: string; id: string; name: string; cwd: string;
  ui: string; harness?: string;
  term?: string; // empty: the session runs outside swarmroom, which cannot type into it
  pinned?: boolean; // pinned in swarmroom's sidebar (listed first on its host)
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
/** The coding tool's mark (Claude Code, Codex, ...), drawn by swarmroom: promptpad runs in a frame of its
 *  page, which lends its marks. Empty when there is none to borrow. */
function mark(t: Target): string {
  try {
    const f = (window.parent as unknown as { swarmroomLogo?: (id: string) => string }).swarmroomLogo;
    return f ? `<span class="sm-mark" title="${esc(TOOL[t.harness || 'claude'] ?? t.harness ?? '')}">${f(t.harness || 'claude')}</span>` : '';
  } catch { return ''; } // not swarmroom's page
}
const TOOL: Record<string, string> = { claude: 'Claude Code', codex: 'Codex', opencode: 'OpenCode', omp: 'omp' };
// Like swarmroom's sidebar: green pulsing while working, amber blinking while waiting for you,
// grey when idle, and a pin under the dot of a pinned session.
const DOT_TITLE: Record<string, string> = { working: 'Working', waiting: 'Waiting for you', idle: 'Idle', stale: 'Not running', offline: 'Host unreachable', loggedout: 'Logged out' };
const PIN_SVG = '<svg class="sm-pin" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 9.2v5.3" stroke="#9aa3ad" stroke-width="1.6" stroke-linecap="round"/><path d="M5 2.2h6l-.9 3.3 2.2 2.4c.3.4 0 1-.5 1H4.2c-.5 0-.8-.6-.5-1l2.2-2.4z" fill="#ef4f6b"/><ellipse cx="7" cy="3.6" rx="1.1" ry=".7" fill="#ffb3c0"/></svg>';
const base = (p: string) => p.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || p;

async function targets(): Promise<Target[]> {
  const r = await fetch('api/targets', { cache: 'no-store' });
  if (!r.ok) throw new Error(r.statusText);
  return r.json();
}

/** Send text to a session; resolves to an error message, or null when it was sent. */
async function send(t: Target, text: string): Promise<string | null> {
  try {
    const r = await fetch('api/send', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ host: t.host, id: t.id, text }) });
    if (r.ok) return null;
    const j = await r.json().catch(() => ({}));
    return (j as { error?: string }).error || r.statusText;
  } catch (e) { return String(e); }
}

let open: HTMLElement | null = null;
function close() { open?.remove(); open = null; }

/** Show the sessions next to the button at `r`; send `text` to the one picked. Resolves to the session's
 *  name once sent, or null (closed, or failed: `toast` says why). */
export function sendToSession(r: DOMRect, text: string, toast: (m: string) => void): Promise<string | null> {
  close();
  return new Promise((resolve) => {
    const m = document.createElement('div');
    m.className = 'sendmenu';
    m.innerHTML = '<div class="sm-head">Copy to session</div><div class="sm-list"><div class="sm-none">Loading…</div></div>';
    document.body.appendChild(m);
    open = m;
    const place = () => {
      const w = m.offsetWidth, h = m.offsetHeight;
      const x = r.right - w;
      let y = r.bottom + 4;
      if (y + h > innerHeight - 8) y = Math.max(8, r.top - h - 4);
      m.style.left = Math.max(8, Math.min(x, innerWidth - w - 8)) + 'px';
      m.style.top = y + 'px';
    };
    place();
    let done = false;
    const finish = (v: string | null) => {
      if (done) return;
      done = true;
      document.removeEventListener('mousedown', outside, true);
      document.removeEventListener('keydown', key, true);
      close();
      resolve(v);
    };
    const outside = (e: MouseEvent) => { if (!m.contains(e.target as Node)) finish(null); };
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.preventDefault(); finish(null); return; }
      const items = [...m.querySelectorAll<HTMLButtonElement>('.sm-item:not(:disabled)')];
      if (!items.length || (e.key !== 'ArrowDown' && e.key !== 'ArrowUp')) return;
      e.preventDefault();
      const i = items.indexOf(document.activeElement as HTMLButtonElement);
      items[(i + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length].focus();
    };
    document.addEventListener('mousedown', outside, true);
    document.addEventListener('keydown', key, true);
    targets().then((ts) => {
      if (done) return;
      const list = m.querySelector('.sm-list')!;
      if (!ts.length) { list.innerHTML = '<div class="sm-none">No sessions are running.</div>'; place(); return; }
      // in swarmroom's sidebar order (by host, pinned first), under a heading per host when there are several
      const many = new Set(ts.map((t) => t.host)).size > 1;
      list.innerHTML = ts.map((t, i) => `${many && (i === 0 || ts[i - 1].host !== t.host) ? `<div class="sm-host">${esc(t.hostName)}</div>` : ''}<button class="sm-item" data-i="${i}" ${t.term ? '' : 'disabled title="It runs outside swarmroom: open it in swarmroom to send to it"'}>
          <span class="sm-dotcol"><span class="sm-dot ${esc(t.ui)}" title="${esc(DOT_TITLE[t.ui] ?? t.ui)}"></span>${t.pinned ? PIN_SVG : ''}</span><span class="sm-name">${mark(t)}<span>${esc(t.name)}</span></span>
          <span class="sm-where">${many ? '' : `${esc(t.hostName)} · `}${esc(base(t.cwd))}${t.term ? '' : ' · outside swarmroom'}</span></button>`).join('');
      place();
      list.querySelector<HTMLButtonElement>('.sm-item:not(:disabled)')?.focus();
      list.addEventListener('click', async (e) => {
        const b = (e.target as HTMLElement).closest<HTMLButtonElement>('.sm-item');
        if (!b || b.disabled) return;
        const t = ts[+b.dataset.i!];
        b.disabled = true;
        const err = await send(t, text);
        if (err) { toast('Not sent: ' + err); finish(null); return; }
        finish(t.name);
      });
    }, (e) => {
      if (done) return;
      m.querySelector('.sm-list')!.innerHTML = `<div class="sm-none">Could not list sessions: ${esc(String(e))}</div>`;
    });
  });
}
