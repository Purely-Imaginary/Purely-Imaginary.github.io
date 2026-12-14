import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { fmtClock, get, winChance } from './api';
import type { MatchRow, Records } from './api';
import { CountUp } from './charts';
import { click, reached, watchSections } from './beacon';

/* The engineering story behind the league: six repositories, four databases, one rating.
   Every claim on this page points at a file in a public repo. */

const GH = 'https://github.com/Purely-Imaginary';
const src = (repo: string, path: string) => `${GH}/${repo}/blob/HEAD/${path}`;

/* ------------------------------------------------------------------ 2021 system diagram */
type NodeId = 'room' | 'spa' | 'nginx' | 'ctrl' | 'conv' | 'parser' | 'calc' | 'db' | 'api' | 'discord' | 'cli';
type Kind = 'up' | 'note' | 'read' | 'batch';
interface SysNode { t: string; s: string; body: string; how: string[]; file?: [string, string] }

const NODES: Record<NodeId, SysNode> = {
  room: { t: 'Haxball room', s: '.hbr2 per match', body: 'The office played in a private Haxball room. The game records every match as a binary .hbr2 replay: a deflate stream of player inputs, not positions.',
    how: ['No video, no screenshots: the replay is the only source of truth', 'Three replay format versions in the wild, all decoded'] },
  spa: { t: 'React SPA', s: 'GitHub Pages', body: 'The 2020–21 frontend: React 16, react-router, Highcharts, and a drop zone. A player dragged the replay in after the match, and the result was on the table seconds later.',
    how: ['react-dropzone multipart upload to the API', 'Static hosting on GitHub Pages, API on a separate host (CORS)', 'Deep link /showMatch/:id, used by the Discord embed'] },
  nginx: { t: 'nginx', s: 'TLS · docker-compose', body: 'One docker-compose stack: nginx in front, php-fpm behind it, MariaDB beside it. HTTPS redirect added for season two.',
    how: ['nginx → php-fpm over FastCGI', 'Source mounted as a volume for live reload in development', 'Entry script patches host.docker.internal on Linux'], file: ['referee-v2', 'docker/docker-compose.yml'] },
  ctrl: { t: 'RawMatchController', s: 'POST /raw/match', body: 'Receives the upload, stores the replay under a sanitised name, runs the converter, then hands the tick data to the two services. A duplicate is refused.',
    how: ['Symfony attribute routes, autowired services as action arguments', 'Filename sanitised before it touches the disk', 'Also serves the original .hbr2 back for "show replay"'], file: ['referee-v2', 'src/Controller/RawMatchController.php'] },
  conv: { t: 'replay.js', s: 'Node subprocess', body: 'PHP cannot run the Haxball physics, so the controller shells out to Node. The game\'s own replay engine is driven headless and dumps every tick: state, score, discs, inputs.',
    how: ['Polyglot by necessity: Node for the engine, PHP for the domain', 'Based on the community haxball-chameleon decoder', 'Intermediate file deleted after the parse'], file: ['referee-v2', 'parser/haxball/replay.js'] },
  parser: { t: 'MatchParserService', s: 'touch · goal · assist', body: 'One pass over ~20 000 ticks. A touch is the ball within 30 px of a player while its heading changes. A goal is the state flipping GAME → GOAL. The last touch by the scoring side is the scorer; the touch before it, by a team-mate, is the assist.',
    how: ['PHP 8.1 backed enums for match state and goal side', 'Team = present for more than 60% of the game ticks', 'Shot speed, assist length, travel time per goal', 'Replaced a Python step in PR #1, "php8.1 and python removal"'], file: ['referee-v2', 'src/Service/MatchParserService.php'] },
  calc: { t: 'MatchCalculatorService', s: 'ELO · K = 250', body: 'ELO on team averages, with a goal-difference performance term, normalised to a 3-minute match and split across the team. The final positions of every disc are the match\'s natural key.',
    how: ['Idempotent ingest: the same end positions twice → 409 Conflict', 'Team and player snapshots per match, so history is never recomputed', 'Rating maths in one service, used by upload, JSON and the console'], file: ['referee-v2', 'src/Service/MatchCalculatorService.php'] },
  db: { t: 'MariaDB', s: 'Doctrine ORM', body: 'Players, matches, team and player snapshots, goals. Schema changes ship as Doctrine migrations.',
    how: ['Doctrine repositories with QueryBuilder queries for the tables', 'Migrations versioned in git', 'MariaDB 10.5 in its own container'], file: ['referee-v2', 'migrations/Version20210519200840.php'] },
  api: { t: 'JSON API', s: 'CORS · OpenAPI', body: 'Read endpoints for the SPA: players table, last matches, a match, a player\'s rating history, and the team balancer.',
    how: ['nelmio/cors-bundle for the GitHub Pages origin', 'nelmio/api-doc-bundle generates the OpenAPI page', '/hc health check for the container', '/findTeams tries every split; /findTeamsByBaskets pairs by rating and flips a coin'], file: ['referee-v2', 'src/Controller/PlayerController.php'] },
  discord: { t: 'Discord webhook', s: 'Guzzle POST', body: 'Every rated match posted itself to the team channel: the winner, the score, each player\'s rating before → after, and a "Blitzkrieg Order" for a goal inside 5 seconds of the whistle.',
    how: ['Guzzle HTTP client, webhook URL from the environment', 'Three embeds: result, red team, blue team', 'Link back into the SPA closes the loop'], file: ['referee-v2', 'src/Controller/RawMatchController.php'] },
  cli: { t: 'referee:regenerate', s: 'Symfony console', body: 'Rebuilds the whole league from the replay folder: incremental (skip what was parsed), or a full re-parse after a rule change.',
    how: ['Symfony Console command with optional arguments', 'Same services as the HTTP path, so web and batch cannot drift', 'Progress and per-match timing on verbose'], file: ['referee-v2', 'src/Command/RegenerateCommand.php'] },
};

const W = 196, H = 62;
const WIDE: Record<NodeId, [number, number]> = {
  room: [20, 40], spa: [20, 300], nginx: [270, 380], ctrl: [520, 170], conv: [770, 40], parser: [1000, 170],
  calc: [1000, 430], db: [770, 560], api: [520, 430], discord: [770, 300], cli: [1000, 560],
};
const TALL: Record<NodeId, [number, number]> = {
  room: [12, 20], spa: [12, 170], nginx: [222, 170], ctrl: [222, 320], conv: [12, 320], parser: [12, 470],
  calc: [222, 470], discord: [222, 620], db: [12, 620], api: [12, 770], cli: [222, 770],
};
const P = 12; // seconds per loop
// from, to, kind, start, end (seconds within the loop), label, perpendicular offset
const EDGES: [NodeId, NodeId, Kind, number, number, string, number][] = [
  ['room', 'spa', 'up', 0.05, 0.8, '.hbr2 file', 0],
  ['spa', 'nginx', 'up', 0.9, 1.6, 'POST /raw/match', -9],
  ['nginx', 'ctrl', 'up', 1.7, 2.3, 'FastCGI', 0],
  ['ctrl', 'conv', 'up', 2.4, 3.2, 'exec()', 0],
  ['conv', 'parser', 'up', 3.3, 4.1, 'tick JSON', 0],
  ['parser', 'calc', 'up', 4.2, 5.0, 'goals · teams', 0],
  ['calc', 'db', 'up', 5.1, 5.9, 'persist', 0],
  ['calc', 'discord', 'note', 5.1, 6.0, 'embed', 0],
  ['discord', 'spa', 'note', 6.2, 7.6, '/showMatch/:id', 0],
  ['db', 'api', 'read', 8.0, 8.7, 'repositories', 0],
  ['api', 'nginx', 'read', 8.8, 9.5, 'JSON', 0],
  ['nginx', 'spa', 'read', 9.6, 10.4, 'CORS', 9],
  ['cli', 'calc', 'batch', 10.4, 11.4, 'rebuild', 0],
];

function anchor(a: [number, number], b: [number, number]) {
  const ca = [a[0] + W / 2, a[1] + H / 2], cb = [b[0] + W / 2, b[1] + H / 2];
  const dx = cb[0] - ca[0], dy = cb[1] - ca[1];
  if (Math.abs(dx) * H > Math.abs(dy) * W) {
    const sx = Math.sign(dx);
    return { p: [ca[0] + sx * W / 2, ca[1]], q: [cb[0] - sx * W / 2, cb[1]], h: true };
  }
  const sy = Math.sign(dy);
  return { p: [ca[0], ca[1] + sy * H / 2], q: [cb[0], cb[1] - sy * H / 2], h: false };
}
function edgePath(a: [number, number], b: [number, number], off: number) {
  const { p, q, h } = anchor(a, b);
  const o = h ? [0, off] : [off, 0];
  const P0 = [p[0] + o[0], p[1] + o[1]], P3 = [q[0] + o[0], q[1] + o[1]];
  const k = h ? Math.abs(P3[0] - P0[0]) * 0.45 : Math.abs(P3[1] - P0[1]) * 0.45;
  const P1 = h ? [P0[0] + Math.sign(P3[0] - P0[0]) * k, P0[1]] : [P0[0], P0[1] + Math.sign(P3[1] - P0[1]) * k];
  const P2 = h ? [P3[0] - Math.sign(P3[0] - P0[0]) * k, P3[1]] : [P3[0], P3[1] - Math.sign(P3[1] - P0[1]) * k];
  const mid = [0, 1].map(i => 0.125 * P0[i] + 0.375 * P1[i] + 0.375 * P2[i] + 0.125 * P3[i]);
  return { d: `M${P0[0]},${P0[1]} C${P1[0]},${P1[1]} ${P2[0]},${P2[1]} ${P3[0]},${P3[1]}`, mid };
}
const f = (x: number) => Math.min(0.999, Math.max(0.001, x / P)).toFixed(4);

interface Demo { m: MatchRow; quick: { scorer: string; game_time: number } }

function logLines(d: Demo | null): [number, string, string][] {
  if (!d) return [];
  const { m } = d;
  const goals = m.goals || [];
  const touches = [...m.red, ...m.blue].reduce((s, p) => s + (p.touches || 0), 0);
  const ticks = Math.round(m.length * 60);
  const n = m.red.length + m.blue.length;
  const ch = m.change;
  return [
    [0.9, 'nginx', `POST /raw/match  ${m.id}.hbr2  multipart/form-data`],
    [2.4, 'php', `exec  node parser/haxball/replay.js convert …/${m.id}.hbr2 …bin.json`],
    [3.3, 'node', `${ticks.toLocaleString('en')} ticks  ·  ${m.red.length + m.blue.length} discs + ball`],
    [4.2, 'parse', `${touches.toLocaleString('en')} touches  ·  ${goals.length} goals  ·  ${goals.filter(g => g.assist).length} assists`],
    [5.0, 'elo', `win chance ${(m.winChance).toFixed(1)}%  ·  ${ch >= 0 ? 'red' : 'blue'} +${Math.abs(ch).toFixed(2)} per player`],
    [5.9, 'sql', `INSERT calculated_match · 2 team_snapshot · ${n} player_snapshot · ${goals.length} goal`],
    [6.0, 'http', 'POST discord.com/api/webhooks/…  → 204 No Content'],
    [9.5, 'api', 'GET /playersTable  → 200  application/json'],
  ];
}

const md = (s: string) => s.split(/(\*\*[^*]+\*\*|`[^`]+`)/).map((x, i) =>
  x.startsWith('**') ? <b key={i}>{x.slice(2, -2)}</b> : x.startsWith('`') ? <code key={i}>{x.slice(1, -1)}</code> : <span key={i}>{x}</span>);

function Embed({ d }: { d: Demo }) {
  const { m, quick } = d;
  const red = m.score[0] > m.score[1];
  const team = (side: 'red' | 'blue') => {
    const t = m[side], avg = side === 'red' ? m.redAvg : m.blueAvg, ch = side === 'red' ? m.change : -m.change;
    return [`**${side.toUpperCase()} TEAM:**`, `Average rating: **${Math.round(avg)}**`, `Rating change: **${ch >= 0 ? '+' : ''}${ch.toFixed(2)}**`,
      ...t.map(p => `\`${p.name}\`: ${Math.round(p.before)} -> ${Math.round(p.after)}`)];
  };
  return (
    <div className="embed">
      <div className="em-head"><span className="em-av">R</span><b>Referee</b><span className="em-bot">BOT</span><span className="em-t">webhook · #haxball</span></div>
      <p className="em-content">New match has been uploaded!</p>
      <div className="em-card"><a href={`match/${m.id}`} onClick={e => { e.preventDefault(); click('about', 'embed'); window.location.assign(`${import.meta.env.BASE_URL}match/${m.id}`); }}>Match results!</a>
        <p>{md(`**${red ? 'Red' : 'Blue'} wins!**`)}</p><p>{md(`**${m.score[0]} : ${m.score[1]}**`)}</p>
        <p>Match length: {fmtClock(m.length)}</p>
        <p>{md(`Blitzkrieg Order goes to **${quick.scorer}** for fastest goal: **${quick.game_time.toFixed(3)}** seconds from whistle!`)}</p></div>
      <div className="em-card r">{team('red').map((l, i) => <p key={i}>{md(l)}</p>)}</div>
      <div className="em-card b">{team('blue').map((l, i) => <p key={i}>{md(l)}</p>)}</div>
    </div>
  );
}

function SystemFlow() {
  const wrap = useRef<HTMLDivElement>(null);
  const svg = useRef<SVGSVGElement>(null);
  const [tall, setTall] = useState(false);
  const [sel, setSel] = useState<NodeId>('parser');
  const [t, setT] = useState(0);
  const [demo, setDemo] = useState<Demo | null>(null);

  useEffect(() => {
    get<Records>('records.json').then(r => {
      const q = r.quickestGoals[0];
      return get<MatchRow>(`match/${q.match_id}.json`).then(m => setDemo({ m, quick: q }));
    }).catch(() => {});
  }, []);
  useEffect(() => {
    const el = wrap.current; if (!el) return;
    const ro = new ResizeObserver(() => setTall(el.clientWidth < 760));
    ro.observe(el); return () => ro.disconnect();
  }, []);
  // SMIL keeps the packets moving; this only reads its clock for the log, and pauses both off screen
  useEffect(() => {
    const el = wrap.current, s = svg.current; if (!el || !s) return;
    let on = false, iv = 0;
    const io = new IntersectionObserver(([e]) => {
      on = e.isIntersecting;
      if (on) { s.unpauseAnimations(); iv = window.setInterval(() => setT(s.getCurrentTime() % P), 200); }
      else { s.pauseAnimations(); clearInterval(iv); }
    }, { threshold: 0.05 });
    io.observe(el);
    const vis = () => { if (document.hidden) s.pauseAnimations(); else if (on) s.unpauseAnimations(); };
    document.addEventListener('visibilitychange', vis);
    return () => { io.disconnect(); clearInterval(iv); document.removeEventListener('visibilitychange', vis); };
  }, [tall]);

  const L = tall ? TALL : WIDE;
  const vb = tall ? '0 0 430 850' : '0 0 1216 642';
  const lines = logLines(demo);
  const n = NODES[sel];
  const arrive = useMemo(() => {
    const m: Partial<Record<NodeId, number[]>> = {};
    EDGES.forEach(([, to, , , e]) => { (m[to] ||= []).push(e); });
    EDGES.forEach(([from, , , s]) => { (m[from] ||= []).push(s - 0.05); });
    return m;
  }, []);

  return (
    <div className="sys" ref={wrap}>
      <div className="sys-stage">
        <svg ref={svg} viewBox={vb} className={tall ? 'tall' : ''} key={tall ? 't' : 'w'} role="img" aria-label="Referee 2021 system diagram">
          <defs>
            <filter id="pk" x="-2" y="-2" width="5" height="5"><feGaussianBlur stdDeviation="3.5" /></filter>
          </defs>
          {!tall && <g className="zone"><rect x="500" y="150" width="712" height="370" rx="18" /><text x="858" y="174" textAnchor="middle">php-fpm · Symfony 5.4 · PHP 8.1</text></g>}
          {EDGES.map(([a, b, k, , , label, off], i) => {
            const { d, mid } = edgePath(L[a], L[b], tall ? off * 0.7 : off);
            return <g key={i} className={`edge ${k}`}><path d={d} className="base" /><path d={d} className="flow" />
              {!tall && Math.hypot(L[b][0] - L[a][0], L[b][1] - L[a][1]) > 300 && <text x={mid[0]} y={mid[1] - 7} textAnchor="middle">{label}</text>}</g>;
          })}
          {(Object.keys(L) as NodeId[]).map(id => {
            const [x, y] = L[id];
            const ts = (arrive[id] || []).sort((p, q) => p - q);
            const kt = ['0'], vals = ['0'];
            ts.forEach(s => { kt.push(f(s), f(s + 0.12), f(s + 0.9)); vals.push('0', '1', '0'); });
            kt.push('1'); vals.push('0');
            return (
              <g key={id} className={`node ${sel === id ? 'on' : ''}`} transform={`translate(${x},${y})`} onClick={() => { setSel(id); click('about-node', id); }} tabIndex={0}
                onKeyDown={e => { if (e.key === 'Enter') setSel(id); }}>
                <rect className="glow" width={W} height={H} rx="12"><animate attributeName="opacity" dur={`${P}s`} repeatCount="indefinite" keyTimes={kt.join(';')} values={vals.join(';')} /></rect>
                <rect className="box" width={W} height={H} rx="12" />
                <text x="14" y="27" className="nt">{NODES[id].t}</text>
                <text x="14" y="46" className="ns">{NODES[id].s}</text>
              </g>
            );
          })}
          {EDGES.map(([a, b, k, s, e, , off], i) => {
            const { d } = edgePath(L[a], L[b], tall ? off * 0.7 : off);
            const kt = `0;${f(s)};${f(e)};1`;
            const okt = `0;${f(s - 0.02)};${f(s)};${f(e)};${f(e + 0.02)};1`;
            return (
              <g key={i} className={`pkt ${k}`} opacity="0">
                <circle r="9" filter="url(#pk)" className="halo" /><circle r="4" />
                <animateMotion dur={`${P}s`} repeatCount="indefinite" path={d} keyPoints="0;0;1;1" keyTimes={kt} calcMode="linear" />
                <animate attributeName="opacity" dur={`${P}s`} repeatCount="indefinite" keyTimes={okt} values="0;0;1;1;0;0" />
              </g>
            );
          })}
        </svg>
        <div className="legend"><span className="up">upload</span><span className="note">notify</span><span className="read">read</span><span className="batch">batch</span><em>tap a box</em></div>
      </div>
      <aside className="sys-side">
        <div className="detail" key={sel}>
          <code>{sel === 'cli' ? 'bin/console' : 'node'}</code>
          <h3>{n.t}</h3>
          <p>{n.body}</p>
          <ul>{n.how.map(h => <li key={h}>{h}</li>)}</ul>
          {n.file && <a className="src" href={src(n.file[0], n.file[1])} target="_blank" rel="noreferrer" onClick={() => click('repo', n.file![1])}>{n.file[0]}/{n.file[1]} ↗</a>}
        </div>
        <div className="term" aria-live="off">
          <div className="term-bar"><i /><i /><i /><span>referee_fpm · logs</span></div>
          {lines.map(([at, tag, txt]) => <p key={tag} className={t >= at ? 'on' : ''}><span className={`tag ${tag}`}>{tag}</span>{txt}</p>)}
          {!demo && <p className="on">loading a real match…</p>}
        </div>
      </aside>
      {demo && <div className={`embed-slot ${t >= 6.0 || t < 0.4 ? 'on' : ''}`}><Embed d={demo} /></div>}
    </div>
  );
}

/* ------------------------------------------------------------------ the generations */
interface Era { y: string; repo: string; name: string; lang: string; commits: number; chain: string[]; why: string; tech: [string, string, string?][] }
const ERAS: Era[] = [
  { y: '2018', repo: 'referee', name: 'referee', lang: 'Python · Flask · MongoDB', commits: 32,
    chain: ['Google Sheet', 'CSV export', 'Flask', 'replay every match', 'MongoDB', 'Jinja'],
    why: 'Results typed into a shared sheet by hand. The app pulled the sheet as CSV and rebuilt the league on every page view.',
    tech: [
      ['Rebuild from the log', 'Every request drops the matches collection and replays the sheet, in order, through the rating. Cheap, and the table can never drift from its source.', 'app/controllers/MatchesProcessor.py'],
      ['Canonical team keys', 'Each pair is sorted before use, so "A + B" and "B + A" are one team in the pairings table.', 'app/controllers/TableProcessor.py'],
      ['Server-side rendering', 'Flask routes with Jinja templates for the ranking, the league table and a player page.', 'app/main.py'],
    ] },
  { y: '2019', repo: 'referee-node', name: 'referee-node + referee-angular', lang: 'TypeScript · Express · Mongoose · Angular 8', commits: 28 + 38,
    chain: ['Sheet CSV', 'papaparse', 'Express API', 'Mongoose', 'REST', 'Angular SPA'],
    why: 'The first API/SPA split. A typed Express backend, an Angular frontend, and real authentication.',
    tech: [
      ['Auth', 'Passport with local and Facebook OAuth strategies, bcrypt hashes, JWT for the API.', 'src/app.ts'],
      ['Tested and linted', 'Jest + supertest against the HTTP layer, ESLint (airbnb), Travis CI on every push.', 'test/api.test.ts'],
      ['Import endpoint', 'One route pulls the sheet as CSV and parses it with papaparse into MongoDB.', 'src/controllers/tools.ts'],
      ['Angular 8', 'Routing module, custom pipes (fromNow, abs, replace) with their own specs, CanvasJS charts.', 'https://github.com/Purely-Imaginary/referee-angular/tree/HEAD/src/app'],
    ] },
  { y: '2020', repo: 'referee-go', name: 'referee-go', lang: 'Go · GORM · MySQL · Node + Python workers', commits: 55,
    chain: ['replay URL', 'GET /p?u=', 'download', 'node: re-simulate', 'python: extract', 'GORM', 'MySQL', 'JSON API'],
    why: 'Stop trusting humans with the score. The server fetched the replay itself and computed everything from the physics.',
    tech: [
      ['Polyglot pipeline', 'Go orchestrates, Node runs the game engine, Python extracts the match. Each stage timed and logged.', 'internal/app/FileParser.go'],
      ['Bounded concurrency', 'A full re-parse fans out goroutines in batches of five behind a sync.WaitGroup.', 'internal/app/app.go'],
      ['Replay by URL', 'The file name comes from the Content-Disposition header, so the archive keeps the game\'s own naming.', 'internal/app/FileDownloader.go'],
      ['Team balancer', 'Heap\'s algorithm over every permutation; smallest rating gap wins, and the expected points per goal come back with it.', 'internal/app/Permutations.go'],
      ['Schema in code', 'GORM AutoMigrate for seven tables; snapshots thinned to one per player per day for the charts.', 'internal/app/DatabaseController.go'],
    ] },
  { y: '2021', repo: 'referee-v2', name: 'referee-v2', lang: 'PHP 8.1 · Symfony 5.4 · Doctrine · MariaDB · Docker', commits: 57,
    chain: ['.hbr2 upload', 'nginx', 'Symfony', 'node: re-simulate', 'parse', 'rate', 'Doctrine', 'Discord'],
    why: 'The production one: three seasons, a Discord bot, assists and shot speed. The diagram above is this system.',
    tech: [
      ['Idempotent ingest', 'The final position of every disc is the natural key. Upload the same replay twice and you get 409, not a double rating.', 'src/Service/MatchCalculatorService.php'],
      ['Modern PHP', 'Attribute routing, autowired services, env-bound parameters, backed enums for match state.', 'config/services.yaml'],
      ['Ops', 'docker-compose with nginx, php-fpm and MariaDB; /hc health check; Doctrine migrations; SonarCloud and CodeFactor ratings.', 'docker/docker-compose.yml'],
      ['One less language', 'PR #1 ported the Python extraction to PHP and upgraded to PHP 8.1 in one go.', 'src/Service/MatchParserService.php'],
      ['Integrations', 'Guzzle → Discord webhook; nelmio CORS and OpenAPI docs; replay download for the "show replay" button.', 'src/Controller/RawMatchController.php'],
    ] },
  { y: '2026', repo: 'Purely-Imaginary.github.io', name: 'this revival', lang: 'Node · Python · SQLite · React 19 · Vite', commits: 4,
    chain: ['git history', 'ingest.js', 'build.py', 'SQLite', 'export.py', 'static JSON', 'GitHub Pages'],
    why: 'The servers are long gone. The replays were dug out of old git history, re-parsed, re-rated with the same maths, and baked into files.',
    tech: [
      ['Data archaeology', '724 replays recovered from the referee-v2 history and the referee-go repo; 705 decode, 698 rate.', 'README.md'],
      ['Streaming ingest', 'The v2 parser logic in one streaming pass: the 20 MB tick dump the PHP version needed never touches disk.', 'backend/ingest.js'],
      ['Parity port', 'MatchCalculatorService ported line for line to Python, so the ratings match what the office saw.', 'backend/build.py'],
      ['No server', 'Every API response exported as a file; 698 position tracks gzipped, sniffed by magic bytes and inflated with DecompressionStream.', 'backend/export.py'],
      ['Measured, not guessed', 'Frame times profiled over the Chrome DevTools Protocol: the player page went from 3 to 171 frames in its first 9 s.', 'web/src/charts.tsx'],
    ] },
];

function Eras() {
  const [i, setI] = useState(3);
  const e = ERAS[i];
  const link = (p: string) => p.startsWith('http') ? p : src(e.repo, p);
  return (
    <div className="gens">
      <div className="gen-tabs" role="tablist">
        {ERAS.map((x, k) => <button key={x.y} role="tab" aria-selected={k === i} className={k === i ? 'on' : ''} onClick={() => { setI(k); click('about-era', x.y); }}><b>{x.y}</b><span>{x.name}</span></button>)}
      </div>
      <div className="gen" key={e.y}>
        <div className="gen-head">
          <div><h3><a href={`${GH}/${e.repo}`} target="_blank" rel="noreferrer">{e.name} ↗</a></h3><p className="stack">{e.lang}</p></div>
          <p className="gen-why">{e.why}</p>
        </div>
        <ol className="chain">{e.chain.map((c, k) => <li key={c} style={{ ['--i' as string]: k }}><span>{c}</span></li>)}</ol>
        <div className="tech">
          {e.tech.map(([h, b, p], k) => (
            <div key={h} style={{ ['--i' as string]: k }}><h4>{h}</h4><p>{b}</p>{p && <a href={link(p)} target="_blank" rel="noreferrer">{p.startsWith('http') ? 'src/app' : p} ↗</a>}</div>
          ))}
        </div>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ the rating, live */
function EloLab() {
  const [ra, setRa] = useState(1450), [ba, setBa] = useState(1300);
  const [rs, setRs] = useState(5), [bs, setBs] = useState(6);
  const [len, setLen] = useState(240), [n, setN] = useState(3);
  const wc = winChance(ra, ba);
  const diff = rs - bs;
  const perf = rs + bs === 0 ? wc : diff > 0 ? ((1 - wc) / 10) * diff + wc : (wc / 10) * diff + wc;
  const raw = (perf - wc) * 250;
  const timed = raw * (180 / Math.max(len, 90));
  const per = rs + bs === 0 ? 0 : timed / n;
  const sl = (label: string, v: number, set: (x: number) => void, min: number, max: number, step = 1, fmt = (x: number) => String(x)) => (
    <label className="sl"><span>{label}</span><input type="range" min={min} max={max} step={step} value={v} onChange={e => set(+e.target.value)} /><b>{fmt(v)}</b></label>
  );
  return (
    <div className="elo">
      <div className="elo-in">
        {sl('Red average', ra, setRa, 800, 1900, 10)}
        {sl('Blue average', ba, setBa, 800, 1900, 10)}
        {sl('Red goals', rs, setRs, 0, 10)}
        {sl('Blue goals', bs, setBs, 0, 10)}
        {sl('Match length', len, setLen, 60, 900, 10, fmtClock)}
        {sl('Players per side', n, setN, 1, 4)}
      </div>
      <div className="elo-out">
        <div className="eq">
          <p><span>expected</span><em>E = 1 / (1 + 10<sup>({ba} − {ra}) / 400</sup>) = <b>{wc.toFixed(3)}</b></em></p>
          <p><span>performance</span><em>S = {diff > 0 ? `(1 − E)/10 · ${diff} + E` : `E/10 · ${diff} + E`} = <b>{perf.toFixed(3)}</b></em></p>
          <p><span>K = 250</span><em>Δ = (S − E) · 250 = <b>{raw.toFixed(2)}</b></em></p>
          <p><span>time</span><em>Δ · 180 / max({len}, 90) = <b>{timed.toFixed(2)}</b></em></p>
          <p><span>split</span><em>Δ / {n} = <b className={per >= 0 ? 'r' : 'b'}>{per >= 0 ? '+' : ''}{per.toFixed(2)}</b> per red player</em></p>
        </div>
        <div className="elo-bar"><i className="r" style={{ width: `${wc * 100}%` }} /><i className="b" /></div>
        <p className="elo-note">{rs + bs === 0 ? 'A 0:0 is not rated.' : per >= 0 ? `Red ${diff > 0 ? 'won' : 'lost, but by less than expected, and'} gains ${per.toFixed(1)} each; blue loses the same.` : `Blue gains ${(-per).toFixed(1)} each; red loses the same.`} A short game counts for more than a long one: the change is normalised to three minutes.</p>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ page */
const PRACTICE: [string, string, string][] = [
  ['Idempotency by natural key', 'A replay\'s end-state positions identify the match; re-uploads are rejected with 409.', 'v2'],
  ['Event-log rebuilds', 'Ratings are a fold over matches in time order, so any rule change is one rebuild away.', 'all five'],
  ['Polyglot workers', 'Go and PHP shell out to Node (game engine) and Python (extraction), each stage timed.', 'go · v2'],
  ['Bounded concurrency', 'Goroutines in batches of five behind a WaitGroup for the full re-parse.', 'go'],
  ['Webhooks out, CORS in', 'Discord embeds pushed after each match; a separate SPA origin allowed by policy.', 'v2'],
  ['Containers and migrations', 'docker-compose (nginx, php-fpm, MariaDB) and versioned Doctrine migrations.', 'v2'],
  ['Tests and CI', 'Jest + supertest on the API, Travis CI, ESLint; SonarCloud and CodeFactor on v2.', 'node · v2'],
  ['Static by design', 'The final form needs no server at all: a build step bakes the API into files.', '2026'],
];

export function About() {
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => { reached('about'); if (root.current) return watchSections(root.current); }, []);
  return (
    <div className="about" ref={root}>
      <header className="ab-hero" data-sec="about-hero">
        <p className="kicker">Engineering · 2018–2026</p>
        <h1>Six backends.<br /><em>One league.</em></h1>
        <p className="lede">An office Haxball league needed a referee. I rebuilt it in a new stack every time I wanted to learn one: from a spreadsheet to a replay-parsing, ELO-rating, Discord-posting system — and finally to a server-less archive.</p>
        <div className="ab-stats">
          <div><CountUp to={6} /><label>repositories</label></div>
          <div><CountUp to={5} delay={100} /><label>languages</label></div>
          <div><CountUp to={214} delay={200} /><label>commits</label></div>
          <div><CountUp to={4} delay={300} /><label>databases</label></div>
          <div><CountUp to={724} delay={400} /><label>replays recovered</label></div>
        </div>
      </header>

      <section className="block" data-sec="about-system">
        <header><h2>The 2021 system, running</h2><p>What happened when someone dropped a replay on the site. Packets show the real request path; the log on the right is generated from a real match in the archive. Tap any box for what it does and the file it lives in.</p></header>
        <SystemFlow />
      </section>

      <section className="block" data-sec="about-eras">
        <header><h2>Five generations, side by side</h2><p>Same domain, different architecture each time. Pick a year.</p></header>
        <Eras />
      </section>

      <section className="block" data-sec="about-elo">
        <header><h2>The rating, live</h2><p>MatchCalculatorService::calculateRatingChange, running in your browser. Move the sliders. The team balancer that uses the same numbers is on <Link to="/balance">Balance</Link>.</p></header>
        <EloLab />
      </section>

      <section className="block" data-sec="about-practice">
        <header><h2>Patterns that carried over</h2><p>The parts I kept rebuilding, because they worked.</p></header>
        <div className="practice">{PRACTICE.map(([h, b, w], k) => <div key={h} style={{ ['--i' as string]: k }}><span>{w}</span><h4>{h}</h4><p>{b}</p></div>)}</div>
      </section>
    </div>
  );
}
