// chess.js — self-contained chess rules core for the review app.
// Board: array of 64, index 0 = a1, 63 = h8. Pieces: 'P','N','B','R','Q','K' white, lowercase black.

export const FILES = 'abcdefgh';
export const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

export function sqName(i) { return FILES[i & 7] + ((i >> 3) + 1); }
export function sqIndex(name) {
  const f = FILES.indexOf(name[0]);
  const r = parseInt(name[1], 10) - 1;
  if (f < 0 || r < 0 || r > 7) return -1;
  return r * 8 + f;
}
const isWhite = (p) => p && p === p.toUpperCase();
const colorOf = (p) => (p ? (p === p.toUpperCase() ? 'w' : 'b') : null);
const other = (c) => (c === 'w' ? 'b' : 'w');

export function parseFen(fen) {
  const parts = fen.trim().split(/\s+/);
  const board = new Array(64).fill(null);
  let i = 56;
  for (const ch of parts[0]) {
    if (ch === '/') { i -= 16; continue; }
    if (/\d/.test(ch)) { i += parseInt(ch, 10); continue; }
    board[i++] = ch;
  }
  return {
    board,
    turn: parts[1] || 'w',
    castling: parts[2] === '-' ? '' : (parts[2] || ''),
    ep: parts[3] && parts[3] !== '-' ? sqIndex(parts[3]) : null,
    half: parseInt(parts[4] || '0', 10),
    full: parseInt(parts[5] || '1', 10),
  };
}

export function toFen(pos) {
  let out = '';
  for (let r = 7; r >= 0; r--) {
    let empty = 0;
    for (let f = 0; f < 8; f++) {
      const p = pos.board[r * 8 + f];
      if (!p) { empty++; continue; }
      if (empty) { out += empty; empty = 0; }
      out += p;
    }
    if (empty) out += empty;
    if (r) out += '/';
  }
  return [
    out,
    pos.turn,
    pos.castling || '-',
    pos.ep === null ? '-' : sqName(pos.ep),
    pos.half,
    pos.full,
  ].join(' ');
}

export function clonePos(pos) {
  return { board: pos.board.slice(), turn: pos.turn, castling: pos.castling, ep: pos.ep, half: pos.half, full: pos.full };
}

const KNIGHT_D = [[1, 2], [2, 1], [2, -1], [1, -2], [-1, -2], [-2, -1], [-2, 1], [-1, 2]];
const KING_D = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]];
const BISHOP_D = [[1, 1], [1, -1], [-1, 1], [-1, -1]];
const ROOK_D = [[1, 0], [-1, 0], [0, 1], [0, -1]];
const QUEEN_D = BISHOP_D.concat(ROOK_D);

function onBoard(f, r) { return f >= 0 && f < 8 && r >= 0 && r < 8; }

export function isAttacked(pos, sq, by) {
  const b = pos.board;
  const f = sq & 7, r = sq >> 3;
  // pawns
  const pawnDir = by === 'w' ? -1 : 1; // a white pawn on (f±1, r+pawnDir) attacks sq
  for (const df of [-1, 1]) {
    const nf = f + df, nr = r + pawnDir;
    if (onBoard(nf, nr)) {
      const p = b[nr * 8 + nf];
      if (p && colorOf(p) === by && p.toLowerCase() === 'p') return true;
    }
  }
  for (const [df, dr] of KNIGHT_D) {
    const nf = f + df, nr = r + dr;
    if (!onBoard(nf, nr)) continue;
    const p = b[nr * 8 + nf];
    if (p && colorOf(p) === by && p.toLowerCase() === 'n') return true;
  }
  for (const [df, dr] of KING_D) {
    const nf = f + df, nr = r + dr;
    if (!onBoard(nf, nr)) continue;
    const p = b[nr * 8 + nf];
    if (p && colorOf(p) === by && p.toLowerCase() === 'k') return true;
  }
  for (const [df, dr] of BISHOP_D) {
    let nf = f + df, nr = r + dr;
    while (onBoard(nf, nr)) {
      const p = b[nr * 8 + nf];
      if (p) {
        if (colorOf(p) === by && (p.toLowerCase() === 'b' || p.toLowerCase() === 'q')) return true;
        break;
      }
      nf += df; nr += dr;
    }
  }
  for (const [df, dr] of ROOK_D) {
    let nf = f + df, nr = r + dr;
    while (onBoard(nf, nr)) {
      const p = b[nr * 8 + nf];
      if (p) {
        if (colorOf(p) === by && (p.toLowerCase() === 'r' || p.toLowerCase() === 'q')) return true;
        break;
      }
      nf += df; nr += dr;
    }
  }
  return false;
}

export function kingSquare(pos, color) {
  const k = color === 'w' ? 'K' : 'k';
  for (let i = 0; i < 64; i++) if (pos.board[i] === k) return i;
  return -1;
}

export function inCheck(pos, color) {
  const c = color || pos.turn;
  const k = kingSquare(pos, c);
  return k >= 0 && isAttacked(pos, k, other(c));
}

function pushPawnMoves(pos, from, moves) {
  const b = pos.board;
  const p = b[from];
  const white = p === 'P';
  const dir = white ? 8 : -8;
  const startRank = white ? 1 : 6;
  const promoRank = white ? 7 : 0;
  const one = from + dir;
  if (one >= 0 && one < 64 && !b[one]) {
    if ((one >> 3) === promoRank) {
      for (const q of 'QRBN') moves.push({ from, to: one, piece: p, captured: null, promo: white ? q : q.toLowerCase() });
    } else {
      moves.push({ from, to: one, piece: p, captured: null, promo: null });
      const two = from + 2 * dir;
      if ((from >> 3) === startRank && !b[two]) moves.push({ from, to: two, piece: p, captured: null, promo: null, double: true });
    }
  }
  const f = from & 7;
  for (const df of [-1, 1]) {
    const nf = f + df;
    if (nf < 0 || nf > 7) continue;
    const to = from + dir + df;
    if (to < 0 || to > 63) continue;
    const target = b[to];
    if (target && colorOf(target) !== colorOf(p)) {
      if ((to >> 3) === promoRank) {
        for (const q of 'QRBN') moves.push({ from, to, piece: p, captured: target, promo: white ? q : q.toLowerCase() });
      } else {
        moves.push({ from, to, piece: p, captured: target, promo: null });
      }
    } else if (!target && pos.ep === to) {
      moves.push({ from, to, piece: p, captured: white ? 'p' : 'P', promo: null, ep: true });
    }
  }
}

export function pseudoMoves(pos, color) {
  const c = color || pos.turn;
  const b = pos.board;
  const moves = [];
  for (let i = 0; i < 64; i++) {
    const p = b[i];
    if (!p || colorOf(p) !== c) continue;
    const t = p.toLowerCase();
    const f = i & 7, r = i >> 3;
    if (t === 'p') { pushPawnMoves(pos, i, moves); continue; }
    if (t === 'n' || t === 'k') {
      for (const [df, dr] of (t === 'n' ? KNIGHT_D : KING_D)) {
        const nf = f + df, nr = r + dr;
        if (!onBoard(nf, nr)) continue;
        const to = nr * 8 + nf;
        const target = b[to];
        if (target && colorOf(target) === c) continue;
        moves.push({ from: i, to, piece: p, captured: target || null, promo: null });
      }
      if (t === 'k') {
        // castling
        const home = c === 'w' ? 0 : 56;
        if (i === home + 4 && !isAttacked(pos, i, other(c))) {
          const kSide = c === 'w' ? 'K' : 'k';
          const qSide = c === 'w' ? 'Q' : 'q';
          if (pos.castling.includes(kSide) && !b[home + 5] && !b[home + 6] && b[home + 7] && b[home + 7].toLowerCase() === 'r'
            && !isAttacked(pos, home + 5, other(c)) && !isAttacked(pos, home + 6, other(c))) {
            moves.push({ from: i, to: home + 6, piece: p, captured: null, promo: null, castle: 'K' });
          }
          if (pos.castling.includes(qSide) && !b[home + 3] && !b[home + 2] && !b[home + 1] && b[home] && b[home].toLowerCase() === 'r'
            && !isAttacked(pos, home + 3, other(c)) && !isAttacked(pos, home + 2, other(c))) {
            moves.push({ from: i, to: home + 2, piece: p, captured: null, promo: null, castle: 'Q' });
          }
        }
      }
      continue;
    }
    const dirs = t === 'b' ? BISHOP_D : t === 'r' ? ROOK_D : QUEEN_D;
    for (const [df, dr] of dirs) {
      let nf = f + df, nr = r + dr;
      while (onBoard(nf, nr)) {
        const to = nr * 8 + nf;
        const target = b[to];
        if (target && colorOf(target) === c) break;
        moves.push({ from: i, to, piece: p, captured: target || null, promo: null });
        if (target) break;
        nf += df; nr += dr;
      }
    }
  }
  return moves;
}

export function makeMove(pos, mv) {
  const n = clonePos(pos);
  const b = n.board;
  const p = b[mv.from];
  const color = colorOf(p);
  b[mv.from] = null;
  b[mv.to] = mv.promo ? (color === 'w' ? mv.promo.toUpperCase() : mv.promo.toLowerCase()) : p;
  if (mv.ep) {
    const capSq = color === 'w' ? mv.to - 8 : mv.to + 8;
    b[capSq] = null;
  }
  if (mv.castle) {
    const home = color === 'w' ? 0 : 56;
    if (mv.castle === 'K') { b[home + 5] = b[home + 7]; b[home + 7] = null; }
    else { b[home + 3] = b[home]; b[home] = null; }
  }
  // castling rights
  let rights = n.castling;
  const drop = (s) => { rights = rights.replace(s, ''); };
  if (p === 'K') { drop('K'); drop('Q'); }
  if (p === 'k') { drop('k'); drop('q'); }
  if (mv.from === 0 || mv.to === 0) drop('Q');
  if (mv.from === 7 || mv.to === 7) drop('K');
  if (mv.from === 56 || mv.to === 56) drop('q');
  if (mv.from === 63 || mv.to === 63) drop('k');
  n.castling = rights;
  // ep square
  n.ep = null;
  if (p.toLowerCase() === 'p' && Math.abs(mv.to - mv.from) === 16) n.ep = (mv.from + mv.to) / 2;
  // clocks
  n.half = (p.toLowerCase() === 'p' || mv.captured) ? 0 : pos.half + 1;
  n.full = pos.full + (color === 'b' ? 1 : 0);
  n.turn = other(color);
  return n;
}

export function legalMoves(pos, color) {
  const c = color || pos.turn;
  const out = [];
  for (const mv of pseudoMoves(pos, c)) {
    const after = makeMove(pos, mv);
    const k = kingSquare(after, c);
    if (k < 0) continue;
    if (!isAttacked(after, k, other(c))) out.push(mv);
  }
  return out;
}

export function moveToSan(pos, mv, legal) {
  const list = legal || legalMoves(pos);
  const p = pos.board[mv.from];
  const t = p.toLowerCase();
  if (mv.castle) {
    var base = mv.castle === 'K' ? 'O-O' : 'O-O-O';
  } else if (t === 'p') {
    if (mv.captured) base = FILES[mv.from & 7] + 'x' + sqName(mv.to);
    else base = sqName(mv.to);
    if (mv.promo) base += '=' + mv.promo.toUpperCase();
  } else {
    const sameTarget = list.filter((m) => m.to === mv.to && m.from !== mv.from && pos.board[m.from] === p);
    let disamb = '';
    if (sameTarget.length) {
      const sameFile = sameTarget.some((m) => (m.from & 7) === (mv.from & 7));
      const sameRank = sameTarget.some((m) => (m.from >> 3) === (mv.from >> 3));
      if (!sameFile) disamb = FILES[mv.from & 7];
      else if (!sameRank) disamb = String((mv.from >> 3) + 1);
      else disamb = sqName(mv.from);
    }
    base = p.toUpperCase() + disamb + (mv.captured ? 'x' : '') + sqName(mv.to);
  }
  const after = makeMove(pos, mv);
  const opp = after.turn;
  if (inCheck(after, opp)) {
    const replies = legalMoves(after);
    base += replies.length ? '+' : '#';
  }
  return base;
}

export function findMoveBySan(pos, san) {
  const legal = legalMoves(pos);
  const clean = san.replace(/[!?]+$/, '').replace(/[+#]$/, '');
  for (const mv of legal) {
    const s = moveToSan(pos, mv, legal).replace(/[+#]$/, '');
    if (s === clean) return mv;
  }
  // tolerant fallback: normalise castling zeros and long algebraic
  const alt = clean.replace(/0/g, 'O');
  for (const mv of legal) {
    const s = moveToSan(pos, mv, legal).replace(/[+#]$/, '').replace(/0/g, 'O');
    if (s === alt) return mv;
  }
  return null;
}

export function moveToUci(mv) {
  return sqName(mv.from) + sqName(mv.to) + (mv.promo ? mv.promo.toLowerCase() : '');
}

export function uciToMove(pos, uci) {
  if (!uci || uci.length < 4) return null;
  const from = sqIndex(uci.slice(0, 2));
  const to = sqIndex(uci.slice(2, 4));
  const promo = uci[4] ? uci[4].toLowerCase() : null;
  const legal = legalMoves(pos);
  return legal.find((m) => m.from === from && m.to === to && (!promo || (m.promo || '').toLowerCase() === promo)) || null;
}

export function insufficientMaterial(pos) {
  const pieces = pos.board.filter(Boolean).map((p) => p.toLowerCase());
  const counts = {};
  for (const p of pieces) counts[p] = (counts[p] || 0) + 1;
  if (counts.p || counts.r || counts.q) return false;
  const minors = (counts.b || 0) + (counts.n || 0);
  if (minors <= 1) return true;
  if (minors === 2 && (counts.b || 0) === 2) return false; // opposite bishops technically drawn but playable
  return minors <= 2;
}

export function gameStatus(pos, history) {
  const legal = legalMoves(pos);
  if (!legal.length) {
    if (inCheck(pos, pos.turn)) return { over: true, result: pos.turn === 'w' ? '0-1' : '1-0', reason: 'checkmate' };
    return { over: true, result: '1/2-1/2', reason: 'stalemate' };
  }
  if (pos.half >= 100) return { over: true, result: '1/2-1/2', reason: 'fifty-move' };
  if (insufficientMaterial(pos)) return { over: true, result: '1/2-1/2', reason: 'material' };
  if (history && history.length) {
    const key = posKey(pos);
    const reps = history.filter((k) => k === key).length;
    if (reps >= 3) return { over: true, result: '1/2-1/2', reason: 'repetition' };
  }
  return { over: false };
}

export function posKey(pos) {
  return toFen(pos).split(' ').slice(0, 4).join(' ');
}

// ---------- PGN ----------

export function parsePgn(text) {
  const games = [];
  const raw = text.replace(/\r\n?/g, '\n').trim();
  if (!raw) return games;
  // split on blank line before a new [Event or at a new game start
  const chunks = [];
  let current = '';
  const lines = raw.split('\n');
  let inMoves = false;
  for (const line of lines) {
    const isHeader = /^\s*\[[A-Za-z]+\s+"/.test(line);
    if (isHeader && inMoves && current.trim()) {
      chunks.push(current);
      current = '';
      inMoves = false;
    }
    if (!isHeader && line.trim()) inMoves = true;
    current += line + '\n';
  }
  if (current.trim()) chunks.push(current);
  for (const chunk of chunks) {
    const g = parseOnePgn(chunk);
    if (g && g.moves.length) games.push(g);
  }
  return games;
}

function parseOnePgn(chunk) {
  const headers = {};
  let body = '';
  const lines = chunk.split('\n');
  for (const line of lines) {
    const m = line.match(/^\s*\[([A-Za-z0-9_]+)\s+"((?:[^"\\]|\\.)*)"\]\s*$/);
    if (m) { headers[m[1]] = m[2].replace(/\\"/g, '"').replace(/\\\\/g, '\\'); continue; }
    body += line + '\n';
  }
  // strip variations (balanced parens), keep comments for clock parsing
  let clean = '';
  let depth = 0;
  const comments = [];
  for (let i = 0; i < body.length; i++) {
    const ch = body[i];
    if (ch === '(') { depth++; continue; }
    if (ch === ')') { depth = Math.max(0, depth - 1); continue; }
    if (depth) continue;
    if (ch === '{') {
      const end = body.indexOf('}', i);
      const c = end === -1 ? body.slice(i + 1) : body.slice(i + 1, end);
      comments.push(c);
      clean += ' {' + c + '} ';
      i = end === -1 ? body.length : end;
      continue;
    }
    if (ch === ';') { const nl = body.indexOf('\n', i); i = nl === -1 ? body.length : nl; continue; }
    clean += ch;
  }
  const tokens = (clean.match(/\{[^}]*\}|[^\s{}]+/g) || []);
  let pos = parseFen(START_FEN);
  if (headers.FEN) {
    try { pos = parseFen(headers.FEN); } catch (e) { /* ignore */ }
  }
  const moves = [];
  const history = [posKey(pos)];
  const clocks = [];
  let pendingClock = null;
  let result = headers.Result || '*';
  for (const tok of tokens) {
    if (tok.startsWith('{')) {
      const c = tok.slice(1, -1);
      const clk = c.match(/\[%clk\s+(\d+):(\d+):(\d+(?:\.\d+)?)\]/);
      if (clk) {
        const secs = (+clk[1]) * 3600 + (+clk[2]) * 60 + parseFloat(clk[3]);
        if (moves.length) moves[moves.length - 1].clock = secs; else pendingClock = secs;
      }
      continue;
    }
    if (/^\$\d+$/.test(tok)) continue;
    if (/^\d+\.+$/.test(tok)) continue;
    if (/^(\d+\.\.\.)$/.test(tok)) continue;
    if (/^(1-0|0-1|1\/2-1\/2|\*)$/.test(tok)) { result = tok; break; }
    let san = tok.replace(/^\d+\.\.\./, '').replace(/^\d+\./, '');
    if (!san) continue;
    const mv = findMoveBySan(pos, san);
    if (!mv) { break; }
    const fenBefore = toFen(pos);
    const clock = pendingClock; pendingClock = null;
    const mvSan = moveToSan(pos, mv);
    const next = makeMove(pos, mv);
    moves.push({ san: mvSan, uci: moveToUci(mv), from: mv.from, to: mv.to, promo: mv.promo || null, fenBefore, fenAfter: toFen(next), clock, color: pos.turn });
    history.push(posKey(next));
    pos = next;
  }
  const finalStatus = gameStatus(pos, history);
  return {
    headers,
    moves,
    result: finalStatus.over ? finalStatus.result : result,
    finalFen: toFen(pos),
    termination: finalStatus.reason || headers.Termination || '',
    clocks,
  };
}

export function moveNumberLabel(index) {
  const n = Math.floor(index / 2) + 1;
  return index % 2 === 0 ? n + '.' : n + '...';
}
