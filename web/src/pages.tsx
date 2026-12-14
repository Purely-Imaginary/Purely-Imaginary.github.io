import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { balance as balanceTeams, fmtClock, fmtDate, get, winChance } from './api';
import type { Goal, MatchRow, PlayerDetail, PlayerRow, Ratings, Records, SeasonArchive, Summary, Track } from './api';
import { CountUp, PALETTE, RatingRiver, ShotMap, Spark } from './charts';
import { Pitch } from './pitch';
import { click, reached, watchSections } from './beacon';

function useData<T>(path: string | null) {
  const [d, setD] = useState<T | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    if (!path) return;
    let alive = true; setD(null); setErr(null);
    get<T>(path).then(v => alive && setD(v), e => alive && setErr(String(e.message || e)));
    return () => { alive = false; };
  }, [path]);
  return { d, err };
}
const Loading = ({ label = 'Loading' }: { label?: string }) => <div className="loading"><span className="ball-spin" />{label}</div>;
const Pname = ({ n }: { n: string }) => <Link className="pname" to={`/player/${encodeURIComponent(n)}`}>{n}</Link>;
const signed = (v: number, d = 1) => `${v > 0 ? '+' : ''}${v.toFixed(d)}`;

/* =============================================================== scoreboard bug over the pitch */
function ScoreBug({ m, score, clock, pop }: { m: MatchRow; score: [number, number]; clock: number; pop: 'red' | 'blue' | null }) {
  return (
    <div className="bug">
      <div className="bug-team red">{m.red.map(p => p.name).join(' · ')}</div>
      <div className={`bug-score ${pop ? 'pop-' + pop : ''}`} key={score.join(':')}>
        <span className="r">{score[0]}</span><i>:</i><span className="b">{score[1]}</span>
      </div>
      <div className="bug-team blue">{m.blue.map(p => p.name).join(' · ')}</div>
      <div className="bug-clock">{fmtClock(Math.max(0, clock))}</div>
    </div>
  );
}

/* =============================================================== hero: a real match, highlight reel */
function Hero({ s }: { s: Summary }) {
  const cv = useRef<HTMLCanvasElement>(null);
  const pitch = useRef<Pitch | null>(null);
  const [mi, setMi] = useState(0);
  const [m, setM] = useState<MatchRow | null>(null);
  const [score, setScore] = useState<[number, number]>([0, 0]);
  const [clock, setClock] = useState(0);
  const [pop, setPop] = useState<'red' | 'blue' | null>(null);
  const [ready, setReady] = useState(false);
  const [bugTop, setBugTop] = useState(18);
  const last = useRef('');

  useEffect(() => {
    pitch.current = new Pitch(cv.current!, {
      mode: 'highlights', speed: 1.35, labels: 'carrier', intro: true, shift: 0.3,
      onLayout: top => setBugTop(Math.max(8, top - 66)),
      onGoal: side => { setPop(side); setTimeout(() => setPop(null), 900); },
      onTime: (t, sc) => {
        if (t < 0) { setMi(i => i + 1); return; }
        const k = sc.join(':') + '|' + Math.floor(t);
        if (k !== last.current) { last.current = k; setScore(sc); setClock(t); }
      },
    });
    return () => pitch.current?.destroy();
  }, []);

  useEffect(() => {
    if (!s.hero.length) return;
    const id = s.hero[mi % s.hero.length];
    let alive = true;
    Promise.all([get<MatchRow>(`match/${id}.json`), get<Track>(`track/${id}.json`)]).then(([mm, tr]) => {
      if (!alive) return;
      setM(mm); pitch.current?.load(tr); setReady(true);
    }).catch(() => { if (alive && s.hero.length > 1) setMi(i => i + 1); });
    return () => { alive = false; };
  }, [mi, s.hero]);

  return (
    <section className="hero" data-sec="hero">
      <canvas ref={cv} className={`hero-pitch ${ready ? 'on' : ''}`} />
      <div className="hero-veil" />
      {m && <div className="bug-slot" style={{ ['--bugtop' as string]: `${bugTop}px` }}><ScoreBug m={m} score={score} clock={clock} pop={pop} /></div>}
      <div className="hero-copy">
        <p className="kicker">An office Haxball league · {s.from.slice(0, 4)}–2022 · revived {s.built.slice(0, 4)}</p>
        <h1><span>Referee</span></h1>
        <p className="lede">
          ELO ratings rebuilt from <b>{s.replays}</b> binary Haxball replays recovered out of git history.
          A replay decoder, goal and assist detection, a rating engine, and every match archived — replaying here, frame by frame.
        </p>
        <div className="ctas">
          <Link className="btn primary" to="/players" onClick={() => click('cta', 'rankings')}>Explore the rankings</Link>
          {m && <Link className="btn" to={`/match/${m.id}`} onClick={() => click('cta', 'match')}>Watch this match</Link>}
          <Link className="btn ghost" to="/balance" onClick={() => click('cta', 'balance')}>Balance a game</Link>
        </div>
      </div>
      {m && <div className="hero-cap">Now replaying · {fmtDate(m.time)} · highlights at 1.35×</div>}
    </section>
  );
}

/* =============================================================== home */
const ERAS = [
  { y: '2018', name: 'referee', stack: 'Python · Flask · MongoDB', note: 'Results typed into a Google Sheet; Flask renders the table.', repo: 'referee' },
  { y: '2019', name: 'referee-node + referee-angular', stack: 'TypeScript · Express · Angular 8', note: 'A proper API and SPA split. Reached the login page.', repo: 'referee-node' },
  { y: '2020', name: 'referee-go', stack: 'Go · GORM · MySQL · React', note: 'Stopped trusting humans: parse the .hbr2 replays, compute ELO from them.', repo: 'referee-go' },
  { y: '2021', name: 'referee-v2', stack: 'PHP 8.1 · Symfony 5 · Doctrine · MariaDB · Docker', note: 'Assists, shot speed, seasons, a Discord bot, the team balancer.', repo: 'referee-v2' },
  { y: '2026', name: 'this revival', stack: 'Node · Python · SQLite · React 19 · Vite', note: 'Replays dug out of git history, the v2 maths ported 1:1, the whole league baked to static files.', repo: 'Purely-Imaginary.github.io' },
];
const PIPE = [
  { k: '.hbr2', t: 'Binary replay', d: 'Haxball\'s own recording: a deflate stream of inputs and physics state.' },
  { k: 'decode', t: 'Re-simulate', d: 'The game\'s replay engine is driven headless; every tick yields positions and velocities.' },
  { k: 'detect', t: 'Goals & assists', d: 'Ball within 30 px of a player with a changed heading is a touch; the last touch before a goal is the scorer.' },
  { k: 'rate', t: 'ELO, adjusted', d: 'K = 250, a goal-difference performance term, normalised to a 3-minute match, split across the team.' },
  { k: 'serve', t: 'Static archive', d: 'The SQLite API is exported once to static JSON — every player, match and position track — so the archive needs no server.' },
];

export function Home() {
  const { d: s } = useData<Summary>('summary.json');
  const { d: pl } = useData<PlayerRow[]>('players.json');
  const { d: rt } = useData<Ratings>('ratings.json');
  const { d: rec } = useData<Records>('records.json');
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => { if (root.current && s) return watchSections(root.current); }, [s, pl, rt, rec]);
  if (!s) return <div className="hero hero-empty"><Loading label="Warming up the floodlights" /></div>;
  const regs = (pl || []).filter(p => p.matches >= 40);
  return (
    <div ref={root}>
      <Hero s={s} />
      <section className="stats" data-sec="stats">
        <div><CountUp to={s.matches} /><label>matches rated</label></div>
        <div><CountUp to={s.goals} delay={120} /><label>goals detected</label></div>
        <div><CountUp to={s.hours} decimals={0} delay={240} /><label>hours of play</label></div>
        <div><CountUp to={s.regulars} delay={360} /><label>regulars, {s.players} players</label></div>
        <div><CountUp to={s.fastest.speed} decimals={2} delay={480} /><label>fastest shot (px/tick) · {s.fastest.scorer}</label></div>
      </section>

      <section className="block" data-sec="river">
        <header><h2>The league, over time</h2><p>Every regular's rating after each play day, {fmtDate(s.from)} – {fmtDate(s.to)}. Everyone starts at 1000, the dashed line.</p></header>
        {rt ? <RatingRiver series={rt.series} players={rt.players} /> : <Loading />}
      </section>

      <section className="block split" data-sec="table">
        <div>
          <header><h2>Standings</h2><p>Regulars (40+ matches), by current rating.</p></header>
          <ol className="standings">
            {regs.slice(0, 8).map((p, i) => (
              <li key={p.name} style={{ ['--i' as string]: i }}>
                <span className="pos">{i + 1}</span>
                <Pname n={p.name} />
                <Spark data={p.spark} color={PALETTE[i % PALETTE.length]} />
                <span className="num">{Math.round(p.rating)}</span>
                <span className="wl">{p.wins}–{p.losses}</span>
              </li>
            ))}
          </ol>
          <Link className="more" to="/players">All {s.players} players →</Link>
        </div>
        <div>
          <header><h2>Records</h2><p>Straight out of the replay physics.</p></header>
          {rec ? (
            <div className="records">
              <Link to={`/match/${rec.fastestShots[0].match_id}`} className="rec"><b>{rec.fastestShots[0].speed.toFixed(2)}</b><span>fastest goal, px/tick</span><em>{rec.fastestShots[0].scorer}</em></Link>
              <Link to={`/match/${rec.quickestGoals[0].match_id}`} className="rec"><b>{rec.quickestGoals[0].game_time.toFixed(1)}s</b><span>quickest goal from kick-off</span><em>{rec.quickestGoals[0].scorer}</em></Link>
              <Link to={`/match/${rec.biggestUpsets[0].match_id}`} className="rec"><b>{rec.biggestUpsets[0].winChance}%</b><span>biggest upset — the winners' odds</span><em>{rec.biggestUpsets[0].red_score}:{rec.biggestUpsets[0].blue_score}</em></Link>
              <Link to={`/player/${encodeURIComponent(rec.peaks[0].name)}`} className="rec"><b>{Math.round(rec.peaks[0].peak)}</b><span>highest rating ever held</span><em>{rec.peaks[0].name}</em></Link>
              <Link to={`/player/${encodeURIComponent(rec.topScorers[0].name)}`} className="rec"><b>{rec.topScorers[0].per}</b><span>goals per match</span><em>{rec.topScorers[0].name}</em></Link>
              <Link to={`/match/${rec.longest[0].match_id}`} className="rec"><b>{fmtClock(rec.longest[0].length)}</b><span>longest match</span><em>{rec.longest[0].red_score}:{rec.longest[0].blue_score}</em></Link>
            </div>
          ) : <Loading />}
        </div>
      </section>

      <div className="duo">
      <section className="block" data-sec="pipeline">
        <header><h2>How a replay becomes a rating</h2><p>The pipeline, from a binary file to the number next to your name.</p></header>
        <ol className="pipe">
          {PIPE.map((p, i) => {
            const n = [724, s.replays, s.goals, s.matches, s.players][i];
            const unit = ['files recovered', 'decoded', 'goals detected', 'matches rated', 'players served'][i];
            return <li key={p.k} style={{ ['--i' as string]: i }}><code>{p.k}</code><h3>{p.t}</h3><b className="pn"><CountUp to={n} delay={i * 180} /> <small>{unit}</small></b><p>{p.d}</p></li>;
          })}
        </ol>
      </section>

      <section className="block" data-sec="eras">
        <header><h2>Five rewrites, one idea</h2><p>The same league, re-built every time I wanted to learn a stack. <Link to="/about">How each one worked →</Link></p></header>
        <ol className="eras">
          {ERAS.map(e => (
            <li key={e.y}>
              <span className="yr">{e.y}</span>
              <div><h3><a href={`https://github.com/Purely-Imaginary/${e.repo}`} target="_blank" rel="noreferrer" onClick={() => click('repo', e.repo)}>{e.name}</a></h3>
                <p className="stack">{e.stack}</p><p>{e.note}</p></div>
            </li>
          ))}
        </ol>
      </section>
      </div>
    </div>
  );
}

/* =============================================================== players */
type SortKey = 'rating' | 'winRate' | 'matches' | 'goals' | 'peak';
export function Players() {
  const { d } = useData<PlayerRow[]>('players.json');
  const [sort, setSort] = useState<SortKey>('rating');
  const [all, setAll] = useState(false);
  useEffect(() => reached('players'), []);
  const rows = useMemo(() => (d || []).filter(p => all || p.matches >= 40).sort((a, b) => (b[sort] as number) - (a[sort] as number)), [d, sort, all]);
  if (!d) return <Loading />;
  const H = ({ k, children }: { k: SortKey; children: string }) => <th className={sort === k ? 'on' : ''} onClick={() => setSort(k)}>{children}</th>;
  return (
    <div className="page">
      <header className="ph"><h1>Players</h1><p>{all ? 'Everyone who played.' : 'Regulars with 40+ matches.'} <button className="link" onClick={() => setAll(!all)}>{all ? 'Regulars only' : `Show all ${d.length}`}</button></p></header>
      <div className="table-wrap">
        <table className="ptable">
          <thead><tr><th>#</th><th>Player</th><H k="rating">Rating</H><th className="hide-s">Trend</th><H k="peak">Peak</H><H k="matches">Played</H><H k="winRate">Win %</H><H k="goals">Goals</H><th className="hide-s">Fastest</th></tr></thead>
          <tbody>
            {rows.map((p, i) => (
              <tr key={p.name} style={{ ['--i' as string]: Math.min(i, 20) }}>
                <td className="pos">{i + 1}</td><td><Pname n={p.name} /></td>
                <td className="num big">{Math.round(p.rating)}</td>
                <td className="hide-s"><Spark data={p.spark} color={p.rating >= 1000 ? '#7ce7c4' : '#ff8fa3'} /></td>
                <td className="num">{Math.round(p.peak)}</td><td className="num">{p.matches}</td>
                <td className="num"><span className="bar" style={{ ['--w' as string]: `${p.winRate}%` }} />{p.winRate}</td>
                <td className="num">{p.goals}</td><td className="num hide-s">{p.fastest_goal?.toFixed(2) ?? '–'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function Player() {
  const { name = '' } = useParams();
  const { d: p, err } = useData<PlayerDetail>(`player/${encodeURIComponent(name)}.json`);
  const { d: rt } = useData<Ratings>('ratings.json');
  useEffect(() => reached('player'), []);
  if (err) return <div className="page"><h1>No such player</h1><Link to="/players">← all players</Link></div>;
  if (!p) return <Loading />;
  const rel = (label: string, r: PlayerDetail['bestMate'], good: boolean) => r && (
    <div className={`rel ${good ? 'good' : 'bad'}`}><span>{label}</span><Pname n={r.name} /><b>{r.rate}%</b><em>{r.won}/{r.n}</em></div>
  );
  const players = rt ? (rt.players.includes(p.name) ? rt.players : [...rt.players, p.name]) : [];
  const series = rt ? { ...rt.series, [p.name]: rt.series[p.name] || p.history.map(h => [h.t.slice(0, 10), h.r] as [string, number]) } : {};
  return (
    <div className="page player">
      <header className="ph pcard">
        <div><p className="kicker">Player</p><h1>{p.name}</h1><p className="since">{fmtDate(p.first_seen)} – {fmtDate(p.last_seen)}</p></div>
        <div className="big-rating"><CountUp to={p.rating} /><label>rating · peak {Math.round(p.peak)}</label></div>
      </header>
      <div className="kpis">
        <div><b>{p.matches}</b><span>matches</span></div><div><b>{p.wins}–{p.losses}</b><span>won–lost</span></div>
        <div><b>{p.winRate}%</b><span>win rate</span></div><div><b>{p.goals}</b><span>goals</span></div>
        <div><b>{p.assists}</b><span>assists</span></div><div><b>{p.bestStreak}</b><span>best win streak</span></div>
        <div><b>{(p.distance / 1e6).toFixed(1)}M</b><span>pitch px covered</span></div><div><b>{p.fastest_goal?.toFixed(2) ?? '–'}</b><span>hardest goal, px/tick</span></div>
      </div>
      <section className="block"><header><h2>Rating history</h2></header>{rt && <RatingRiver series={series} players={players} focus={p.name} height={320} />}</section>
      <section className="block split">
        <div><header><h2>Shot constellation</h2><p>Where each of {p.shots.length} goals was struck, always attacking right. Brighter is harder.</p></header><ShotMap shots={p.shots} /></div>
        <div><header><h2>Chemistry</h2><p>Partners and opponents with 8+ shared matches.</p></header>
          <div className="rels">{rel('Best partner', p.bestMate, true)}{rel('Worst partner', p.worstMate, false)}{rel('Favourite victim', p.favouriteVictim, true)}{rel('Nemesis', p.nemesis, false)}</div>
        </div>
      </section>
      <MatchList player={p.name} />
    </div>
  );
}

/* =============================================================== matches */
function MatchList({ player }: { player?: string }) {
  const [limit, setLimit] = useState(30);
  const { d } = useData<MatchRow[]>(player ? `matches.json?player=${encodeURIComponent(player)}&limit=400` : 'matches.json?limit=2000');
  const rows = useMemo(() => (d || []).filter(m => !player || [...m.red, ...m.blue].some(p => p.name === player)), [d, player]);
  if (!d) return <Loading />;
  return (
    <section className="block">
      <header><h2>{player ? 'Matches' : `${rows.length} matches`}</h2></header>
      <ul className="mlist">
        {rows.slice(0, limit).map(m => {
          const redWon = m.score[0] > m.score[1];
          return (
            <li key={m.id}><Link to={`/match/${m.id}`}>
              <span className="when">{fmtDate(m.time)}</span>
              <span className={`side red ${redWon ? 'won' : ''}`}>{m.red.map(p => p.name).join(' · ')}</span>
              <span className="sc"><b className="r">{m.score[0]}</b>:<b className="b">{m.score[1]}</b></span>
              <span className={`side blue ${!redWon ? 'won' : ''}`}>{m.blue.map(p => p.name).join(' · ')}</span>
              <span className="chg">{m.change ? signed(Math.abs(m.change)) : '±0'}</span>
            </Link></li>
          );
        })}
      </ul>
      {rows.length > limit && <button className="btn ghost" onClick={() => setLimit(limit + 60)}>Show more</button>}
    </section>
  );
}
export function Matches() {
  useEffect(() => reached('matches'), []);
  return <div className="page"><header className="ph"><h1>Matches</h1><p>Every rated match. The ones with a recovered track replay on the pitch.</p></header><MatchList /></div>;
}

export function Match() {
  const { id = '' } = useParams();
  const { d: m, err } = useData<MatchRow>(`match/${id}.json`);
  const cv = useRef<HTMLCanvasElement>(null);
  const pitch = useRef<Pitch | null>(null);
  const [state, setState] = useState<{ t: number; sc: [number, number]; frac: number }>({ t: 0, sc: [0, 0], frac: 0 });
  const [playing, setPlaying] = useState(true);
  const [speed, setSpeed] = useState(2);
  const [trackState, setTrack] = useState<'loading' | 'ok' | 'none'>('loading');
  const [pop, setPop] = useState<'red' | 'blue' | null>(null);
  useEffect(() => reached('match'), []);
  useEffect(() => {
    if (!m || !cv.current) return;
    const p = new Pitch(cv.current, {
      mode: 'full', speed: 2,
      onGoal: side => { setPop(side); setTimeout(() => setPop(null), 900); },
      onTime: (t, sc, frac) => setState(s => (Math.floor(s.t * 4) === Math.floor(t * 4) && s.sc[0] === sc[0] && s.sc[1] === sc[1] ? s : { t, sc, frac })),
    });
    pitch.current = p;
    setTrack('loading');
    get<Track>(`track/${m.id}.json`).then(tr => { p.load(tr); setTrack('ok'); }, () => setTrack('none'));
    return () => p.destroy();
  }, [m]);
  if (err) return <div className="page"><h1>Match not found</h1><Link to="/matches">← all matches</Link></div>;
  if (!m) return <Loading />;
  const P = pitch.current;
  const goals = m.goals || [];
  const total = goals.length ? Math.max(m.length, ...goals.map(g => g.time)) : m.length;
  const seekTo = (g: Goal) => { if (!P) return; const fr = P.goalFrames[goals.indexOf(g)]; if (fr != null) { P.seek(fr - 6 * 10); P.setPlaying(true); setPlaying(true); } };
  const teamCard = (side: 'red' | 'blue') => (
    <div className={`tcard ${side}`}>
      <h3>{side === 'red' ? 'Red' : 'Blue'} <span>avg {Math.round(side === 'red' ? m.redAvg : m.blueAvg)}</span></h3>
      {m[side].map(p => (
        <div key={p.name} className="tp"><Pname n={p.name} /><span className="num">{Math.round(p.before)} → {Math.round(p.after)}</span>
          <span className={`delta ${p.after >= p.before ? 'up' : 'down'}`}>{signed(p.after - p.before)}</span>
          <span className="tstats">{p.touches} touches · {p.kicks} kicks · {Math.round((p.distance || 0) / 1000)}k px</span></div>
      ))}
    </div>
  );
  return (
    <div className="page match">
      <header className="ph"><p className="kicker">{fmtDate(m.time)} · {m.time.slice(11)} · {fmtClock(m.length)}</p>
        <h1 className="mscore"><span className="r">{m.score[0]}</span> : <span className="b">{m.score[1]}</span></h1>
        <p>Red were given a <b>{m.winChance}%</b> chance before kick-off.</p></header>
      <div className="stage">
        <div className="match-pitch"><canvas ref={cv} /></div>
        {trackState === 'ok' && <ScoreBug m={m} score={state.sc} clock={state.t} pop={pop} />}
        {trackState === 'none' && <div className="no-track">No position track survived for this match.</div>}
      </div>
      {trackState === 'ok' && P && (
        <div className="controls">
          <button className="btn" onClick={() => { const n = !playing; if (n && state.frac >= 0.999) P.seek(0); P.setPlaying(n); setPlaying(n); }}>{playing ? 'Pause' : 'Play'}</button>
          <div className="scrub" onPointerDown={e => {
            const b = e.currentTarget.getBoundingClientRect();
            const go = (x: number) => P.seek(((x - b.left) / b.width) * (P.frames - 1));
            go(e.clientX);
            const mv = (ev: PointerEvent) => go(ev.clientX);
            const up = () => { removeEventListener('pointermove', mv); removeEventListener('pointerup', up); };
            addEventListener('pointermove', mv); addEventListener('pointerup', up);
          }}>
            <div className="fill" style={{ width: `${state.frac * 100}%` }} />
            {goals.map((g, i) => <span key={i} className={`gmark ${g.side}`} style={{ left: `${(P.goalFrames[i] / Math.max(1, P.frames - 1)) * 100}%` }} />)}
          </div>
          {[1, 2, 4].map(s => <button key={s} className={`btn chip ${speed === s ? 'on' : ''}`} onClick={() => { P.setSpeed(s); setSpeed(s); }}>{s}×</button>)}
        </div>
      )}
      <section className="block split">
        <div>{teamCard('red')}{teamCard('blue')}</div>
        <div><header><h2>Goals</h2></header>
          <ol className="goals">
            {goals.map((g, i) => (
              <li key={i} className={g.side} onClick={() => seekTo(g)} style={{ ['--x' as string]: `${(g.time / total) * 100}%` }}>
                <span className="gt">{fmtClock(g.time)}</span><span className="gs">{g.score[0]}:{g.score[1]}</span>
                <span className="gn">{g.scorer ?? 'own goal?'}{g.assist && <em> ← {g.assist}</em>}</span>
                <span className="gv">{g.speed.toFixed(2)}<small> px/t</small>{g.travelTime != null && <small> · {g.travelTime.toFixed(1)}s</small>}</span>
              </li>
            ))}
          </ol>
        </div>
      </section>
    </div>
  );
}

/* =============================================================== team balancer */
export function Balance() {
  const { d } = useData<PlayerRow[]>('players.json');
  const [pick, setPick] = useState<string[]>([]);
  const nav = useNavigate();
  useEffect(() => reached('balance'), []);
  const regs = useMemo(() => (d || []).filter(p => p.matches >= 10).sort((a, b) => a.name.localeCompare(b.name)), [d]);
  useEffect(() => { if (d && !pick.length) setPick((d || []).filter(p => p.matches >= 40).slice(0, 4).map(p => p.name)); }, [d]); // eslint-disable-line
  const res = useMemo(() => {
    const ps = pick.map(n => d?.find(p => p.name === n)).filter(Boolean).map(p => ({ name: p!.name, rating: p!.rating }));
    return ps.length >= 2 ? balanceTeams(ps) : null;
  }, [pick, d]);
  if (!d) return <Loading />;
  const toggle = (n: string) => { setPick(p => p.includes(n) ? p.filter(x => x !== n) : p.length >= 10 ? p : [...p, n]); click('balance', n); };
  const best = res?.best;
  const avg = (t: { rating: number }[]) => t.reduce((s, p) => s + p.rating, 0) / t.length;
  const wc = best ? winChance(avg(best.red), avg(best.blue)) * 100 : 50;
  return (
    <div className="page balance">
      <header className="ph"><h1>Balance a game</h1><p>Pick who's in. Every possible split is tried and the closest by average rating wins — referee-v2's <code>/findTeams</code>, running in your browser.</p></header>
      <div className="chips">{regs.map(p => <button key={p.name} className={`btn chip ${pick.includes(p.name) ? 'on' : ''}`} onClick={() => toggle(p.name)}>{p.name}<small>{Math.round(p.rating)}</small></button>)}</div>
      {best && (
        <div className="versus" key={pick.join()}>
          <div className="vt red">{best.red.map(p => <div key={p.name}><span onClick={() => nav(`/player/${encodeURIComponent(p.name)}`)}>{p.name}</span><b>{Math.round(p.rating)}</b></div>)}<em>avg {Math.round(avg(best.red))}</em></div>
          <div className="odds">
            <div className="meter"><i style={{ width: `${wc}%` }} /></div>
            <p><b className="r">{wc.toFixed(1)}%</b> vs <b className="b">{(100 - wc).toFixed(1)}%</b></p>
            <small>{res!.splits} splits tried · gap {best.gap.toFixed(1)} rating</small>
          </div>
          <div className="vt blue">{best.blue.map(p => <div key={p.name}><span onClick={() => nav(`/player/${encodeURIComponent(p.name)}`)}>{p.name}</span><b>{Math.round(p.rating)}</b></div>)}<em>avg {Math.round(avg(best.blue))}</em></div>
        </div>
      )}
    </div>
  );
}

/* =============================================================== seasons */
export function Seasons() {
  const { d } = useData<Record<string, SeasonArchive>>('seasons.json');
  const [s, setS] = useState('1');
  const { d: rt } = useData<Ratings>('ratings.json');
  useEffect(() => reached('seasons'), []);
  if (!d) return <Loading />;
  const cur = d[s];
  const hist = s === '1' ? rt?.series : cur.history;
  const names = s === '1' ? rt?.players || [] : cur.final.filter(f => (f.n ?? 0) >= 15).map(f => f.name);
  return (
    <div className="page">
      <header className="ph"><h1>Seasons</h1><p>Season 1 is recomputed from the recovered replays. Seasons 2 and 3 never had their replays committed — their ratings survive only as snapshots inside the 2021 frontend, shown as they were.</p></header>
      <div className="tabs">{['1', '2', '3'].map(k => <button key={k} className={`btn chip ${s === k ? 'on' : ''}`} onClick={() => setS(k)}>Season {k}</button>)}</div>
      <p className="src">{fmtDate(cur.from.a)} – {fmtDate(cur.from.z)} · {cur.source}</p>
      {hist && names.length > 0 && <RatingRiver key={s} series={hist} players={names} height={360} />}
      <ol className="podium">
        {cur.final.slice(0, 10).map((p, i) => <li key={p.name} style={{ ['--i' as string]: i }}><span className="pos">{i + 1}</span><Pname n={p.name} /><b className="num">{Math.round(p.rating)}</b></li>)}
      </ol>
    </div>
  );
}
