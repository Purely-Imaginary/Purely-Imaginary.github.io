#!/usr/bin/env python3
"""Write the API's responses as static files: the whole static archive the showcase reads.

  python3 export.py <outDir>      -> outDir/summary.json, players.json, player/<name>.json, match/<id>.json, ...
Every match's position track is copied gzipped (~120 KB each); the page un-gzips it.
"""
import gzip, json, os, shutil, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import server as S
from aliases import ALIASES, canon


def w(out, rel, obj):
    f = os.path.join(out, rel)
    os.makedirs(os.path.dirname(f), exist_ok=True)
    with open(f, 'w') as fh:
        json.dump(obj, fh, separators=(',', ':'))


def main(out):
    if os.path.isdir(out):
        shutil.rmtree(out)
    summ = S.summary()
    w(out, 'summary.json', {**summ, 'snapshot': True})
    w(out, 'players.json', S.players())
    w(out, 'ratings.json', S.ratings())
    w(out, 'seasons.json', S.seasons())
    w(out, 'records.json', S.records())
    # shots come from three stadium sizes; normalise each to the huge pitch the shot map draws
    STAD = {'classic': (370, 170), 'big': (550, 240), 'huge': (700, 320)}
    size = {}
    for m in S.rows('SELECT id FROM matches'):
        src = os.path.join(S.TRACKS, m['id'] + '.json.gz')
        if os.path.exists(src):
            my = max(abs(f[4]) for f in json.loads(gzip.decompress(open(src, 'rb').read()))['frames'])
            size[m['id']] = STAD['classic' if my < 200 else 'big' if my < 280 else 'huge']
    for p in S.rows('SELECT name FROM players'):
        d = S.player(p['name'])
        for sh in d.get('shots', []):
            fx, fy = size.get(sh['match_id'], STAD['huge'])
            sh['x'] = round(sh['x'] * 700 / fx, 1); sh['y'] = round(sh['y'] * 320 / fy, 1)
        w(out, f"player/{p['name']}.json", d)
    for m in S.rows('SELECT id FROM matches'):
        w(out, f"match/{m['id']}.json", S.match(m['id']))
    w(out, 'matches.json', S.matches(limit=100000))
    os.makedirs(os.path.join(out, 'track'), exist_ok=True)
    for m in S.rows('SELECT id FROM matches'):
        src = os.path.join(S.TRACKS, m['id'] + '.json.gz')
        if os.path.exists(src):
            dst = os.path.join(out, 'track', m['id'] + '.json.gz')
            raw = open(src, 'rb').read()
            tr = json.loads(gzip.decompress(raw))
            if any(p['name'] in ALIASES for p in tr['players']):
                for p in tr['players']:
                    p['name'] = canon(p['name'])
                raw = gzip.compress(json.dumps(tr, separators=(',', ':')).encode(), 9)
            open(dst, 'wb').write(raw)
    print('exported', sum(len(f) for _, _, f in os.walk(out)), 'files to', out)


if __name__ == '__main__':
    main(sys.argv[1])
