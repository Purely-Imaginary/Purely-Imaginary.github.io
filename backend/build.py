#!/usr/bin/env python3
"""Referee: build referee.db from ingested match summaries.

Replays every match in time order through referee-v2's rating model
(MatchCalculatorService.php, ported 1:1): ELO with K=250, a goal-difference
performance term, time-normalised to a 180 s match, split across the team.

Archived seasons 2 and 3 survive only as rating snapshots inside the 2021
React frontend (pastData2nd/3rd); they are loaded as-is into `archive`.
"""
import glob, json, os, re, sqlite3, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from aliases import canon

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'data', 'out', 'matches')
DB = os.path.join(ROOT, 'data', 'referee.db')
FRONT_OLD = os.path.join(ROOT, 'Purely-Imaginary.github.io', 'src', 'components')
FRONT_2021 = 'b2c7a68'  # last commit of the 2021 React frontend
K = 250
START = 1000.0


def rating_change(red_avg, blue_avg, red_score, blue_score, end_time, n_red):
    """MatchCalculatorService::calculateRatingChange, from red's point of view, per player."""
    win_chance = 1 / (1 + 10 ** ((blue_avg - red_avg) / 400))
    if red_score + blue_score == 0:
        return 0.0, win_chance
    diff = red_score - blue_score
    perf = ((1 - win_chance) / 10) * diff + win_chance if diff > 0 else (win_chance / 10) * diff + win_chance
    change = (perf - win_chance) * K
    change *= 180 / max(end_time, 90)
    return change / n_red, win_chance


SCHEMA = """
CREATE TABLE players(name TEXT PRIMARY KEY, rating REAL, peak REAL, peak_time TEXT, wins INT, losses INT,
  goals INT, assists INT, team_goals INT, team_conceded INT, touches INT, kicks INT, distance INT,
  matches INT, first_seen TEXT, last_seen TEXT, fastest_goal REAL);
CREATE TABLE matches(id TEXT PRIMARY KEY, seq INT, time TEXT, start_time REAL, end_time REAL,
  red_score INT, blue_score INT, red_avg REAL, blue_avg REAL, red_change REAL, win_chance REAL,
  goals_json TEXT, players_json TEXT);
CREATE TABLE snapshots(match_id TEXT, seq INT, time TEXT, player TEXT, team TEXT, rating_before REAL,
  rating_after REAL, won INT);
CREATE INDEX snap_player ON snapshots(player, seq);
CREATE TABLE goals(match_id TEXT, seq INT, time TEXT, scorer TEXT, assist TEXT, side TEXT, speed REAL,
  game_time REAL, travel REAL, shot_x INT, shot_y INT);
CREATE INDEX goal_scorer ON goals(scorer);
CREATE TABLE archive(season INT, player TEXT, time TEXT, rating REAL, final REAL);
CREATE TABLE meta(k TEXT PRIMARY KEY, v TEXT);
"""


def load_archive(cur):
    for season, f in ((2, 'pastData2nd/2ndSeasonData.tsx'), (3, 'pastData3rd/3rdSeasonData.tsx')):
        path = os.path.join(FRONT_OLD, f)
        if os.path.exists(path):
            txt = open(path, encoding='utf8').read()
        else:  # the repo's master is the revival now; the 2021 frontend lives in its history
            import subprocess
            txt = subprocess.check_output(['git', '-C', os.path.dirname(os.path.dirname(FRONT_OLD)), 'show',
                                           f'{FRONT_2021}:src/components/{f}'], text=True)
        rows = json.loads(txt[txt.index('['):txt.rindex(']') + 1])
        for r in rows:
            cur.execute('INSERT INTO archive VALUES(?,?,?,?,?)', (season, canon(r['player']['name']),
                        r['teamSnapshot']['calculatedMatch']['time'], r['rating'], r['player']['rating']))


def main():
    files = sorted(glob.glob(os.path.join(OUT, '*.json')))
    ms = [json.load(open(f)) for f in files]
    ms.sort(key=lambda m: (m['time'], m['id']))
    for m in ms:  # merge nickname aliases before anything is counted
        m['teams'] = {k: [canon(n) for n in v] for k, v in m['teams'].items()}
        m['players'] = {canon(n): st for n, st in m['players'].items()}
        for g in m['goals']:
            g['scorer'], g['assist'] = canon(g['scorer']), canon(g['assist'])
    if os.path.exists(DB + '.tmp'):
        os.remove(DB + '.tmp')
    con = sqlite3.connect(DB + '.tmp')
    cur = con.cursor()
    cur.executescript(SCHEMA)

    players, seen, skipped = {}, set(), {'dupe': 0, 'empty_team': 0, 'no_goals': 0}
    seq = 0
    for m in ms:
        key = m['rawPositionsAtEnd']
        sig = (m['time'][:15], tuple(sorted(m['teams']['red'])), tuple(sorted(m['teams']['blue'])), m['score']['red'], m['score']['blue'])
        if key in seen or sig in seen:
            skipped['dupe'] += 1
            continue
        seen.add(key); seen.add(sig)
        red, blue = m['teams']['red'], m['teams']['blue']
        if not red or not blue:
            skipped['empty_team'] += 1
            continue
        if m['score']['red'] + m['score']['blue'] == 0:
            skipped['no_goals'] += 1
            continue
        seq += 1
        for n in red + blue:
            players.setdefault(n, dict(name=n, rating=START, peak=START, peak_time=m['time'], wins=0, losses=0, goals=0,
                                       assists=0, team_goals=0, team_conceded=0, touches=0, kicks=0, distance=0,
                                       matches=0, first_seen=m['time'], last_seen=m['time'], fastest_goal=None))
        red_avg = sum(players[n]['rating'] for n in red) / len(red)
        blue_avg = sum(players[n]['rating'] for n in blue) / len(blue)
        rs, bs = m['score']['red'], m['score']['blue']
        ch, wc = rating_change(red_avg, blue_avg, rs, bs, m['endTime'], len(red))
        red_won = rs > bs
        for team, names, delta, won, gf, ga in (('red', red, ch, red_won, rs, bs), ('blue', blue, -ch, not red_won, bs, rs)):
            for n in names:
                p = players[n]
                before = p['rating']
                p['rating'] += delta
                p['wins' if won else 'losses'] += 1
                p['team_goals'] += gf; p['team_conceded'] += ga; p['matches'] += 1; p['last_seen'] = m['time']
                st = m['players'].get(n, {})
                p['touches'] += st.get('touches', 0); p['kicks'] += st.get('kicks', 0); p['distance'] += st.get('distance', 0)
                if p['rating'] > p['peak']:
                    p['peak'], p['peak_time'] = p['rating'], m['time']
                cur.execute('INSERT INTO snapshots VALUES(?,?,?,?,?,?,?,?)', (m['id'], seq, m['time'], n, team, before, p['rating'], int(won)))
        for g in m['goals']:
            sc = g['scorer']
            if sc in players:
                players[sc]['goals'] += 1
                if g['travelTime'] is not None and g['side'] == ('red' if sc in red else 'blue'):
                    ft = players[sc]['fastest_goal']
                    players[sc]['fastest_goal'] = g['speed'] if ft is None else max(ft, g['speed'])
            if g['assist'] in players:
                players[g['assist']]['assists'] += 1
            sp = g['shotPlace'] or {}
            cur.execute('INSERT INTO goals VALUES(?,?,?,?,?,?,?,?,?,?,?)', (m['id'], seq, m['time'], sc, g['assist'], g['side'],
                        g['speed'], g['time'], g['travelTime'], sp.get('x'), sp.get('y')))
        cur.execute('INSERT INTO matches VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)', (m['id'], seq, m['time'], m['startTime'], m['endTime'],
                    rs, bs, red_avg, blue_avg, ch, wc, json.dumps(m['goals']),
                    json.dumps({'red': red, 'blue': blue, 'stats': m['players']})))
    cols = ['name', 'rating', 'peak', 'peak_time', 'wins', 'losses', 'goals', 'assists', 'team_goals', 'team_conceded',
            'touches', 'kicks', 'distance', 'matches', 'first_seen', 'last_seen', 'fastest_goal']
    for p in players.values():
        cur.execute(f'INSERT INTO players VALUES({",".join("?" * len(cols))})', [p[c] for c in cols])
    load_archive(cur)
    cur.execute('INSERT INTO meta VALUES(?,?)', ('build', json.dumps({'replays': len(ms), 'matches': seq, 'skipped': skipped})))
    con.commit(); con.close()
    os.replace(DB + '.tmp', DB)
    print(json.dumps({'replays': len(ms), 'matches': seq, 'players': len(players), 'skipped': skipped}))


if __name__ == '__main__':
    main()
