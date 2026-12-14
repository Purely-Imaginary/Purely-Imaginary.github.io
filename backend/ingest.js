'use strict';
// Referee ingest: Haxball .hbr2 replay -> match summary + downsampled position track.
// Replays are decoded with the original 2021 parser (referee-v2/parser/haxball, a port of
// vkurenkov/haxball-chameleon). The goal / scorer / assist / team detection below is a faithful
// port of referee-v2's MatchParserService.php, done in one streaming pass so the 20 MB tick
// dump the PHP version needed never touches disk.
//
//   node ingest.js <replay.hbr2> <outDir>     -> outDir/matches/<stem>.json, outDir/tracks/<stem>.json.gz
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const P = path.join(__dirname, '..', 'referee-v2', 'parser', 'haxball');
const hbr = [null, require(P + '/hbr2-1'), require(P + '/hbr2-2'), require(P + '/hbr2-3')];
const { Writer } = require(P + '/writer');

const MENU = 0, WARMUP = 2, GAME = 3, GOAL = 4;
const TEAM = ['red', 'blue'];
const TRACK_EVERY = 6; // 60 ticks/s -> 10 frames/s

function closureFor(buf) {
  const v = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  if (v.getUint32(0) !== 1212305970) throw new Error('not HBR2');
  const ver = v.getUint32(4);
  if (!hbr[ver]) throw new Error('unknown version ' + ver);
  return hbr[ver].closure;
}

const dist = (a, b) => Math.hypot(a.a.x - b.a.x, a.a.y - b.a.y);
const angle = d => Math.atan2(d.b.x, d.b.y) * 180 / Math.PI;
const r3 = x => Math.round(x * 1000) / 1000;

function timeFromName(file) {
  const m = /HBReplay-(\d{4})-(\d{2})-(\d{2})-(\d{2})h(\d{2})m/.exec(file);
  if (!m) throw new Error('Invalid filename');
  return `${m[1]}-${m[2]}-${m[3]} ${m[4]}:${m[5]}`;
}

function ingest(file) {
  const buf = new Uint8Array(fs.readFileSync(file));
  const ex = closureFor(buf)();
  const ctl = new ex.$_ReplayController(buf, new ex.$_GameState, ex.v);
  const writer = new Writer();
  const names = {};

  // parser state (MatchParserService::parseMatch)
  const presence = { red: {}, blue: {} };
  const touches = [];
  const goals = [];
  const stats = {}; // name -> {touches,kicks,dist}
  let score = { red: 0, blue: 0 };
  let first = true, prev = null, skipNext = false, lenTicks = 0, startT = 0, lastGameTick = null, lastT = 0;
  let idx = 0;
  // track state
  const order = []; const slot = {}; const frames = [];

  const st = n => (stats[n] ||= { touches: 0, kicks: 0, dist: 0, ticks: 0 });

  function onTick(t) {
    if (t.s === MENU) return; // replay.js drops menu ticks too
    const i = idx++;
    if (first) {
      if (t.gT !== 0) { score = { red: t.rS, blue: t.bS }; startT = t.gT; }
      first = false;
    }
    if (skipNext) { skipNext = false; prev = t; return; } // PHP `$i++; continue;` skips the next tick
    lastT = t.gT;
    const nm = id => names[id] ?? ('#' + id);

    if (t.s > WARMUP) {
      for (const p of Object.values(t.p)) {
        const team = TEAM[p.t]; const n = nm(p.id);
        if (!team) continue;
        presence[team][n] = (presence[team][n] || 0) + 1;
        st(n).ticks++;
        if (prev && prev.p && prev.p[p.id]) st(n).dist += dist(p.d, prev.p[p.id].d);
      }
      lenTicks++;
    }
    if (t.s === GAME) lastGameTick = t;

    if (prev && prev.b && t.b) {
      for (const p of Object.values(t.p)) {
        const d = dist(t.b, p.d);
        if (d < 30 && Math.abs(angle(t.b) - angle(prev.b)) > 0.5) {
          const touch = { player: nm(p.id), team: p.t, distance: d, tick: i, time: t.gT, coords: t.b };
          touches.push(touch);
          if (t.s === GAME) st(touch.player).touches++;
          if (p.in > 16) { if (t.s === GAME) st(touch.player).kicks++; }
        }
      }
    }

    if (prev && t.s === GOAL && prev.s === GAME) {
      if (t.rS === score.red && t.bS === score.blue) { skipNext = true; prev = t; return; }
      const side = t.rS === score.red ? 1 : 0;
      t.rS === score.red ? score.blue++ : score.red++;
      let scorer = -1, assist = -1, shotTime = -1, assistTime = -1, assistLen = -1, shotPlace = null, assistPlace = null;
      for (let k = touches.length - 1; k >= 0; k--) {
        const tc = touches[k];
        if (scorer === -1 && tc.team === side) { scorer = tc.player; shotTime = tc.time; shotPlace = tc.coords; }
        else if (scorer !== -1 && assist === -1 && tc.player !== scorer) {
          if (tc.team !== side) { assist = ''; break; }
          assist = tc.player; assistTime = r3(shotTime - tc.time); assistLen = r3(dist(shotPlace, tc.coords)); assistPlace = tc.coords.a;
        } else if (scorer !== -1 && assist !== -1) break;
      }
      const b = t.b.b;
      goals.push({
        scorer: scorer === -1 ? null : scorer, assist: assist === -1 || assist === '' ? null : assist,
        assistTime: assistTime === -1 ? null : assistTime, assistLength: assistLen === -1 ? null : assistLen,
        assistPlace: assistPlace ? { x: Math.round(assistPlace.x), y: Math.round(assistPlace.y) } : null,
        shotPlace: shotPlace ? { x: Math.round(shotPlace.a.x), y: Math.round(shotPlace.a.y) } : null,
        side: TEAM[side], speed: r3(Math.hypot(b.y, b.x)), time: t.gT, shotTime,
        travelTime: shotTime === -1 ? null : r3(t.gT - shotTime),
        score: [score.red, score.blue],
      });
    }

    // downsampled track for the pitch replay (game + goal-celebration ticks only)
    if ((t.s === GAME || t.s === GOAL) && i % TRACK_EVERY === 0 && t.b) {
      for (const p of Object.values(t.p)) if (!(p.id in slot)) { slot[p.id] = order.length; order.push({ id: p.id, team: TEAM[p.t] }); }
      const row = [Math.round(t.gT * 10) / 10, t.rS, t.bS, Math.round(t.b.a.x), Math.round(t.b.a.y)];
      for (const o of order) { const p = t.p[o.id]; row.push(p ? Math.round(p.d.a.x) : null, p ? Math.round(p.d.a.y) : null); }
      frames.push(row);
    }
    prev = t;
  }

  ctl.onTick = () => {
    for (const pl of ctl._L._D.filter(x => x._$._P !== 0)) names[pl._T] = pl._o;
    onTick(writer.writeJSON(ctl));
  };
  ctl.onTick();
  ctl._td = ctl._Te * ctl._Mg;
  while (ctl._td > 0) ctl._v();

  if (!lastGameTick) throw new Error('No gametime found');
  const teams = { red: [], blue: [] };
  for (const team of TEAM) for (const [n, c] of Object.entries(presence[team])) if (c > lenTicks * 0.6) teams[team].push(n);
  const raw = Object.values(lastGameTick.p).map(p => `${p.d.a.x},${p.d.a.y}|`).join('');
  const players = {};
  for (const [n, s] of Object.entries(stats)) if (teams.red.includes(n) || teams.blue.includes(n))
    players[n] = { touches: s.touches, kicks: s.kicks, distance: Math.round(s.dist) };

  const stem = path.basename(file).replace(/\.hbr2$/, '');
  return {
    summary: { id: stem, time: timeFromName(path.basename(file)), startTime: startT, endTime: lastT,
      score, teams, goals, players, rawPositionsAtEnd: raw },
    track: { fps: 60 / TRACK_EVERY, players: order.map(o => ({ name: names[o.id] ?? '#' + o.id, team: o.team })),
      cols: ['gT', 'rS', 'bS', 'bx', 'by', '...px,py per player'], frames },
  };
}

if (require.main === module) {
  const [file, out] = process.argv.slice(2);
  const { summary, track } = ingest(file);
  fs.mkdirSync(path.join(out, 'matches'), { recursive: true });
  fs.mkdirSync(path.join(out, 'tracks'), { recursive: true });
  fs.writeFileSync(path.join(out, 'matches', summary.id + '.json'), JSON.stringify(summary));
  fs.writeFileSync(path.join(out, 'tracks', summary.id + '.json.gz'), zlib.gzipSync(JSON.stringify(track), { level: 9 }));
  console.log(`${summary.id} ${summary.score.red}:${summary.score.blue} ${summary.teams.red.join('+')} v ${summary.teams.blue.join('+')} goals=${summary.goals.length} frames=${track.frames.length}`);
}
module.exports = { ingest };
