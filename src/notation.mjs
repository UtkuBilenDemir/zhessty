// Move text as printed in books, read from a PDF/EPUB text selection:
// "12.Nf3 Bb7 13.Qe2 (13.c4!? 0-0) 13...Nd7 with a strong centre."
// Handles figurines, other languages' piece letters, long algebraic, prose in between,
// and uses move numbers to decide where a variation branches off.
import { Chess } from "chess.js";
import { GLYPH_TO_NAG } from "./pgn.mjs";

// Piece letters in the order K Q R B N, per language (pawn letters are dropped).
export const PIECE_LETTERS = {
  en: "KQRBN",
  de: "KDTLS",   // König Dame Turm Läufer Springer
  fr: "RDTFC",   // Roi Dame Tour Fou Cavalier
  es: "RDTAC",   // Rey Dama Torre Alfil Caballo
  it: "RDTAC",   // Re Donna Torre Alfiere Cavallo
  nl: "KDTLP",   // Koning Dame Toren Loper Paard
  pt: "RDTBC",   // Rei Dama Torre Bispo Cavalo
  ru: "ЖФЛСК",   // Король (written Кр) Ферзь Ладья Слон Конь (К); Ж is an internal stand-in for Кр
  tr: "ŞVKFA",   // Şah Vezir Kale Fil At
  pl: "KHWGS",   // Król Hetman Wieża Goniec Skoczek
  sv: "KDTLS",
  cz: "KDVSJ",   // Král Dáma Věž Střelec Jezdec
};
const FIGURINES = { "♔": "K", "♕": "Q", "♖": "R", "♗": "B", "♘": "N", "♚": "K", "♛": "Q", "♜": "R", "♝": "B", "♞": "N", "♙": "", "♟": "" };

function cleanText(text) {
  return String(text)
    .normalize("NFC")
    .replace(/[­​-‍﻿]/g, "")          // soft hyphens, zero-width
    .replace(/-\n(?=[a-h]\d)/g, "-")                       // "Nf3-\ne5"
    .replace(/[‐‑‒–—−]/g, "-")
    .replace(/…/g, "...")
    .replace(/[“”„]/g, '"')
    .replace(/[ﬁﬂ]/g, m => (m === "ﬁ" ? "fi" : "fl"))
    .replace(/[♔♕♖♗♘♚♛♜♝♞♙♟]/g, m => FIGURINES[m])
    .replace(/[\[{]/g, "(").replace(/[\]}]/g, ")");
}

// Tokens: move numbers, parentheses, glyph-only words, and other words.
function tokenize(text) {
  const out = [];
  const re = /(\d+)\s*(\.{3}|\.\s*\.\s*\.|\.)|[()]|[^\s()]+/g;
  let m;
  while ((m = re.exec(text))) {
    if (m[1] && Number(m[1]) > 0 && Number(m[1]) <= 300) out.push({ t: "num", n: Number(m[1]), black: m[2].replace(/\s/g, "") === "..." });
    else if (m[1]) out.push({ t: "word", v: m[0] });        // a year or page number, not a move number
    else if (m[0] === "(" || m[0] === ")") out.push({ t: m[0] });
    else out.push({ t: "word", v: m[0] });
  }
  // "12.Nf3": the regex splits it into num + word already; "12...Nf3" likewise.
  return out;
}

const GLYPH_TAIL = /(!!|\?\?|!\?|\?!|!|\?|□|⩲|⩱|±|∓|\+-|-\+|=\+|\+=|∞|N)$/;
const TRAILING_PUNCT = /[,;:.]+$/;

/** Convert one word to candidate SAN strings under a piece-letter map, plus NAGs. */
function candidates(word, letters) {
  let w = word.replace(TRAILING_PUNCT, "");
  const nags = [];
  let m;
  while ((m = GLYPH_TAIL.exec(w)) && w.length > m[1].length) {
    if (m[1] === "N" && !/[a-h][1-8]N$/.test(w)) break;   // "N" novelty only right after a square
    if (GLYPH_TO_NAG[m[1]]) nags.unshift(GLYPH_TO_NAG[m[1]]);
    else if (m[1] === "N") nags.unshift(146);
    w = w.slice(0, -m[1].length);
  }
  w = w.replace(/[#+†‡]+$/, "").replace(/e\.?p\.?$/i, "").replace(/:/g, "x");
  if (/^[0O]-[0O]-[0O]$/i.test(w)) return { sans: ["O-O-O"], nags };
  if (/^[0O]-[0O]$/i.test(w)) return { sans: ["O-O"], nags };
  if (letters === PIECE_LETTERS.ru) w = w.replace(/^Кр/, "Ж");
  const map = {};
  [..."KQRBN"].forEach((en, i) => { map[letters[i]] = map[letters[i]] || en; });
  let piece = "";
  if (map[w[0]] !== undefined && !/^[a-h]/.test(w)) { piece = map[w[0]]; w = w.slice(1); }
  else if (/^[KQRBN]/.test(w) && letters !== PIECE_LETTERS.en) return { sans: [], nags };   // a letter not in this language
  // promotion piece in the local language: "e8D" / "e8=D"
  w = w.replace(/=?([A-ZА-ЯŞ])$/u, (all, p) => (map[p] ? `=${map[p]}` : all));
  // long algebraic "Ng1-f3", "e2-e4", "Nf3xe5"
  const long = /^([a-h][1-8])[-x]?([a-h][1-8])(=[QRBN])?$/.exec(w);
  const sans = [];
  if (long) sans.push({ from: long[1], to: long[2], promotion: long[3]?.[1]?.toLowerCase(), piece });
  if (/^[a-h]?[1-8]?x?[a-h][1-8](=[QRBN])?$/.test(w)) sans.push(piece + w);
  return { sans, nags };
}

function tryMove(fen, word, letters) {
  const { sans, nags } = candidates(word, letters);
  for (const san of sans) {
    const game = new Chess(fen);
    try {
      const move = typeof san === "string" ? game.move(san, { strict: false }) : game.move({ from: san.from, to: san.to, promotion: san.promotion || "q" });
      if (move && (typeof san === "string" || !san.piece || move.piece === san.piece.toLowerCase() || (san.piece === "N" && move.piece === "n"))) {
        return { san: move.san, fen: game.fen(), nags };
      }
    } catch { /* not legal here */ }
  }
  return null;
}

// OCR of figurine fonts gives junk instead of the piece letter ("Jtxc3", "~d3", "liJc6", "'i'c2").
// Resolve by legality: if exactly one piece type can make that move, it is that piece, and the same
// junk is remembered for this text so later ambiguous cases resolve the same way.
const OCR_DIGITS = s => s.replace(/([a-h])S(?=[+#!?,.;:)]*$)/, "$15").replace(/([a-h])[lI](?=[+#!?,.;:)]*$)/, "$11");
export function fuzzyMove(fen, word, learned = new Map()) {
  const w = OCR_DIGITS(word.replace(/[,;.)]+$/, ""));
  const m = /^(.{1,4}?)\s?(x|:)?([a-h][1-8])(=?[QRBN])?([+#†]*)([!?]*)$/.exec(w);
  if (!m) return null;
  const junk = m[1];
  if (/^[a-h]$/.test(junk) || /^[KQRBN]$/.test(junk) || /^[a-h][1-8]?$/.test(junk)) return null;   // ordinary moves are not junk
  const capture = m[2] ? "x" : "";
  const nags = m[6] && GLYPH_TO_NAG[m[6]] ? [GLYPH_TO_NAG[m[6]]] : [];
  const legal = [];
  for (const piece of "NBRQK") {
    const game = new Chess(fen);
    try { const move = game.move(`${piece}${capture}${m[3]}`, { strict: false }); if (move) legal.push({ piece, san: move.san, fen: game.fen() }); } catch { /* not this piece */ }
  }
  const known = learned.get(junk);
  const pick = legal.length === 1 ? legal[0] : legal.find(l => l.piece === known);
  if (!pick) return null;
  if (legal.length === 1) learned.set(junk, pick.piece);
  return { san: pick.san, fen: pick.fen, nags, fuzzy: true };
}

const numberOf = fen => { const [, turn, , , , n] = fen.split(" "); return { n: Number(n), black: turn === "b" }; };

/**
 * Parse move text starting from `startFen`. Returns
 * { tree, moves, language, skipped: [words], firstPly } where tree uses Zhessty's node format.
 */
export function parseMoveText(text, startFen, { language = null } = {}) {
  const cleaned = cleanText(text);
  const tokens = tokenize(cleaned);
  const langs = language ? [language] : Object.keys(PIECE_LETTERS);
  let best = null;
  for (const lang of langs) {
    const result = build(tokens, startFen, PIECE_LETTERS[lang]);
    result.language = lang;
    if (!best || result.moves > best.moves) best = result;
  }
  return best;
}

function build(tokens, startFen, letters) {
  let nextId = 1;
  let moves = 0;
  const skipped = [];
  const numberedMisses = [];   // a word right after a move number that could not be played
  let numbered = 0;
  const root = { id: "root", san: null, comment: "", children: [] };
  let pendingProse = [];
  // A line is a list of { node, fen } from its branch point; variations push new lines.
  const stack = [];
  let line = [{ node: root, fen: startFen }];
  let started = false;
  let expect = null;        // move number just read, if any
  let afterMove = false;    // the previous token was a move (or its symbol): an unnumbered reply may follow

  const attachProse = () => {
    if (!pendingProse.length) return;
    const text = pendingProse.join(" ").replace(/\s+([,.;:!?])/g, "$1").trim();
    pendingProse = [];
    if (!text || !started) return;
    const target = line[line.length - 1].node;
    target.comment = target.comment ? `${target.comment} ${text}` : text;
  };

  // Lines read recently, newest last: where a reader's memory would look for "3 Nc3".
  const history = [];
  const learned = new Map();
  let fuzzy = 0;
  const attempt = (fen, word) => tryMove(fen, OCR_DIGITS(word), letters) || fuzzyMove(fen, word, learned);
  // Where does a numbered move belong? The latest position with that number and side, on the current
  // line, then its enclosing lines, then recently read lines, where the word is actually a legal move.
  const branchPoint = (want, word) => {
    const contexts = [line, ...stack.slice().reverse().map(s => s.line), ...history.slice().reverse()];
    const seen = new Set();
    for (const ctx of contexts) {
      for (let i = ctx.length - 1; i >= 0; i--) {
        const at = numberOf(ctx[i].fen);
        if (at.n !== want.n || at.black !== want.black) continue;
        if (seen.has(ctx[i].fen)) continue;
        seen.add(ctx[i].fen);
        if (!word || attempt(ctx[i].fen, word)) return { ctx, index: i };
      }
    }
    return null;
  };

  for (let k = 0; k < tokens.length; k++) {
    const tok = tokens[k];
    if (tok.t === "num") { expect = tok; afterMove = false; continue; }
    // dot-less numbers ("4 a3 Bxc3+ 5 bxc3"), common in English books: a small integer right before a word
    if (tok.t === "word" && /^\d{1,3}$/.test(tok.v) && Number(tok.v) > 0 && tokens[k + 1]?.t === "word") {
      expect = { t: "num", n: Number(tok.v), black: false, loose: true };
      afterMove = false;
      continue;
    }
    if (tok.t === "(") {
      attachProse();
      stack.push({ line, startedHere: started });
      // a variation is by default an alternative to the last move on the line
      line = line.length > 1 ? line.slice(0, -1) : line.slice();
      line.variation = true;
      line.fresh = true;
      afterMove = false;
      continue;
    }
    if (tok.t === ")") {
      attachProse();
      if (stack.length) line = stack.pop().line;
      expect = null;
      afterMove = false;
      continue;
    }
    // a word: a move here?
    let fen = line[line.length - 1].fen;
    let base = line;
    if (expect) {
      // the number may move us: to the matching ply on this line or an outer one
      const current = numberOf(fen);
      if (current.n !== expect.n || current.black !== (expect.black || false)) {
        const wantBlack = expect.black;
        const at = branchPoint({ n: expect.n, black: wantBlack }, tok.v);
        // Books go back in prose ("Instead, 8 Bd3 ...", "after 1 e4 e5 ..."): a numbered move that
        // doesn't fit here belongs at that move number on the current line, as a branch.
        if (at) {
          base = at.ctx.slice(0, at.index + 1);
          fen = base[base.length - 1].fen;
        } else if (!started) {
          // text that starts before the diagram: wait for the right number
          expect = null;
          pendingProse.push(tok.v);
          continue;
        }
      }
    }
    if (expect) numbered += 1;
    const canStart = started || expect || /^[KQRBNa-hО0]/.test(tok.v);
    let played = canStart ? tryMove(fen, tok.v, letters) : null;
    if (!played && (expect || (started && afterMove))) {
      played = tryMove(fen, OCR_DIGITS(tok.v), letters) || fuzzyMove(fen, tok.v, learned);
      if (played?.fuzzy) fuzzy += 1;
    }
    // prose guard: before the first move, only accept a move that has a number or looks unmistakable
    if (played && ((started && afterMove) || expect || /^[A-ZА-Я0O]/u.test(tok.v) || /\d/.test(tok.v) && tokens[k + 1]?.t === "word" && tryMove(played.fen, tokens[k + 1].v, letters))) {
      attachProse();
      if (base !== line) { line = base; line.fresh = false; }
      line.fresh = false;
      const parent = line[line.length - 1].node;
      let node = parent.children.find(c => c.san === played.san);
      if (!node) {
        node = { id: `n${nextId++}`, san: played.san, comment: "", children: [] };
        parent.children.push(node);
      }
      if (played.nags.length) node.nags = [...new Set([...(node.nags || []), ...played.nags])];
      line = [...line, { node, fen: played.fen }];
      line.variation = base.variation;
      history.push(line);
      moves += 1;
      started = true;
      expect = null;
      afterMove = true;
      continue;
    }
    // the number did not lead to a playable move (a plan such as "and 9 Bb2"): keep it in the prose
    if (expect) pendingProse.push(expect.loose ? String(expect.n) : `${expect.n}${expect.black ? "..." : "."}`);
    if (expect && !expect.loose) numberedMisses.push(`${expect.n}${expect.black ? "..." : "."}${tok.v}`);
    else if (expect?.loose && /^[KQRBNa-h0O]/.test(tok.v) && /[1-8]/.test(tok.v)) numberedMisses.push(`${expect.n} ${tok.v}`);
    expect = null;
    // glyph-only words after a move ("!?", "+-") belong to it
    if (started && GLYPH_TAIL.test(tok.v) && /^[!?□⩲⩱±∓+\-=∞]+$/.test(tok.v) && GLYPH_TO_NAG[tok.v]) {
      const node = line[line.length - 1].node;
      if (node.san) node.nags = [...new Set([...(node.nags || []), GLYPH_TO_NAG[tok.v]])];
      continue;   // afterMove stays as it was
    }
    if (/^[a-hKQRBN0O].{0,6}$/.test(tok.v) && /[1-8]/.test(tok.v)) skipped.push(tok.v);
    pendingProse.push(tok.v);
    // a word that ends a sentence or clause breaks the move run; plain prose does too
    afterMove = false;
  }
  attachProse();
  // where the reading ended: the position after the last move read (e.g. the one a "(D)" diagram shows)
  const finalFen = line[line.length - 1]?.fen || startFen;
  return { tree: root, moves, skipped, numbered, numberedMisses, fuzzy, finalFen };
}
