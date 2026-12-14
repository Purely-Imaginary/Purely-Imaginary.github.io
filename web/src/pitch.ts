// Canvas pitch: replays a recovered Haxball match from its 10 fps position track.
// The ball is the light source: it carries a comet trail and throws a pool of light on the turf.
// A goal is a reward beat: hit-stop, a flash from the goal mouth, a burst in the scoring team's colour.
import type { Track } from './api';

/** The three stadiums the league played on, in Haxball units (ball |x| at a goal, ball |y| max + radius). */
export const STADIUMS = {
  classic: { x: 370, y: 170, goal: 64, depth: 30, circle: 75 },
  big: { x: 550, y: 240, goal: 80, depth: 36, circle: 80 },
  huge: { x: 700, y: 320, goal: 100, depth: 36, circle: 100 },
};
export type Field = typeof STADIUMS.huge;
/** Shot maps and anything that mixes matches are drawn on the huge pitch, with coordinates normalised to it. */
export const FIELD = STADIUMS.huge;
/** Pick the stadium from the ball's own extent: the replays don't name it in a form we decode. */
export function stadiumOf(frames: (number | null)[][]): Field {
  let my = 0;
  for (const f of frames) { const y = Math.abs(f[4] as number); if (y > my) my = y; }
  return my < 200 ? STADIUMS.classic : my < 280 ? STADIUMS.big : STADIUMS.huge;
}
const COL = { red: '#ff4d5e', blue: '#3fa7ff', chalk: 'rgba(232,239,233,', ball: '#fffbe8' };

type Opts = {
  mode: 'highlights' | 'full';
  speed?: number;
  labels?: boolean | 'carrier';
  /** CSS px from the canvas top to the pitch's top touchline (landscape) */
  onLayout?: (topPx: number) => void;
  onGoal?: (side: 'red' | 'blue', score: [number, number]) => void;
  onTime?: (t: number, score: [number, number], frac: number) => void;
  /** staged entrance: floodlights sweep on from the centre spot, players drop in, the ball lands last */
  intro?: boolean;
  /** landscape only: push the pitch right by this fraction of the width (room for the hero copy) */
  shift?: number;
};
const INTRO_MS = 2300;
const ease = (q: number) => 1 - Math.pow(1 - Math.max(0, Math.min(1, q)), 3);
const spring = (q: number) => { q = Math.max(0, Math.min(1, q)); return 1 - Math.cos(q * Math.PI * 2.5) * Math.exp(-q * 5.5); };
interface Spark { x: number; y: number; vx: number; vy: number; life: number; col: string; size: number }

export class Pitch {
  private ctx: CanvasRenderingContext2D;
  private turf: HTMLCanvasElement | null = null;
  private raf = 0;
  private visible = true;
  private playing = true;
  private last = 0;
  private f = 0; // fractional frame index
  private goals: number[] = [];
  private segs: [number, number][] = [];
  private seg = 0;
  private hold = 0; // hit-stop ms remaining
  private shake = 0;
  private flash: { side: 'red' | 'blue'; t: number } | null = null;
  private sparks: Spark[] = [];
  private trail: { x: number; y: number }[] = [];
  private heat: HTMLCanvasElement | null = null;
  private heatT = 0;
  private ptrail: [number, number][][] = [];
  private F: Field = STADIUMS.huge;
  private get VIEW() { return { w: this.F.x * 2.2, h: this.F.y * 2.375 }; }
  private scale = 1; private ox = 0; private oy = 0; private dpr = 1; private rot = false; private sx = 0; private born = 0;
  private io: IntersectionObserver;
  private ro: ResizeObserver;
  private onVis = () => this.wake();
  track: Track | null = null;

  private canvas: HTMLCanvasElement;
  private opts: Opts;
  constructor(canvas: HTMLCanvasElement, opts: Opts) {
    this.canvas = canvas; this.opts = opts;
    this.ctx = canvas.getContext('2d')!;
    this.io = new IntersectionObserver(es => { this.visible = es[0].isIntersecting; this.wake(); }, { threshold: 0.05 });
    this.io.observe(canvas);
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(canvas);
    document.addEventListener('visibilitychange', this.onVis);
    this.resize();
  }

  load(track: Track) {
    this.track = track;
    const F = stadiumOf(track.frames);
    if (F !== this.F) { this.F = F; this.resize(); }
    this.goals = [];
    for (let i = 1; i < track.frames.length; i++) {
      const a = track.frames[i - 1], b = track.frames[i];
      if (a[1] !== b[1] || a[2] !== b[2]) this.goals.push(i);
    }
    const fps = track.fps;
    // highlight reel: 7 s before each goal to 2.5 s after
    this.segs = this.goals.map(g => [Math.max(0, g - 7 * fps), Math.min(track.frames.length - 1, g + 2.5 * fps)] as [number, number]);
    if (!this.segs.length) this.segs = [[0, track.frames.length - 1]];
    this.seg = 0;
    this.f = this.opts.mode === 'highlights' ? this.segs[0][0] : 0;
    this.trail = [];
    if (!this.born) this.born = performance.now();
    this.wake();
  }

  get frames() { return this.track?.frames.length ?? 0; }
  get goalFrames() { return this.goals; }
  seek(frame: number) { this.f = Math.max(0, Math.min(this.frames - 1.001, frame)); this.trail = []; this.ptrail = []; this.flash = null; this.hold = 0; this.draw(); }
  setPlaying(p: boolean) { this.playing = p; this.wake(); }
  setSpeed(s: number) { this.opts.speed = s; }
  get isPlaying() { return this.playing; }

  destroy() {
    cancelAnimationFrame(this.raf);
    this.io.disconnect(); this.ro.disconnect();
    document.removeEventListener('visibilitychange', this.onVis);
  }

  private wake() {
    const run = this.visible && !document.hidden;
    if (run && !this.raf) { this.last = performance.now(); this.raf = requestAnimationFrame(this.tick); }
    if (!run && this.raf) { cancelAnimationFrame(this.raf); this.raf = 0; }
  }

  private resize() {
    // layout size, not getBoundingClientRect: that one includes the entrance transform (scale 1.06)
    const r = { width: this.canvas.clientWidth, height: this.canvas.clientHeight };
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.max(1, Math.round(r.width * this.dpr));
    this.canvas.height = Math.max(1, Math.round(r.height * this.dpr));
    this.rot = this.canvas.height > this.canvas.width;
    const wide = !this.rot && this.canvas.width / this.canvas.height > 1.45 ? (this.opts.shift ?? 0) : 0;
    this.sx = this.canvas.width * wide / 2;
    this.scale = this.rot ? Math.min(this.canvas.width / this.VIEW.h, this.canvas.height / this.VIEW.w) : Math.min(this.canvas.width * (1 - wide) / this.VIEW.w, this.canvas.height / this.VIEW.h);
    this.ox = 0; this.oy = 0;
    this.turf = null; this.heat = null;
    if (!this.rot) this.opts.onLayout?.((this.canvas.height / 2 - this.F.y * this.scale) / this.dpr);
    this.draw();
  }

  private tick = (now: number) => {
    this.raf = 0;
    const dt = Math.min(64, now - this.last); this.last = now;
    const t = this.track;
    const inIntro = this.opts.intro && this.born && now - this.born < INTRO_MS;
    if (t && this.playing && !inIntro) {
      if (this.hold > 0) this.hold -= dt;
      else {
        const prev = Math.floor(this.f);
        this.f += (dt / 1000) * t.fps * (this.opts.speed ?? 1);
        const cur = Math.floor(this.f);
        for (let i = prev + 1; i <= cur && i < t.frames.length; i++) if (this.goals.includes(i)) this.goal(i);
        if (this.opts.mode === 'highlights') {
          if (this.f >= this.segs[this.seg][1]) {
            this.seg = (this.seg + 1) % this.segs.length;
            if (this.seg === 0) { this.opts.onTime?.(-1, [0, 0], 0); }
            this.f = this.segs[this.seg][0]; this.trail = []; this.ptrail = [];
          }
        } else if (this.f >= t.frames.length - 1) { this.f = t.frames.length - 1.001; this.playing = false; }
      }
    }
    this.step(dt);
    this.draw();
    if (t) {
      const fr = t.frames[Math.floor(this.f)];
      this.opts.onTime?.(fr[0] as number, [fr[1] as number, fr[2] as number], this.f / (t.frames.length - 1));
    }
    if (this.visible && !document.hidden) this.raf = requestAnimationFrame(this.tick);
  };

  private goal(i: number) {
    const t = this.track!;
    const a = t.frames[i - 1], b = t.frames[i];
    const side: 'red' | 'blue' = (b[1] as number) > (a[1] as number) ? 'red' : 'blue';
    this.hold = 260; this.shake = 14;
    this.flash = { side, t: performance.now() };
    // red scores into the right-hand goal (x > 0)
    const gx = side === 'red' ? this.F.x : -this.F.x;
    const gy = Math.max(-this.F.goal, Math.min(this.F.goal, b[4] as number));
    const col = COL[side];
    for (let k = 0; k < 70; k++) {
      const ang = (side === 'red' ? Math.PI : 0) + (Math.random() - 0.5) * 2.4;
      const sp = 3 + Math.random() * 11;
      this.sparks.push({ x: gx, y: gy, vx: Math.cos(ang) * sp, vy: Math.sin(ang) * sp, life: 1, col: k % 4 ? col : '#fff', size: 2 + Math.random() * 4 });
    }
    this.opts.onGoal?.(side, [b[1] as number, b[2] as number]);
  }

  private step(dt: number) {
    const k = dt / 16.7;
    this.shake *= Math.pow(0.86, k);
    for (const s of this.sparks) { s.x += s.vx * k; s.y += s.vy * k; s.vx *= Math.pow(0.95, k); s.vy *= Math.pow(0.95, k); s.life -= 0.016 * k; }
    this.sparks = this.sparks.filter(s => s.life > 0);
  }

  /** world-centred transform; portrait turns the pitch 90° so goals sit top and bottom */
  private base(g: CanvasRenderingContext2D, dx = 0, dy = 0) {
    const cx = this.canvas.width / 2 + this.sx + dx, cy = this.canvas.height / 2 + dy;
    if (this.rot) g.setTransform(0, -1, 1, 0, cx, cy); else g.setTransform(1, 0, 0, 1, cx, cy);
  }
  /** screen position of a world point (for upright text) */
  private screen(x: number, y: number): [number, number] {
    const cx = this.canvas.width / 2 + this.sx, cy = this.canvas.height / 2;
    return this.rot ? [cx + y * this.scale, cy - x * this.scale] : [cx + x * this.scale, cy + y * this.scale];
  }
  private W = (x: number) => this.ox + x * this.scale;
  private H = (y: number) => this.oy + y * this.scale;

  private buildTurf() {
    const c = document.createElement('canvas');
    c.width = this.canvas.width; c.height = this.canvas.height;
    const g = c.getContext('2d')!;
    const s = this.scale, X = this.W, Y = this.H;
    this.base(g);
    // mown bands
    const bands = 14, bw = (this.F.x * 2) / bands;
    for (let i = 0; i < bands; i++) {
      g.fillStyle = i % 2 ? '#0c2017' : '#0e2519';
      g.fillRect(X(-this.F.x + i * bw), Y(-this.F.y), bw * s + 1, this.F.y * 2 * s);
    }
    // grain (screen space; transparent pixels stay transparent)
    const img = g.getImageData(0, 0, c.width, c.height);
    for (let i = 0; i < img.data.length; i += 4) { if (!img.data[i + 3]) continue; const n = (Math.random() - 0.5) * 10; img.data[i] += n; img.data[i + 1] += n; img.data[i + 2] += n; }
    g.putImageData(img, 0, 0);
    // floodlight pools from the four corners
    for (const [cx, cy] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
      const rg = g.createRadialGradient(X(cx * this.F.x * 0.75), Y(cy * this.F.y * 0.9), 0, X(cx * this.F.x * 0.75), Y(cy * this.F.y * 0.9), this.F.x * 0.89 * s);
      rg.addColorStop(0, 'rgba(210,245,255,0.10)'); rg.addColorStop(1, 'rgba(210,245,255,0)');
      g.fillStyle = rg; g.fillRect(-1e4, -1e4, 2e4, 2e4);
    }
    // chalk with a soft glow pass under the core pass
    const lines = (w: number, a: number, blur: number) => {
      g.save(); g.strokeStyle = COL.chalk + a + ')'; g.lineWidth = w * s; g.shadowColor = 'rgba(220,255,240,0.7)'; g.shadowBlur = blur * s;
      g.strokeRect(X(-this.F.x), Y(-this.F.y), this.F.x * 2 * s, this.F.y * 2 * s);
      g.beginPath(); g.moveTo(X(0), Y(-this.F.y)); g.lineTo(X(0), Y(this.F.y)); g.stroke();
      g.beginPath(); g.arc(X(0), Y(0), this.F.circle * s, 0, Math.PI * 2); g.stroke();
      g.beginPath(); g.arc(X(0), Y(0), 4 * s, 0, Math.PI * 2); g.stroke();
      for (const sx of [-1, 1]) {
        g.beginPath(); g.arc(X(sx * this.F.x), Y(0), this.F.y * 0.56 * s, sx < 0 ? -Math.PI / 2 : Math.PI / 2, sx < 0 ? Math.PI / 2 : Math.PI * 1.5); g.stroke();
      }
      g.restore();
    };
    lines(5, 0.06, 18); lines(2, 0.42, 5);
    // goals + nets
    for (const sx of [-1, 1]) {
      const col = sx > 0 ? COL.blue : COL.red; // the goal a team defends
      g.save();
      g.strokeStyle = 'rgba(232,239,233,0.16)'; g.lineWidth = 1 * s;
      for (let yy = -this.F.goal; yy <= this.F.goal; yy += 14) { g.beginPath(); g.moveTo(X(sx * this.F.x), Y(yy)); g.lineTo(X(sx * (this.F.x + this.F.depth)), Y(yy)); g.stroke(); }
      for (let xx = 0; xx <= this.F.depth; xx += 12) { g.beginPath(); g.moveTo(X(sx * (this.F.x + xx)), Y(-this.F.goal)); g.lineTo(X(sx * (this.F.x + xx)), Y(this.F.goal)); g.stroke(); }
      g.strokeStyle = col; g.lineWidth = 3 * s; g.shadowColor = col; g.shadowBlur = 16 * s;
      g.beginPath(); g.moveTo(X(sx * this.F.x), Y(-this.F.goal)); g.lineTo(X(sx * (this.F.x + this.F.depth)), Y(-this.F.goal));
      g.lineTo(X(sx * (this.F.x + this.F.depth)), Y(this.F.goal)); g.lineTo(X(sx * this.F.x), Y(this.F.goal)); g.stroke();
      for (const py of [-this.F.goal, this.F.goal]) { g.fillStyle = '#fff'; g.beginPath(); g.arc(X(sx * this.F.x), Y(py), 6 * s, 0, Math.PI * 2); g.fill(); }
      g.restore();
    }
    this.turf = c;
  }

  private pos(): { ball: [number, number]; players: ([number, number] | null)[] } | null {
    const t = this.track;
    if (!t) return null;
    const i = Math.floor(this.f), fr = this.f - i;
    const a = t.frames[i], b = t.frames[Math.min(i + 1, t.frames.length - 1)];
    const goalNext = a[1] !== b[1] || a[2] !== b[2];
    const jump = Math.abs((b[3] as number) - (a[3] as number)) > this.F.x * 0.4;
    const lerp = (p: number | null, q: number | null) => (p == null ? null : q == null || goalNext || jump ? p : p + (q - p) * fr);
    const ball: [number, number] = [lerp(a[3], b[3])!, lerp(a[4], b[4])!];
    const players = t.players.map((_, k) => {
      const x = lerp(a[5 + 2 * k], b[5 + 2 * k]), y = lerp(a[6 + 2 * k], b[6 + 2 * k]);
      return x == null || y == null ? null : [x, y] as [number, number];
    });
    return { ball, players };
  }

  draw() {
    const g = this.ctx, s = this.scale;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, this.canvas.width, this.canvas.height);
    if (!this.turf) this.buildTurf();
    const sh = this.shake * s, dx = (Math.random() - 0.5) * sh, dy = (Math.random() - 0.5) * sh;
    const age = this.opts.intro ? (this.born ? performance.now() - this.born : 0) : INTRO_MS;
    const qT = ease(age / 1300);
    g.setTransform(1, 0, 0, 1, dx, dy);
    if (qT < 1) {
      const [cx, cy] = this.screen(0, 0), R = qT * Math.hypot(this.canvas.width, this.canvas.height) * 0.62;
      g.save(); g.beginPath(); g.arc(cx, cy, R, 0, Math.PI * 2); g.clip(); g.drawImage(this.turf!, 0, 0); g.restore();
      g.save(); g.globalCompositeOperation = 'lighter'; g.strokeStyle = `rgba(210,245,255,${0.5 * (1 - qT)})`; g.lineWidth = 3 * this.dpr;
      g.shadowColor = '#d2f5ff'; g.shadowBlur = 24 * this.dpr; g.beginPath(); g.arc(cx, cy, R, 0, Math.PI * 2); g.stroke(); g.restore();
    } else g.drawImage(this.turf!, 0, 0);
    this.base(g, dx, dy);
    const qBall = ease((age - 1750) / 450);
    const p = this.pos();
    if (!p || !this.track) return;
    const X = this.W, Y = this.H;
    const [bx, by] = p.ball;

    // light pool under the ball
    g.save(); g.globalCompositeOperation = 'lighter';
    const lr = 240 * s, la = 0.3 * qBall;
    const lp = g.createRadialGradient(X(bx), Y(by), 0, X(bx), Y(by), lr);
    lp.addColorStop(0, `rgba(255,246,214,${la})`); lp.addColorStop(0.45, `rgba(255,246,214,${la * 0.35})`); lp.addColorStop(1, 'rgba(255,246,214,0)');
    g.fillStyle = lp; g.beginPath(); g.arc(X(bx), Y(by), lr, 0, Math.PI * 2); g.fill();
    g.restore();

    // possession heat: where the ball has been this match, building up as it plays
    if (!this.heat) { this.heat = document.createElement('canvas'); this.heat.width = this.canvas.width; this.heat.height = this.canvas.height; }
    if (this.playing && this.hold <= 0 && qBall >= 1) {
      const hg = this.heat.getContext('2d')!;
      const now = performance.now();
      if (now - this.heatT > 900) { hg.globalCompositeOperation = 'destination-out'; hg.fillStyle = 'rgba(0,0,0,0.035)'; hg.fillRect(0, 0, this.heat.width, this.heat.height); this.heatT = now; }
      hg.globalCompositeOperation = 'lighter';
      const [hx, hy] = this.screen(bx, by), hr = 46 * s;
      const hgr = hg.createRadialGradient(hx, hy, 0, hx, hy, hr);
      hgr.addColorStop(0, 'rgba(255,190,80,0.028)'); hgr.addColorStop(1, 'rgba(255,200,90,0)');
      hg.fillStyle = hgr; hg.fillRect(hx - hr, hy - hr, hr * 2, hr * 2);
    }
    g.save(); g.setTransform(1, 0, 0, 1, dx, dy); g.globalCompositeOperation = 'lighter'; g.drawImage(this.heat, 0, 0); g.restore();
    this.base(g, dx, dy);

    // goal flash from the goal mouth
    if (this.flash) {
      const age = (performance.now() - this.flash.t) / 900;
      if (age > 1) this.flash = null;
      else {
        const gx = this.flash.side === 'red' ? this.F.x : -this.F.x;
        const col = this.flash.side === 'red' ? '255,77,94' : '63,167,255';
        g.save(); g.globalCompositeOperation = 'lighter';
        const r = (180 + age * 900) * s;
        const fg = g.createRadialGradient(X(gx), Y(0), 0, X(gx), Y(0), r);
        fg.addColorStop(0, `rgba(${col},${0.55 * (1 - age)})`); fg.addColorStop(0.6, `rgba(${col},${0.12 * (1 - age)})`); fg.addColorStop(1, `rgba(${col},0)`);
        g.fillStyle = fg; g.fillRect(-1e4, -1e4, 2e4, 2e4);
        g.strokeStyle = `rgba(255,255,255,${0.6 * (1 - age)})`; g.lineWidth = 3 * s;
        g.beginPath(); g.arc(X(gx), Y(0), age * 520 * s, 0, Math.PI * 2); g.stroke();
        g.restore();
      }
    }

    // comet trail
    if (this.trail.length && Math.abs(this.trail[this.trail.length - 1].x - bx) > this.F.x * 0.4) { this.trail = []; this.ptrail = []; }
    if (this.playing && this.hold <= 0) { this.trail.push({ x: bx, y: by }); if (this.trail.length > 22) this.trail.shift(); }
    if (this.trail.length > 2) {
      g.save(); g.globalCompositeOperation = 'lighter'; g.lineCap = 'round';
      for (let i = 1; i < this.trail.length; i++) {
        const q = i / this.trail.length;
        g.strokeStyle = `rgba(255,240,200,${q * 0.5})`; g.lineWidth = q * 14 * s;
        g.beginPath(); g.moveTo(X(this.trail[i - 1].x), Y(this.trail[i - 1].y)); g.lineTo(X(this.trail[i].x), Y(this.trail[i].y)); g.stroke();
      }
      g.restore();
    }

    // players
    g.font = `${Math.max(10, 15 * s)}px "JetBrains Mono Variable", monospace`;
    g.textAlign = 'center';
    const rad = Math.max(15 * s, 8 * this.dpr);
    let carrier = -1, cd = 1e9;
    p.players.forEach((q, k) => { if (q) { const d = Math.hypot(q[0] - bx, q[1] - by); if (d < cd) { cd = d; carrier = k; } } });
    if (qBall >= 1) {
      g.save(); g.lineCap = 'round';
      p.players.forEach((q, k) => {
        if (!q) return;
        const tr = (this.ptrail[k] ||= []);
        if (this.playing && this.hold <= 0) { tr.push([q[0], q[1]]); if (tr.length > 14) tr.shift(); }
        const col = COL[this.track!.players[k].team];
        for (let i = 1; i < tr.length; i++) {
          g.strokeStyle = col; g.globalAlpha = (i / tr.length) * 0.35; g.lineWidth = (i / tr.length) * rad * 0.9;
          g.beginPath(); g.moveTo(X(tr[i - 1][0]), Y(tr[i - 1][1])); g.lineTo(X(tr[i][0]), Y(tr[i][1])); g.stroke();
        }
      });
      g.restore();
    }
    this.track.players.forEach((pl, k) => {
      const q0 = p.players[k];
      if (!q0) return;
      const qP = spring((age - 1000 - k * 140) / 700);
      if (qP <= 0) return;
      const q: [number, number] = [q0[0], q0[1]];
      const col = COL[pl.team];
      g.save();
      if (qP < 1) {
        g.globalAlpha = Math.min(1, qP * 2);
        const ring = (age - 1000 - k * 140) / 700;
        if (ring < 1) { g.strokeStyle = col; g.lineWidth = 2 * s; g.globalAlpha = 1 - ring; g.beginPath(); g.arc(X(q[0]), Y(q[1]), rad * (1 + ring * 3), 0, Math.PI * 2); g.stroke(); g.globalAlpha = Math.min(1, qP * 2); }
      }
      const rr = rad * Math.max(0.01, qP);
      g.fillStyle = 'rgba(0,0,0,0.45)'; g.beginPath(); g.ellipse(X(q[0]) + 4 * s, Y(q[1]) + 7 * s, rr, rr * 0.87, 0, 0, Math.PI * 2); g.fill();
      g.shadowColor = col; g.shadowBlur = 22 * s;
      g.fillStyle = col; g.beginPath(); g.arc(X(q[0]), Y(q[1]), rr, 0, Math.PI * 2); g.fill();
      g.shadowBlur = 0; g.lineWidth = 2.5 * s; g.strokeStyle = 'rgba(255,255,255,0.9)'; g.stroke();
      const lead = k === carrier && cd < 60;
      if (this.opts.labels === undefined || this.opts.labels === true || (this.opts.labels === 'carrier' && lead)) {
        const [tx, ty] = this.screen(q[0], q[1]);
        g.setTransform(1, 0, 0, 1, tx + dx, ty + dy); g.fillStyle = lead ? '#fff' : 'rgba(232,239,233,0.5)';
        if (lead) { g.shadowColor = 'rgba(0,0,0,0.9)'; g.shadowBlur = 6; }
        g.fillText(pl.name, 0, -rad - 9 * s - 4);
      }
      g.restore();
    });

    // ball
    if (qBall <= 0) return;
    if (qBall < 1) {
      g.save(); g.globalCompositeOperation = 'lighter'; g.strokeStyle = `rgba(255,243,196,${1 - qBall})`; g.lineWidth = 3 * s;
      g.beginPath(); g.arc(X(bx), Y(by), (10 + qBall * 120) * s, 0, Math.PI * 2); g.stroke(); g.restore();
    }
    const br = Math.max(10 * s, 5 * this.dpr) * (qBall < 1 ? 1 + (1 - qBall) * 1.5 : 1);
    g.save(); g.shadowColor = '#fff3c4'; g.shadowBlur = 26 * s; g.fillStyle = COL.ball;
    g.beginPath(); g.arc(X(bx), Y(by), br, 0, Math.PI * 2); g.fill();
    g.shadowBlur = 0; g.strokeStyle = '#1b1b1b'; g.lineWidth = 1.5 * s; g.stroke(); g.restore();

    // sparks
    if (this.sparks.length) {
      g.save(); g.globalCompositeOperation = 'lighter';
      for (const sp of this.sparks) { g.globalAlpha = Math.max(0, sp.life); g.fillStyle = sp.col; g.fillRect(X(sp.x), Y(sp.y), sp.size * s * 2, sp.size * s * 2); }
      g.restore();
    }
  }
}
