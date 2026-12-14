import { useEffect, useRef, useState } from 'react';
import { FIELD } from './pitch';

/* ---------------------------------------------------------------- rating river
   Every regular's rating over time as a ribbon. It draws itself in left to right behind a scan line;
   each ribbon carries a glowing head. When the scan lands the leader's head flares (the reward). */
export const PALETTE = ['#ffd166', '#7ce7c4', '#ff8fa3', '#8fb8ff', '#c7a6ff', '#ffb38a', '#9be15d', '#6fe3ff', '#f5f0e6', '#ff6f91', '#b0c4b1', '#e0aaff'];

export function RatingRiver({ series, players, height = 420, focus }: {
  series: Record<string, [string, number][]>; players: string[]; height?: number; focus?: string;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [hover, setHover] = useState<{ name: string; x: number; y: number; r: number; d: string } | null>(null);
  const geo = useRef<{ toX: (t: number) => number; toY: (r: number) => number; pts: Record<string, { t: number; r: number; d: string }[]> } | null>(null);

  useEffect(() => {
    const cv = ref.current!;
    const g = cv.getContext('2d')!;
    const dpr = Math.min(devicePixelRatio || 1, 2);
    let raf = 0, start = 0, visible = false;
    const pts: Record<string, { t: number; r: number; d: string }[]> = {};
    let t0 = Infinity, t1 = -Infinity, r0 = Infinity, r1 = -Infinity;
    for (const n of players) {
      pts[n] = (series[n] || []).map(([d, r]) => ({ t: Date.parse(d), r, d }));
      for (const p of pts[n]) { t0 = Math.min(t0, p.t); t1 = Math.max(t1, p.t); r0 = Math.min(r0, p.r); r1 = Math.max(r1, p.r); }
    }
    r0 = Math.floor((r0 - 20) / 50) * 50; r1 = Math.ceil((r1 + 20) / 50) * 50;
    const pad = { l: 48, r: 150, t: 16, b: 28 };
    let W = 0, H = 0;
    const toX = (t: number) => pad.l + ((t - t0) / (t1 - t0)) * (W - pad.l - pad.r);
    const toY = (r: number) => pad.t + (1 - (r - r0) / (r1 - r0)) * (H - pad.t - pad.b);
    geo.current = { toX, toY, pts };
    const resize = () => {
      W = cv.clientWidth; H = cv.clientHeight;
      cv.width = W * dpr; cv.height = H * dpr; g.setTransform(dpr, 0, 0, dpr, 0, 0); layout(); still = null;
      if (!raf) { if (start) frame(performance.now()); else { start = Infinity; frame(performance.now()); start = 0; } }
    };
    const leader = players[0], hero = focus || leader;
    // screen coords per ribbon, rebuilt on resize, so a frame does no date maths
    let xy: Record<string, Float32Array> = {};
    const layout = () => { xy = {}; for (const n of players) { const a = new Float32Array(pts[n].length * 2); pts[n].forEach((p, k) => { a[2 * k] = toX(p.t); a[2 * k + 1] = toY(p.r); }); xy[n] = a; } };
    // once the draw-in lands, everything but the pulsing head is frozen into this layer
    let still: HTMLCanvasElement | null = null;
    const path = (n: string, upto: number) => { const a = xy[n]; g.beginPath(); g.moveTo(a[0], a[1]); for (let k = 1; k < upto; k++) g.lineTo(a[2 * k], a[2 * k + 1]); };
    const count = (n: string, scanT: number) => { const p = pts[n]; let lo = 0, hi = p.length; while (lo < hi) { const m = (lo + hi) >> 1; if (p[m].t <= scanT) lo = m + 1; else hi = m; } return lo; };
    const paint = (q: number, scanT: number, withHead: boolean) => {
      g.clearRect(0, 0, W, H);
      g.font = '11px "JetBrains Mono Variable", monospace'; g.fillStyle = 'rgba(232,239,233,0.38)'; g.strokeStyle = 'rgba(232,239,233,0.07)'; g.lineWidth = 1;
      for (let r = r0; r <= r1; r += 100) { const y = toY(r); g.beginPath(); g.moveTo(pad.l, y); g.lineTo(W - pad.r, y); g.stroke(); g.fillText(String(r), 6, y + 4); }
      g.strokeStyle = 'rgba(255,209,102,0.25)'; g.setLineDash([3, 5]); const y1k = toY(1000); g.beginPath(); g.moveTo(pad.l, y1k); g.lineTo(W - pad.r, y1k); g.stroke(); g.setLineDash([]);
      const yrs = new Date(t0).getFullYear();
      for (let y = yrs; y <= new Date(t1).getFullYear() + 1; y++) for (const m of [0, 6]) {
        const t = Date.UTC(y, m, 1); if (t < t0 || t > t1) continue;
        const x = toX(t); g.fillStyle = 'rgba(232,239,233,0.38)'; g.fillText(m ? `Jul ${y}` : String(y), x - 14, H - 8);
        g.strokeStyle = 'rgba(232,239,233,0.05)'; g.beginPath(); g.moveTo(x, pad.t); g.lineTo(x, H - pad.b); g.stroke();
      }
      const order = [...players].reverse();
      g.lineJoin = 'round';
      for (const pass of [0, 1]) for (const n of order) {
        const i = players.indexOf(n), col = PALETTE[i % PALETTE.length];
        const isF = focus ? n === focus : true, isH = n === hero;
        const c = count(n, scanT);
        if (c < 2) continue;
        const a = xy[n];
        if (pass === 0) {
          if (!isF) continue;
          if (isH) {
            path(n, c); g.lineTo(a[2 * c - 2], toY(r0)); g.lineTo(a[0], toY(r0)); g.closePath();
            const ag = g.createLinearGradient(0, pad.t, 0, H - pad.b); ag.addColorStop(0, col + '40'); ag.addColorStop(1, col + '00');
            g.fillStyle = ag; g.fill();
          }
          path(n, c); g.strokeStyle = col + (isH ? '55' : '22'); g.lineWidth = isH ? 12 : 6; g.stroke();
          continue;
        }
        path(n, c); g.strokeStyle = isF ? col : col + '30'; g.lineWidth = isH ? 3 : isF ? 1.5 : 1.2; g.stroke();
        if (!isF) continue;
        const hx = a[2 * c - 2], hy = a[2 * c - 1];
        if (!isH || withHead) {
          g.save(); g.shadowColor = col; g.shadowBlur = 14; g.fillStyle = col;
          g.beginPath(); g.arc(hx, hy, n === leader ? 4.5 : 3, 0, Math.PI * 2); g.fill(); g.restore();
        }
        if (q >= 1) { g.fillStyle = col; g.font = `${n === leader ? 600 : 400} 12px "JetBrains Mono Variable", monospace`; g.fillText(`${n} ${Math.round(pts[n][c - 1].r)}`, hx + 8, hy + 4); }
      }
    };
    const frame = (now: number) => {
      if (!start) start = now;
      const q = Math.max(0, Math.min(1, (now - start) / 2600));
      const scanT = t0 + (t1 - t0) * (1 - Math.pow(1 - q, 3));
      if (q < 1 || start === Infinity) {
        paint(q, scanT, true);
        if (start !== Infinity) {
          const sx = toX(scanT); const gr = g.createLinearGradient(sx - 60, 0, sx, 0);
          gr.addColorStop(0, 'rgba(210,245,255,0)'); gr.addColorStop(1, 'rgba(210,245,255,0.16)');
          g.fillStyle = gr; g.fillRect(sx - 60, pad.t, 60, H - pad.t - pad.b);
          g.fillStyle = 'rgba(210,245,255,0.7)'; g.fillRect(sx, pad.t, 1, H - pad.t - pad.b);
        }
      } else {
        if (!still) {
          paint(1, t1, false);
          still = document.createElement('canvas'); still.width = cv.width; still.height = cv.height;
          still.getContext('2d')!.drawImage(cv, 0, 0);
        }
        // the only moving part at rest: the hero's head flare, ~30 fps
        g.save(); g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, cv.width, cv.height); g.drawImage(still, 0, 0); g.restore();
        const i = players.indexOf(hero), col = PALETTE[i % PALETTE.length], a = xy[hero];
        if (a && a.length >= 2) {
          const flare = 0.5 + 0.5 * Math.sin(now / 380);
          g.save(); g.shadowColor = col; g.shadowBlur = 14 + flare * 18; g.fillStyle = col;
          g.beginPath(); g.arc(a[a.length - 2], a[a.length - 1], (hero === leader ? 4.5 : 3) + flare * 2, 0, Math.PI * 2); g.fill(); g.restore();
        }
      }
      if (visible && !document.hidden) raf = q < 1 ? requestAnimationFrame(frame) : (setTimeout(() => { raf = requestAnimationFrame(frame); }, 33) as unknown as number); else raf = 0;
    };
    const io = new IntersectionObserver(es => {
      visible = es[0].isIntersecting;
      if (visible && !raf) raf = requestAnimationFrame(frame);
    }, { threshold: 0.2 });
    io.observe(cv);
    const ro = new ResizeObserver(resize); ro.observe(cv); resize();
    const vis = () => { if (!document.hidden && visible && !raf) raf = requestAnimationFrame(frame); };
    document.addEventListener('visibilitychange', vis);
    return () => { cancelAnimationFrame(raf); clearTimeout(raf); io.disconnect(); ro.disconnect(); document.removeEventListener('visibilitychange', vis); };
  }, [series, players, focus]);

  const move = (e: React.PointerEvent) => {
    const G = geo.current; if (!G) return;
    const b = (e.target as HTMLElement).getBoundingClientRect();
    const mx = e.clientX - b.left, my = e.clientY - b.top;
    let best: typeof hover = null, bd = 28;
    for (const n of players) for (const p of G.pts[n]) {
      const d = Math.hypot(G.toX(p.t) - mx, G.toY(p.r) - my);
      if (d < bd) { bd = d; best = { name: n, x: G.toX(p.t), y: G.toY(p.r), r: p.r, d: p.d }; }
    }
    setHover(best);
  };
  return (
    <div className="river" style={{ height }}>
      <canvas ref={ref} onPointerMove={move} onPointerLeave={() => setHover(null)} />
      {hover && <div className="tip" style={{ left: hover.x, top: hover.y }}><b>{hover.name}</b> {Math.round(hover.r)}<span>{hover.d}</span></div>}
    </div>
  );
}

/* ---------------------------------------------------------------- sparkline */
export function Spark({ data, w = 120, h = 28, color = '#7ce7c4' }: { data: number[]; w?: number; h?: number; color?: string }) {
  if (data.length < 2) return <svg width={w} height={h} />;
  const lo = Math.min(...data), hi = Math.max(...data), sp = hi - lo || 1;
  const pts = data.map((v, i) => `${(i / (data.length - 1)) * (w - 4) + 2},${h - 3 - ((v - lo) / sp) * (h - 6)}`).join(' ');
  const last = pts.split(' ').pop()!.split(',');
  return (
    <svg width={w} height={h} className="spark" aria-hidden>
      <polyline points={pts} fill="none" stroke={color} strokeWidth="1.6" strokeLinejoin="round" pathLength={100} />
      <circle cx={last[0]} cy={last[1]} r="2.6" fill={color} />
    </svg>
  );
}

/* ---------------------------------------------------------------- shot constellation
   Every goal a player scored, at the spot the shot was struck, normalised so they always attack right.
   Stars rain in one by one, brighter and larger for harder shots. */
export function ShotMap({ shots, color = '#ffd166' }: { shots: { x: number; y: number; speed: number; side: string }[]; color?: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const cv = ref.current!, g = cv.getContext('2d')!;
    const dpr = Math.min(devicePixelRatio || 1, 2);
    let raf = 0, start = 0;
    cv.width = cv.clientWidth * dpr; cv.height = cv.clientHeight * dpr; g.setTransform(dpr, 0, 0, dpr, 0, 0);
    const W = cv.clientWidth, H = cv.clientHeight, s = Math.min(W / 1500, H / 720);
    const X = (x: number) => W / 2 + x * s, Y = (y: number) => H / 2 + y * s;
    const norm = shots.map(p => (p.side === 'red' ? { ...p } : { ...p, x: -p.x, y: -p.y })).sort((a, b) => a.speed - b.speed);
    const vmax = Math.max(4, ...norm.map(p => p.speed));
    // pitch lines drawn once; each star is a pre-blurred sprite, so no per-dot shadowBlur (slow in Safari)
    const base = document.createElement('canvas'); base.width = cv.width; base.height = cv.height;
    const b = base.getContext('2d')!; b.setTransform(dpr, 0, 0, dpr, 0, 0);
    b.strokeStyle = 'rgba(232,239,233,0.22)'; b.lineWidth = 1.2;
    b.strokeRect(X(-FIELD.x), Y(-FIELD.y), FIELD.x * 2 * s, FIELD.y * 2 * s);
    b.beginPath(); b.moveTo(X(0), Y(-FIELD.y)); b.lineTo(X(0), Y(FIELD.y)); b.stroke();
    b.beginPath(); b.arc(X(0), Y(0), FIELD.circle * s, 0, Math.PI * 2); b.stroke();
    b.beginPath(); b.arc(X(FIELD.x), Y(0), 180 * s, Math.PI / 2, Math.PI * 1.5); b.stroke();
    b.strokeStyle = 'rgba(63,167,255,0.8)'; b.lineWidth = 3; b.beginPath(); b.moveTo(X(FIELD.x), Y(-FIELD.goal)); b.lineTo(X(FIELD.x), Y(FIELD.goal)); b.stroke();
    const SP = 64, sprite = document.createElement('canvas'); sprite.width = sprite.height = SP;
    const sg = sprite.getContext('2d')!, rg = sg.createRadialGradient(SP / 2, SP / 2, 0, SP / 2, SP / 2, SP / 2);
    rg.addColorStop(0, '#ffffff'); rg.addColorStop(0.12, color); rg.addColorStop(0.3, color + '88'); rg.addColorStop(1, color + '00');
    sg.fillStyle = rg; sg.fillRect(0, 0, SP, SP);
    let drawn = 0;
    const star = (i: number, grow: number) => {
      const p = norm[i], k = p.speed / vmax, r = (3 + 8 * k) * grow;
      g.globalAlpha = 0.2 + 0.5 * k; g.drawImage(sprite, X(p.x) - r, Y(p.y) - r, r * 2, r * 2);
    };
    const frame = (now: number) => {
      if (!start) start = now;
      const n = Math.min(norm.length, Math.floor(((now - start) / 1800) * norm.length));
      // settled stars accumulate on the base; only the newest 8 are redrawn while they shrink in
      const settle = Math.max(0, n - 8);
      if (settle > drawn) {
        const bg = b; bg.save(); bg.globalCompositeOperation = 'lighter';
        for (let i = drawn; i < settle; i++) { const p = norm[i], k = p.speed / vmax, r = 3 + 8 * k; bg.globalAlpha = 0.2 + 0.5 * k; bg.drawImage(sprite, X(p.x) - r, Y(p.y) - r, r * 2, r * 2); }
        bg.restore(); drawn = settle;
      }
      g.save(); g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, cv.width, cv.height); g.drawImage(base, 0, 0); g.restore();
      g.save(); g.globalCompositeOperation = 'lighter';
      for (let i = settle; i < n; i++) star(i, 1.6 - 0.6 * Math.min(1, (n - i) / 8));
      g.restore();
      if (n < norm.length || settle < norm.length) raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, [shots, color]);
  return <div className="shotmap"><canvas ref={ref} /></div>;
}

/* ---------------------------------------------------------------- count-up (reward on reveal end) */
export function CountUp({ to, ms = 1400, decimals = 0, delay = 0 }: { to: number; ms?: number; decimals?: number; delay?: number }) {
  const ref = useRef<HTMLSpanElement>(null);
  const fmt = (v: number) => v.toLocaleString('en-GB', { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
  useEffect(() => {
    const el = ref.current!; let raf = 0, t0 = 0;
    const tick = (now: number) => {
      if (!t0) t0 = now + delay;
      const q = Math.max(0, Math.min(1, (now - t0) / ms));
      el.textContent = fmt(to * (1 - Math.pow(1 - q, 4)));
      if (q < 1) raf = requestAnimationFrame(tick); else el.classList.add('done');
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [to, ms, delay]);
  return <span ref={ref} className="count">{fmt(0)}</span>;
}
