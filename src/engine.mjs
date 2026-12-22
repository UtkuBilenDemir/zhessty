import { Chess } from "chess.js";

export const MATE_CP = 100000;

const ENGINE_URL = "resource://zhessty/engine/stockfish-19-lite-single.js#"
  + encodeURIComponent("resource://zhessty/engine/stockfish-19-lite-single.wasm");

/**
 * Parse one UCI `info` line. Scores are returned White-relative.
 * Returns null for lines without a usable, exact score.
 */
export function parseEngineInfo(line, fen) {
  if (!line.startsWith("info ") || !/\bscore (cp|mate) -?\d+/.test(line)) return null;
  if (/\b(lowerbound|upperbound)\b/.test(line)) return null;
  const depth = Number(/\bdepth (\d+)/.exec(line)?.[1] || 0);
  const multipv = Number(/\bmultipv (\d+)/.exec(line)?.[1] || 1);
  const match = /\bscore (cp|mate) (-?\d+)/.exec(line);
  const side = fen.split(" ")[1] === "b" ? -1 : 1;
  const value = Number(match[2]) * side;
  const pv = /\bpv (.+)$/.exec(line)?.[1]?.split(/\s+/) || [];
  const game = new Chess(fen);
  const moves = [];
  const uci = [];
  for (const move of pv.slice(0, 10)) {
    try {
      const made = game.move({
        from: move.slice(0, 2), to: move.slice(2, 4), promotion: move.slice(4, 5) || "q",
      });
      moves.push(made.san);
      uci.push(move);
    } catch { break; }
  }
  return {
    depth,
    multipv,
    evalCp: match[1] === "cp" ? value : null,
    mate: match[1] === "mate" ? value : null,
    line: moves,
    uci,
  };
}

/** White-relative centipawns, with mate scores mapped to the ±100000 sentinel. */
export function scoreToCp(result) {
  if (result.mate !== null && result.mate !== undefined) return result.mate > 0 ? MATE_CP : -MATE_CP;
  return result.evalCp ?? 0;
}

export function formatScore(result) {
  return result.mate !== null
    ? `M${result.mate > 0 ? "+" : ""}${result.mate}`
    : result.evalCp === null ? "—" : `${result.evalCp >= 0 ? "+" : ""}${(result.evalCp / 100).toFixed(2)}`;
}

/** Plain-text rendering, used for tests and as an accessible fallback. */
export function formatEngineLines(lines, depth) {
  const rows = [...lines.entries()].sort((a, b) => a[0] - b[0])
    .map(([, r]) => `${formatScore(r)}  ${r.line.join(" ")}`);
  return `White-relative · depth ${depth}\n${rows.join("\n")}`;
}

function attachWorker(workerFactory, handle, onError) {
  const worker = workerFactory(ENGINE_URL);
  worker.onerror = event => onError(new Error(`Stockfish worker failed: ${event.message || "unknown error"}`));
  worker.onmessage = event => {
    for (const line of String(event.data ?? "").split("\n")) handle(line.trim());
  };
  return worker;
}

/**
 * A persistent engine that searches continuously ("go infinite") and restarts
 * whenever the position changes. It reports lines and evaluations only.
 */
export function createLiveEngine({ workerFactory = url => new Worker(url), onUpdate, onError, lines = 3 } = {}) {
  let worker = null;
  let ready = false;
  let searching = false;
  let stopping = false; // a "stop" has been sent and its bestmove is still pending
  let wanted = null;    // FEN we want searched next/now
  let running = null;   // FEN of the search in progress
  let results = new Map();
  let disposed = false;

  const send = text => worker.postMessage(text);

  function begin() {
    if (!ready || searching || !wanted || disposed) return;
    running = wanted;
    results = new Map();
    searching = true;
    stopping = false;
    send(`position fen ${running}`);
    send("go infinite");
  }

  function handle(line) {
    if (line === "uciok") {
      send(`setoption name MultiPV value ${lines}`);
      send("isready");
    } else if (line === "readyok") {
      ready = true;
      begin();
    } else if (line.startsWith("bestmove")) {
      const requested = stopping;
      searching = false;
      stopping = false;
      // Restart only after a stop we asked for, and only if a position is still wanted.
      if (wanted && requested) begin();
    } else if (searching && !stopping && running && line.startsWith("info ")) {
      const parsed = parseEngineInfo(line, running);
      if (!parsed) return;
      results.set(parsed.multipv, parsed);
      if (wanted === running) onUpdate?.(running, results, parsed.depth);
    }
  }

  function ensureWorker() {
    if (worker) return;
    worker = attachWorker(workerFactory, handle, error => {
      onError?.(error);
      dispose();
    });
    send("uci");
  }

  function requestStop() {
    if (!searching || stopping) return; // never send a second stop: it would kill the next search
    stopping = true;
    send("stop");
  }

  function start(fen) {
    if (disposed) return;
    wanted = fen;
    ensureWorker();
    if (!searching) begin();
    else if (running === fen && !stopping) return; // already searching this position
    else requestStop();
  }

  function stop() {
    wanted = null;
    requestStop();
  }

  function dispose() {
    disposed = true;
    wanted = null;
    worker?.terminate();
    worker = null;
  }

  return { start, stop, dispose };
}

/**
 * Sequential fixed-depth evaluator used to measure how much a played move
 * loses. Resolves with the best move and the White-relative score.
 */
export function createDepthEngine({ workerFactory = url => new Worker(url), onError } = {}) {
  let worker = null;
  let ready = false;
  let disposed = false;
  let current = null;
  let swallow = 0; // bestmove replies belonging to cancelled searches
  const queue = [];

  const send = text => worker.postMessage(text);

  function pump() {
    if (!ready || current || disposed || !queue.length) return;
    current = queue.shift();
    send(`position fen ${current.fen}`);
    send(`go depth ${current.depth}`);
  }

  function handle(line) {
    if (line === "uciok") {
      send("setoption name MultiPV value 1");
      send("isready");
    } else if (line === "readyok") {
      ready = true;
      pump();
    } else if (line.startsWith("bestmove")) {
      if (swallow > 0) { swallow--; pump(); return; }
      const job = current;
      current = null;
      if (!job) return;
      const move = line.split(/\s+/)[1];
      const best = job.best;
      if (!best || !move || move === "(none)") {
        job.reject(new Error("Stockfish returned no evaluation."));
      } else {
        let bestSan = null;
        try {
          const game = new Chess(job.fen);
          bestSan = game.move({ from: move.slice(0, 2), to: move.slice(2, 4), promotion: move.slice(4, 5) || "q" }).san;
        } catch { /* leave null */ }
        job.resolve({
          fen: job.fen, depth: best.depth, searched: job.depth, cp: scoreToCp(best),
          mate: best.mate, bestUci: move, bestSan,
          line: best.line || [],   // principal variation in SAN (used by the "why not?" preview)
        });
      }
      pump();
    } else if (current && line.startsWith("info ")) {
      const parsed = parseEngineInfo(line, current.fen);
      if (parsed && parsed.multipv === 1 && (!current.best || parsed.depth >= current.best.depth)) current.best = parsed;
    }
  }

  function ensureWorker() {
    if (worker) return;
    worker = attachWorker(workerFactory, handle, error => {
      onError?.(error);
      rejectAll(error);
      dispose();
    });
    send("uci");
  }

  function rejectAll(error) {
    const jobs = [...queue];
    queue.length = 0;
    if (current) { jobs.push(current); current = null; }
    for (const job of jobs) job.reject(error);
  }

  return {
    evaluate(fen, depth = 18) {
      if (disposed) return Promise.reject(new Error("Engine cancelled."));
      ensureWorker();
      return new Promise((resolve, reject) => {
        queue.push({ fen, depth, resolve, reject, best: null });
        pump();
      });
    },
    cancel() {
      const hadCurrent = !!current;
      rejectAll(new Error("Engine cancelled."));
      if (hadCurrent && worker) { swallow++; send("stop"); }
    },
    dispose() {
      rejectAll(new Error("Engine cancelled."));
      disposed = true;
      worker?.terminate();
      worker = null;
    },
  };
}
