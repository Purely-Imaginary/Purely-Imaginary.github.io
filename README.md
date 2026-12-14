# Referee

An office Haxball league (2018–2022), revived in 2026 as a showcase.

**Live:** https://purely-imaginary.github.io/

- 724 binary `.hbr2` replays recovered from git history; 705 decode, 698 rated matches, 27 players.
- `backend/ingest.js` streams each replay through the original haxball-chameleon parser and a port of referee-v2's goal, assist and touch detection.
- `backend/build.py` recomputes ELO exactly as referee-v2 did (K=250, start 1000) into SQLite.
- `backend/server.py` is a stdlib JSON API, served from a homelab over Tailscale Funnel.
- `web/` is Vite + React 19 + TypeScript. The hero replays a real match on canvas. If the API is unreachable, the site falls back to a static snapshot in `public/data`.

Earlier versions: [referee](https://github.com/Purely-Imaginary/referee) (Flask), referee-node, referee-angular, [referee-go](https://github.com/Purely-Imaginary/referee-go), [referee-v2](https://github.com/Purely-Imaginary/referee-v2) (Symfony).

Haxball is a game by Mario Carbajal. Player names are in-game nicknames.
