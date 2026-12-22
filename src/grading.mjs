import { Chess } from "chess.js";
import { MATE_CP } from "./engine.mjs";

// Move grading: after real engine evaluations exist, a played move is graded by
// how much it loses against the engine's best move, in centipawns from the
// mover's point of view. Nothing is graded until both positions are evaluated.
export const GRADE_DEPTH = 18;
export const DEEP_GRADE_DEPTH = 24;
export const CLOSE_CALL = [30, 150];

// Vizier's grade palette (text/accent colours of its badges).
export const GRADE_COLORS = {
  Top: "#23643a", Strong: "#176b68", Good: "#2d5a3d",
  Subpar: "#92400e", Error: "#9a3412", Blunder: "#991b1b",
};

export function fenKey(fen) {
  return fen.split(/\s+/).slice(0, 4).join(" ");
}

export function verdictForLoss(loss, isTop) {
  if (isTop) return "Top";
  if (loss === null || loss === undefined) return "Unrated";
  if (loss >= 300) return "Blunder";
  if (loss >= 100) return "Error";
  if (loss >= 50) return "Subpar";
  if (loss > 15) return "Good";
  return "Strong";
}

export function moverLoss(mover, beforeWhiteCp, afterWhiteCp) {
  const raw = mover === "w" ? beforeWhiteCp - afterWhiteCp : afterWhiteCp - beforeWhiteCp;
  return Math.max(0, Math.min(MATE_CP, Math.round(raw)));
}

/** White-relative score of a finished game position, or null if play continues. */
export function terminalScore(chess) {
  if (chess.isCheckmate()) return chess.turn() === "b" ? MATE_CP : -MATE_CP;
  if (chess.isDraw() || chess.isStalemate()) return 0;
  return null;
}

/** Every played move in the tree with the position before and after it. */
export function collectPositions(startFen, tree) {
  const entries = [];
  const walk = (node, fen) => {
    for (const child of node.children || []) {
      const before = new Chess(fen);
      const mover = before.turn();
      const move = before.move(child.san);
      entries.push({
        nodeId: child.id,
        san: child.san,
        uci: move.from + move.to + (move.promotion || ""),
        mover,
        parentFen: fen,
        childFen: before.fen(),
      });
      walk(child, before.fen());
    }
  };
  walk(tree, new Chess(startFen).fen());
  return entries;
}

/** Put the moves on the path to the selected node first, in play order. */
export function orderEntries(entries, pathIds) {
  const onPath = new Set(pathIds);
  return [...entries.filter(e => onPath.has(e.nodeId)), ...entries.filter(e => !onPath.has(e.nodeId))];
}

export function gradeNodes(entries, cache) {
  const grades = new Map();
  for (const entry of entries) {
    const parent = cache.get(entry.parentFen);
    if (!parent?.bestUci) continue;
    const terminal = terminalScore(new Chess(entry.childFen));
    const child = terminal === null ? cache.get(entry.childFen) : { cp: terminal, searched: Infinity, depth: Infinity };
    if (!child) continue;
    const isTop = entry.uci === parent.bestUci;
    const loss = isTop ? 0 : moverLoss(entry.mover, parent.cp, child.cp);
    grades.set(entry.nodeId, {
      verdict: verdictForLoss(loss, isTop),
      loss,
      bestSan: parent.bestSan,
      bestUci: parent.bestUci,
      depth: Math.min(parent.depth ?? 0, child.depth ?? 0),
      searched: Math.min(parent.searched ?? 0, child.searched ?? 0),
    });
  }
  return grades;
}

/**
 * The next position that still needs an engine evaluation, or null when every
 * move is graded (close calls are re-checked deeper before being trusted).
 */
export function nextNeeded(entries, cache) {
  const missing = depth => {
    for (const entry of entries) {
      for (const fen of [entry.parentFen, entry.childFen]) {
        if (terminalScore(new Chess(fen)) !== null) continue;
        if ((cache.get(fen)?.searched ?? 0) < depth) return { fen, depth };
      }
    }
    return null;
  };
  const shallow = missing(GRADE_DEPTH);
  if (shallow) return shallow;
  const grades = gradeNodes(entries, cache);
  const close = entries.filter(entry => {
    const grade = grades.get(entry.nodeId);
    return grade && grade.verdict !== "Top" && grade.loss >= CLOSE_CALL[0] && grade.loss < CLOSE_CALL[1];
  });
  for (const entry of close) {
    for (const fen of [entry.parentFen, entry.childFen]) {
      if (terminalScore(new Chess(fen)) !== null) continue;
      if ((cache.get(fen)?.searched ?? 0) < DEEP_GRADE_DEPTH) return { fen, depth: DEEP_GRADE_DEPTH };
    }
  }
  return null;
}

/** Evaluation cache keyed by position; keeps the deepest result, optionally persisted. */
export function createEvalCache(storage = null, storageKey = "zhessty-eval-v1", limit = 1500) {
  const map = new Map();
  try {
    const saved = JSON.parse(storage?.getItem(storageKey) || "[]");
    for (const [key, value] of saved) {
      if (typeof key === "string" && Number.isFinite(value?.cp) && typeof value.bestUci === "string") map.set(key, value);
    }
  } catch { /* an unreadable cache is simply empty */ }
  let timer = null;
  const persist = () => {
    try {
      storage?.setItem(storageKey, JSON.stringify([...map].slice(-limit)));
    } catch { /* storage may be unavailable */ }
  };
  return {
    get: fen => map.get(fenKey(fen)),
    set(fen, entry) {
      const key = fenKey(fen);
      const old = map.get(key);
      if (old && (old.searched ?? 0) >= (entry.searched ?? 0)) return;
      map.delete(key);
      map.set(key, entry);
      if (storage) { clearTimeout(timer); timer = setTimeout(persist, 500); }
    },
    get size() { return map.size; },
  };
}

// The book's own verdict (its move symbol) against the engine's grade.
const BOOK_PRAISE = { 1: "!", 3: "!!" };
const BOOK_CRITICISM = { 2: "?", 4: "??" };

/**
 * When a book symbol and the engine clearly disagree, a short explanation; otherwise null.
 * "!"/"!!" but the engine says Subpar/Error/Blunder, or "?"/"??" but the engine says Top/Strong.
 * "!?" and "?!" are opinions about risk, not accuracy, so they are never flagged.
 */
export function bookDisagreement(nags, grade) {
  if (!grade || !nags?.length) return null;
  const praise = nags.map(n => BOOK_PRAISE[n]).find(Boolean);
  const criticism = nags.map(n => BOOK_CRITICISM[n]).find(Boolean);
  const lost = grade.loss >= 100000 ? "decisive" : `${grade.loss} cp`;
  if (praise && ["Subpar", "Error", "Blunder"].includes(grade.verdict)) {
    return { kind: "overrated", symbol: praise, text: `Marked ${praise}, but the engine grades it ${grade.verdict} (${lost} lost; top choice ${grade.bestSan || "—"}).` };
  }
  if (criticism && ["Top", "Strong"].includes(grade.verdict)) {
    return { kind: "underrated", symbol: criticism, text: `Marked ${criticism}, but the engine grades it ${grade.verdict}${grade.verdict === "Top" ? " (its first choice)" : ` (${lost} lost)`}.` };
  }
  return null;
}
