// engine.js — Stockfish 19 (stockfish.js v19.0.1) wrapper for the browser.
// Lite: bundled lite single-threaded build next to the page, runs in a same-origin Worker.
// Full: 94 MB single-threaded build, fetched on demand and run from a blob worker so the
//       95 MB wasm can be handed over directly (no path guessing, works from any host).

const LITE_JS = 'engine/stockfish-19-lite-single.js';
const FULL_JS = 'engine/full/stockfish-19-single.js';
const FULL_WASM = 'engine/full/stockfish-19-single.wasm';

// The full net is ~99 MB, so it is not bundled in the default deployment (static hosts
// cap browser uploads far below that). Ask whether the files are really there before
// offering the choice.
export async function fullEngineAvailable() {
  try {
    const js = await fetch(FULL_JS, { method: 'HEAD' });
    if (!js.ok) return false;
    const wasm = await fetch(FULL_WASM, { method: 'HEAD' });
    if (!wasm.ok) return false;
    const len = Number(wasm.headers.get('content-length') || 0);
    return !len || len > 50e6;
  } catch (e) {
    return false;
  }
}

const BLOB_BOOT = `
let wasmUrl = null;
let ready = false;
const queue = [];
const origFetch = self.fetch.bind(self);
// The engine resolves its .wasm against this worker's own URL, which is a blob: URL,
// so the path it builds is unusable. This worker exists only to run the engine, so any
// fetch it makes is answered with the wasm bytes we already hold in memory.
self.fetch = function (input, init) {
  if (wasmUrl) return origFetch(wasmUrl, init);
  return origFetch(input, init);
};
self.addEventListener('message', function (ev) {
  const d = ev.data;
  if (d && d.type === 'sf-wasm') {
    wasmUrl = URL.createObjectURL(new Blob([d.bytes], { type: 'application/wasm' }));
    importScripts(d.engineUrl);
    ready = true;
    while (queue.length) {
      const cmd = queue.shift();
      if (typeof self.onmessage === 'function') self.onmessage({ data: cmd });
    }
    return;
  }
  if (!ready) queue.push(d);
});
`;

export class Engine {
  constructor() {
    this.worker = null;
    this.kind = null;
    this.lines = [];
    this.pending = null;
    this.info = null;
    this.multi = {};
    this.onInfo = null;
  }

  async start(kind, onProgress) {
    if (this.worker) return;
    this.kind = kind;
    if (kind === 'lite') {
      this.worker = new Worker(LITE_JS);
      this._wire();
      await this.waitFor('uciok', () => this.post('uci'));
    } else {
      const progress = onProgress || (() => {});
      progress({ phase: 'js', loaded: 0, total: 1 });
      const jsRes = await fetch(FULL_JS);
      if (!jsRes.ok) throw new Error('engine download failed: ' + jsRes.status);
      const jsText = await jsRes.text();
      const wasm = await downloadWithProgress(FULL_WASM, progress);
      const bootUrl = URL.createObjectURL(new Blob([BLOB_BOOT], { type: 'text/javascript' }));
      const engineUrl = URL.createObjectURL(new Blob([jsText], { type: 'text/javascript' }));
      this.worker = new Worker(bootUrl);
      this._wire();
      this.worker.postMessage({ type: 'sf-wasm', bytes: wasm, engineUrl });
      await this.waitFor('uciok', () => this.post('uci'), 60000);
    }
    this.post('setoption name Threads value 1');
    this.post('setoption name Hash value 64');
    this.post('setoption name MultiPV value 1');
    this.post('ucinewgame');
    await this.waitFor('readyok', () => this.post('isready'), 60000);
  }

  _wire() {
    this.worker.onmessage = (ev) => {
      const line = String(ev.data);
      if (!line) return;
      this.lines.push(line);
      if (this.lines.length > 400) this.lines.splice(0, 200);
      if (line.startsWith('info ') && line.includes(' score ')) {
        const parsed = parseInfo(line);
        if (parsed) {
          if (parsed.multipv > 1) this.multi[parsed.multipv] = parsed;
          else { this.info = parsed; this.multi[1] = parsed; }
          if (this.onInfo) this.onInfo(parsed);
        }
      }
      if (line.startsWith('id name ')) this.name = line.slice(8).trim();
      if (line.startsWith('bestmove')) {
        const p = this.pending;
        this.pending = null;
        if (p) p.resolve(this.info);
      } else if (line === 'uciok' || line === 'readyok') {
        const p = this.pending;
        this.pending = null;
        if (p) p.resolve(line);
      }
    };
    this.worker.onerror = (ev) => {
      const p = this.pending;
      this.pending = null;
      if (p) p.reject(new Error('engine error: ' + (ev.message || 'unknown')));
    };
  }

  post(cmd) {
    if (this.worker) this.worker.postMessage(cmd);
  }

  waitFor(token, send, timeoutMs = 30000) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending = null;
        reject(new Error('engine timeout waiting for ' + token));
      }, timeoutMs);
      this.pending = {
        resolve: (v) => { clearTimeout(timer); resolve(v); },
        reject: (e) => { clearTimeout(timer); reject(e); },
      };
      send();
    });
  }

  // Evaluate one position. Returns {cp, mate, best, pv, depth, nodes}.
  async analyze(fen, depth, onInfo) {
    this.info = null;
    this.multi = {};
    this.onInfo = onInfo || null;
    this.post('position fen ' + fen);
    const info = await this.waitFor('bestmove', () => this.post('go depth ' + depth), 120000);
    this.onInfo = null;
    const out = this.info || info || {};
    return {
      cp: out.cp === undefined ? null : out.cp,
      mate: out.mate === undefined ? null : out.mate,
      best: out.best || null,
      pv: out.pv || [],
      depth: out.depth || depth,
      nodes: out.nodes || 0,
    };
  }

  // Evaluate one position and keep the top `n` lines (MultiPV).
  // Returns [{cp, mate, best, pv, depth, nodes}] ordered best first.
  async analyzeLines(fen, depth, n = 2) {
    const count = Math.max(2, Math.min(3, n));
    this.multi = {};
    this.info = null;
    this.onInfo = null;
    this.post('setoption name MultiPV value ' + count);
    this.post('position fen ' + fen);
    await this.waitFor('bestmove', () => this.post('go depth ' + depth), 180000);
    this.post('setoption name MultiPV value 1');
    const out = [];
    for (let i = 1; i <= count; i++) {
      const e = this.multi[i];
      if (!e) continue;
      out.push({
        cp: e.cp === undefined ? null : e.cp,
        mate: e.mate === undefined ? null : e.mate,
        best: e.best || null,
        pv: e.pv || [],
        depth: e.depth || depth,
        nodes: e.nodes || 0,
        multipv: i,
      });
    }
    return out;
  }

  stop() {
    this.post('stop');
  }

  destroy() {
    if (this.worker) { this.post('quit'); this.worker.terminate(); this.worker = null; }
  }
}

function parseInfo(line) {
  const mpv = /(?:^| )multipv (\d+)/.exec(line);
  const depth = /(?:^| )depth (\d+)/.exec(line);
  const cp = /score cp (-?\d+)/.exec(line);
  const mate = /score mate (-?\d+)/.exec(line);
  const pv = / pv (.+)$/.exec(line);
  const nodes = /(?:^| )nodes (\d+)/.exec(line);
  if (!cp && !mate) return null;
  return {
    multipv: mpv ? +mpv[1] : 1,
    depth: depth ? +depth[1] : 0,
    cp: cp ? +cp[1] : null,
    mate: mate ? +mate[1] : null,
    pv: pv ? pv[1].trim().split(/\s+/) : [],
    best: pv ? pv[1].trim().split(/\s+/)[0] : null,
    nodes: nodes ? +nodes[1] : 0,
  };
}

async function downloadWithProgress(url, onProgress) {
  const res = await fetch(url);
  if (!res.ok) throw new Error('engine download failed: ' + res.status);
  const total = +(res.headers.get('content-length') || 0);
  if (!res.body || !total) {
    const buf = await res.arrayBuffer();
    onProgress({ phase: 'wasm', loaded: buf.byteLength, total: buf.byteLength });
    return buf;
  }
  const reader = res.body.getReader();
  const chunks = [];
  let loaded = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    loaded += value.byteLength;
    onProgress({ phase: 'wasm', loaded, total });
  }
  const out = new Uint8Array(loaded);
  let off = 0;
  for (const c of chunks) { out.set(c, off); off += c.byteLength; }
  return out.buffer;
}
