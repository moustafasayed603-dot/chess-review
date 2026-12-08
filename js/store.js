// store.js — settings and reviewed games kept on the phone.
const S = 'cr.settings.v1';
const R = 'cr.review.';
const IDX = 'cr.index.v1';

const DEFAULTS = {
  chesscom: 'BlackAngel603',
  lichess: 'BlackAngel603',
  endgameai: 'BlackAngel',
  engine: 'lite',
  depth: 12,
  autoReview: true,
  orientation: 'w',
};

function safeGet(key) {
  try { return localStorage.getItem(key); } catch (e) { return null; }
}
function safeSet(key, value) {
  try { localStorage.setItem(key, value); return true; } catch (e) { return false; }
}

export function loadSettings() {
  const raw = safeGet(S);
  if (!raw) return { ...DEFAULTS };
  try { return { ...DEFAULTS, ...JSON.parse(raw) }; } catch (e) { return { ...DEFAULTS }; }
}

export function saveSettings(s) {
  safeSet(S, JSON.stringify(s));
}

export function listReviews() {
  const raw = safeGet(IDX);
  if (!raw) return [];
  try { return JSON.parse(raw) || []; } catch (e) { return []; }
}

function saveIndex(list) {
  safeSet(IDX, JSON.stringify(list));
}

export function getReview(id) {
  const raw = safeGet(R + id);
  if (!raw) return null;
  try { return JSON.parse(raw); } catch (e) { return null; }
}

export function putReview(review, meta) {
  const entry = {
    id: review.id,
    source: review.source,
    url: review.url,
    date: review.date,
    white: review.white,
    black: review.black,
    result: review.result,
    opening: review.opening ? review.opening.name : '',
    whiteAccuracy: review.white_summary ? review.white_summary.accuracy : null,
    blackAccuracy: review.black_summary ? review.black_summary.accuracy : null,
    moves: review.moves.length,
    createdAt: review.createdAt,
    ...meta,
  };
  // store the full review, trimming what the list view does not need
  const ok = safeSet(R + review.id, JSON.stringify(review));
  if (!ok) {
    // free space: drop the oldest review body, keep the index entry flagged
    const idx = listReviews().filter((x) => x.id !== review.id).sort((a, b) => a.createdAt - b.createdAt);
    if (idx.length) {
      try { localStorage.removeItem(R + idx[0].id); } catch (e) {}
      safeSet(R + review.id, JSON.stringify(review));
    }
  }
  const list = listReviews().filter((x) => x.id !== review.id);
  list.unshift(entry);
  saveIndex(list.slice(0, 200));
  return entry;
}

export function removeReview(id) {
  try { localStorage.removeItem(R + id); } catch (e) {}
  saveIndex(listReviews().filter((x) => x.id !== id));
}

export function clearAllReviews() {
  for (const e of listReviews()) {
    try { localStorage.removeItem(R + e.id); } catch (err) {}
  }
  saveIndex([]);
}

export function storageSize() {
  let bytes = 0;
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      const v = localStorage.getItem(k) || '';
      bytes += k.length + v.length;
    }
  } catch (e) {}
  return bytes;
}

// Reviewed games index merged with a freshly synced list of remote games.
export function mergeGameLists(remote, index) {
  const byId = {};
  for (const r of index) byId[r.id] = { ...r, reviewed: true };
  const out = [];
  for (const g of remote) {
    const known = byId[g.id];
    out.push({
      id: g.id,
      source: g.source,
      url: g.url,
      date: g.parsed ? (g.parsed.headers.UTCDate || g.parsed.headers.Date || '') : '',
      endTime: g.endTime,
      white: g.parsed ? g.parsed.headers.White : '',
      black: g.parsed ? g.parsed.headers.Black : '',
      whiteElo: g.parsed ? g.parsed.headers.WhiteElo : '',
      blackElo: g.parsed ? g.parsed.headers.BlackElo : '',
      result: g.parsed ? g.parsed.result : '',
      timeControl: g.timeControl,
      moves: g.parsed ? g.parsed.moves.length : 0,
      reviewed: !!known,
      accuracy: known ? (known.whiteAccuracy || known.blackAccuracy || null) : null,
      _game: g,
    });
  }
  // keep reviewed games that are not in the remote window
  for (const r of index) {
    if (!out.some((o) => o.id === r.id)) {
      out.push({ ...r, reviewed: true, _game: null });
    }
  }
  return out.sort((a, b) => (b.endTime || 0) - (a.endTime || 0));
}
