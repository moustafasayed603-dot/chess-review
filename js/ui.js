// ui.js — Arabic, mobile-first interface for the review app.
import { parseFen, legalMoves, moveToSan } from './chess.js';
import { Engine, fullEngineAvailable } from './engine.js';
import { reviewGame, buildReport, GRADE_LABEL, GRADE_COLOR, GRADE_ORDER, ratingFromAccuracy } from './review.js';
import { fetchChessComGames, fetchLichessGames, gamesFromPgnText, checkChessCom, checkLichess } from './api.js';
import { loadSettings, saveSettings, listReviews, getReview, putReview, removeReview, clearAllReviews, storageSize, mergeGameLists } from './store.js';

const app = document.getElementById('app');
const GLYPH = {
  w: { k: '♚', q: '♛', r: '♜', b: '♝', n: '♞', p: '♟' },
  b: { k: '♚', q: '♛', r: '♜', b: '♝', n: '♞', p: '♟' },
};
const PIECE_AR = { p: 'بيدق', n: 'حصان', b: 'فيل', r: 'رخ', q: 'وزير', k: 'ملك' };
const ICON = {
  home: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><path d="M4 11.2 12 4l8 7.2"/><path d="M6.5 10v9h11v-9"/></svg>',
  book: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H19v15H6.5A2.5 2.5 0 0 0 4 20.5z"/><path d="M4 5.5v15"/></svg>',
  king: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><path d="M7 20h10"/><path d="M8 20l-1.6-8 3.4 2.4L12 8l2.2 6.4L17.6 12 16 20"/><path d="M12 4v2.5"/></svg>',
  target: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><circle cx="12" cy="12" r="7.5"/><circle cx="12" cy="12" r="3"/></svg>',
  gear: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><circle cx="12" cy="12" r="3.2"/><path d="M12 3.5v2.2M12 18.3v2.2M20.5 12h-2.2M5.7 12H3.5M18 6l-1.6 1.6M7.6 16.4 6 18M18 18l-1.6-1.6M7.6 7.6 6 6"/></svg>',
};
const TABS = [
  { path: '#/', label: 'الرئيسية', icon: ICON.home },
  { path: '#/openings', label: 'الافتتاحيات', icon: ICON.book },
  { path: '#/endgames', label: 'النهايات', icon: ICON.king },
  { path: '#/weak', label: 'الضعف', icon: ICON.target },
  { path: '#/settings', label: 'الإعدادات', icon: ICON.gear },
];

const state = {
  settings: loadSettings(),
  route: location.hash || '#/',
  games: [],
  index: listReviews(),
  syncing: false,
  syncError: '',
  syncNote: '',
  review: null,
  ply: 0,
  myColor: null,
  running: null,
  fullAvailable: null,
  engineLoad: null,
  lastGame: null,
  cancel: false,
  engineStatus: '',
  error: '',
  report: null,
};

let engine = null;
let engineKind = null;

function esc(s) {
  return String(s === undefined || s === null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function me() {
  const s = state.settings;
  return [s.chesscom, s.lichess].filter(Boolean).map((x) => x.toLowerCase());
}

function isMe(name) {
  if (!name) return false;
  const n = String(name).toLowerCase();
  return me().includes(n);
}

function myColorFor(review) {
  if (review) {
    if (isMe(review.white)) return 'w';
    if (isMe(review.black)) return 'b';
  }
  return state.myColor || 'w';
}

function fmtTimeControl(tc) {
  if (!tc) return '';
  const m = String(tc).match(/^(\d+)(?:\+(\d+))?$/);
  if (!m) return tc;
  const base = Math.round(parseInt(m[1], 10) / 60);
  return m[2] ? base + '+' + m[2] : base + '+0';
}

function fmtDate(d) {
  if (!d) return '';
  const iso = String(d).replace(/\./g, '-');
  const dt = new Date(iso);
  if (isNaN(dt)) return d;
  return dt.toLocaleDateString('ar-EG-u-nu-latn', { day: 'numeric', month: 'short' });
}

function resultFor(g) {
  const color = isMe(g.white) ? 'w' : isMe(g.black) ? 'b' : null;
  const r = g.result || '*';
  if (r === '1/2-1/2') return { key: 'd', label: 'تعادل' };
  if (r === '*') return { key: 'n', label: 'غير مكتملة' };
  const whiteWon = r === '1-0';
  if (!color) return { key: whiteWon ? 'w' : 'b', label: whiteWon ? '1-0' : '0-1' };
  const won = (whiteWon && color === 'w') || (!whiteWon && color === 'b');
  return won ? { key: 'w', label: 'فوز' } : { key: 'l', label: 'خسارة' };
}

// ---------- rendering ----------

let renderedRoute = null;

function render() {
  const route = state.route;
  const keepScroll = renderedRoute === route ? window.scrollY : 0;
  let body = '';
  if (route.startsWith('#/game/')) body = viewGame(route.slice(7));
  else if (route === '#/pgn') body = viewPgn();
  else if (route === '#/openings') body = viewOpenings();
  else if (route === '#/endgames') body = viewEndgames();
  else if (route === '#/weak') body = viewWeak();
  else if (route === '#/settings') body = viewSettings();
  else body = viewHome();

  const tab = route.startsWith('#/game') || route === '#/pgn' ? '#/' : route;
  app.innerHTML = [
    '<header class="topbar">',
    '<div class="brand"><span class="mark">♞</span><span>مراجعة الشطرنج</span></div>',
    '<div class="engine-chip ' + (engineKind ? 'on' : '') + '">' + esc(engineChipLabel()) + '</div>',
    '</header>',
    state.engineLoad ? engineBar() : '',
    state.engineNote ? '<p class="engine-note">' + esc(state.engineNote) + '</p>' : '',
    state.error ? errorCard() : '',
    state.running ? runningCard() : '',
    '<main class="main' + (state.engineLoad ? ' locked' : '') + '">' + body + '</main>',
    '<nav class="tabs">' + TABS.map((t) => '<a href="' + t.path + '" class="' + (tab === t.path ? 'active' : '') + '"><span class="ic">' + t.icon + '</span><span>' + t.label + '</span></a>').join('') + '</nav>',
  ].join('');
  window.scrollTo(0, keepScroll);
  renderedRoute = route;
  bind();
}

// Which build is actually running, in words the user can check.
function engineChipLabel() {
  if (!engineKind) return 'المحرك خامل';
  const name = ((engine && engine.name) || 'Stockfish 19').replace(/\s+WASM$/i, '');
  return name + ' · ' + (engineKind === 'full' ? 'كامل' : 'خفيف');
}

function errorCard() {
  return [
    '<section class="card engine-load" id="error-card">',
    '<div class="card-head"><h2>محتاجين نحاول تاني</h2></div>',
    '<p class="err">' + esc(state.error) + '</p>',
    state.lastGame ? '<button class="btn primary small" id="retry">حاول تاني</button>' : '',
    '<button class="btn ghost small" id="err-close">تم</button>',
    '</section>',
  ].join('');
}

function engineBar() {
  const l = state.engineLoad || { loaded: 0, total: 0 };
  const pct = l.total ? Math.round((l.loaded / l.total) * 100) : 0;
  const mb = (n) => Math.round((n || 0) / 1048576);
  return [
    '<section class="card engine-load" id="engine-load">',
    '<div class="card-head"><h2>بنحمّل المحرك الكامل</h2><span class="count" id="el-count">' + mb(l.loaded) + ' / ' + mb(l.total) + ' م.ب</span></div>',
    '<div class="bar"><i id="el-bar" style="width:' + pct + '%"></i></div>',
    '<p class="note">التحميل ده بيحصل <b>مرة واحدة بس</b> (' + mb(l.total) + ' م.ب). بعد كده المحرك بيفضل محفوظ على تليفونك، والتحليل يبقى فوري من غير ما ينزل تاني.</p>',
    '</section>',
  ].join('');
}

function viewHome() {
  const s = state.settings;
  const accounts = [
    { key: 'chesscom', label: 'chess.com', value: s.chesscom },
    { key: 'lichess', label: 'Lichess', value: s.lichess },
  ];
  const accHtml = accounts.map((a) => '<div class="acct"><span class="dot ' + (a.value ? 'ok' : '') + '"></span>' + a.label + ': ' + (a.value ? esc(a.value) : '<a href="#/settings">أضف اسمك</a>') + '</div>').join('');
  const games = state.games;
  const list = games.length
    ? '<div class="games-scroll" id="games-scroll"><ul class="games">' + games.slice(0, 20).map(gameRow).join('') + '</ul></div>' +
      (games.length > 6 ? '<p class="scroll-hint">اسحب القائمة نفسها لعرض باقي المباريات</p>' : '')
    : '<p class="empty">' + (state.syncing ? 'بجيب مبارياتك…' : (me().length ? 'مفيش مباريات ظاهرة. اضغط «مزامنة».' : 'أضف اسمك على chess.com أو Lichess من الإعدادات، وهتلاقي مبارياتك هنا.')) + '</p>';

  return [
    '<section class="card hero">',
    '<h1>مبارياتك، مراجَعة بالكامل</h1>',
    '<p class="sub">كل نقلة مصنّفة، الدقة، أحسن نقلة في كل موضع، وتقدير مستواك في المباراة. المحرك بيشتغل على تليفونك — بلا حساب وبلا حد للمراجعات.</p>',
    '<div class="acct-row">' + accHtml + '</div>',
    '<div class="row-actions">',
    '<button class="btn primary" id="sync"' + (state.syncing ? ' disabled' : '') + '>' + (state.syncing ? 'بيزامن…' : 'مزامنة المباريات') + '</button>',
    '<a class="btn ghost" href="#/pgn">لصق PGN</a>',
    '</div>',
    state.syncError ? '<p class="err">' + esc(state.syncError) + '</p>' : '',
    state.syncNote ? '<p class="note">' + esc(state.syncNote) + '</p>' : '',
    '</section>',
    '<section class="card">',
    '<div class="card-head"><h2>المباريات</h2><span class="count">' + games.length + '</span></div>',
    list,
    '</section>',
    reportTeaser(),
  ].join('');
}

function gameTitle(g) {
  if (!g) return '';
  const h = (g.parsed && g.parsed.headers) || {};
  const w = g.white || h.White || '';
  const b = g.black || h.Black || '';
  const d = g.date || h.Date || h.UTCDate || '';
  return [w && b ? w + ' ضد ' + b : '', d].filter(Boolean).join(' · ');
}

// Tapping a game must visibly do something: the review runs behind this overlay.
function runningCard() {
  const r = state.running;
  const pct = r.total ? Math.round((r.done / r.total) * 100) : 0;
  const name = gameTitle(state.lastGame);
  return [
    '<div class="running-overlay">',
    '<section class="card running">',
    '<div class="card-head"><h2>بنراجع المباراة</h2><span class="count">' + r.done + '/' + r.total + '</span></div>',
    name ? '<p class="run-game">' + esc(name) + '</p>' : '',
    '<div class="bar"><i style="width:' + pct + '%"></i></div>',
    '<p class="note">' + esc(r.label || '') + '</p>',
    (engineKind || state.settings.engine !== 'full') ? '' : '<p class="note">أول مرة بيحمّل المحرك الكامل — مرة واحدة بس وبعد كده بيتحفظ على تليفونك.</p>',
    '<button class="btn ghost small" id="cancel">إلغاء</button>',
    '</section>',
    '</div>',
  ].join('');
}

function gameRow(g) {
  const res = resultFor(g);
  const opponent = isMe(g.white) ? g.black : g.white;
  const oppElo = isMe(g.white) ? g.blackElo : g.whiteElo;
  const mine = isMe(g.white) || isMe(g.black);
  const acc = g.reviewed && g.accuracy ? '<span class="acc">' + Math.round(g.accuracy) + '%</span>' : '';
  const name = mine ? 'ضد ' + opponent : g.white + ' ضد ' + g.black;
  return [
    '<li class="game" data-id="' + esc(g.id) + '" role="button" tabindex="0">',
    '<span class="res ' + res.key + '">' + res.label + '</span>',
    '<span class="g-main">',
    '<span class="g-opp"><span class="nm">' + esc(name) + '</span>' + (oppElo && oppElo !== '?' ? '<b>' + esc(oppElo) + '</b>' : '') + '</span>',
    '<span class="g-meta">' + esc(fmtDate(g.date)) + (g.timeControl ? ' · ' + esc(fmtTimeControl(g.timeControl)) : '') + ' · ' + g.moves + ' نقلة</span>',
    '</span>',
    '<span class="g-side">' + acc + '<span class="go">' + (g.reviewed ? 'افتح' : 'راجع') + ' ›</span></span>',
    '</li>',
  ].join('');
}

function reportTeaser() {
  const reviewed = state.index.length;
  if (!reviewed) return '';
  return [
    '<section class="card">',
    '<div class="card-head"><h2>تحليل شامل</h2><span class="count">' + reviewed + ' مباراة</span></div>',
    '<div class="mini-grid">',
    '<a class="mini" href="#/openings"><b>الافتتاحيات</b><span>اللي بتلعبها ونسبة فوزك فيها</span></a>',
    '<a class="mini" href="#/weak"><b>نقاط الضعف</b><span>أخطاء متكررة وحلول محددة</span></a>',
    '<a class="mini" href="#/endgames"><b>النهايات</b><span>دقتك بعد ما القطع تقل</span></a>',
    '</div>',
    '</section>',
  ].join('');
}

function viewPgn() {
  return [
    '<section class="card">',
    '<h1>لصق مباراة</h1>',
    '<p class="sub">انسخ PGN من أي موقع — من صفحة المباراة في endgame.ai اختار «Copy PGN» — والصقه هنا.</p>',
    '<textarea id="pgn" class="pgn" rows="8" placeholder="[Event &quot;...&quot;]&#10;1. e4 e5 2. Nf3 Nc6 ..."></textarea>',
    '<div class="row-actions">',
    '<button class="btn primary" id="analyze-pgn">حلّل المباراة</button>',
    '</div>',
    '<p class="note">endgame.ai مفيهوش API عام للمباريات، فالنقل منه بالـPGN. ده كافي لأي مباراة لعبتها هناك.</p>',
    '</section>',
  ].join('');
}

function boardHtml(fen, lastMove, orientation) {
  const pos = parseFen(fen);
  const files = 'abcdefgh';
  const cells = [];
  for (let r = 7; r >= 0; r--) {
    for (let f = 0; f < 8; f++) {
      const idx = r * 8 + f;
      const light = (r + f) % 2 === 1;
      const p = pos.board[idx];
      const name = files[f] + (r + 1);
      const isLast = lastMove && (lastMove.from === name || lastMove.to === name);
      const glyph = p ? GLYPH[p === p.toUpperCase() ? 'w' : 'b'][p.toLowerCase()] : '';
      cells.push('<div class="sq ' + (light ? 'light' : 'dark') + (isLast ? ' last' : '') + '" data-sq="' + name + '">'
        + (p ? '<span class="pc ' + (p === p.toUpperCase() ? 'white' : 'black') + '">' + glyph + '</span>' : '')
        + '</div>');
    }
  }
  const ranks = [];
  for (let r = 8; r >= 1; r--) ranks.push('<span>' + r + '</span>');
  const fileLabels = files.split('').map((f) => '<span>' + f + '</span>').join('');
  return [
    '<div class="board-wrap">',
    '<div class="ranks">' + ranks.join('') + '</div>',
    '<div class="board">' + cells.join('') + '</div>',
    '</div>',
    '<div class="files">' + fileLabels + '</div>',
  ].join('');
}

function evalGraph(review, currentPly) {
  const pts = review.positions.map((p) => Math.max(-800, Math.min(800, p.cp)));
  const w = 320, h = 96;
  const n = Math.max(1, pts.length - 1);
  const x = (i) => (i / n) * w;
  const y = (cp) => h / 2 - (cp / 800) * (h / 2 - 4);
  const line = pts.map((cp, i) => (i ? 'L' : 'M') + x(i).toFixed(1) + ' ' + y(cp).toFixed(1)).join(' ');
  const area = line + ' L' + w + ' ' + h / 2 + ' L0 ' + h / 2 + ' Z';
  const marks = review.moves.filter((m) => m.grade === 'blunder').map((m) => '<circle cx="' + x(m.ply + 1).toFixed(1) + '" cy="' + y(Math.max(-800, Math.min(800, m.evalAfterWhite))).toFixed(1) + '" r="3.2" fill="#e0524a"/>').join('');
  return [
    '<div class="graph">',
    '<svg viewBox="0 0 ' + w + ' ' + h + '" preserveAspectRatio="none">',
    '<rect x="0" y="0" width="' + w + '" height="' + h / 2 + '" fill="rgba(255,255,255,0.035)"/>',
    '<path d="' + area + '" fill="rgba(106,169,255,0.16)"/>',
    '<path d="' + line + '" fill="none" stroke="#6aa9ff" stroke-width="1.6"/>',
    '<line x1="0" y1="' + h / 2 + '" x2="' + w + '" y2="' + h / 2 + '" stroke="rgba(255,255,255,0.22)" stroke-width="1" stroke-dasharray="3 3"/>',
    marks,
    '<line x1="' + x(currentPly).toFixed(1) + '" y1="0" x2="' + x(currentPly).toFixed(1) + '" y2="' + h + '" stroke="#e0b25a" stroke-width="1.4"/>',
    '</svg>',
    '</div>',
  ].join('');
}

function evalText(cp, mate) {
  if (mate !== null && mate !== undefined) return 'مات في ' + Math.abs(mate);
  const v = cp / 100;
  return (v > 0 ? '+' : '') + v.toFixed(1);
}

function moveDetail(review, ply) {
  if (ply === 0) return '<p class="note">الموضع الابتدائي. اضغط على أي نقلة في القائمة أو حرّك بالأسهم.</p>';
  const m = review.moves[ply - 1];
  if (!m) return '';
  const color = GRADE_COLOR[m.grade];
  return [
    '<div class="detail">',
    '<div class="d-head">',
    '<span class="mv">' + (Math.floor((ply - 1) / 2) + 1) + (m.color === 'w' ? '.' : '...') + ' ' + esc(m.san) + '</span>',
    '<span class="chip" style="--c:' + color + '">' + GRADE_LABEL[m.grade] + '</span>',
    '</div>',
    '<div class="d-rows">',
    '<div><span>خسارة التقييم</span><b>' + m.loss + ' سنتي</b></div>',
    '<div><span>التقييم بعد النقلة</span><b dir="ltr">' + evalText(m.evalAfterWhite, m.mateAfter) + '</b></div>',
    m.bestSan && m.bestSan !== m.san ? '<div class="best"><span>أحسن نقلة كانت</span><b>' + esc(m.bestSan) + '</b></div>' : '<div class="best ok"><span>اختيار</span><b>أحسن نقلة</b></div>',
    m.clock !== null && m.clock !== undefined ? '<div><span>الوقت المتبقي</span><b>' + fmtClock(m.clock) + '</b></div>' : '',
    '</div>',
    '</div>',
  ].join('');
}

function fmtClock(sec) {
  const s = Math.max(0, Math.round(sec));
  const m = Math.floor(s / 60);
  return m + ':' + String(s % 60).padStart(2, '0');
}

function movesList(review, currentPly) {
  const rows = [];
  for (let i = 0; i < review.moves.length; i += 2) {
    const w = review.moves[i];
    const b = review.moves[i + 1];
    const cell = (m) => {
      if (!m) return '<span class="mv-cell empty"></span>';
      const active = currentPly === m.ply + 1 ? ' active' : '';
      const lossTag = (m.grade === 'mistake' || m.grade === 'blunder' || m.grade === 'miss') && m.loss
        ? '<span class="loss" style="color:' + GRADE_COLOR[m.grade] + '">\u2212' + m.loss + '</span>' : '';
      return '<span class="mv-cell' + active + '" data-ply="' + (m.ply + 1) + '" role="button" tabindex="0">' +
        '<i style="background:' + GRADE_COLOR[m.grade] + '"></i><span class="san">' + esc(m.san) + '</span>' + lossTag + '</span>';
    };
    const on = (w && currentPly === w.ply + 1) || (b && currentPly === b.ply + 1);
    rows.push('<div class="mv-row' + (on ? ' on' : '') + '"><span class="mv-no">' + (i / 2 + 1) + '</span>' + cell(w) + cell(b) + '</div>');
  }
  const pending = { brilliant: 1, great: 1, only: 1 };
  const legend = GRADE_ORDER
    .map((g) => '<span><i style="background:' + GRADE_COLOR[g] + '"></i>' + GRADE_LABEL[g] + (pending[g] ? ' <em>قريبًا</em>' : '') + '</span>').join('');
  return [
    '<div class="mv-legend">' + legend + '</div>',
    '<p class="note">التصنيف محسوب على جهازك من تقييم المحرك، وقد يختلف عن chess.com في بعض النقلات.</p>',
    '<div class="moves" id="moves">',
    '<div class="mv-head"><span>#</span><span>الأبيض</span><span>الأسود</span></div>',
    rows.join(''),
    '</div>',
  ].join('');
}

function accuracyBlock(review, color) {
  const s = color === 'w' ? review.white_summary : review.black_summary;
  if (!s) return '';
  return [
    '<div class="acc-block ' + color + '">',
    '<span class="who">' + (color === 'w' ? 'الأبيض' : 'الأسود') + '</span>',
    '<span class="val">' + s.accuracy + '%</span>',
    '<span class="meta">' + s.acpl + ' سنتي/نقلة</span>',
    '</div>',
  ].join('');
}

function viewGame(id) {
  const stored = getReview(id);
  const review = (state.review && state.review.id === id) ? state.review : stored;
  if (review && state.review !== review) state.review = review;
  if (!review) {
    return '<section class="card"><h1>المباراة مش موجودة</h1><p class="sub">يمكن اتمسحت من الذاكرة. <a href="#/">ارجع للرئيسية</a></p></section>';
  }
  const my = myColorFor(review);
  const mySummary = my === 'w' ? review.white_summary : review.black_summary;
  const oppSummary = my === 'w' ? review.black_summary : review.white_summary;
  const fen = state.ply === 0 ? review.moves[0].fenBefore : review.moves[state.ply - 1].fenAfter;
  const lastMove = state.ply > 0 ? { from: null, to: null } : null;
  const last = state.ply > 0 ? review.moves[state.ply - 1] : null;
  const lastSq = last ? { from: sqOf(last.fenBefore, last.san), to: null } : null;
  const counts = mySummary ? mySummary.counts : null;

  return [
    '<section class="card review">',
    '<div class="review-head">',
    '<a class="back" href="#/">‹ رجوع</a>',
    '<span class="src">' + esc(review.source) + (review.url ? ' · <a href="' + esc(review.url) + '" target="_blank" rel="noopener">المباراة الأصلية</a>' : '') + '</span>',
    '</div>',
    '<div class="players">',
    '<div class="p ' + (my === 'w' ? 'me' : '') + '"><span class="c w">♔</span><b>' + esc(review.white || 'أبيض') + '</b><span class="elo">' + esc(review.whiteElo || '') + '</span></div>',
    '<div class="p ' + (my === 'b' ? 'me' : '') + '"><span class="c b">♚</span><b>' + esc(review.black || 'أسود') + '</b><span class="elo">' + esc(review.blackElo || '') + '</span></div>',
    '<div class="res-badge">' + esc(review.result) + '</div>',
    '</div>',
    '<div class="acc-row">' + accuracyBlock(review, 'w') + accuracyBlock(review, 'b') + '</div>',
    mySummary ? '<div class="level"><span>مستواك في هذه المباراة ≈</span><b>' + (mySummary.rating || '—') + '</b><span class="lvl-note">تقدير من دقة نقلاتك في المباراة دي</span>' + (review.moves.length < 30 ? '<span class="lvl-note warn">مباراة قصيرة (' + Math.ceil(review.moves.length / 2) + ' نقلة)، فالتقدير ده أقل ثقة</span>' : '') + '</div>' : '',
    '</section>',

    '<section class="card board-card">',
    boardHtml(fen, last ? { from: last.uci.slice(0, 2), to: last.uci.slice(2, 4) } : null, my),
    '<div class="nav-row">',
    '<button class="btn icon" data-nav="0">⏮</button>',
    '<button class="btn icon" data-nav="-1">‹</button>',
    '<span class="ply-num">' + (state.ply === 0 ? 'البداية' : 'نقلة ' + Math.ceil(state.ply / 2) + (state.ply % 2 ? ' أبيض' : ' أسود')) + '</span>',
    '<button class="btn icon" data-nav="1">›</button>',
    '<button class="btn icon" data-nav="99">⏭</button>',
    '</div>',
    evalGraph(review, state.ply),
    moveDetail(review, state.ply),
    '</section>',

    '<section class="card">',
    '<div class="card-head"><h2>النقلات</h2><span class="count">' + review.moves.length + '</span></div>',
    movesList(review, state.ply),
    '</section>',

    counts ? [
      '<section class="card">',
      '<div class="card-head"><h2>ملخص نقلاتك</h2><span class="count">' + mySummary.moves + ' نقلة</span></div>',
      '<div class="grade-grid">',
      GRADE_ORDER.filter((g) => counts[g]).map((g) => '<div class="grade-cell"><i style="background:' + GRADE_COLOR[g] + '"></i><b>' + counts[g] + '</b><span>' + GRADE_LABEL[g] + '</span></div>').join(''),
      '</div>',
      phaseBars(mySummary.byPhase),
      '</section>',
    ].join('') : '',
  ].join('');
}

function sqOf(fen, san) {
  return null;
}

function phaseBars(byPhase) {
  if (!byPhase) return '';
  const row = (label, v) => {
    if (!v) return '';
    return '<div class="phase"><span class="ph-label">' + label + '</span><span class="ph-bar"><i style="width:' + Math.max(4, Math.min(100, v.accuracy)) + '%"></i></span><span class="ph-val">' + v.accuracy + '%</span><span class="ph-meta">' + v.acpl + ' سنتي</span></div>';
  };
  return '<div class="phases">' + row('الافتتاح', byPhase.opening) + row('وسط المباراة', byPhase.middlegame) + row('النهاية', byPhase.endgame) + '</div>';
}

function reportOrEmpty(title) {
  const reviews = state.index.map((e) => getReview(e.id)).filter(Boolean);
  if (!reviews.length) {
    return '<section class="card"><h1>' + title + '</h1><p class="sub">محتاج تراجع مباراة واحدة على الأقل. ارجع للرئيسية واضغط «راجع» على أي مباراة.</p></section>';
  }
  return null;
}

function viewOpenings() {
  const empty = reportOrEmpty('الافتتاحيات');
  if (empty) return empty;
  const reviews = state.index.map((e) => getReview(e.id)).filter(Boolean);
  const rep = buildReport(reviews, state.settings.chesscom || state.settings.lichess);
  return [
    '<section class="card">',
    '<h1>الافتتاحيات</h1>',
    '<p class="sub">الافتتاحيات اللي بتلعبها فعلًا، نسبة فوزك، ودقتك فيها، وفين أول خطأ بيحصل.</p>',
    '<div class="openings">',
    rep.openingList.map((o) => [
      '<div class="op">',
      '<div class="op-head"><b>' + esc(o.name) + '</b><span class="op-games">' + o.games + ' مباراة</span></div>',
      '<div class="op-bar"><i class="w" style="flex:' + o.wins + '"></i><i class="d" style="flex:' + o.draws + '"></i><i class="l" style="flex:' + o.losses + '"></i></div>',
      '<div class="op-meta">' + o.wins + ' فوز · ' + o.draws + ' تعادل · ' + o.losses + ' خسارة' + (o.accuracy ? ' · دقة ' + o.accuracy + '%' : '') + (o.firstErrorMove ? ' · أول خطأ في النقلة ' + o.firstErrorMove : '') + '</div>',
      '</div>',
    ].join('')).join(''),
    '</div>',
    '</section>',
  ].join('');
}

function viewEndgames() {
  const empty = reportOrEmpty('النهايات');
  if (empty) return empty;
  const reviews = state.index.map((e) => getReview(e.id)).filter(Boolean);
  const withEg = reviews.filter((r) => r.endgame && r.endgame.reached);
  const mine = withEg.map((r) => {
    const color = myColorFor(r);
    return { r, s: color === 'w' ? r.endgame.white : r.endgame.black, color };
  }).filter((x) => x.s);
  const avg = mine.length ? Math.round((mine.reduce((a, x) => a + x.s.accuracy, 0) / mine.length) * 10) / 10 : null;
  const worst = mine.slice().sort((a, b) => a.s.accuracy - b.s.accuracy).slice(0, 3);
  return [
    '<section class="card">',
    '<h1>النهايات</h1>',
    '<p class="sub">دقتك بعد ما القطع تقل. ' + withEg.length + ' من ' + reviews.length + ' مباراة وصلت لنهاية.</p>',
    avg !== null ? '<div class="level"><span>متوسط دقتك في النهايات</span><b>' + avg + '%</b></div>' : '',
    mine.length ? '<ul class="eg-list">' + mine.slice(0, 12).map((x) => '<li><a href="#/game/' + esc(x.r.id) + '">' + esc(isMe(x.r.white) ? x.r.black : x.r.white) + ' · ' + esc(x.r.result) + '</a><span>' + x.s.accuracy + '% · ' + x.s.blunders + ' خطأ فادح</span></li>').join('') + '</ul>' : '<p class="empty">لسه مفيش مباريات وصلت لنهاية.</p>',
    worst.length ? '<div class="fix"><b>أضعف نهاية ليك</b><p>' + esc(worst[0].r.opening ? worst[0].r.opening.name : '') + ' — دقة ' + worst[0].s.accuracy + '% وفيه ' + worst[0].s.blunders + ' خطأ فادح. ' + (worst[0].s.worst ? 'أكبر خسارة في النقلة ' + (Math.floor(worst[0].s.worst.ply / 2) + 1) + ' (' + worst[0].s.worst.san + ' بدل ' + (worst[0].s.worst.bestSan || '؟') + ').' : '') + '</p></div>' : '',
    '</section>',
  ].join('');
}

function viewWeak() {
  const empty = reportOrEmpty('نقاط الضعف');
  if (empty) return empty;
  const reviews = state.index.map((e) => getReview(e.id)).filter(Boolean);
  const rep = buildReport(reviews, state.settings.chesscom || state.settings.lichess);
  return [
    '<section class="card">',
    '<h1>نقاط الضعف</h1>',
    '<p class="sub">مبنية على ' + rep.games + ' مباراة مراجَعة: ' + rep.acpl + ' سنتي خسارة في المتوسط، ' + rep.accuracy + '% دقة، ' + rep.blundersPerGame + ' خطأ فادح لكل مباراة.</p>',
    '</section>',
    rep.weaknesses.map((w) => [
      '<section class="card weak">',
      '<h2>' + esc(w.title) + '</h2>',
      '<p class="detail-txt">' + esc(w.detail) + '</p>',
      '<div class="fix"><b>الحل</b><p>' + esc(w.fix) + '</p></div>',
      w.example ? '<a class="ex" href="#/game/' + esc(w.example.reviewId) + '">شوف المثال: النقلة ' + (Math.floor(w.example.ply / 2) + 1) + ' (' + esc(w.example.san) + ' بدل ' + esc(w.example.best || '؟') + ') ›</a>' : '',
      '</section>',
    ].join('')).join(''),
  ].join('');
}

function viewSettings() {
  const s = state.settings;
  const size = Math.round(storageSize() / 1024);
  return [
    '<section class="card">',
    '<h1>الإعدادات</h1>',
    '<label class="field"><span>اسمك على chess.com</span><input id="s-chesscom" value="' + esc(s.chesscom) + '" placeholder="BlackAngel603" autocapitalize="off" autocorrect="off" spellcheck="false"></label>',
    '<label class="field"><span>اسمك على Lichess</span><input id="s-lichess" value="' + esc(s.lichess) + '" placeholder="BlackAngel603" autocapitalize="off" autocorrect="off" spellcheck="false"></label>',
    '<label class="field"><span>اسمك على endgame.ai (للعلم فقط)</span><input id="s-endgameai" value="' + esc(s.endgameai) + '" placeholder="BlackAngel" autocapitalize="off" autocorrect="off" spellcheck="false"></label>',
    '<p class="note">endgame.ai مالوش API عام للمباريات، فمبارياتك منه بتتنقل بـ«Copy PGN» من صفحة المباراة.</p>',
    '<button class="btn primary" id="save-settings">حفظ</button>',
    '</section>',

    '<section class="card">',
    '<h2>المحرك</h2>',
    '<div class="seg" id="engine-seg">',
    '<button data-eng="lite" class="' + (s.engine === 'lite' ? 'on' : '') + '">لايت <small>1.7 م.ب</small></button>',
    state.fullAvailable === false
      ? '<button data-eng="full" disabled>كامل <small>مش مضمّن</small></button>'
      : '<button data-eng="full" class="' + (s.engine === 'full' ? 'on' : '') + '">كامل <small>94 م.ب</small></button>',
    '</div>',
    state.fullAvailable === false
      ? '<p class="note">النسخة المنشورة دي فيها المحرك اللايت بس (1.7 م.ب) عشان تفتح بسرعة على الموبايل. النسخة الكاملة شبكتها 94 م.ب ومستضافة على بلانيت فورج/جيت هاب مش بتقبل ملف بالحجم ده في الرفع من المتصفح، فمش مضمّنة هنا. اللايت في نفس العمق أقوى من أي لاعب بشري، والفرق بيظهر في المواضع الهادية والنهايات الطويلة.</p>'
      : '<p class="note">اللايت جاهز فورًا وأقوى من أي لاعب بشري. الكامل بيحمّل مرة واحدة (94 م.ب) وبيبقى محفوظ بعد كده، وتقييمه أدق في المواضع الهادية.</p>',
    '<label class="field"><span>عمق التحليل: <b id="depth-val">' + s.depth + '</b></span><input type="range" id="depth" min="8" max="20" step="1" value="' + s.depth + '"></label>',
    '<label class="check"><input type="checkbox" id="autoreview" ' + (s.autoReview ? 'checked' : '') + '> راجع أحدث مباراة تلقائيًا بعد المزامنة</label>',
    '</section>',

    '<section class="card">',
    '<h2>الذاكرة</h2>',
    '<p class="note">' + state.index.length + ' مباراة مراجَعة محفوظة على تليفونك · ' + size + ' كيلوبايت</p>',
    '<button class="btn ghost" id="clear">امسح المباريات المحفوظة</button>',
    '</section>',

    '<section class="card about">',
    '<h2>إيه اللي المحرك في المتصفح بيعمله ومش بيعمله</h2>',
    '<ul>',
    '<li>المحرك Stockfish 19 (stockfish.js v19.0.1) بيشتغل جوّه تليفونك، مفيش سيرفر ومفيش حساب ومفيش حد للمراجعات.</li>',
    '<li>النسخة اللايت بشبكة عصبية أصغر: أقوى من أي لاعب بشري بمراحل، لكن أضعف من نسخة الكمبيوتر الكاملة في المواضع المقفولة والنهايات الطويلة.</li>',
    '<li>عمق التحليل على تليفون أقل من السيرفر، فالتقييمات في المواضع المعقّدة تقديرية — مش حكم نهائي زي تحليل السيرفر بعمق 30+.</li>',
    '<li>التصنيف وتقدير المستوى مبنيين على دقة نقلاتك في المباراة، ومش بديل عن تصنيف رسمي.</li>',
    '<li>مفيش قاعدة بيانات افتتاحيات ضخمة: أسماء الافتتاحيات بتتقرأ من المباراة نفسها أو من قاموس مختصر.</li>',
    '</ul>',
    '</section>',
  ].join('');
}

// ---------- behaviour ----------

function bind() {
  const sync = document.getElementById('sync');
  if (sync) sync.onclick = doSync;
  const cancel = document.getElementById('cancel');
  if (cancel) cancel.onclick = () => { state.cancel = true; };
  const retry = document.getElementById('retry');
  if (retry) retry.onclick = () => { const g = state.lastGame; state.error = ''; if (g) startReview(g); };
  const errClose = document.getElementById('err-close');
  if (errClose) errClose.onclick = () => { state.error = ''; render(); };
  const save = document.getElementById('save-settings');
  if (save) save.onclick = saveSettingsFromForm;
  const depth = document.getElementById('depth');
  if (depth) depth.oninput = () => { document.getElementById('depth-val').textContent = depth.value; };
  const seg = document.getElementById('engine-seg');
  if (seg) seg.onclick = (e) => {
    const b = e.target.closest('button[data-eng]');
    if (!b) return;
    state.settings.engine = b.dataset.eng;
    saveSettings(state.settings);
    render();
  };
  const ar = document.getElementById('autoreview');
  if (ar) ar.onchange = () => { state.settings.autoReview = ar.checked; saveSettings(state.settings); };
  const clear = document.getElementById('clear');
  if (clear) clear.onclick = () => { clearAllReviews(); state.index = []; render(); };
  const ap = document.getElementById('analyze-pgn');
  if (ap) ap.onclick = () => {
    const text = document.getElementById('pgn').value;
    const games = gamesFromPgnText(text);
    if (!games.length) { state.error = 'مش قادر أقرأ الـPGN ده.'; render(); return; }
    startReview(games[0]);
  };
  app.querySelectorAll('.game').forEach((li) => {
    li.onclick = () => openGame(li.dataset.id);
    li.onkeydown = (e) => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openGame(li.dataset.id); }
    };
  });
  app.querySelectorAll('[data-nav]').forEach((b) => {
    b.onclick = () => {
      const n = +b.dataset.nav;
      const rv = state.review || (state.route.startsWith('#/game/') ? getReview(state.route.slice(7)) : null);
      if (!rv) return;
      if (state.review !== rv) state.review = rv;
      const max = rv.moves.length;
      state.ply = n === 0 ? 0 : n === 99 ? max : Math.max(0, Math.min(max, state.ply + n));
      render();
    };
  });
  app.querySelectorAll('.mv-cell[data-ply]').forEach((c) => {
    const jump = () => { state.ply = +c.dataset.ply; render(); };
    c.onclick = jump;
    c.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); jump(); } };
  });
  const mvBox = document.getElementById('moves');
  const mvOn = app.querySelector('.mv-row.on');
  if (mvBox && mvOn) {
    const top = mvOn.offsetTop;
    const bottom = top + mvOn.offsetHeight;
    if (top < mvBox.scrollTop + 30 || bottom > mvBox.scrollTop + mvBox.clientHeight) {
      mvBox.scrollTop = Math.max(0, top - mvBox.clientHeight / 2 + mvOn.offsetHeight / 2);
    }
  }
}

async function doSync() {
  const s = state.settings;
  if (!s.chesscom && !s.lichess) { state.route = '#/settings'; location.hash = '#/settings'; render(); return; }
  state.syncing = true;
  state.syncError = '';
  state.syncNote = '';
  render();
  const remote = [];
  const errors = [];
  if (s.lichess) {
    try { remote.push(...await fetchLichessGames(s.lichess, 12)); }
    catch (e) { errors.push('Lichess: ' + (e.message === 'not-found' ? 'الاسم مش موجود' : 'فشل الاتصال')); }
  }
  if (s.chesscom) {
    try { remote.push(...await fetchChessComGames(s.chesscom, 12)); }
    catch (e) { errors.push('chess.com: ' + (e.message === 'not-found' ? 'الاسم مش موجود' : 'فشل الاتصال')); }
  }
  state.index = listReviews();
  state.games = mergeGameLists(remote, state.index);
  state.remote = remote;
  state.syncing = false;
  state.syncError = errors.join(' · ');
  state.syncNote = remote.length ? 'تم — ' + remote.length + ' مباراة حديثة.' : '';
  render();
  if (state.settings.autoReview) {
    const next = state.games.find((g) => !g.reviewed && g._game);
    if (next) startReview(next._game);
  }
}

function engineProgress(kind) {
  return (p) => {
    if (p && p.phase === 'wasm') {
      state.engineStatus = 'بيحمّل المحرك ' + Math.round((p.loaded / (p.total || 1)) * 100) + '%';
      const chip = document.querySelector('.engine-chip');
      if (chip) chip.textContent = state.engineStatus;
      if (kind === 'full' && p.total) {
        if (!state.engineLoad) { state.engineLoad = { loaded: p.loaded, total: p.total }; render(); }
        state.engineLoad = { loaded: p.loaded, total: p.total };
        const bar = document.getElementById('el-bar');
        const cnt = document.getElementById('el-count');
        if (bar) bar.style.width = Math.round((p.loaded / p.total) * 100) + '%';
        if (cnt) cnt.textContent = Math.round(p.loaded / 1048576) + ' / ' + Math.round(p.total / 1048576) + ' م.ب';
      }
    }
  };
}

async function getEngine() {
  let kind = state.settings.engine;
  if (kind === 'full' && state.fullAvailable === false) kind = 'lite';
  if (engine && engineKind === kind) return engine;
  if (engine) { engine.destroy(); engine = null; }
  const boot = async (k) => {
    state.engineStatus = k === 'full' ? 'بيحمّل المحرك الكامل…' : 'بيحمّل المحرك…';
    render();
    const e = new Engine();
    try {
      await e.start(k, engineProgress(k));
    } catch (err) {
      try { e.destroy(); } catch (e2) {}
      throw err;
    }
    return e;
  };
  try {
    engine = await boot(kind);
  } catch (err) {
    if (kind !== 'full') { state.engineLoad = null; throw err; }
    // The 99 MB net needs a lot of phone memory; fall back to the bundled build and say so.
    engine = null;
    state.engineLoad = null;
    state.engineNote = 'المحرك الكامل مقدرش يشتغل على الجهاز ده، فبنراجع بالمحرك الخفيف.';
    engine = await boot('lite');
    kind = 'lite';
  }
  engineKind = kind;
  if (state.engineLoad) { state.engineLoad = null; render(); }
  return engine;
}

async function startReview(game) {
  if (state.running) return;
  state.error = '';
  state.cancel = false;
  const parsed = game.parsed;
  if (!parsed || !parsed.moves.length) { state.error = 'المباراة دي مفيهاش نقلات.'; render(); return; }
  state.lastGame = game;
  state.running = { done: 0, total: parsed.moves.length + 1, label: 'بنجهّز المحرك…' };
  render();
  try {
    const eng = await getEngine();
    const review = await reviewGame(parsed, eng, { depth: state.settings.depth, engineKind }, {
      shouldStop: () => state.cancel,
      onProgress: (p) => {
        state.running = { done: p.done, total: p.total, label: 'الموضع ' + p.done + ' من ' + p.total };
        const bar = document.querySelector('.running .bar i');
        const cnt = document.querySelector('.running .count');
        if (bar) bar.style.width = Math.round((p.done / p.total) * 100) + '%';
        if (cnt) cnt.textContent = p.done + '/' + p.total;
      },
    });
    review.id = game.id;
    review.url = game.url;
    review.source = game.source;
    putReview(review, {});
    state.index = listReviews();
    state.review = review;
    state.running = null;
    state.games = state.games.map((g) => (g.id === game.id ? { ...g, reviewed: true } : g));
    state.ply = 0;
    location.hash = '#/game/' + game.id;
    render();
  } catch (e) {
    state.running = null;
    const raw = String(e && e.message ? e.message : e);
    const net = /fetch|network|load failed|timeout|aborted/i.test(raw);
    state.error = state.cancel
      ? 'تم الإلغاء.'
      : net
        ? 'التحميل أو التحليل اتقطع في النص. اتأكد من الاتصال واضغط «حاول تاني» — التحميل بيبدأ من الأول، وبعد ما يخلص مرة مش هينزل تاني.'
        : 'حصلت مشكلة أثناء التحليل: ' + raw;
    render();
  }
}

function openGame(id) {
  const existing = getReview(id);
  if (existing) {
    state.review = existing;
    state.ply = 0;
    location.hash = '#/game/' + id;
    render();
    return;
  }
  const g = state.games.find((x) => x.id === id);
  if (g && g._game) { startReview(g._game); return; }
  state.error = 'المباراة دي مش محفوظة ومش موجودة في القائمة الحالية. اعمل مزامنة تاني.';
  render();
}

function saveSettingsFromForm() {
  const s = state.settings;
  s.chesscom = document.getElementById('s-chesscom').value.trim();
  s.lichess = document.getElementById('s-lichess').value.trim();
  s.endgameai = document.getElementById('s-endgameai').value.trim();
  s.depth = +document.getElementById('depth').value;
  s.autoReview = document.getElementById('autoreview').checked;
  saveSettings(s);
  render();
}

window.addEventListener('hashchange', () => {
  state.route = location.hash || '#/';
  if (state.route.startsWith('#/game/')) {
    const id = state.route.slice(7);
    const r = getReview(id);
    if (r) { state.review = r; state.ply = 0; }
  }
  render();
});

window.__state = state;

// first paint + first sync
state.route = location.hash || '#/';
render();
fullEngineAvailable().then((ok) => {
  state.fullAvailable = ok;
  if (!ok && state.settings.engine === 'full') {
    state.settings.engine = 'lite';
    saveSettings(state.settings);
  }
  if ((location.hash || '#/') === '#/settings') render();
});
if (me().length) doSync();
