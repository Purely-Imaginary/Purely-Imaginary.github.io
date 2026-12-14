import { useEffect } from 'react';
import { BrowserRouter, NavLink, Route, Routes, useLocation } from 'react-router-dom';
import { Balance, Home, Match, Matches, Player, Players, Seasons } from './pages';
import { About } from './about';

function SourcePill() {
  return <span className="pill archive" title="The league ended in 2021. Every number here is a static file built from the recovered replays."><i />Archive · 2020–2021</span>;
}

function ScrollTop() {
  const { pathname } = useLocation();
  useEffect(() => { window.scrollTo({ top: 0 }); }, [pathname]);
  return null;
}

export default function App() {
  return (
    <BrowserRouter basename={import.meta.env.BASE_URL}>
      <ScrollTop />
      <nav className="top">
        <NavLink to="/" className="brand" end><span className="whistle" aria-hidden>●</span>Referee</NavLink>
        <div className="links">
          <NavLink to="/players">Players</NavLink>
          <NavLink to="/matches">Matches</NavLink>
          <NavLink to="/seasons">Seasons</NavLink>
          <NavLink to="/balance">Balance</NavLink>
          <NavLink to="/about">About</NavLink>
        </div>
        <SourcePill />
      </nav>
      <main>
        <Routes>
          <Route path="/" element={<Home />} />
          <Route path="/players" element={<Players />} />
          <Route path="/player/:name" element={<Player />} />
          <Route path="/matches" element={<Matches />} />
          <Route path="/match/:id" element={<Match />} />
          <Route path="/balance" element={<Balance />} />
          <Route path="/seasons" element={<Seasons />} />
          <Route path="/about" element={<About />} />
          <Route path="*" element={<div className="page"><h1>Off the pitch</h1><p>That page does not exist.</p></div>} />
        </Routes>
      </main>
      <footer>
        <p>Built by <a href="https://github.com/Purely-Imaginary" target="_blank" rel="noreferrer">Amadeusz Opac</a> · 2018–2026 ·
          <a href="https://github.com/Purely-Imaginary/Purely-Imaginary.github.io" target="_blank" rel="noreferrer"> source</a></p>
        <p className="fine">Haxball is a game by Mario Carbajal; replays decoded with the community haxball-chameleon parser. Player names are in-game nicknames.</p>
      </footer>
    </BrowserRouter>
  );
}
