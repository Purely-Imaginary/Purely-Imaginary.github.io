// Data layer: everything is a static file under /data, built once from the recovered replays.
// The league is over, so there is no server: `get('players.json')` is a plain fetch.
const SNAP = `${import.meta.env.BASE_URL}data`;
/** First-party visit beacon (the same relay as the Przepiśnik page). */
export const BEACON_URL = 'https://tailscale-vpn.tail3e7f15.ts.net/przepisnik/visit';

const cache = new Map<string, Promise<unknown>>();

async function loadTrack(path: string) {
  const r = await fetch(`${SNAP}/${path}.gz`);
  if (!r.ok) throw new Error(`track ${r.status}`);
  const buf = new Uint8Array(await r.arrayBuffer());
  if (buf[0] !== 0x1f || buf[1] !== 0x8b) return JSON.parse(new TextDecoder().decode(buf)); // host already un-gzipped it
  const s = new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'));
  return JSON.parse(await new Response(s).text());
}

/** GET a file-shaped path. `matches.json?player=X&limit=N` is filtered here. */
export function get<T>(path: string): Promise<T> {
  if (cache.has(path)) return cache.get(path) as Promise<T>;
  const [file, qs] = path.split('?');
  const p = (async () => {
    if (file.startsWith('track/')) return loadTrack(file);
    const r = await fetch(`${SNAP}/${file}`);
    if (!r.ok) throw new Error(r.status === 404 ? 'not found' : `data ${r.status}`);
    const v = await r.json();
    if (file === 'matches.json' && qs) {
      const q = new URLSearchParams(qs), who = q.get('player'), lim = Number(q.get('limit') || 0);
      let rows = v as MatchRow[];
      if (who) rows = rows.filter(m => m.red.some(x => x.name === who) || m.blue.some(x => x.name === who));
      return lim ? rows.slice(0, lim) : rows;
    }
    return v;
  })();
  cache.set(path, p);
  p.catch(() => cache.delete(path));
  return p as Promise<T>;
}

// ---------- types (mirror backend/server.py)
export interface Summary {
  matches: number; replays: number; goals: number; hours: number; from: string; to: string; players: number; regulars: number;
  fastest: { scorer: string; speed: number; time: string; match_id: string };
  leader: { name: string; rating: number; wins: number; losses: number };
  hero: string[]; kFactor: number; built: string; snapshot?: boolean;
}
export interface PlayerRow {
  name: string; rating: number; peak: number; peak_time: string; wins: number; losses: number; goals: number; assists: number;
  team_goals: number; team_conceded: number; touches: number; kicks: number; distance: number; matches: number;
  first_seen: string; last_seen: string; fastest_goal: number | null; winRate: number; spark: number[];
}
export interface Rel { name: string; n: number; won: number; rate: number }
export interface PlayerDetail extends PlayerRow {
  bestStreak: number; history: { t: string; r: number; w: number; m: string }[];
  shots: { x: number; y: number; speed: number; side: string; match_id: string }[];
  bestMate: Rel | null; worstMate: Rel | null; favouriteVictim: Rel | null; nemesis: Rel | null; mates: Rel[]; opponents: Rel[];
}
export interface TeamPlayer { name: string; before: number; after: number; touches?: number; kicks?: number; distance?: number }
export interface Goal {
  scorer: string | null; assist: string | null; side: 'red' | 'blue'; speed: number; time: number; shotTime: number;
  travelTime: number | null; score: [number, number]; shotPlace: { x: number; y: number } | null;
}
export interface MatchRow {
  id: string; seq: number; time: string; length: number; score: [number, number]; red: TeamPlayer[]; blue: TeamPlayer[];
  redAvg: number; blueAvg: number; change: number; winChance: number; track: boolean; goals?: Goal[];
}
export interface Track { fps: number; players: { name: string; team: 'red' | 'blue' }[]; frames: (number | null)[][] }
export interface Ratings { players: string[]; series: Record<string, [string, number][]> }
export interface SeasonArchive { final: { name: string; rating: number; n?: number; matches?: number }[]; history?: Record<string, [string, number][]>; from: { a: string; z: string }; source: string }
export interface Records {
  fastestShots: { scorer: string; speed: number; time: string; match_id: string }[];
  quickestGoals: { scorer: string; game_time: number; time: string; match_id: string }[];
  biggestUpsets: { match_id: string; time: string; red_score: number; blue_score: number; winChance: number }[];
  longest: { match_id: string; time: string; length: number; red_score: number; blue_score: number }[];
  topScorers: { name: string; goals: number; matches: number; per: number }[];
  peaks: { name: string; peak: number; peak_time: string }[];
}

// ---------- the referee-v2 maths, client side (team balancer works offline too)
export const winChance = (a: number, b: number) => 1 / (1 + 10 ** ((b - a) / 400));
export function balance(players: { name: string; rating: number }[]) {
  const n = players.length, half = Math.floor(n / 2);
  let best: { gap: number; red: typeof players; blue: typeof players } | null = null;
  let splits = 0;
  const rec = (start: number, pick: number[]) => {
    if (pick.length === half) {
      if (!pick.includes(0)) return;
      splits++;
      const red = pick.map(i => players[i]), blue = players.filter((_, i) => !pick.includes(i));
      const avg = (t: typeof players) => t.reduce((s, p) => s + p.rating, 0) / t.length;
      const gap = Math.abs(avg(red) - avg(blue));
      if (!best || gap < best.gap) best = { gap, red, blue };
      return;
    }
    for (let i = start; i < n; i++) rec(i + 1, [...pick, i]);
  };
  rec(0, []);
  return { best: best as unknown as { gap: number; red: typeof players; blue: typeof players } | null, splits };
}

export const fmtDate = (s: string) => new Date(s.replace(' ', 'T')).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
export const fmtClock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
