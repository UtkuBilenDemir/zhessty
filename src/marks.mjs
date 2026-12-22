// The user's own board marks: arrows and square marks per position, in the four
// colours that PGN tools share (G, R, Y, B). Stored on each move-tree node and
// written to PGN as the standard [%cal ...] / [%csl ...] comment commands that
// Lichess, ChessBase, Chess Tempo and python-chess read. A note on a mark has no
// standard slot, so it is written as plain readable text ("Marks: b5–c6: pins the
// knight") in the same comment, which every tool shows and Zhessty reads back.

export const MARK_COLORS = ["G", "R", "Y", "B"];
export const MARK_COLOR_NAMES = { G: "green", R: "red", Y: "yellow", B: "blue" };
const SQUARE = /^[a-h][1-8]$/;
const MAX_MARKS = 64;
const MAX_NOTE = 200;

export function emptyMarks() {
  return { arrows: [], squares: [] };
}

export function isEmptyMarks(marks) {
  return !marks || (!marks.arrows?.length && !marks.squares?.length);
}

const cleanColor = color => (MARK_COLORS.includes(String(color).toUpperCase()) ? String(color).toUpperCase() : "G");
const cleanNote = note => String(note ?? "").replace(/[{}\[\]\r\n]+/g, " ").replace(/\s+/g, " ").trim().slice(0, MAX_NOTE);

/** Validate and normalise marks from saved data or user input. Unknown fields are dropped. */
export function normalizeMarks(raw) {
  const out = emptyMarks();
  if (!raw || typeof raw !== "object") return out;
  const seenA = new Set();
  for (const arrow of Array.isArray(raw.arrows) ? raw.arrows : []) {
    const from = String(arrow?.from || "").toLowerCase();
    const to = String(arrow?.to || "").toLowerCase();
    if (!SQUARE.test(from) || !SQUARE.test(to) || from === to || seenA.has(from + to)) continue;
    seenA.add(from + to);
    const item = { from, to, color: cleanColor(arrow.color) };
    const note = cleanNote(arrow.note);
    if (note) item.note = note;
    out.arrows.push(item);
    if (out.arrows.length >= MAX_MARKS) break;
  }
  const seenS = new Set();
  for (const mark of Array.isArray(raw.squares) ? raw.squares : []) {
    const square = String(mark?.square || "").toLowerCase();
    if (!SQUARE.test(square) || seenS.has(square)) continue;
    seenS.add(square);
    const item = { square, color: cleanColor(mark.color) };
    const note = cleanNote(mark.note);
    if (note) item.note = note;
    out.squares.push(item);
    if (out.squares.length >= MAX_MARKS) break;
  }
  return out;
}

/** Lichess behaviour: drawing the same arrow again in the same colour removes it, in another colour recolours it. */
export function toggleArrow(marks, from, to, color) {
  const next = normalizeMarks(marks);
  color = cleanColor(color);
  if (!SQUARE.test(from) || !SQUARE.test(to) || from === to) return next;
  const index = next.arrows.findIndex(a => a.from === from && a.to === to);
  if (index < 0) next.arrows.push({ from, to, color });
  else if (next.arrows[index].color === color) next.arrows.splice(index, 1);
  else next.arrows[index] = { ...next.arrows[index], color };
  return normalizeMarks(next);
}

export function toggleSquare(marks, square, color) {
  const next = normalizeMarks(marks);
  color = cleanColor(color);
  if (!SQUARE.test(square)) return next;
  const index = next.squares.findIndex(s => s.square === square);
  if (index < 0) next.squares.push({ square, color });
  else if (next.squares[index].color === color) next.squares.splice(index, 1);
  else next.squares[index] = { ...next.squares[index], color };
  return normalizeMarks(next);
}

export function setMarkNote(marks, key, note) {
  const next = normalizeMarks(marks);
  const target = key.length === 4
    ? next.arrows.find(a => a.from + a.to === key)
    : next.squares.find(s => s.square === key);
  if (!target) return next;
  const clean = cleanNote(note);
  if (clean) target.note = clean; else delete target.note;
  return next;
}

// ---- PGN ---------------------------------------------------------------

const NOTES_LABEL = "Marks:";

/** Readable notes for tools that only show text, e.g. "Marks: b5–c6: pins the knight; c6: weak". */
function readableNotes(marks) {
  const items = [
    ...marks.arrows.filter(a => a.note).map(a => `${a.from}–${a.to}: ${a.note}`),
    ...marks.squares.filter(s => s.note).map(s => `${s.square}: ${s.note}`),
  ];
  return items.length ? `${NOTES_LABEL} ${items.join("; ")}` : "";
}

/** The body of one PGN comment holding the marks, or "" when there are none. */
export function marksToPgnComment(rawMarks) {
  const marks = normalizeMarks(rawMarks);
  if (isEmptyMarks(marks)) return "";
  const parts = [];
  if (marks.squares.length) parts.push(`[%csl ${marks.squares.map(s => s.color + s.square).join(",")}]`);
  if (marks.arrows.length) parts.push(`[%cal ${marks.arrows.map(a => a.color + a.from + a.to).join(",")}]`);
  const text = readableNotes(marks);
  return text ? `${parts.join("")} ${text}` : parts.join("");
}

const COMMAND = /\[%(\w+)\s+([^\]]*)\]/g;
// Lichess exported numeric squares for a while (issue lichess-org/lila#11983): "G5236" = from 52 to 36, a1 = 0.
const numericSquare = n => (Number.isInteger(n) && n >= 0 && n < 64 ? String.fromCharCode(97 + (n % 8)) + (Math.floor(n / 8) + 1) : null);

function parseArrowToken(token) {
  const t = token.trim();
  let m = /^([GRYBOC])?([a-h][1-8])([a-h][1-8])$/i.exec(t);
  if (m) return { color: m[1] || "G", from: m[2].toLowerCase(), to: m[3].toLowerCase() };
  m = /^([GRYBOC])(\d{1,2})(\d{2})$/.exec(t);          // old numeric form, best effort
  if (m) {
    const from = numericSquare(Number(m[2]));
    const to = numericSquare(Number(m[3]));
    if (from && to) return { color: m[1], from, to };
  }
  return null;
}

function parseSquareToken(token) {
  const t = token.trim();
  let m = /^([GRYBOC])?([a-h][1-8])$/i.exec(t);
  if (m) return { color: m[1] || "G", square: m[2].toLowerCase() };
  m = /^([GRYBOC])(\d{1,2})$/.exec(t);
  if (m && numericSquare(Number(m[2]))) return { color: m[1], square: numericSquare(Number(m[2])) };
  return null;
}

// Orange and cyan exist in some tools; map them to the nearest shared colour.
const mapColor = c => ({ O: "Y", C: "B" })[String(c).toUpperCase()] || String(c).toUpperCase();

/**
 * Split a PGN comment body into its text and the commands we understand.
 * Returns { text, marks, eval, clock, hasNotes }. Unknown commands stay in the text.
 */
export function parsePgnComment(body) {
  const raw = { arrows: [], squares: [] };
  let evalValue = null;
  let clock = null;
  const text = String(body ?? "").replace(COMMAND, (whole, name, args) => {
    switch (name.toLowerCase()) {
      case "cal":
        for (const token of args.split(/[,\s]+/)) {
          const a = parseArrowToken(token);
          if (a) raw.arrows.push({ ...a, color: mapColor(a.color) });
        }
        return " ";
      case "csl":
        for (const token of args.split(/[,\s]+/)) {
          const s = parseSquareToken(token);
          if (s) raw.squares.push({ ...s, color: mapColor(s.color) });
        }
        return " ";
      case "eval": evalValue = args.trim(); return " ";
      case "clk": clock = args.trim(); return " ";
      case "emt": case "anno": return " ";
      default: return whole;
    }
  });
  let marks = normalizeMarks(raw);
  let plain = text.replace(/\s+/g, " ").trim();
  // Notes written by Zhessty: "Marks: e7–e5: the classical reply; c6: weak". Only notes that
  // belong to a mark in this comment are taken; the rest of the text stays as it is.
  const at = plain.lastIndexOf(NOTES_LABEL);
  let notesFound = false;
  if (at >= 0 && !isEmptyMarks(marks)) {
    const body = plain.slice(at + NOTES_LABEL.length);
    const item = /\s*([a-h][1-8])(?:[–-]([a-h][1-8]))?:\s(.*?)(?=;\s[a-h][1-8](?:[–-][a-h][1-8])?:\s|$)/gy;
    let m;
    let consumed = 0;
    let parsed = marks;
    while ((m = item.exec(body))) {
      const key = m[1] + (m[2] || "");
      const exists = m[2] ? parsed.arrows.some(a => a.from + a.to === key) : parsed.squares.some(s => s.square === key);
      if (!exists) break;
      parsed = setMarkNote(parsed, key, m[3]);
      consumed = item.lastIndex;
      if (body[item.lastIndex] === ";") item.lastIndex += 1;
    }
    if (consumed && consumed >= body.trimEnd().length) {
      marks = parsed;
      notesFound = true;
      plain = plain.slice(0, at).trim();
    }
  }
  return {
    text: plain,
    marks,
    eval: evalValue,
    clock,
    hasNotes: notesFound,
  };
}

/** Merge marks from several comments on one move (some tools split them). */
export function mergeMarks(a, b) {
  const merged = normalizeMarks(a);
  for (const arrow of normalizeMarks(b).arrows) {
    if (!merged.arrows.some(x => x.from === arrow.from && x.to === arrow.to)) merged.arrows.push(arrow);
  }
  for (const square of normalizeMarks(b).squares) {
    if (!merged.squares.some(x => x.square === square.square)) merged.squares.push(square);
  }
  return normalizeMarks(merged);
}
