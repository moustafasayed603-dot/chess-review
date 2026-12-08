// api.js — import routes for chess.com and Lichess public APIs, plus PGN text.
import { parsePgn } from './chess.js';

const CHESSCOM = 'https://api.chess.com/pub';
const LICHESS = 'https://lichess.org/api';

async function jsonFetch(url) {
  const res = await fetch(url, { headers: { Accept: 'application/json' } });
  if (res.status === 404) throw new Error('not-found');
  if (!res.ok) throw new Error('http-' + res.status);
  return res.json();
}

export async function checkChessCom(username) {
  const u = String(username || '').trim().toLowerCase();
  if (!u) throw new Error('empty');
  const data = await jsonFetch(CHESSCOM + '/player/' + encodeURIComponent(u));
  return { username: data.username, name: data.name || '', url: data.url, country: data.country || '' };
}

export async function checkLichess(username) {
  const u = String(username || '').trim();
  if (!u) throw new Error('empty');
  const data = await jsonFetch(LICHESS + '/user/' + encodeURIComponent(u));
  return { username: data.username, url: data.url, perfs: data.perfs || {}, createdAt: data.createdAt, count: data.count || {} };
}

// chess.com: archives -> last N months -> games -> PGN per game
export async function fetchChessComGames(username, max = 10) {
  const u = String(username || '').trim().toLowerCase();
  if (!u) return [];
  const archives = await jsonFetch(CHESSCOM + '/player/' + encodeURIComponent(u) + '/games/archives');
  const months = (archives.archives || []).slice(-2).reverse();
  const games = [];
  for (const monthUrl of months) {
    let data;
    try { data = await jsonFetch(monthUrl); } catch (e) { continue; }
    const list = (data.games || []).slice().reverse();
    for (const g of list) {
      if (!g.pgn) continue;
      const parsed = parsePgn(g.pgn)[0];
      if (!parsed) continue;
      games.push({
        id: 'cc-' + (g.uuid || g.url),
        source: 'chess.com',
        url: g.url || '',
        pgn: g.pgn,
        timeClass: g.time_class || '',
        timeControl: g.time_control || '',
        endTime: g.end_time || 0,
        parsed,
      });
      if (games.length >= max) return games;
    }
  }
  return games;
}

// Lichess: PGN export endpoint (CORS open)
export async function fetchLichessGames(username, max = 10) {
  const u = String(username || '').trim();
  if (!u) return [];
  const url = LICHESS + '/games/user/' + encodeURIComponent(u) + '?max=' + max + '&clocks=true&opening=true&tags=true';
  const res = await fetch(url, { headers: { Accept: 'application/x-chess-pgn' } });
  if (res.status === 404) throw new Error('not-found');
  if (!res.ok) throw new Error('http-' + res.status);
  const text = await res.text();
  const parsedGames = parsePgn(text);
  return parsedGames.map((parsed, i) => {
    const id = parsed.headers.GameId || parsed.headers.Site || ('li-' + i);
    return {
      id: 'li-' + id,
      source: 'lichess',
      url: parsed.headers.Site || '',
      pgn: '',
      timeClass: parsed.headers.Event || '',
      timeControl: parsed.headers.TimeControl || '',
      endTime: Date.parse((parsed.headers.UTCDate || '1970.01.01').replace(/\./g, '-') + 'T' + (parsed.headers.UTCTime || '00:00:00') + 'Z') || 0,
      parsed,
    };
  });
}

export function gamesFromPgnText(text) {
  return parsePgn(text).map((parsed, i) => ({
    id: 'pgn-' + hash(text + i),
    source: 'pgn',
    url: parsed.headers.Site || '',
    pgn: '',
    timeClass: parsed.headers.Event || '',
    timeControl: parsed.headers.TimeControl || '',
    endTime: Date.parse((parsed.headers.UTCDate || parsed.headers.Date || '1970.01.01').replace(/\./g, '-') + 'T' + (parsed.headers.UTCTime || '00:00:00') + 'Z') || Date.now(),
    parsed,
  }));
}

function hash(s) {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}
