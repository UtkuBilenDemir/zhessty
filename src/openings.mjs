// Opening names by position (Lichess chess-openings, CC0). Positions are keyed by
// pieces, side to move, castling rights and en passant square, so transpositions match.
import { Chess } from "chess.js";

export const openingKey = fen => fen.split(" ").slice(0, 4).join(" ");

/** Build { key: "ECO|Name" } from the TSV files' text. Later (longer) lines win for the same position. */
export function buildOpeningIndex(tsvTexts) {
  const index = {};
  const rows = [];
  for (const text of tsvTexts) {
    for (const line of text.split("\n").slice(1)) {
      const [eco, name, pgn] = line.split("\t");
      if (eco && name && pgn) rows.push({ eco, name, pgn });
    }
  }
  // shorter lines first so a position reached by a longer, more specific line keeps the specific name
  rows.sort((a, b) => a.pgn.length - b.pgn.length);
  for (const { eco, name, pgn } of rows) {
    const game = new Chess();
    for (const token of pgn.split(/\s+/)) {
      if (!token || /^\d+\.+$/.test(token)) continue;
      game.move(token);
    }
    index[openingKey(game.fen())] = `${eco}|${name}`;
  }
  return index;
}

// Pieces and side to move only: a diagram often doesn't say who may still castle.
const looseKey = fen => fen.split(" ").slice(0, 2).join(" ");
const looseIndexes = new WeakMap();
function looseIndex(index) {
  let loose = looseIndexes.get(index);
  if (!loose) {
    loose = {};
    for (const [key, value] of Object.entries(index)) {
      const k = looseKey(key);
      // keep the entry with the most castling rights (the normal game) when several share pieces + side
      const rights = key.split(" ")[2] === "-" ? 0 : key.split(" ")[2].length;
      if (!loose[k] || rights > loose[k].rights) loose[k] = { value, rights };
    }
    looseIndexes.set(index, loose);
  }
  return loose;
}

export function lookupOpening(index, fen) {
  if (!index) return null;
  const hit = index[openingKey(fen)] ?? looseIndex(index)[looseKey(fen)]?.value;
  if (!hit) return null;
  const [eco, name] = hit.split("|");
  return { eco, name };
}

/** The most specific opening reached along a list of positions (the last one that has a name). */
export function openingAlong(index, fens) {
  let found = null;
  for (const fen of fens) found = lookupOpening(index, fen) || found;
  return found;
}
