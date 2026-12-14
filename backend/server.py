#!/usr/bin/env python3
"""Referee API: a read-only JSON API over referee.db, plus the visit beacon relay.

Public through Tailscale Funnel at https://tailscale-vpn.tail3e7f15.ts.net/referee/ (CT102 proxies to
CT110:8796). The showcase on purely-imaginary.github.io calls it and falls back to a static snapshot
(export.py writes the same responses as files) when the homelab is unreachable.

Routes are file-shaped on purpose: /api/players.json here == data/players.json in the snapshot.
"""
import gzip, hmac, itertools, json, os, re, sqlite3, threading, time, urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, unquote, urlparse

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DB = os.path.join(ROOT, 'data', 'referee.db')
TRACKS = os.path.join(ROOT, 'data', 'out', 'tracks')
PORT = int(os.environ.get('REFEREE_PORT', 8796))
ORIGINS = {'https://purely-imaginary.github.io', 'http://localhost:5173', 'http://192.168.0.199:8796', 'http://192.168.0.199:8797'}
DASH_VISIT = 'http://127.0.0.1/internal/przepisnik-site/visit'
RELAY_SECRET = '/opt/homelab-dashboard/data/analytics/relay-secret'
SEASON = {1: ('2020-04-07', '2021-09-19')}
local = threading.local()


def db():
    if not hasattr(local, 'con'):
        local.con = sqlite3.connect(f'file:{DB}?mode=ro', uri=True, check_same_thread=False)
        local.con.row_factory = sqlite3.Row
    return local.con


def rows(sql, *a):
    return [dict(r) for r in db().execute(sql, a)]


def r1(x, n=1):
    return None if x is None else round(x, n)


# ---------------------------------------------------------------- endpoints (all pure functions of the db)

def summary():
    b = json.loads(db().execute("SELECT v FROM meta WHERE k='build'").fetchone()[0])
    m = db().execute('SELECT COUNT(*) n, MIN(time) a, MAX(time) z, SUM(end_time) secs, SUM(red_score+blue_score) g FROM matches').fetchone()
    fastest = rows('SELECT scorer, speed, time, match_id FROM goals WHERE scorer IS NOT NULL ORDER BY speed DESC LIMIT 1')[0]
    top = rows('SELECT name, rating, wins, losses FROM players WHERE matches>=40 ORDER BY rating DESC LIMIT 1')[0]
    hero = hero_matches()
    return {'matches': m['n'], 'replays': b['replays'], 'skipped': b['skipped'], 'goals': m['g'], 'hours': r1(m['secs'] / 3600),
            'from': m['a'], 'to': m['z'], 'players': db().execute('SELECT COUNT(*) FROM players').fetchone()[0],
            'regulars': db().execute('SELECT COUNT(*) FROM players WHERE matches>=40').fetchone()[0],
            'fastest': fastest, 'leader': {**top, 'rating': r1(top['rating'])}, 'hero': hero,
            'kFactor': 250, 'built': time.strftime('%Y-%m-%d', time.gmtime(os.path.getmtime(DB)))}


def hero_matches():
    """Close, goal-rich, full-length matches: the ones worth replaying on the landing page."""
    return [r['id'] for r in rows(
        'SELECT id FROM matches WHERE abs(red_score-blue_score)=1 AND red_score+blue_score>=7 AND end_time>=300 '
        'ORDER BY (red_score+blue_score) DESC, time DESC LIMIT 6')]


def players():
    out = []
    for p in rows('SELECT * FROM players ORDER BY rating DESC'):
        spark = [r1(r['rating_after']) for r in rows('SELECT rating_after FROM snapshots WHERE player=? ORDER BY seq', p['name'])]
        step = max(1, len(spark) // 40)
        out.append({**p, 'rating': r1(p['rating']), 'peak': r1(p['peak']), 'winRate': r1(100 * p['wins'] / max(1, p['matches'])),
                    'spark': spark[::step] + ([spark[-1]] if spark and (len(spark) - 1) % step else [])})
    return out


def player(name):
    p = rows('SELECT * FROM players WHERE name=?', name)
    if not p:
        return None
    p = p[0]
    hist = rows('SELECT match_id, seq, time, rating_after r, won, team FROM snapshots WHERE player=? ORDER BY seq', name)
    shots = rows('SELECT shot_x x, shot_y y, speed, side, match_id FROM goals WHERE scorer=? AND shot_x IS NOT NULL', name)
    mates, opps = {}, {}
    for h in hist:
        for o in rows('SELECT player, team FROM snapshots WHERE match_id=? AND player<>?', h['match_id'], name):
            d = mates if o['team'] == h['team'] else opps
            s = d.setdefault(o['player'], [0, 0]); s[0] += 1; s[1] += h['won']
    rel = lambda d: sorted(({'name': k, 'n': v[0], 'won': v[1], 'rate': r1(100 * v[1] / v[0])} for k, v in d.items() if v[0] >= 8),
                           key=lambda x: -x['rate'])
    m, o = rel(mates), rel(opps)
    best_streak = cur = 0
    for h in hist:
        cur = cur + 1 if h['won'] else 0
        best_streak = max(best_streak, cur)
    return {**p, 'rating': r1(p['rating']), 'peak': r1(p['peak']), 'winRate': r1(100 * p['wins'] / max(1, p['matches'])),
            'bestStreak': best_streak,
            'history': [{'t': h['time'], 'r': r1(h['r']), 'w': h['won'], 'm': h['match_id']} for h in hist],
            'shots': [{**s, 'speed': r1(s['speed'], 2)} for s in shots],
            'bestMate': m[0] if m else None, 'worstMate': m[-1] if m else None,
            'favouriteVictim': o[0] if o else None, 'nemesis': o[-1] if o else None,
            'mates': m, 'opponents': o}


def matches(limit=50, offset=0, who=None):
    q, a = 'SELECT * FROM matches', []
    if who:
        q += ' WHERE id IN (SELECT match_id FROM snapshots WHERE player=?)'; a.append(who)
    q += ' ORDER BY seq DESC LIMIT ? OFFSET ?'
    return [match_row(r, brief=True) for r in rows(q, *a, limit, offset)]


def match_row(r, brief=False):
    pj = json.loads(r['players_json'])
    snaps = {s['player']: s for s in rows('SELECT player, rating_before, rating_after FROM snapshots WHERE match_id=?', r['id'])}
    team = lambda names: [{'name': n, 'before': r1(snaps[n]['rating_before']), 'after': r1(snaps[n]['rating_after']),
                           **({} if brief else pj['stats'].get(n, {}))} for n in names]
    out = {'id': r['id'], 'seq': r['seq'], 'time': r['time'], 'length': r1(r['end_time'] - r['start_time']),
           'score': [r['red_score'], r['blue_score']], 'red': team(pj['red']), 'blue': team(pj['blue']),
           'redAvg': r1(r['red_avg']), 'blueAvg': r1(r['blue_avg']), 'change': r1(r['red_change'], 2),
           'winChance': r1(100 * r['win_chance']), 'track': os.path.exists(os.path.join(TRACKS, r['id'] + '.json.gz'))}
    if not brief:
        out['goals'] = json.loads(r['goals_json'])
    return out


def match(mid):
    r = rows('SELECT * FROM matches WHERE id=?', mid)
    return match_row(r[0]) if r else None


def ratings():
    """Rating history for the ribbon chart: regulars only, one point per play day (last rating of the day)."""
    regs = [r['name'] for r in rows('SELECT name FROM players WHERE matches>=40 ORDER BY rating DESC')]
    out = {}
    for n in regs:
        days = {}
        for h in rows('SELECT time, rating_after FROM snapshots WHERE player=? ORDER BY seq', n):
            days[h['time'][:10]] = r1(h['rating_after'])
        out[n] = [[d, v] for d, v in days.items()]
    return {'players': regs, 'series': out}


def seasons():
    s1 = rows('SELECT name, rating, matches, wins FROM players WHERE matches>=10 ORDER BY rating DESC')
    arch = {}
    for s in (2, 3):
        fin = rows('SELECT player, MAX(final) final, COUNT(*) n FROM archive WHERE season=? GROUP BY player ORDER BY final DESC', s)
        hist = {}
        for r in rows('SELECT player, time, rating FROM archive WHERE season=? ORDER BY time', s):
            hist.setdefault(r['player'], []).append([r['time'][:10], r1(r['rating'])])
        arch[s] = {'final': [{'name': f['player'], 'rating': r1(f['final']), 'n': f['n']} for f in fin], 'history': hist,
                   'from': rows('SELECT MIN(time) a, MAX(time) z FROM archive WHERE season=?', s)[0]}
    return {'1': {'final': [{**p, 'rating': r1(p['rating'])} for p in s1], 'from': {'a': SEASON[1][0], 'z': SEASON[1][1]},
                  'source': 'recomputed from 724 recovered replays'},
            '2': {**arch[2], 'source': 'rating snapshots preserved in the 2021 frontend'},
            '3': {**arch[3], 'source': 'rating snapshots preserved in the 2021 frontend'}}


def records():
    one = lambda sql: rows(sql)
    return {
        'fastestShots': one('SELECT scorer, speed, time, match_id FROM goals WHERE scorer IS NOT NULL ORDER BY speed DESC LIMIT 5'),
        'quickestGoals': one('SELECT g.scorer, g.game_time, g.time, g.match_id FROM goals g JOIN matches m ON m.id=g.match_id '
                             'WHERE g.scorer IS NOT NULL AND m.start_time=0 ORDER BY g.game_time LIMIT 5'),
        'biggestUpsets': [{**r, 'winChance': r1(100 * r['wc'])} for r in one(
            'SELECT id match_id, time, red_score, blue_score, CASE WHEN red_score>blue_score THEN win_chance ELSE 1-win_chance END wc '
            'FROM matches ORDER BY wc LIMIT 5')],
        'longest': one('SELECT id match_id, time, end_time-start_time length, red_score, blue_score FROM matches ORDER BY length DESC LIMIT 5'),
        'topScorers': one('SELECT name, goals, matches, ROUND(1.0*goals/matches,2) per FROM players WHERE matches>=40 ORDER BY per DESC LIMIT 5'),
        'peaks': one('SELECT name, ROUND(peak,1) peak, peak_time FROM players ORDER BY peak DESC LIMIT 5'),
    }


def balance(names):
    """referee-v2 PlayerController::computePermutations, minus the brute force: every split, smallest gap."""
    names = [n for n in dict.fromkeys(names) if n][:10]
    rt = {r['name']: r['rating'] for r in rows(f'SELECT name, rating FROM players WHERE name IN ({",".join("?" * len(names))})', *names)}
    names = [n for n in names if n in rt]
    if len(names) < 2:
        return {'error': 'need at least two known players'}
    half = len(names) // 2
    best = None
    for red in itertools.combinations(names, half):
        if names[0] not in red:
            continue  # mirror splits
        blue = [n for n in names if n not in red]
        ra, ba = sum(rt[n] for n in red) / len(red), sum(rt[n] for n in blue) / len(blue)
        if best is None or abs(ra - ba) < best[0]:
            best = (abs(ra - ba), list(red), blue, ra, ba)
    _, red, blue, ra, ba = best
    return {'red': red, 'blue': blue, 'redAvg': r1(ra), 'blueAvg': r1(ba), 'redWinChance': r1(100 / (1 + 10 ** ((ba - ra) / 400))),
            'splits': sum(1 for red in itertools.combinations(names, half) if names[0] in red)}


ROUTES = [
    (re.compile(r'/api/summary\.json'), lambda m, q: summary()),
    (re.compile(r'/api/players\.json'), lambda m, q: players()),
    (re.compile(r'/api/player/(.+)\.json'), lambda m, q: player(unquote(m[1]))),
    (re.compile(r'/api/matches\.json'), lambda m, q: matches(min(int(q.get('limit', ['50'])[0]), 5000), int(q.get('offset', ['0'])[0]), q.get('player', [None])[0])),
    (re.compile(r'/api/match/([\w-]+)\.json'), lambda m, q: match(m[1])),
    (re.compile(r'/api/ratings\.json'), lambda m, q: ratings()),
    (re.compile(r'/api/seasons\.json'), lambda m, q: seasons()),
    (re.compile(r'/api/records\.json'), lambda m, q: records()),
    (re.compile(r'/api/balance\.json'), lambda m, q: balance(q.get('players', [''])[0].split(','))),
    (re.compile(r'/api/health\.json'), lambda m, q: {'ok': True, 'live': True, 'built': summary()['built']}),
]


class H(BaseHTTPRequestHandler):
    server_version = 'referee/2.0'

    def log_message(self, *a):
        pass

    def cors(self):
        o = self.headers.get('Origin')
        if o in ORIGINS:
            self.send_header('Access-Control-Allow-Origin', o)
            self.send_header('Vary', 'Origin')

    def send(self, code, body, ctype='application/json', extra=()):
        self.send_response(code)
        self.cors()
        self.send_header('Content-Type', ctype)
        self.send_header('Content-Length', str(len(body)))
        for k, v in extra:
            self.send_header(k, v)
        self.end_headers()
        self.wfile.write(body)

    def path_(self):
        u = urlparse(self.path)
        p = u.path
        if p.startswith('/referee'):
            p = p[len('/referee'):] or '/'
        return p, parse_qs(u.query)

    def do_OPTIONS(self):
        self.send_response(204); self.cors()
        self.send_header('Access-Control-Allow-Methods', 'GET, POST'); self.send_header('Access-Control-Allow-Headers', 'Content-Type')
        self.send_header('Access-Control-Max-Age', '86400'); self.end_headers()

    def do_GET(self):
        p, q = self.path_()
        m = re.fullmatch(r'/api/track/([\w-]+)\.json', p)
        if m:
            f = os.path.join(TRACKS, m[1] + '.json.gz')
            if not os.path.exists(f):
                return self.send(404, b'{"error":"no track"}')
            body = open(f, 'rb').read()
            if 'gzip' in (self.headers.get('Accept-Encoding') or ''):
                return self.send(200, body, extra=[('Content-Encoding', 'gzip'), ('Cache-Control', 'public, max-age=86400')])
            return self.send(200, gzip.decompress(body), extra=[('Cache-Control', 'public, max-age=86400')])
        for rx, fn in ROUTES:
            m = rx.fullmatch(p)
            if m:
                try:
                    out = fn(m, q)
                except (ValueError, sqlite3.Error) as e:
                    return self.send(400, json.dumps({'error': str(e)[:120]}).encode())
                if out is None:
                    return self.send(404, b'{"error":"not found"}')
                body = json.dumps(out, separators=(',', ':')).encode()
                return self.send(200, body, extra=[('Cache-Control', 'public, max-age=60')])
        self.send(404, b'{"error":"no route"}')

    # visit beacon: same first-party analytics as the Przepisnik page, relayed into the dashboard's events.db
    hits, lock = {}, threading.Lock()

    def do_POST(self):
        p, _ = self.path_()
        if p != '/api/visit':
            return self.send(404, b'{}')
        n = int(self.headers.get('Content-Length') or 0)
        if not 0 < n <= 8192:
            return self.send(413, b'{}')
        body = self.rfile.read(n)
        ip = self.headers.get('X-Forwarded-For', '').split(',')[0].strip() or self.client_address[0]
        now = time.time()
        with H.lock:
            w = [t for t in H.hits.get(ip, []) if now - t < 60]
            if len(w) >= 30:
                return self.send(429, b'{}')
            H.hits[ip] = w + [now]
        try:
            d = json.loads(body)
            if d.get('page') != 'referee':
                return self.send(400, b'{}')
            sec = open(RELAY_SECRET).read().strip()
            req = urllib.request.Request(DASH_VISIT, data=body, method='POST', headers={
                'X-Relay-Secret': sec, 'X-Real-IP': ip, 'User-Agent': self.headers.get('User-Agent', '')[:400],
                'Content-Type': 'application/json'})
            urllib.request.urlopen(req, timeout=4).read()
        except Exception:  # analytics must never break the page
            pass
        self.send(204, b'')


if __name__ == '__main__':
    ThreadingHTTPServer(('0.0.0.0', PORT), H).serve_forever()
