// PGN import: whole files from ChessBase, Lichess, Chess Tempo, books' companion files.
// Produces Zhessty move trees with comments, NAGs and the [%cal]/[%csl] board marks.
import { Chess } from "chess.js";
import { mergeMarks, normalizeMarks, parsePgnComment, isEmptyMarks } from "./marks.mjs";

const STANDARD = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
const MAX_GAMES = 2000;
const MAX_NODES = 10000;

// Move glyphs as NAGs (PGN standard numbering).
export const GLYPH_TO_NAG = { "!": 1, "?": 2, "!!": 3, "??": 4, "!?": 5, "?!": 6, "□": 7, "=": 10, "∞": 13, "⩲": 14, "+=": 14, "⩱": 15, "=+": 15, "±": 16, "+/-": 16, "∓": 17, "-/+": 17, "+-": 18, "-+": 19 };
export const NAG_TO_GLYPH = { 1: "!", 2: "?", 3: "!!", 4: "??", 5: "!?", 6: "?!", 7: "□", 10: "=", 13: "∞", 14: "+=", 15: "=+", 16: "±", 17: "∓", 18: "+−", 19: "−+", 22: "⨀", 32: "⟳", 36: "↑", 40: "→", 44: "=/∞", 132: "⇆", 138: "⊕", 146: "N" };
export const NAG_NAMES = { 1: "good move", 2: "mistake", 3: "brilliant move", 4: "blunder", 5: "interesting move", 6: "dubious move", 7: "only move", 10: "equal position", 13: "unclear", 14: "White is slightly better", 15: "Black is slightly better", 16: "White is better", 17: "Black is better", 18: "White is winning", 19: "Black is winning", 22: "zugzwang", 32: "development advantage", 36: "initiative", 40: "attack", 44: "compensation", 132: "counterplay", 138: "time trouble", 146: "novelty" };

// ---- tokenizer -------------------------------------------------------------

function tokenize(text) {
  const tokens = [];
  const src = String(text).replace(/^﻿/, "").replace(/\r\n?/g, "\n");
  let i = 0;
  let lineStart = true;
  while (i < src.length) {
    const c = src[i];
    if (c === "\n") { i += 1; lineStart = true; continue; }
    if (lineStart && c === "%") { while (i < src.length && src[i] !== "\n") i += 1; continue; }   // escape line
    lineStart = false;
    if (/\s/.test(c)) { i += 1; continue; }
    if (c === "[") {
      const end = src.indexOf("]", i);
      const body = src.slice(i + 1, end < 0 ? src.length : end);
      const m = /^\s*([A-Za-z0-9_]+)\s+"((?:[^"\\]|\\.)*)"\s*$/.exec(body);
      if (m) tokens.push({ t: "tag", name: m[1], value: m[2].replace(/\\(.)/g, "$1") });
      i = end < 0 ? src.length : end + 1;
      continue;
    }
    if (c === "{") {
      const end = src.indexOf("}", i);
      tokens.push({ t: "comment", value: src.slice(i + 1, end < 0 ? src.length : end) });
      i = end < 0 ? src.length : end + 1;
      continue;
    }
    if (c === ";") { const end = src.indexOf("\n", i); tokens.push({ t: "comment", value: src.slice(i + 1, end < 0 ? src.length : end) }); i = end < 0 ? src.length : end; continue; }
    if (c === "(") { tokens.push({ t: "(" }); i += 1; continue; }
    if (c === ")") { tokens.push({ t: ")" }); i += 1; continue; }
    if (c === "$") { const m = /^\$(\d+)/.exec(src.slice(i)); if (m) { tokens.push({ t: "nag", value: Number(m[1]) }); i += m[0].length; continue; } i += 1; continue; }
    // a run of non-space, non-delimiter characters
    let j = i;
    while (j < src.length && !/[\s{}()\[\];$]/.test(src[j])) j += 1;
    if (j === i) { i += 1; continue; }
    tokens.push({ t: "word", value: src.slice(i, j) });
    i = j;
  }
  return tokens;
}

const RESULT = /^(1-0|0-1|1\/2-1\/2|½-½|\*)$/;
const FIGURINE = { "♔": "K", "♕": "Q", "♖": "R", "♗": "B", "♘": "N", "♚": "K", "♛": "Q", "♜": "R", "♝": "B", "♞": "N", "♙": "", "♟": "" };

/** Split "12...Nxe5!?" into { san: "Nxe5", nags: [5] }; returns null for move numbers and results. */
export function splitMoveWord(word) {
  let w = word.replace(/^\d+\s*\.+/, "");               // "12." / "12..." prefix glued to the move
  if (!w || RESULT.test(w) || /^\d+\.*$/.test(word)) return null;
  w = w.replace(/[♔♕♖♗♘♚♛♜♝♞♙♟]/g, ch => FIGURINE[ch]).replace(/[–—]/g, "-").replace(/^0-0-0/, "O-O-O").replace(/^0-0/, "O-O");
  const nags = [];
  const glyph = /(!!|\?\?|!\?|\?!|!|\?|□|⩲|⩱|±|∓|\+-|-\+|=\+|\+=|∞|=)$/;
  let m;
  while ((m = glyph.exec(w)) && w.length > m[1].length) {
    // "+-" etc. after a check sign: keep the check; position glyphs only when clearly separate
    nags.unshift(GLYPH_TO_NAG[m[1]]);
    w = w.slice(0, -m[1].length);
  }
  w = w.replace(/e\.p\.$/i, "").replace(/[#+]+$/, "");
  return { san: w, nags };
}

// ---- parser ----------------------------------------------------------------

/**
 * Parse every game in a PGN text.
 * Returns [{ headers, startFen, tree, errors, moveCount }]; trees use Zhessty's node format.
 */
export function parsePgn(text) {
  const tokens = tokenize(text);
  const games = [];
  let pos = 0;
  while (pos < tokens.length && games.length < MAX_GAMES) {
    const headers = {};
    while (pos < tokens.length && tokens[pos].t === "tag") { headers[tokens[pos].name] = tokens[pos].value; pos += 1; }
    const startPos = pos;
    // the movetext runs until the result token or the next tag block
    let depth = 0;
    while (pos < tokens.length) {
      const tok = tokens[pos];
      if (tok.t === "tag" && depth === 0) break;
      if (tok.t === "(") depth += 1;
      if (tok.t === ")") depth = Math.max(0, depth - 1);
      pos += 1;
      if (tok.t === "word" && RESULT.test(tok.value) && depth === 0) break;
    }
    const body = tokens.slice(startPos, pos);
    if (!Object.keys(headers).length && !body.some(t => t.t === "word" || t.t === "comment")) continue;
    games.push(buildGame(headers, body));
  }
  return games;
}

function buildGame(headers, tokens) {
  const errors = [];
  let startFen = STANDARD;
  if (headers.FEN) {
    try { startFen = new Chess(headers.FEN).fen(); } catch (error) { errors.push(`Bad FEN header: ${error.message}`); }
  }
  let nextId = 1;
  let count = 0;
  const root = { id: "root", san: null, comment: "", children: [] };
  const addComment = (node, body) => {
    const parsed = parsePgnComment(body);
    if (parsed.text) node.comment = node.comment ? `${node.comment} ${parsed.text}` : parsed.text;
    if (!isEmptyMarks(parsed.marks)) node.marks = node.marks ? mergeMarks(node.marks, parsed.marks) : normalizeMarks(parsed.marks);
  };
  // recursive descent over a variation; `parent` is the node the first move hangs off
  let i = 0;
  const line = (parent, fen) => {
    let current = parent;              // node after the last move of this line
    let before = { node: parent, fen, moved: false }; // position before the last move of this line
    let chessFen = fen;
    let dead = false;                  // an illegal move stops this line (its variations are skipped too)
    let openingComment = null;         // a comment before a variation's first move: its name
    while (i < tokens.length) {
      const tok = tokens[i];
      if (tok.t === ")") { i += 1; return; }
      i += 1;
      if (tok.t === "comment") {
        if (parent !== root && !before.moved && openingComment === null) {
          const parsed = parsePgnComment(tok.value);
          if (parsed.text && parsed.text.length <= 80 && isEmptyMarks(parsed.marks)) { openingComment = parsed.text; continue; }
        }
        addComment(current, tok.value);
        continue;
      }
      if (tok.t === "nag") { if (before.moved && !dead) current.nags = [...new Set([...(current.nags || []), tok.value])]; continue; }
      if (tok.t === "(") {
        if (dead || !before.moved) { skip(); continue; }    // nothing to branch from
        line(before.node, before.fen);
        continue;
      }
      if (tok.t !== "word" || dead) continue;
      const move = splitMoveWord(tok.value);
      if (!move) continue;
      const game = new Chess(chessFen);
      let played;
      try { played = game.move(move.san, { strict: false }); } catch { played = null; }
      if (!played) { errors.push(`Illegal or unreadable move "${tok.value}" after ${moveLabel(chessFen)}`); dead = true; continue; }
      if (++count > MAX_NODES) { errors.push("Game is too large; the rest was skipped."); dead = true; continue; }
      const existing = current.children.find(child => child.san === played.san);
      const node = existing || { id: `n${nextId++}`, san: played.san, comment: "", children: [] };
      if (!existing) current.children.push(node);
      if (move.nags.length) node.nags = [...new Set([...(node.nags || []), ...move.nags])];
      if (openingComment) { if (!existing) node.label = openingComment; openingComment = null; }
      before = { node: current, fen: chessFen, moved: true };
      current = node;
      chessFen = game.fen();
    }
  };
  const skip = () => { let d = 1; while (i < tokens.length && d) { const t = tokens[i++]; if (t.t === "(") d += 1; else if (t.t === ")") d -= 1; } };
  line(root, startFen);
  return { headers, startFen, tree: root, errors, moveCount: count };
}

const moveLabel = fen => {
  const [, turn, , , , number] = fen.split(" ");
  return `move ${number}${turn === "b" ? " (Black to move)" : ""}`;
};

// ---- finding the diagram inside a game -----------------------------------------

const positionKey = fen => fen.split(" ").slice(0, 2).join(" ");

/**
 * Every node of a parsed game whose position matches `fen` (pieces and side to move),
 * with the path of moves that leads there. Lets a whole game be opened at the book's diagram.
 */
export function findPosition(game, fen) {
  const want = positionKey(fen);
  const hits = [];
  const walk = (node, chessFen, path) => {
    if (positionKey(chessFen) === want) hits.push({ node, fen: chessFen, path });
    for (const child of node.children) {
      const g = new Chess(chessFen);
      g.move(child.san);
      walk(child, g.fen(), [...path, child.san]);
    }
  };
  walk(game.tree, game.startFen, []);
  return hits;
}

/** A tree that starts at `node` (its continuation and variations), as a new root. */
export function subtreeFrom(node) {
  const clone = structuredClone(node);
  return { ...clone, id: "root", san: null };
}

/** Short label for a game in a picker: "Carlsen – Anand, Chennai 2013 (1-0)". */
export function gameLabel(game, index) {
  const h = game.headers;
  const players = [h.White, h.Black].filter(x => x && x !== "?").join(" – ");
  const where = [h.Event && h.Event !== "?" ? h.Event : "", (h.Date || "").slice(0, 4).replace(/\?+/, "")].filter(Boolean).join(" ");
  const result = h.Result && h.Result !== "*" ? ` (${h.Result})` : "";
  return `${index + 1}. ${players || h.ChapterName || h.Annotator || "Game"}${where ? `, ${where}` : ""}${result}`;
}
