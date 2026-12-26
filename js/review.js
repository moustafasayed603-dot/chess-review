// review.js — turns a parsed game plus engine evaluations into a full review.
import { parseFen, toFen, legalMoves, uciToMove, moveToSan, makeMove, inCheck } from './chess.js';

export const GRADE_LABEL = {
  brilliant: 'نقلة عبقرية',
  great: 'نقلة رائعة',
  only: 'النقلة الوحيدة',
  book: 'من الكتاب',
  best: 'أفضل نقلة',
  excellent: 'ممتاز',
  good: 'جيد',
  miss: 'فرصة ضائعة',
  inaccuracy: 'عدم دقة',
  mistake: 'خطأ',
  blunder: 'خطأ فادح',
  tricky: 'نقلة ماكرة',
};

export const GRADE_ORDER = ['brilliant', 'great', 'only', 'book', 'best', 'excellent', 'good', 'tricky', 'miss', 'inaccuracy', 'mistake', 'blunder'];

export const GRADE_COLOR = {
  brilliant: '#1fc7d4',
  great: '#6f9fd8',
  only: '#b39ddb',
  book: '#c9a06a',
  best: '#4ea8ff',
  excellent: '#2ecc9b',
  good: '#8bc34a',
  miss: '#e0567a',
  inaccuracy: '#e8c547',
  mistake: '#ef8b3c',
  blunder: '#e0524a',
  tricky: '#e07ab8',
};

// Opening book: position (first four FEN fields) -> moves that are theory there.
// Built from the CC0 Lichess chess-openings set (3.8k lines, to move 10).
let BOOK = null;
let bookPromise = null;

export function loadBook() {
  if (BOOK) return Promise.resolve(BOOK);
  if (!bookPromise) {
    let url = 'data/book.json';
    try { url = new URL('data/book.json', document.baseURI).href; } catch (e) { /* node */ }
    bookPromise = fetch(url).then((r) => (r.ok ? r.json() : {})).then((o) => { BOOK = o || {}; return BOOK; })
      .catch(() => { BOOK = {}; return BOOK; });
  }
  return bookPromise;
}

export function bookHas(fenBefore, uci) {
  if (!BOOK || !uci) return false;
  const key = String(fenBefore || '').split(' ').slice(0, 4).join(' ');
  const v = BOOK[key];
  return !!v && (' ' + v + ' ').indexOf(' ' + uci + ' ') >= 0;
}

const PIECE_VALUE = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };

function materialFor(pos, color) {
  let sum = 0;
  for (let i = 0; i < 64; i++) {
    const p = pos.board[i];
    if (!p) continue;
    const white = p === p.toUpperCase();
    if ((color === 'w') === white) sum += PIECE_VALUE[p.toLowerCase()] || 0;
  }
  return sum;
}

// A sacrifice is material given up inside the engine's own best line: the mover is
// down at least two points after the move and the opponent's reply.
function sacrificeInLine(fenBefore, pv, mover) {
  if (!pv || pv.length < 2) return false;
  try {
    const other = mover === 'w' ? 'b' : 'w';
    let pos = parseFen(fenBefore);
    const net = (p) => materialFor(p, mover) - materialFor(p, other);
    const start = net(pos);
    const steps = Math.min(4, pv.length);
    let dropAfterReply = null, dropAtEnd = null;
    for (let i = 0; i < steps; i++) {
      const mv = uciToMove(pos, pv[i]);
      if (!mv) return false;
      pos = makeMove(pos, mv);
      if (i === 1) dropAfterReply = start - net(pos);
      if (i === steps - 1) dropAtEnd = start - net(pos);
    }
    // Net material is down 2+ after the reply and still down 2+ at the end of the line.
    return dropAfterReply >= 2 && dropAtEnd >= 2 && steps >= 3;
  } catch (e) {
    return false;
  }
}

function harmonicMean(values) {
  if (!values.length) return 0;
  let sum = 0;
  for (const v of values) sum += 1 / Math.max(20, v);
  return values.length / sum;
}

export function winPercent(cp) {
  const c = Math.max(-1000, Math.min(1000, cp));
  return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * c)) - 1);
}

export function accuracyFromDrop(winBefore, winAfter) {
  const drop = Math.max(0, winBefore - winAfter);
  return Math.max(0, Math.min(100, 103.1668 * Math.exp(-0.04354 * drop) - 3.1669));
}

// Accuracy -> estimated rating. Piecewise-linear, monotone, clamped.
const ACC_RATING = [[96, 2500], [93, 2200], [90, 2000], [87, 1850], [84, 1720], [81, 1600], [78, 1490], [75, 1400], [72, 1310], [69, 1230], [66, 1150], [63, 1080], [60, 1010], [55, 900], [50, 800], [45, 710], [40, 640], [0, 450]];

export function ratingFromAccuracy(acc) {
  if (acc === null || acc === undefined || isNaN(acc)) return null;
  const t = ACC_RATING;
  if (acc >= t[0][0]) return t[0][1];
  for (let i = 0; i < t.length - 1; i++) {
    const [a1, r1] = t[i];
    const [a2, r2] = t[i + 1];
    if (acc <= a1 && acc >= a2) {
      const f = (acc - a2) / (a1 - a2);
      return Math.round(r2 + f * (r1 - r2));
    }
  }
  return t[t.length - 1][1];
}

export function materialCount(fen) {
  const pos = parseFen(fen);
  let w = 0, b = 0, nonPawn = 0;
  for (const p of pos.board) {
    if (!p) continue;
    const v = PIECE_VALUE[p.toLowerCase()] || 0;
    if (p.toLowerCase() !== 'p' && p.toLowerCase() !== 'k') nonPawn += v;
    if (p === p.toUpperCase()) w += v; else b += v;
  }
  return { w, b, nonPawn };
}

function phaseFor(fen, ply) {
  const { nonPawn } = materialCount(fen);
  if (nonPawn <= 13) return 'endgame';
  if (ply < 20) return 'opening';
  return 'middlegame';
}

function clampCp(cp) { return Math.max(-1500, Math.min(1500, cp)); }

// True when the position after this move is checkmate: no legal move and the king is in
// check. Stockfish has no score for a mated position (it answers "mate 0"), so the move
// that delivers mate would otherwise look like a huge loss.
function deliversCheckmate(fenAfter) {
  try {
    const pos = parseFen(fenAfter);
    return legalMoves(pos).length === 0 && inCheck(pos, pos.turn);
  } catch (e) { return false; }
}

function evalToCp(ev, turn) {
  // returns centipawns from White's point of view, plus mate info
  if (!ev) return { cp: 0, mate: null };
  if (ev.mate !== null && ev.mate !== undefined) {
    const m = turn === 'w' ? ev.mate : -ev.mate;
    return { cp: m > 0 ? 10000 - m * 10 : -10000 - m * 10, mate: m };
  }
  const cp = ev.cp || 0;
  return { cp: turn === 'w' ? cp : -cp, mate: null };
}

function gradeFor(loss, isBest, evalBeforeMover) {
  return classifyMove({ loss, isBest, evalBeforeMover });
}

/**
 * Our own move classification. Brilliant / Great / Only Move use the engine's
 * second-best line (MultiPV 2). Tricky is added after the whole game is graded, because
 * it also looks at what the opponent did next.
 */
export function classifyMove(o) {
  const loss = o.loss || 0;
  // Lenient inside already-decided positions so a lost game does not fill with fake blunders.
  const decided = Math.abs(o.evalBeforeMover || 0) > 700;
  const mateBefore = o.mateBefore === undefined || o.mateBefore === null ? null : o.mateBefore;
  const mateAfter = o.mateAfter === undefined || o.mateAfter === null ? null : o.mateAfter;
  const hadMate = mateBefore !== null && mateBefore > 0;
  const keptMate = mateAfter !== null && mateAfter > 0;
  if (o.bookMove && loss <= 40 && !(hadMate && !keptMate)) return 'book';
  // Had a forced mate, no longer has one: a missed win, not just a bad move.
  if (hadMate && !keptMate && loss >= 50) return 'miss';
  // Clearly winning, and the move keeps an edge but throws the win away.
  if (o.winBefore >= 80 && o.winAfter >= 50 && o.winAfter <= 72 && loss >= 80 && !decided) return 'miss';
  const gap = typeof o.gap === 'number' ? o.gap : null;
  const bestCp = typeof o.bestCp === 'number' ? o.bestCp : null;
  const before = typeof o.evalBeforeMover === 'number' ? o.evalBeforeMover : 0;
  const after = typeof o.evalAfterMover === 'number' ? o.evalAfterMover : null;
  const forced = o.legalCount !== undefined && o.legalCount !== null && o.legalCount <= 1;
  // Brilliant: a sound piece sacrifice that is the engine's own best move. The sacrifice
  // has to be the best move, it must not leave you worse, and it must be a real piece
  // (pawn pushes and king moves are not sacrifices). The position only has to be
  // undecided, not still equal: a sacrifice that wins from +6 is still the point of the
  // game, which is how the other reviewers mark it.
  const moverPiece = o.moverPiece || null;
  if (o.sac && o.isBest && !hadMate && !forced && !o.bookMove && loss <= 30 && after !== null && after >= 0 && before >= -100 && before <= 800 && moverPiece !== 'p' && moverPiece !== 'k') return 'brilliant';
  // Great: the only move that keeps a real advantage, in a game still being decided.
  if (gap !== null && gap >= 250 && bestCp !== null && bestCp >= 100 && before <= 700 && !forced) return 'great';
  // Only move: every alternative gives up a chunk of the position. Not counted in a
  // lost game (there it is just the best move) and never for a forced move.
  if (gap !== null && gap >= 150 && bestCp !== null && bestCp >= -150 && before <= 500 && !forced) return 'only';
  if (o.isBest) return 'best';
  if (loss <= 25) return 'excellent';
  if (loss <= 60) return 'good';
  if (loss <= 120) return decided && loss <= 200 ? 'good' : 'inaccuracy';
  if (loss <= 250) return decided ? 'inaccuracy' : 'mistake';
  return decided && loss < 400 ? 'mistake' : 'blunder';
}

const OPENING_BOOK = [
  ['e4 c5', 'الصقلية (Sicilian)'], ['e4 e5 Nf3 Nc6 Bb5', 'الإسبانية (Ruy Lopez)'], ['e4 e5 Nf3 Nc6 Bc4', 'الإيطالية (Italian)'],
  ['e4 e5 Nf3 Nc6 d4', 'الإسكتلندية (Scotch)'], ['e4 e5 Nf3 Nf6', 'الروسية (Petrov)'], ['e4 e5 Nf3 d6', 'الفيلادلفيا'],
  ['e4 e5 f4', 'الملكي (King\u2019s Gambit)'], ['e4 e5 Nc3', 'فيينا (Vienna)'], ['e4 e5', 'اللعبة المفتوحة'],
  ['e4 e6', 'الفرنسية (French)'], ['e4 c6', 'كارو-كان (Caro-Kann)'], ['e4 d5', 'الإسكندنافية (Scandinavian)'],
  ['e4 d6', 'بيرك (Pirc)'], ['e4 Nf6', 'أليخين (Alekhine)'], ['e4 g6', 'الحديثة (Modern)'], ['e4 e5'],
  ['d4 d5 c4 e6', 'غامبيت الملكة المرفوض'], ['d4 d5 c4 c6', 'السافية (Slav)'], ['d4 d5 c4 dxc4', 'غامبيت الملكة المقبول'],
  ['d4 d5 c4', 'غامبيت الملكة'], ['d4 d5 Bf4', 'لندن (London)'], ['d4 d5 Nf3 Nf6 Bf4', 'لندن (London)'],
  ['d4 Nf6 c4 e6 Nc3 Bb4', 'النمر الهندي (Nimzo-Indian)'], ['d4 Nf6 c4 e6', 'الهندية (Indian)'],
  ['d4 Nf6 c4 g6 Nc3 Bg7', 'الملكي الهندي (King\u2019s Indian)'], ['d4 Nf6 c4 g6', 'الهندية الملكية'],
  ['d4 Nf6 c4 c5', 'بنوني (Benoni)'], ['d4 Nf6 c4', 'الهندية'],
  ['d4 f5', 'الهولندية (Dutch)'], ['d4 d5', 'لعبة البيدق الملكة'], ['d4 Nf6', 'الهندية'], ['d4 e6', 'الهندية'],
  ['c4', 'الإنجليزية (English)'], ['Nf3 d5 g3', 'الملكية الهندية الهجومية'], ['Nf3', 'ريتي (Réti)'],
  ['g3', 'الهجوم الهندي الملكي'], ['b3', 'لارسن'], ['f4', 'بيرد (Bird)'], ['b4', 'سوكولسكي'],
  ['e3', 'فان\u2019ت كرويس'], ['d3', 'بيدق الملكة القديم'],
];

export function detectOpening(moves, headers) {
  if (headers && headers.Opening) {
    return { name: headers.Opening, eco: headers.ECO || '' };
  }
  const sans = moves.map((m) => m.san).join(' ');
  let best = null;
  for (const [line, name] of OPENING_BOOK) {
    if (sans.startsWith(line) && (!best || line.length > best.line.length)) best = { line, name };
  }
  return { name: best ? best.name : 'افتتاحية غير معروفة', eco: headers && headers.ECO ? headers.ECO : '' };
}

export function openingFamily(name) {
  return String(name || '').replace(/\(.*?\)/g, '').trim();
}

/**
 * Analyze a game.
 * game: { moves:[{san,uci,fenBefore,fenAfter,color,clock}], headers, result }
 */
export async function reviewGame(game, engine, opts = {}, hooks = {}) {
  const depth = opts.depth || 12;
  await loadBook();
  const positions = game.moves.map((m) => m.fenBefore);
  positions.push(game.finalFen || game.moves[game.moves.length - 1].fenAfter);
  const evals = [];
  for (let i = 0; i < positions.length; i++) {
    if (hooks.shouldStop && hooks.shouldStop()) throw new Error('stopped');
    const fen = positions[i];
    const turn = fen.split(' ')[1];
    const ev = await engine.analyze(fen, depth);
    evals.push({ fen, turn, ...evalToCp(ev, turn), raw: ev });
    if (hooks.onProgress) hooks.onProgress({ done: i + 1, total: positions.length, ply: i });
  }

  // Second pass: ask for the runner-up line only where the player found the engine's
  // best move. Great / Only Move / Brilliant are defined by the gap to that runner-up,
  // so nowhere else needs the extra work.
  const second = new Array(game.moves.length).fill(null);
  if (typeof engine.analyzeLines === 'function') {
    const cands = [];
    for (let i = 0; i < game.moves.length; i++) {
      const b = evals[i];
      if (b && b.raw && b.raw.best && b.raw.best === game.moves[i].uci) cands.push(i);
    }
    for (let k = 0; k < cands.length; k++) {
      if (hooks.shouldStop && hooks.shouldStop()) throw new Error('stopped');
      const i = cands[k];
      if (hooks.onProgress) hooks.onProgress({ done: positions.length, total: positions.length, ply: i, phase: 'second', label: 'الخط الثاني ' + (k + 1) + ' من ' + cands.length });
      try {
        const lines = await engine.analyzeLines(positions[i], depth, 2);
        if (lines && lines.length >= 2) second[i] = lines;
      } catch (e) { /* one position failing must not kill the review */ }
    }
  }

  const moves = game.moves.map((m, i) => {
    const before = evals[i];
    const after = evals[i + 1];
    const mover = m.color;
    const sign = mover === 'w' ? 1 : -1;
    const beforeCp = clampCp(before.cp * sign);
    // A move that mates the opponent is the best possible move: it costs nothing and must
    // never be graded as a missed chance, whatever the engine says about the final position.
    const mateDelivered = deliversCheckmate(m.fenAfter);
    const afterCp = mateDelivered ? beforeCp : clampCp(after.cp * sign);
    const loss = Math.max(0, Math.round(beforeCp - afterCp));
    const isBest = before.raw && before.raw.best && before.raw.best === m.uci;
    const winBefore = winPercent(beforeCp);
    const winAfter = winPercent(afterCp);
    const bookMove = bookHas(m.fenBefore, m.uci);
    let gap = null, altCp = null, sac = false, bestCp = null, altSan = null;
    const lines = second[i];
    if (lines) {
      const c1 = clampCp(evalToCp(lines[0], before.turn).cp * sign);
      const c2 = clampCp(evalToCp(lines[1], before.turn).cp * sign);
      bestCp = c1;
      altCp = c2;
      gap = Math.max(0, Math.round(c1 - c2));
      sac = sacrificeInLine(m.fenBefore, lines[0].pv, mover);
      if (lines[1] && lines[1].best) {
        try {
          const pos2 = parseFen(m.fenBefore);
          const am = uciToMove(pos2, lines[1].best);
          if (am) altSan = moveToSan(pos2, am);
        } catch (e) { altSan = null; }
      }
    }
    let legalCount = null;
    try { legalCount = legalMoves(parseFen(m.fenBefore)).length; } catch (e) { legalCount = null; }
    // The piece that moved (needed so a pawn push or a king move is never called a sacrifice)
    // and whether this move just recaptured on the square the opponent moved to.
    let moverPiece = null;
    try {
      const pos0 = parseFen(m.fenBefore);
      const fromSq = m.uci ? (Number(m.uci[1]) - 1) * 8 + 'abcdefgh'.indexOf(m.uci[0]) : -1;
      const pc = fromSq >= 0 ? pos0.board[fromSq] : null;
      moverPiece = pc ? pc.toLowerCase() : null;
    } catch (e) { moverPiece = null; }
    const prevUci = i > 0 && game.moves[i - 1] ? game.moves[i - 1].uci : null;
    const isRecap = !!(prevUci && m.uci && m.uci.slice(2, 4) === prevUci.slice(2, 4) && m.uci.slice(0, 2) !== prevUci.slice(2, 4));
    const grade = mateDelivered ? 'best' : classifyMove({
      loss, isBest, evalBeforeMover: beforeCp, winBefore, winAfter, bookMove,
      gap, bestCp, sac, altSan, legalCount, evalAfterMover: afterCp,
      mateBefore: before.mate === null || before.mate === undefined ? null : before.mate * sign,
      mateAfter: after.mate === null || after.mate === undefined ? null : after.mate * sign,
    });
    const accuracy = accuracyFromDrop(winBefore, winAfter);
    const phase = phaseFor(m.fenBefore, i);
    // best move in this position, in SAN
    let bestSan = null;
    if (before.raw && before.raw.best) {
      const pos = parseFen(m.fenBefore);
      const bm = uciToMove(pos, before.raw.best);
      if (bm) bestSan = moveToSan(pos, bm);
    }
    return {
      ply: i, san: m.san, uci: m.uci, color: mover, phase,
      evalWhite: before.cp, evalAfterWhite: mateDelivered ? before.cp : after.cp,
      mate: before.mate, mateAfter: mateDelivered ? 0 : after.mate,
      loss, grade, accuracy, book: bookMove,
      gap, altCp, sac, altSan,
      moverPiece, threat: !!sac || /[+#]$/.test(m.san) || (after.mate !== null && after.mate !== undefined && after.mate * sign > 0),
      bestUci: before.raw ? before.raw.best : null, bestSan,
      bestThreat: /[+#]$/.test(bestSan || ''), isRecap,
      clock: m.clock === undefined ? null : m.clock,
      depth: before.raw ? before.raw.depth : depth,
      fenBefore: m.fenBefore, fenAfter: m.fenAfter,
    };
  });

  // Tricky: a move that is only good or slightly inaccurate, yet sets a concrete threat
  // (a sacrifice, a check, or a mate threat) that the engine's own best move does not set,
  // and the opponent then went wrong. That is the "puts your opponent in a hard spot"
  // idea: a trap that worked, not just any check.
  for (let i = 0; i < moves.length - 1; i++) {
    const m = moves[i];
    const next = moves[i + 1];
    if (!m || !next) continue;
    if (m.grade !== 'good' && m.grade !== 'inaccuracy') continue;
    if (!m.threat || m.bestThreat || m.isRecap) continue;
    if (Math.abs((m.color === 'w' ? 1 : -1) * m.evalWhite) > 700) continue;
    if (!['inaccuracy', 'mistake', 'blunder'].includes(next.grade)) continue;
    m.grade = 'tricky';
  }

  const summary = (color) => {
    const own = moves.filter((m) => m.color === color);
    if (!own.length) return null;
    const counts = {};
    for (const k of Object.keys(GRADE_LABEL)) counts[k] = 0;
    let lossSum = 0;
    for (const m of own) { counts[m.grade]++; lossSum += m.loss; }
    const acpl = Math.round(lossSum / own.length);
    // Half plain mean, half harmonic mean (floored): a blunder costs more than a good
    // move wins back, without one collapsed position wiping out the game.
    const accs = own.map((m) => m.accuracy);
    const arith = accs.reduce((a, b) => a + b, 0) / accs.length;
    const accuracy = Math.round(((arith + harmonicMean(accs)) / 2) * 10) / 10;
    return {
      moves: own.length, counts, acpl, accuracy,
      rating: ratingFromAccuracy(Math.round(arith * 10) / 10),
      byPhase: phaseStats(moves, color),
      timePressure: timePressureStats(moves, color),
    };
  };

  const white = summary('w');
  const black = summary('b');
  const opening = detectOpening(game.moves, game.headers || {});
  const endgame = endgameReport(moves, white, black);
  const turningPoints = moves
    .filter((m) => m.grade === 'blunder' || m.grade === 'mistake')
    .sort((a, b) => b.loss - a.loss)
    .slice(0, 5);

  return {
    id: game.id,
    source: game.source,
    url: game.url || '',
    headers: game.headers || {},
    white: game.headers ? (game.headers.White || '') : '',
    black: game.headers ? (game.headers.Black || '') : '',
    whiteElo: game.headers ? game.headers.WhiteElo : '',
    blackElo: game.headers ? game.headers.BlackElo : '',
    result: game.result,
    date: game.headers ? (game.headers.UTCDate || game.headers.Date || '') : '',
    timeControl: game.headers ? (game.headers.TimeControl || '') : '',
    opening,
    depth,
    engine: opts.engineKind || 'lite',
    createdAt: Date.now(),
    moves,
    positions: evals.map((e, i) => ({ ply: i, cp: e.cp, mate: e.mate })),
    white_summary: white,
    black_summary: black,
    endgame,
    turningPoints,
  };
}

function phaseStats(moves, color) {
  const out = {};
  for (const ph of ['opening', 'middlegame', 'endgame']) {
    const own = moves.filter((m) => m.color === color && m.phase === ph);
    if (!own.length) { out[ph] = null; continue; }
    const loss = own.reduce((s, m) => s + m.loss, 0) / own.length;
    const acc = own.reduce((s, m) => s + m.accuracy, 0) / own.length;
    out[ph] = {
      moves: own.length,
      acpl: Math.round(loss),
      accuracy: Math.round(acc * 10) / 10,
      blunders: own.filter((m) => m.grade === 'blunder').length,
      mistakes: own.filter((m) => m.grade === 'mistake').length,
    };
  }
  return out;
}

function timePressureStats(moves, color) {
  const own = moves.filter((m) => m.color === color && typeof m.clock === 'number');
  if (own.length < 6) return null;
  const buckets = { low: { n: 0, loss: 0, blunders: 0 }, mid: { n: 0, loss: 0, blunders: 0 }, high: { n: 0, loss: 0, blunders: 0 } };
  for (const m of own) {
    const b = m.clock <= 15 ? buckets.low : m.clock <= 60 ? buckets.mid : buckets.high;
    b.n++; b.loss += m.loss; if (m.grade === 'blunder') b.blunders++;
  }
  const fmt = (b) => (b.n ? { moves: b.n, acpl: Math.round(b.loss / b.n), blunders: b.blunders } : null);
  return { low: fmt(buckets.low), mid: fmt(buckets.mid), high: fmt(buckets.high) };
}

function endgameReport(moves, white, black) {
  const first = moves.findIndex((m) => m.phase === 'endgame');
  if (first < 0) return { reached: false, startPly: null, startMoveNumber: null, white: null, black: null };
  const eg = moves.slice(first);
  const side = (color) => {
    const own = eg.filter((m) => m.color === color);
    if (!own.length) return null;
    const acc = own.reduce((s, m) => s + m.accuracy, 0) / own.length;
    const acpl = own.reduce((s, m) => s + m.loss, 0) / own.length;
    return {
      moves: own.length,
      accuracy: Math.round(acc * 10) / 10,
      acpl: Math.round(acpl),
      blunders: own.filter((m) => m.grade === 'blunder').length,
      mistakes: own.filter((m) => m.grade === 'mistake').length,
      worst: own.slice().sort((a, b) => b.loss - a.loss)[0] || null,
    };
  };
  return { reached: true, startPly: first, startMoveNumber: Math.floor(first / 2) + 1, white: side('w'), black: side('b') };
}

/**
 * Cross-game report: openings, weaknesses, fixes.
 */
export function buildReport(reviews, me) {
  const mine = reviews.filter((r) => r && r.moves && r.moves.length);
  const sideOf = (r) => (r.white && r.white.toLowerCase() === String(me || '').toLowerCase() ? 'w' : 'b');

  const openings = {};
  for (const r of mine) {
    const key = openingFamily(r.opening && r.opening.name);
    if (!openings[key]) openings[key] = { name: key, eco: r.opening ? r.opening.eco : '', games: 0, wins: 0, draws: 0, losses: 0, accSum: 0, n: 0, firstErrorPly: [], blunders: 0, examples: [] };
    const o = openings[key];
    const side = sideOf(r);
    const meColor = side;
    const meWon = (r.result === '1-0' && meColor === 'w') || (r.result === '0-1' && meColor === 'b');
    const draw = r.result === '1/2-1/2';
    o.games++;
    if (draw) o.draws++; else if (meWon) o.wins++; else o.losses++;
    const s = side === 'w' ? r.white_summary : r.black_summary;
    if (s) { o.accSum += s.accuracy; o.n++; o.blunders += s.counts.blunder; }
    const firstErr = r.moves.find((m) => m.color === side && (m.grade === 'blunder' || m.grade === 'mistake'));
    if (firstErr) o.firstErrorPly.push(firstErr.ply);
    if (o.examples.length < 2) {
      const worst = r.moves.filter((m) => m.color === side).sort((a, b) => b.loss - a.loss)[0];
      if (worst) o.examples.push({ reviewId: r.id, ply: worst.ply, san: worst.san, best: worst.bestSan, loss: worst.loss, url: r.url });
    }
  }
  const openingList = Object.values(openings).map((o) => ({
    ...o,
    accuracy: o.n ? Math.round((o.accSum / o.n) * 10) / 10 : null,
    firstErrorMove: o.firstErrorPly.length ? Math.round((o.firstErrorPly.reduce((a, b) => a + b, 0) / o.firstErrorPly.length) / 2) + 1 : null,
  })).sort((a, b) => b.games - a.games);

  const weaknesses = [];
  const allMine = [];
  for (const r of mine) {
    const side = sideOf(r);
    for (const m of r.moves) if (m.color === side) allMine.push({ ...m, reviewId: r.id, url: r.url });
  }
  const total = allMine.length || 1;
  const acpl = Math.round(allMine.reduce((s, m) => s + m.loss, 0) / total);
  const acc = Math.round((allMine.reduce((s, m) => s + m.accuracy, 0) / total) * 10) / 10;

  const phaseAgg = {};
  for (const ph of ['opening', 'middlegame', 'endgame']) {
    const own = allMine.filter((m) => m.phase === ph);
    phaseAgg[ph] = own.length ? {
      n: own.length,
      acpl: Math.round(own.reduce((s, m) => s + m.loss, 0) / own.length),
      blunders: own.filter((m) => m.grade === 'blunder').length,
      accuracy: Math.round((own.reduce((s, m) => s + m.accuracy, 0) / own.length) * 10) / 10,
    } : null;
  }

  // Weakest phase
  const phases = Object.entries(phaseAgg).filter(([, v]) => v && v.n >= 8).sort((a, b) => b[1].acpl - a[1].acpl);
  if (phases.length) {
    const [name, v] = phases[0];
    const arName = { opening: 'الافتتاح', middlegame: 'وسط المباراة', endgame: 'النهاية' }[name];
    const worst = allMine.filter((m) => m.phase === name).sort((a, b) => b.loss - a.loss)[0];
    weaknesses.push({
      key: 'phase:' + name,
      title: 'أضعف مرحلة عندك: ' + arName,
      detail: 'متوسط الخسارة في ' + arName + ' ' + v.acpl + ' سنتي بيدق على مدى ' + v.n + ' نقلة، وفيه ' + v.blunders + ' خطأ فادح. المعدل العام ' + acpl + '.',
      fix: name === 'endgame'
        ? 'اتدرّب على نهايات البيدق والملك وحده: تمرين «الملك والبيدق ضد الملك» و«قطعتان ضد قطعة». قاعدة عملية: في النهاية حرّك ملكك قبل أي شيء آخر.'
        : name === 'opening'
          ? 'قلّل عدد نقلات الافتتاح المحفوظة وابدأ التفكير في الخطة من النقلة 8: أين ستضع كل قطعة قبل أن تلمس أي بيدق.'
          : 'قبل كل نقلة في وسط المباراة اسأل سؤالين فقط: هل هناك تهديد عليّ الآن؟ وهل هناك قطعة خصم غير محمية؟',
      example: worst ? { reviewId: worst.reviewId, ply: worst.ply, san: worst.san, best: worst.bestSan, loss: worst.loss, url: worst.url } : null,
    });
  }

  // Time pressure
  const tp = { low: { n: 0, loss: 0, blunders: 0 }, high: { n: 0, loss: 0, blunders: 0 } };
  for (const r of mine) {
    const side = sideOf(r);
    const s = side === 'w' ? r.white_summary : r.black_summary;
    if (!s || !s.timePressure) continue;
    if (s.timePressure.low) { tp.low.n += s.timePressure.low.moves; tp.low.loss += s.timePressure.low.acpl * s.timePressure.low.moves; tp.low.blunders += s.timePressure.low.blunders; }
    if (s.timePressure.high) { tp.high.n += s.timePressure.high.moves; tp.high.loss += s.timePressure.high.acpl * s.timePressure.high.moves; tp.high.blunders += s.timePressure.high.blunders; }
  }
  if (tp.low.n >= 6 && tp.high.n >= 6) {
    const lowAcpl = Math.round(tp.low.loss / tp.low.n);
    const highAcpl = Math.round(tp.high.loss / tp.high.n);
    if (lowAcpl > highAcpl * 1.35) {
      weaknesses.push({
        key: 'time',
        title: 'أخطاؤك تتضاعف تحت ضغط الوقت',
        detail: 'عندما يتبقى أقل من 15 ثانية متوسط خسارتك ' + lowAcpl + ' سنتي بيدق (' + tp.low.blunders + ' خطأ فادح)، مقابل ' + highAcpl + ' عندما يكون عندك وقت.',
        fix: 'خصّص آخر 20% من وقتك لأصعب 3 نقلات متوقعة، وحرّك بسرعة في النقلات الواضحة. جرّب مباريات 10+5 بدل 5+0 حتى تتعوّد على إدارة الوقت.',
        example: null,
      });
    }
  }

  // Missed tactics: big chance available, big loss
  const missed = allMine.filter((m) => m.loss >= 200 && m.bestSan && /[x+#]/.test(m.bestSan));
  if (missed.length) {
    const worst = missed.sort((a, b) => b.loss - a.loss)[0];
    weaknesses.push({
      key: 'tactics',
      title: 'تفوّت ضربات تكتيكية واضحة',
      detail: missed.length + ' نقلة كان فيها أفضل ردّ أخذ قطعة أو كش أو ضربة، ولعبتَ غيرها. أسوأها في النقلة ' + (Math.floor(worst.ply / 2) + 1) + ' (' + worst.san + ' بدل ' + worst.bestSan + ') وخسرت ' + worst.loss + ' سنتي بيدق.',
      fix: 'قبل كل نقلة راجع كل قطع الخصم التي تهاجمها: هل فيها قطعة مكشوفة؟ هل يوجد كش يربح قطعة؟ تمرين 15 دقيقة يوميًا على الألغاز (puzzles) في Lichess بنمط «الكش المزدوج والتثبيت» يكفي.',
      example: { reviewId: worst.reviewId, ply: worst.ply, san: worst.san, best: worst.bestSan, loss: worst.loss, url: worst.url },
    });
  }

  // Blunder rate
  const blunders = allMine.filter((m) => m.grade === 'blunder').length;
  const perGame = mine.length ? (blunders / mine.length) : 0;
  if (perGame >= 1) {
    weaknesses.push({
      key: 'blunders',
      title: 'عدد الأخطاء الفادحة مرتفع',
      detail: Math.round(perGame * 10) / 10 + ' خطأ فادح في المتوسط لكل مباراة، أي ' + blunders + ' خطأ في ' + mine.length + ' مباراة.',
      fix: 'قاعدة الثلاث ثوانٍ: قبل كل نقلة تحقّق من (1) هل قطعتك المهددة محمية؟ (2) هل يوجد كش؟ (3) هل يوجد أخذ مجاني للخصم؟ هذه الثلاث تكفي لقطع أغلب الأخطاء الفادحة.',
      example: null,
    });
  }

  // Opening trouble
  const trouble = openingList.filter((o) => o.games >= 2).sort((a, b) => (b.losses / b.games) - (a.losses / a.games))[0];
  if (trouble && trouble.losses >= 2) {
    weaknesses.push({
      key: 'opening:' + trouble.name,
      title: 'تعاني في افتتاحية ' + trouble.name,
      detail: trouble.losses + ' خسارة من ' + trouble.games + ' مباريات، ومتوسط أول خطأ عندك في النقلة ' + (trouble.firstErrorMove || '؟') + '.',
      fix: 'اختر ردًّا واحدًا ثابتًا ضد هذه الافتتاحية واحفظ أول 6 نقلات فيه فقط، ثم ركّز على خطة: أين تضع الفيلة والملك. الثبات أهم من الحفظ الطويل.',
      example: trouble.examples && trouble.examples[0] ? trouble.examples[0] : null,
    });
  }

  return {
    games: mine.length,
    acpl,
    accuracy: acc,
    phaseAgg,
    openingList,
    weaknesses: weaknesses.slice(0, 5),
    blunders,
    blundersPerGame: Math.round(perGame * 10) / 10,
    updatedAt: Date.now(),
  };
}
