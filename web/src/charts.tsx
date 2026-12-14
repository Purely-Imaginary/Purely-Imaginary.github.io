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
      const b = cv.getBoundingClientRect(); W = b.width; H = b.height;
      cv.width = W * dpr; cv.height = H * dpr; g.setTransform(dpr, 0, 0, dpr, 0, 0);
      if (!raf) { if (start) frame(performance.now()); else { start = Infinity; frame(performance.now()); start = 0; } }
    };
    const leader = players[0];
    const frame = (now: number) => {
      if (!start) start = now;
      const q = Math.max(0, Math.min(1, (now - start) / 2600));
      const e = 1 - Math.pow(1 - q, 3);
      const scanT = t0 + (t1 - t0) * e;
      g.clearRect(0, 0, W, H);
      // grid
      g.font = '11px "JetBrains Mono Variable", monospace'; g.fillStyle = 'rgba(232,239,233,0.38)'; g.strokeStyle = 'rgba(232,239,233,0.07)'; g.lineWidth = 1;
      for (let r = r0; r <= r1; r += 100) { const y = toY(r); g.beginPath(); g.moveTo(pad.l, y); g.lineTo(W - pad.r, y); g.stroke(); g.fillText(String(r), 6, y + 4); }
      g.strokeStyle = 'rgba(255,209,102,0.25)'; g.setLineDash([3, 5]); const y1k = toY(1000); g.beginPath(); g.moveTo(pad.l, y1k); g.lineTo(W - pad.r, y1k); g.stroke(); g.setLineDash([]);
      const yrs = new Date(t0).getFullYear();
      for (let y = yrs; y <= new Date(t1).getFullYear() + 1; y++) for (const m of [0, 6]) {
        const t = Date.UTC(y, m, 1); if (t < t0 || t > t1) continue;
        const x = toX(t); g.fillStyle = 'rgba(232,239,233,0.38)'; g.fillText(m ? `Jul ${y}` : String(y), x - 14, H - 8);
        g.strokeStyle = 'rgba(232,239,233,0.05)'; g.beginPath(); g.moveTo(x, pad.t); g.lineTo(x, H - pad.b); g.stroke();
      }
      // ribbons: glow pass then core pass, batched per ribbon
      const order = [...players].reverse();
      for (const pass of [0, 1]) for (const n of order) {
        const i = players.indexOf(n), col = PALETTE[i % PALETTE.length];
        const isF = focus ? n === focus : true;
        const ps = pts[n].filter(p => p.t <= scanT);
        if (ps.length < 2) continue;
        g.beginPath(); ps.forEach((p, k) => (k ? g.lineTo(toX(p.t), toY(p.r)) : g.moveTo(toX(p.t), toY(p.r))));
        g.lineJoin = 'round';
        const hero = n === (focus || leader);
        if (pass === 0) {
          if (!isF) continue;
          if (hero) {
            g.save(); g.lineTo(toX(ps[ps.length - 1].t), toY(r0)); g.lineTo(toX(ps[0].t), toY(r0)); g.closePath();
            const ag = g.createLinearGradient(0, pad.t, 0, H - pad.b); ag.addColorStop(0, col + '40'); ag.addColorStop(1, col + '00');
            g.fillStyle = ag; g.fill(); g.restore();
            g.beginPath(); ps.forEach((p, k) => (k ? g.lineTo(toX(p.t), toY(p.r)) : g.moveTo(toX(p.t), toY(p.r))));
          }
          g.strokeStyle = col + (hero ? '55' : '22'); g.lineWidth = hero ? 12 : 6;
        }
        else { g.strokeStyle = isF ? col : col + '30'; g.lineWidth = hero ? 3 : isF ? 1.5 : 1.2; }
        g.stroke();
        if (pass === 1 && isF) {
          const h = ps[ps.length - 1], hx = toX(h.t), hy = toY(h.r);
          const flare = q >= 1 && (n === (focus || leader)) ? 0.5 + 0.5 * Math.sin(now / 380) : 0;
          g.save(); g.shadowColor = col; g.shadowBlur = 14 + flare * 18; g.fillStyle = col;
          g.beginPath(); g.arc(hx, hy, (n === leader ? 4.5 : 3) + flare * 2, 0, Math.PI * 2); g.fill(); g.restore();
          if (q >= 1) { g.fillStyle = col; g.font = `${n === leader ? 600 : 400} 12px "JetBrains Mono Variable", monospace`; g.fillText(`${n} ${Math.round(h.r)}`, hx + 8, hy + 4); }
        }
      }
      // scan line
      if (q < 1 && start !== Infinity) {
        const sx = toX(scanT); const gr = g.createLinearGradient(sx - 60, 0, sx, 0);
        gr.addColorStop(0, 'rgba(210,245,255,0)'); gr.addColorStop(1, 'rgba(210,245,255,0.16)');
        g.fillStyle = gr; g.fillRect(sx - 60, pad.t, 60, H - pad.t - pad.b);
        g.fillStyle = 'rgba(210,245,255,0.7)'; g.fillRect(sx, pad.t, 1, H - pad.t - pad.b);
      }
      if (visible && !document.hidden) raf = requestAnimationFrame(frame); else raf = 0;
    };
    const io = new IntersectionObserver(es => {
      visible = es[0].isIntersecting;
      if (visible && !raf) raf = requestAnimationFrame(frame);
    }, { threshold: 0.2 });
    io.observe(cv);
    const ro = new ResizeObserver(resize); ro.observe(cv); resize();
    const vis = () => { if (!document.hidden && visible && !raf) raf = requestAnimationFrame(frame); };
    document.addEventListener('visibilitychange', vis);
    return () => { cancelAnimationFrame(raf); io.disconnect(); ro.disconnect(); document.removeEventListener('visibilitychange', vis); };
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
    const b = cv.getBoundingClientRect(); cv.width = b.width * dpr; cv.height = b.height * dpr; g.setTransform(dpr, 0, 0, dpr, 0, 0);
    const W = b.width, H = b.height, s = Math.min(W / 1500, H / 720);
    const X = (x: number) => W / 2 + x * s, Y = (y: number) => H / 2 + y * s;
    const norm = shots.map(p => (p.side === 'red' ? { ...p } : { ...p, x: -p.x, y: -p.y })).sort((a, b) => a.speed - b.speed);
    const vmax = Math.max(4, ...norm.map(p => p.speed));
    const frame = (now: number) => {
      if (!start) start = now;
      const n = Math.min(norm.length, Math.floor(((now - start) / 1800) * norm.length));
      g.clearRect(0, 0, W, H);
      g.strokeStyle = 'rgba(232,239,233,0.22)'; g.lineWidth = 1.2;
      g.strokeRect(X(-FIELD.x), Y(-FIELD.y), FIELD.x * 2 * s, FIELD.y * 2 * s);
      g.beginPath(); g.moveTo(X(0), Y(-FIELD.y)); g.lineTo(X(0), Y(FIELD.y)); g.stroke();
      g.beginPath(); g.arc(X(0), Y(0), FIELD.circle * s, 0, Math.PI * 2); g.stroke();
      g.beginPath(); g.arc(X(FIELD.x), Y(0), 180 * s, Math.PI / 2, Math.PI * 1.5); g.stroke();
      g.strokeStyle = 'rgba(63,167,255,0.8)'; g.lineWidth = 3; g.beginPath(); g.moveTo(X(FIELD.x), Y(-FIELD.goal)); g.lineTo(X(FIELD.x), Y(FIELD.goal)); g.stroke();
      g.save(); g.globalCompositeOperation = 'lighter';
      for (let i = 0; i < n; i++) {
        const p = norm[i], k = p.speed / vmax, age = Math.min(1, (n - i) / 8);
        g.fillStyle = color; g.globalAlpha = 0.18 + 0.6 * k; g.shadowColor = color; g.shadowBlur = 6 + 14 * k;
        g.beginPath(); g.arc(X(p.x), Y(p.y), (1.5 + 4 * k) * (1.6 - 0.6 * age), 0, Math.PI * 2); g.fill();
      }
      g.restore();
      if (n < norm.length) raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, [shots, color]);
  return <canvas ref={ref} className="shotmap" />;
}

/* ---------------------------------------------------------------- count-up (reward on reveal end) */
export function CountUp({ to, ms = 1400, decimals = 0, delay = 0 }: { to: number; ms?: number; decimals?: number; delay?: number }) {
  const [v, setV] = useState(0);
  const [done, setDone] = useState(false);
  useEffect(() => {
    let raf = 0, t0 = 0;
    const tick = (now: number) => {
      if (!t0) t0 = now + delay;
      const q = Math.max(0, Math.min(1, (now - t0) / ms));
      setV(to * (1 - Math.pow(1 - q, 4)));
      if (q < 1) raf = requestAnimationFrame(tick); else setDone(true);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [to, ms, delay]);
  return <span className={done ? 'count done' : 'count'}>{v.toLocaleString('en-GB', { minimumFractionDigits: decimals, maximumFractionDigits: decimals })}</span>;
}
