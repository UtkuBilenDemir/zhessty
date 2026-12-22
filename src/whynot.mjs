// "Why not …?": explain a candidate move the user is considering, without playing it.
import { Chess } from "chess.js";
import { verdictForLoss, moverLoss } from "./grading.mjs";

const moveLabel = (fen, san) => {
  const [, turn, , , , number] = fen.split(" ");
  return turn === "w" ? `${number}.${san}` : `${number}...${san}`;
};

/** SAN line with move numbers, starting from `fen`: "10.Bxf7+ Kxf7 11.Qd5+". */
export function numberedLine(fen, sans, max = 4) {
  const game = new Chess(fen);
  const out = [];
  for (const san of sans.slice(0, max)) {
    const turn = game.turn();
    const number = game.moveNumber();
    let move;
    try { move = game.move(san); } catch { break; }
    out.push(turn === "w" ? `${number}.${move.san}` : out.length === 0 ? `${number}...${move.san}` : move.san);
  }
  return out.join(" ");
}

const score = cp => (Math.abs(cp) >= 100000 ? (cp > 0 ? "+M" : "−M") : `${cp >= 0 ? "+" : "−"}${(Math.abs(cp) / 100).toFixed(2)}`);

/**
 * A candidate move judged against the best move.
 * `before`: engine result for the current position ({ cp, bestUci, bestSan }), White-relative.
 * `after`: engine result for the position after the candidate ({ cp, line }), White-relative.
 * Returns { verdict, loss, sentence, refutation: [{from,to}] }.
 */
const pawns = cp => (Math.abs(cp) >= 100000 ? "decisive" : `${(Math.abs(cp) / 100).toFixed(1)} pawn${Math.abs(cp) === 100 ? "" : "s"}`);
const participle = text => text.replace(/^wins /, "winning ").replace(/^mates in /, "with mate in ").replace(/^mates$/, "with mate").replace(/^loses /, "losing ");

/**
 * A candidate move judged against the best move.
 * `before`: engine result for the current position ({ cp, bestUci, bestSan }), White-relative.
 * `after`: engine result for the position after the candidate ({ cp, mate, line }), White-relative.
 * Returns { verdict, loss, sentence, refutation: [{from,to}], bestUci }.
 */
export function whyNot(fen, candidateSan, before, after) {
  const game = new Chess(fen);
  const mover = game.turn();
  const move = game.move(candidateSan);
  const isTop = before.bestUci === move.from + move.to + (move.promotion || "");
  const loss = isTop ? 0 : moverLoss(mover, before.cp, after.cp);
  const verdict = verdictForLoss(loss, isTop);
  const replyLine = numberedLine(game.fen(), after.line || []);
  const probe = new Chess(game.fen());
  const refutation = [];
  for (const san of (after.line || []).slice(0, 4)) {
    try { const m = probe.move(san); refutation.push({ from: m.from, to: m.to }); } catch { break; }
  }
  const asked = moveLabel(fen, move.san);
  const best = before.bestSan ? moveLabel(fen, before.bestSan) : "";
  // what the candidate leads to, for the side that plays it
  const cons = consequence(fen, [move.san, ...(after.line || [])], mover, after);
  let sentence;
  if (isTop) sentence = `${asked} is the engine's first choice${replyLine ? `; play could go ${replyLine}` : ""} (${score(after.cp)}).`;
  else if (["Top", "Strong", "Good"].includes(verdict)) sentence = `${asked} is fine (${verdict}, ${pawns(loss)} behind ${best}). A likely reply: ${replyLine || "—"}.`;
  else {
    const what = cons.text ? `It ${cons.text}: ` : "";
    sentence = `Why not ${asked}? ${what}${replyLine || "the reply"} (${verdict}, ${pawns(loss)} worse). Better: ${best}.`;
  }
  return { verdict, loss, sentence, refutation, san: move.san, bestUci: before.bestUci, consequence: cons };
}

/**
 * What the opponent threatens, judged by what ignoring it would cost.
 * `current`: engine result for the position as it is; `nullResult`: for the same position with the other side to move.
 * Returns { serious, cost, text }.
 */
export function threatSummary(fen, nullFen, current, nullResult) {
  const passer = fen.split(" ")[1];
  const other = passer === "w" ? "b" : "w";
  const name = side => (side === "w" ? "White" : "Black");
  const mateForOther = nullResult.mate !== null && nullResult.mate !== undefined && (nullResult.mate > 0) === (other === "w");
  const currentCp = current.mate !== null && current.mate !== undefined ? (current.mate > 0 ? 100000 : -100000) : current.cp;
  const nullCp = mateForOther ? (other === "w" ? 100000 : -100000) : nullResult.cp;
  const cost = Math.max(0, passer === "w" ? currentCp - nullCp : nullCp - currentCp);
  const san = nullResult.bestSan || "";
  const shown = other === "b" ? `…${san}` : san;
  const cons = consequence(nullFen, nullResult.line?.length ? nullResult.line : [san], other, nullResult);
  const serious = mateForOther || cost >= 50;
  if (!san) return { serious: false, cost: 0, text: "No threat found." };
  if (!serious) return { serious, cost, text: `No serious threat right now (${name(other)}'s most useful move would be ${shown}).` };
  const how = cons.text ? `, ${participle(cons.text)}` : "";
  const worth = mateForOther ? "" : ` Ignoring it costs about ${pawns(cost)}.`;
  return { serious, cost, text: `${name(other)} threatens ${shown}${how}.${worth}` };
}

// ---- Consequences in chess words: "wins a pawn", "loses the queen", "mate" ----
const VALUE = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
function material(game) {
  let white = 0, black = 0;
  for (const row of game.board()) for (const sq of row) if (sq) { if (sq.color === "w") white += VALUE[sq.type]; else black += VALUE[sq.type]; }
  return { w: white, b: black };
}

/**
 * Material change for `side` after playing `sans` from `fen` (positive = side gains).
 * Stops at the first illegal move; only the first `plies` moves count.
 */
export function materialSwing(fen, sans, side, plies = 6) {
  const game = new Chess(fen);
  const start = material(game);
  for (const san of sans.slice(0, plies)) { try { game.move(san); } catch { break; } }
  const end = material(game);
  const other = side === "w" ? "b" : "w";
  return (end[side] - start[side]) - (end[other] - start[other]);
}

/** "a pawn", "a piece", "the exchange", "a rook", "the queen" for a material difference in pawns. */
export function materialWords(points) {
  const n = Math.abs(points);
  if (n >= 8) return "the queen";
  if (n >= 5) return "a rook";
  if (n === 4) return "a piece and a pawn";
  if (n === 3) return "a piece";
  if (n === 2) return "the exchange";
  if (n === 1) return "a pawn";
  return "";
}

/**
 * What a line does for the side that plays its first move: { kind: "mate" | "material" | "position", text }.
 * `evalAfter` is the engine result at the end (White-relative cp or mate).
 */
export function consequence(fen, sans, side, evalAfter) {
  if (evalAfter?.mate !== null && evalAfter?.mate !== undefined) {
    const forWhite = evalAfter.mate > 0;
    const good = (side === "w") === forWhite;
    return { kind: "mate", text: good ? `mates${Math.abs(evalAfter.mate) > 1 ? ` in ${Math.abs(evalAfter.mate)}` : ""}` : `gets mated${Math.abs(evalAfter.mate) > 1 ? ` in ${Math.abs(evalAfter.mate)}` : ""}` };
  }
  const swing = materialSwing(fen, sans, side);
  const words = materialWords(swing);
  if (words) return { kind: "material", text: swing > 0 ? `wins ${words}` : `loses ${words}` };
  return { kind: "position", text: "" };
}
