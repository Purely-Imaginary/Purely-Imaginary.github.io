/* Visit beacon: the same first-party analytics as the Przepiśnik product page (no cookies, no third party,
   no fingerprinting). A random id in localStorage counts returning visitors. Posts to the Referee API,
   which relays into the homelab's own analytics store. Silent when the homelab is offline. */
import { BEACON_URL } from './api';

const PAGE = 'referee', URL = BEACON_URL;
const uid = () => (typeof crypto.randomUUID === 'function' ? crypto.randomUUID() : Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 12));
let vid = '', n = 1;
try {
  vid = localStorage.getItem('rf.vid') || ''; if (!vid) { vid = uid(); localStorage.setItem('rf.vid', vid); }
  n = (+(localStorage.getItem('rf.vn') || 0)) + 1; localStorage.setItem('rf.vn', String(n));
} catch { vid = vid || uid(); }
const pv = uid();
const seen: Record<string, 1> = {};
let depth = 0, visMs = 0, on = document.visibilityState === 'visible' ? Date.now() : 0;

function send(k: string, d: Record<string, unknown> = {}) {
  const b = JSON.stringify({ k, page: PAGE, pv, vid, n, t: Date.now(), d });
  if (b.length > 7900) return;
  try {
    const blob = new Blob([b], { type: 'text/plain' });
    if (!(navigator.sendBeacon && navigator.sendBeacon(URL, blob))) fetch(URL, { method: 'POST', body: b, keepalive: true, credentials: 'omit' }).catch(() => {});
  } catch { /* never break the page */ }
}

export function startBeacon() {
  const q = new URLSearchParams(location.search), utm: Record<string, string> = {};
  ['source', 'medium', 'campaign', 'term', 'content'].forEach(k => { const v = q.get('utm_' + k); if (v) utm[k] = v.slice(0, 80); });
  const mm = (s: string) => !!(typeof window.matchMedia === 'function' && matchMedia(s).matches);
  const view: Record<string, unknown> = {
    lang: navigator.language || '', langs: (navigator.languages || []).slice(0, 4),
    tz: Intl.DateTimeFormat().resolvedOptions().timeZone || '', scr: [screen.width, screen.height],
    vp: [innerWidth, innerHeight], dpr: devicePixelRatio || 1, touch: navigator.maxTouchPoints || 0,
    dark: mm('(prefers-color-scheme: dark)'), ref: (document.referrer || '').slice(0, 200), utm, path: location.pathname,
  };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const ua = (navigator as any).userAgentData;
  if (ua?.getHighEntropyValues) {
    ua.getHighEntropyValues(['model', 'platformVersion']).then(
      (h: { model?: string; platformVersion?: string }) => { view.uad = { mobile: !!ua.mobile, platform: ua.platform || '', model: h.model || '', ver: h.platformVersion || '' }; send('view', view); },
      () => send('view', view));
  } else send('view', view);

  addEventListener('scroll', () => {
    const h = document.documentElement.scrollHeight - innerHeight;
    if (h > 0) depth = Math.max(depth, Math.round((scrollY / h) * 100));
  }, { passive: true });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      if (on) visMs += Date.now() - on; on = 0;
      send('leave', { sections: Object.keys(seen).slice(0, 40), depth, time_s: Math.round(visMs / 1000) });
    } else on = Date.now();
  });
}

/** Mark a section or route as reached (shows up as "sections" on the dashboard). */
export const reached = (id: string) => { seen[id] = 1; };
export const click = (what: string, label = '') => send('click', { what, label: label.slice(0, 60) });

/** Observe [data-sec] elements under root. */
export function watchSections(root: HTMLElement) {
  if (!('IntersectionObserver' in window)) return () => {};
  const io = new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting) reached((e.target as HTMLElement).dataset.sec!); }), { threshold: 0.3 });
  root.querySelectorAll('[data-sec]').forEach(el => io.observe(el));
  return () => io.disconnect();
}
