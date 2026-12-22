import { Chessboard, COLOR, INPUT_EVENT_TYPE } from "cm-chessboard";
import { Chess } from "chess.js";
import { createRecognizer, resolveOrientation } from "@scoriiu/fenshot";
import { createDepthEngine, createLiveEngine, formatScore } from "./engine.mjs";
import { arrowPolygon, arrowSpecs } from "./arrows.mjs";
import {
  isEmptyMarks, MARK_COLOR_NAMES, MARK_COLORS, setMarkNote, toggleArrow, toggleSquare,
} from "./marks.mjs";
import { colorFromModifiers, engineArrowStyle, MARK_FILL, userArrowShape } from "./markview.mjs";
import { findPosition, gameLabel, NAG_NAMES, NAG_TO_GLYPH, parsePgn, subtreeFrom } from "./pgn.mjs";
import { parseMoveText } from "./notation.mjs";
import { lookupOpening, openingAlong } from "./openings.mjs";
import { threatSummary, whyNot } from "./whynot.mjs";
import {
  bookDisagreement, collectPositions, createEvalCache, gradeNodes, nextNeeded, orderEntries,
} from "./grading.mjs";
import {
  appendMoveToTree,
  branchNeighbor,
  countDescendants,
  candidateFen,
  castlingField,
  castlingOptions,
  EMPTY_PLACEMENT,
  START_PLACEMENT,
  enPassantAnyOptions,
  enPassantOptions,
  createEmptyTree,
  investigationSnapshot,
  investigationToPgn,
  mergeTree,
  nullMoveFen,
  movePiece,
  pathToNode,
  placementToGrid,
  play,
  promoteNode,
  branchStart,
  removeNode,
  replayLine,
  setPiece,
  validateInvestigation,
  validatedGame,
} from "./position.mjs";
import "cm-chessboard/assets/chessboard.css";

const $ = id => document.getElementById(id);

// A row of toggle buttons that behaves like a <select> (value, options, "change" events).
// Native dropdowns don't open inside Zotero's reader panels, so the panel uses these instead.
function makeChoices(el) {
  let current = "";
  const mark = () => {
    for (const b of el.querySelectorAll(".choice")) {
      const on = b.dataset.value === current;
      b.setAttribute("aria-checked", String(on));
      b.tabIndex = on ? 0 : -1;
    }
  };
  const wire = b => b.addEventListener("click", () => {
    if (current === b.dataset.value) return;
    current = b.dataset.value;
    mark();
    el.dispatchEvent(new Event("change"));
  });
  Object.defineProperty(el, "value", { get: () => current, set: v => { current = String(v); mark(); } });
  Object.defineProperty(el, "options", { get: () => [...el.querySelectorAll(".choice")].map(b => ({ value: b.dataset.value, text: b.textContent })) });
  el.setOptions = options => {
    el.replaceChildren(...options.map(o => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "choice";
      b.setAttribute("role", "radio");
      b.dataset.value = String(o.value);
      b.textContent = o.text;
      b.title = o.text;
      wire(b);
      return b;
    }));
    mark();
  };
  for (const b of el.querySelectorAll(".choice")) wire(b);
  el.addEventListener("keydown", event => {
    if (!["ArrowRight", "ArrowDown", "ArrowLeft", "ArrowUp"].includes(event.key)) return;
    const buttons = [...el.querySelectorAll(".choice")];
    const i = buttons.findIndex(b => b.dataset.value === current);
    const next = buttons[(i + (event.key === "ArrowRight" || event.key === "ArrowDown" ? 1 : buttons.length - 1)) % buttons.length];
    if (next) { next.click(); next.focus(); }
    event.preventDefault();
    event.stopPropagation();
  });
  return el;
}
for (const id of ["ep-square", "engine-style", "import-game"]) makeChoices(document.getElementById(id));
const labelFor = payload => (payload.free ? payload.page : `PDF page ${payload.page}`);
let board;
let game;
let startFen = "";
let turn = null;
let recognition = null;
let tree = createEmptyTree();
let currentNodeId = "root";
let nodesById = new Map();
let freshArmed = false;
let currentContext = {};
let savedSnapshot = "";
let pendingSnapshot = "";
let saving = false;
let engine = null;
let engineFen = null;
let liveOn = false;
let flipped = false;
let arrowsOn = (() => { try { return window.localStorage.getItem("zhessty-arrows") !== "off"; } catch { return true; } })();
const stored = (key, fallback) => { try { return window.localStorage.getItem(key) ?? fallback; } catch { return fallback; } };
const remember = (key, value) => { try { window.localStorage.setItem(key, value); } catch { /* optional */ } };
let marksOn = stored("zhessty-marks", "on") !== "off";
let markColor = MARK_COLORS.includes(stored("zhessty-mark-color", "G")) ? stored("zhessty-mark-color", "G") : "G";
let engineStyle = stored("zhessty-engine-style", "outline") === "filled" ? "filled" : "outline";
let drawMode = false;
let drag = null;            // { from, color } while the user is drawing a mark
let lastLines = null;       // { fen, lines, depth } from the live search
let grades = new Map();     // nodeId -> grade, filled only from real engine evaluations
let grader = null;
let gradingActive = false;
let lastRender = 0;
let renderTimer = null;
const SVG_NS = "http://www.w3.org/2000/svg";
const evalCache = createEvalCache((() => { try { return window.localStorage; } catch { return null; } })());
const GRADE_COLORS = ["Top", "Strong", "Good", "Subpar", "Error", "Blunder"];

function status(text, error = false) {
  $("status").textContent = text;
  $("status").classList.toggle("error", error);
}

// The board faces the side to move unless the user has flipped it.
function desiredOrientation() {
  const natural = turn === "b" ? COLOR.black : COLOR.white;
  return flipped ? (natural === COLOR.white ? COLOR.black : COLOR.white) : natural;
}

function applyOrientation(attempt = 0) {
  if (!board) return;
  for (const button of document.querySelectorAll(".flip")) button.setAttribute("aria-pressed", String(flipped));
  void board.setOrientation(desiredOrientation(), false).then(() => {
    // The board ignores a change requested while another is still running: wait a moment and ask again.
    if (board.getOrientation() !== desiredOrientation() && attempt < 25) setTimeout(() => applyOrientation(attempt + 1), 40);
    else drawArrows();
  });
}

function update() {
  revealCurrent();
  if (whyPreview && game?.fen() !== whyPreview.fen) { whyPreview = null; whyJob += 1; if ($("whynot-result")) $("whynot-result").hidden = true; }
  syncEngine();
  if (board && game) {
    board.disableMoveInput();
    void board.setPosition(game.fen(), false).then(() => {
      if (!$("play").hidden && !game.isGameOver() && !drawMode) {
        if (board.isMoveInputEnabled()) board.disableMoveInput();   // two quick updates must not both enable it
        board.enableMoveInput(onInput, game.turn() === "w" ? COLOR.white : COLOR.black);
      } else if (!$("setup").hidden) {
        enableSetupInput();
      }
      drawArrows();
    });
  }
  drawArrows();
  refreshGrades();
  if (liveOn) void gradingLoop();
  loadComment();
  renderMarksList();
  renderNagBar();
  renderOpening();
  void updateThreat();
  updateBadges();
  if (!$("import").hidden) refreshImport();
  updateNavigation();
  updateSaveState();
  if (!$("play").hidden && game) status(game.isGameOver() ? "Game over" : `${game.turn() === "w" ? "White" : "Black"} to move`);
}

function message(text) {
  const out = $("engine-result");
  out.replaceChildren();
  out.textContent = text;
  lastLines = null;
}

function syncEngine() {
  if (!liveOn) return;
  if (!game || $("play").hidden) {
    engine?.stop();
    engineFen = null;
    message("Live analysis paused until you start playing.");
    return;
  }
  if (game.isGameOver()) {
    engine?.stop();
    engineFen = null;
    message("Game over — nothing to analyse.");
    return;
  }
  if (engineFen === game.fen()) return;
  engineFen = game.fen();
  if (lastLines?.fen !== engineFen) message("Analysing…");
  try {
    engine ??= createLiveEngine({
      onUpdate: (fen, lines, depth) => {
        if (!liveOn || fen !== game?.fen()) return;
        lastLines = { fen, lines: new Map(lines), depth };
        scheduleLines();
      },
      onError: failEngine,
    });
    engine.start(engineFen);
  } catch (error) {
    failEngine(error);
  }
}

function failEngine(error) {
  engine?.dispose();
  engine = null;
  engineFen = null;
  liveOn = false;
  grader?.dispose();
  grader = null;
  setLiveButton();
  message(`Analysis unavailable: ${error.message || error}`);
  drawArrows();
}

// Engine output arrives many times a second; redraw at a calm pace so the
// lines stay clickable.
function scheduleLines() {
  const wait = 250 - (Date.now() - lastRender);
  if (wait <= 0) { renderLines(); return; }
  if (!renderTimer) renderTimer = setTimeout(renderLines, wait);
}

function renderLines() {
  clearTimeout(renderTimer);
  renderTimer = null;
  lastRender = Date.now();
  if (!lastLines || lastLines.fen !== game?.fen()) return;
  drawArrows();
  const out = $("engine-result");
  const { fen, lines, depth } = lastLines;
  let head = out.querySelector(".pv-head");
  if (!head) {
    out.replaceChildren();
    head = document.createElement("div");
    head.className = "pv-head";
    out.append(head);
  }
  head.textContent = `White-relative · depth ${depth}`;
  const ranks = [...lines.keys()].sort((a, b) => a - b);
  for (const row of [...out.querySelectorAll(".pv-line")]) {
    if (!ranks.includes(Number(row.dataset.rank))) row.remove();
  }
  for (const rank of ranks) {
    const result = lines.get(rank);
    let row = out.querySelector(`.pv-line[data-rank="${rank}"]`);
    if (!row) {
      row = document.createElement("div");
      row.className = "pv-line";
      row.dataset.rank = String(rank);
      const score = document.createElement("span");
      score.className = "pv-score";
      row.append(score);
      out.append(row);
    }
    row.firstChild.textContent = formatScore(result);
    let draw = row.querySelector(".pv-draw");
    if (!draw) {
      draw = document.createElement("button");
      draw.type = "button";
      draw.className = "pv-draw";
      draw.textContent = "↗";
      draw.title = "Draw this line's first moves as my arrows";
      draw.setAttribute("aria-label", `Draw engine line ${rank} as my arrows`);
      row.append(draw);
    }
    draw.onclick = () => drawLineAsMarks(fen, result);
    const signature = result.line.join(" ");
    if (row.dataset.line === signature) continue;
    row.dataset.line = signature;
    [...row.querySelectorAll(".pv-num, .pv-move")].forEach(node => node.remove());
    const drawButton = row.querySelector(".pv-draw");
    const parts = fen.split(" ");
    let color = parts[1];
    let number = Number(parts[5]) || 1;
    result.line.forEach((san, index) => {
      if (color === "w" || index === 0) {
        const label = document.createElement("span");
        label.className = "pv-num";
        label.textContent = color === "w" ? `${number}.` : `${number}…`;
        const db = row.querySelector(".pv-draw");
        if (db) row.insertBefore(label, db); else row.append(label);
      }
      const move = document.createElement("button");
      move.type = "button";
      move.className = "pv-move";
      move.textContent = san;
      move.title = "Play this line up to here";
      move.addEventListener("click", () => playEngineLine(fen, result.line, index + 1));
      if (drawButton) row.insertBefore(move, drawButton); else row.append(move);
      if (color === "b") number += 1;
      color = color === "w" ? "b" : "w";
    });
  }
}

// An engine line's first moves as the user's own arrows on this position:
// the side to move's moves green, the replies red; the score goes into the first arrow's note.
const LINE_ARROWS = 3;
function drawLineAsMarks(fen, result) {
  const node = getNode(currentNodeId);
  if (!node || !game || game.fen() !== fen) return;
  const probe = new Chess(fen);
  let marks = node.marks || { arrows: [], squares: [] };
  let added = 0;
  result.line.slice(0, LINE_ARROWS).forEach((san, i) => {
    let move;
    try { move = probe.move(san); } catch { return; }
    if (!move || marks.arrows.some(a => a.from === move.from && a.to === move.to)) return;
    marks = toggleArrow(marks, move.from, move.to, i % 2 === 0 ? "G" : "R");
    if (i === 0) marks = setMarkNote(marks, move.from + move.to, `engine ${formatScore(result)}: ${result.line.slice(0, LINE_ARROWS).join(" ")}`);
    added += 1;
  });
  if (!added) { status("Those arrows are already drawn."); return; }
  node.marks = marks;
  if (!marksOn) setMarksOn(true);
  afterMarksChanged();
  status(`Drew ${added} arrow${added === 1 ? "" : "s"} from the engine line as your marks. Save to keep them.`);
}

function playEngineLine(fen, sans, count) {
  if (!game || game.fen() !== fen || $("play").hidden) return;
  const probe = new Chess(fen);
  let id = currentNodeId;
  for (const san of sans.slice(0, count)) {
    try { probe.move(san); } catch { break; }
    id = appendMoveToTree(tree, id, san);
  }
  if (id === currentNodeId) return;
  rebuildIndex();
  currentNodeId = id;
  game = replayLine(startFen, pathToNode(tree, id));
  update();
}

// Overlay layers on top of the board: engine arrows below, the user's own marks above.
function overlayLayer(name) {
  const svg = board?.view?.svg;
  if (!svg) return null;
  let overlay = svg.querySelector("g.zhessty-overlay");
  if (!overlay) {
    overlay = document.createElementNS(SVG_NS, "g");
    overlay.setAttribute("class", "zhessty-overlay");
    overlay.setAttribute("pointer-events", "none");
    overlay.setAttribute("aria-hidden", "true");
    for (const layer of ["zhessty-arrows", "zhessty-marks"]) {
      const g = document.createElementNS(SVG_NS, "g");
      g.setAttribute("class", layer);
      overlay.append(g);
    }
  }
  if (overlay !== svg.lastElementChild) svg.append(overlay);   // the board may redraw underneath
  return overlay.querySelector(`g.${name}`);
}

function squareCenter(square) {
  const rect = board?.view?.svg?.querySelector(`rect[data-square="${square}"]`);
  if (!rect) return null;
  const size = Number(rect.getAttribute("width"));
  return { x: Number(rect.getAttribute("x")) + size / 2, y: Number(rect.getAttribute("y")) + size / 2, size };
}

function svgEl(name, attrs) {
  const el = document.createElementNS(SVG_NS, name);
  for (const [key, value] of Object.entries(attrs)) el.setAttribute(key, String(value));
  return el;
}

// The last move, as in Vizier: corner brackets (cm-chessboard's frame marker), grey on the
// square the piece left and in the grade's colour on the square it landed on (dark grey until graded).
const LANDING_STROKE = {
  Top: "#4f9d69", Strong: "#42a5a5", Good: "#7fae5a",
  Subpar: "#d9a92f", Error: "#e88a3c", Blunder: "#e05a3a",
};
const ORIGIN_STROKE = "#9a9a9a";
const UNGRADED_STROKE = "#555";
function cornerFrame(x, y, size, width) {
  const i = width / 2, arm = size * 0.27, r = size * 0.06;   // the stroke lies on the square's edge
  const L = x + i, T = y + i, R = x + size - i, B = y + size - i;
  return [
    `M${L},${T + arm} L${L},${T + r} Q${L},${T} ${L + r},${T} L${L + arm},${T}`,
    `M${R - arm},${T} L${R - r},${T} Q${R},${T} ${R},${T + r} L${R},${T + arm}`,
    `M${R},${B - arm} L${R},${B - r} Q${R},${B} ${R - r},${B} L${R - arm},${B}`,
    `M${L + arm},${B} L${L + r},${B} Q${L},${B} ${L},${B - r} L${L},${B - arm}`,
  ].join(" ");
}
function drawLastMove() {
  const svg = board?.view?.svg;
  const anySquare = svg?.querySelector("rect[data-square]");
  if (!anySquare) return;
  let layer = svg.querySelector("g.zhessty-lastmove");
  if (!layer) {
    layer = document.createElementNS(SVG_NS, "g");
    layer.setAttribute("class", "zhessty-lastmove");
    layer.setAttribute("pointer-events", "none");
    layer.setAttribute("aria-hidden", "true");
  }
  // keep it right above the squares and below the pieces, even after the board redraws
  if (layer.previousSibling !== anySquare.parentNode) anySquare.parentNode.after(layer);
  layer.replaceChildren();
  const last = !$("play").hidden && game ? game.history({ verbose: true }).at(-1) : null;
  if (!last) return;
  const verdict = grades.get(currentNodeId)?.verdict;
  for (const [square, stroke, kind] of [[last.from, ORIGIN_STROKE, "from"], [last.to, LANDING_STROKE[verdict] || UNGRADED_STROKE, "to"]]) {
    const rect = svg.querySelector(`rect[data-square="${square}"]`);
    if (!rect) continue;
    const size = Number(rect.getAttribute("width"));
    const width = Math.max(1.6, size * 0.05);
    layer.append(svgEl("path", {
      d: cornerFrame(Number(rect.getAttribute("x")), Number(rect.getAttribute("y")), size, width),
      fill: "none", stroke, "stroke-width": width, "stroke-linecap": "round", opacity: kind === "from" ? 0.85 : 0.95,
      class: `last-move last-move-${kind}`, "data-last": square, "data-verdict": kind === "to" ? verdict || "" : "",
    }));
  }
}

function drawArrows() {
  drawLastMove();
  const layer = overlayLayer("zhessty-arrows");
  if (!layer) return;
  layer.replaceChildren();
  drawMarks();
  const t = currentThreat();
  const threat = t?.result;
  if (threat?.bestUci) {
    const from = squareCenter(threat.bestUci.slice(0, 2));
    const to = squareCenter(threat.bestUci.slice(2, 4));
    if (from && to) {
      const minor = !t.summary.serious;
      layer.append(svgEl("polygon", {
        points: arrowPolygon(from.x, from.y, to.x, to.y, 0.2 * from.size, from.size),
        ...engineArrowStyle(minor ? "#9a9a9a" : THREAT_COLOR, 0.5, "outline"),
        "stroke-width": minor ? "1.6" : "2.4",
        opacity: minor ? "0.55" : "1",
        class: `threat-arrow${minor ? " minor" : ""}`,
      }));
    }
  }
  if (whyPreview && game && whyPreview.fen === game.fen()) {
    const probe = new Chess(whyPreview.fen);
    const first = probe.move(whyPreview.san);
    // three steps at most: the candidate (blue), the opponent's reply (red), the mover's next move (grey);
    // the whole line is in the sentence
    const steps = [{ from: first.from, to: first.to, color: "#1f6fd1" }, ...(whyPreview.result?.refutation || []).slice(0, 1).map(m => ({ ...m, color: THREAT_COLOR }))];   // your move, the reply; the rest is in the sentence
    const better = whyPreview.result?.bestUci;
    if (better && !["Top"].includes(whyPreview.result.verdict) && better.slice(0, 4) !== first.from + first.to) {
      const a = squareCenter(better.slice(0, 2));
      const b = squareCenter(better.slice(2, 4));
      if (a && b) layer.append(svgEl("polygon", { points: arrowPolygon(a.x, a.y, b.x, b.y, 0.17 * a.size, a.size), ...engineArrowStyle("#1f8a4c", 0.5, "outline"), "stroke-width": "2", class: "whynot-better" }));
    }
    steps.forEach((step, i) => {
      const a = squareCenter(step.from);
      const b = squareCenter(step.to);
      if (!a || !b) return;
      layer.append(svgEl("polygon", {
        points: arrowPolygon(a.x, a.y, b.x, b.y, 0.17 * a.size, a.size),
        ...engineArrowStyle(step.color, 0.5, "outline"),
        "stroke-width": "2.2",
        class: "whynot-arrow",
        opacity: String(Math.max(0.45, 1 - i * 0.15)),
      }));
      const badge = svgEl("g", { class: "whynot-step" });
      badge.append(
        svgEl("circle", { cx: b.x, cy: b.y, r: a.size * 0.16, fill: "#fff", stroke: step.color, "stroke-width": 1.8 }),
        svgEl("text", { x: b.x, y: b.y + a.size * 0.06, "text-anchor": "middle", "font-size": a.size * 0.18, "font-weight": 700, fill: step.color }),
      );
      badge.lastChild.textContent = String(i + 1);
      layer.append(badge);
    });
  }
  if (!arrowsOn || !liveOn || !game || !lastLines || lastLines.fen !== game.fen() || lastLines.depth < 8) return;
  const specs = arrowSpecs(lastLines.lines, game.turn()).sort((a, b) => a.weight - b.weight);
  for (const spec of specs) {
    const from = squareCenter(spec.from);
    const to = squareCenter(spec.to);
    if (!from || !to) continue;
    layer.append(svgEl("polygon", {
      points: arrowPolygon(from.x, from.y, to.x, to.y, spec.width * from.size, from.size),
      ...engineArrowStyle(spec.color, spec.opacity, engineStyle),
    }));
  }
}

// ---- Threat view: what the opponent would play if the side to move passed ----
const THREAT_DEPTH = 14;
const THREAT_COLOR = "#c0392b";
let threatOn = false;            // off by default, every session
const threatCurrent = new Map();  // FEN -> engine result for the position as it is
let threatEngine = null;
const threatResults = new Map();   // null-move FEN -> engine result

function threatFor(fen) { return threatResults.get(nullMoveFen(fen) || ""); }

function setThreatButton() {
  $("threat").setAttribute("aria-pressed", String(threatOn));
  $("threat").textContent = threatOn ? "Hide threat" : "Show threat";
}

function currentThreat() {
  if (!threatOn || !game || $("play").hidden) return null;
  const nullFen = nullMoveFen(game.fen());
  if (!nullFen) return { inCheck: true };
  const result = threatResults.get(nullFen);
  const current = threatCurrent.get(game.fen());
  if (!result || !current) return { pending: true };
  return { nullFen, result, summary: threatSummary(game.fen(), nullFen, current, result) };
}

function describeThreat() {
  const info = $("threat-info");
  const caption = $("threat-caption");
  const setText = (text, minor = false) => {
    info.textContent = text;
    caption.hidden = !text;
    caption.classList.toggle("minor", minor);
    $("threat-caption-text").textContent = text ? `${minor ? "" : "⚠ "}${text}` : "";
  };
  const t = currentThreat();
  if (!t) { setText(""); return; }
  if (t.inCheck) { setText(`${game.turn() === "w" ? "White" : "Black"} is in check, so there is no threat to show.`, true); return; }
  if (t.pending) { setText("Looking for the threat…", true); return; }
  setText(t.summary.text, !t.summary.serious);
}

async function updateThreat() {
  describeThreat();
  if (!threatOn || !game || $("play").hidden) return;
  const fen = game.fen();
  const nullFen = nullMoveFen(fen);
  if (!nullFen || (threatResults.has(nullFen) && threatCurrent.has(fen))) { describeThreat(); drawArrows(); return; }
  try {
    threatEngine ??= createDepthEngine({});
    threatEngine.cancel();
    if (!threatResults.has(nullFen)) threatResults.set(nullFen, await threatEngine.evaluate(nullFen, THREAT_DEPTH));
    if (!threatCurrent.has(fen)) threatCurrent.set(fen, await threatEngine.evaluate(fen, THREAT_DEPTH));
    for (const map of [threatResults, threatCurrent]) if (map.size > 300) map.delete(map.keys().next().value);
    if (game && game.fen() === fen) { describeThreat(); drawArrows(); }
  } catch (error) {
    if (!/cancel/i.test(error?.message || "")) $("threat-info").textContent = `Threat view unavailable: ${error.message || error}`;
  }
}

function toggleThreat() {
  threatOn = !threatOn;
  setThreatButton();
  if (!threatOn) threatEngine?.cancel();
  void updateThreat();
  drawArrows();
}

// ---- "Why not?": test a move without playing it ----
const WHY_DEPTH = 15;
let whyMode = false;
let whyEngine = null;
let whyPreview = null;     // { fen, san, result }
let whyJob = 0;

function setWhyButton() {
  $("whynot").setAttribute("aria-pressed", String(whyMode));
  $("whynot").textContent = whyMode ? "Testing… make a move" : "Test a move";
  $("whynot-hint").hidden = !whyMode;
  $("board").classList.toggle("testing", whyMode);
  if (whyMode) status("Make the move you want to test on the board. It won't be played. (Esc cancels.)");
}

function toggleWhy() {
  whyMode = !whyMode;
  setWhyButton();
  if (!whyMode) clearWhy();
  update();
}

function clearWhy() {
  whyPreview = null;
  whyJob += 1;
  $("whynot-result").hidden = true;
  drawArrows();
}

async function evaluateDeep(fen) {
  const cached = evalCache.get(fen);
  if (cached && (cached.searched ?? 0) >= WHY_DEPTH && cached.line) return cached;
  whyEngine ??= createDepthEngine({});
  const result = await whyEngine.evaluate(fen, WHY_DEPTH);
  evalCache.set(fen, result);
  return result;
}

async function askWhyNot(from, to) {
  const fen = game.fen();
  const probe = new Chess(fen);
  let move;
  try { move = probe.move({ from, to, promotion: "q" }); } catch { return; }
  if (!move) return;
  const job = ++whyJob;
  whyMode = false;            // one move per test: the board goes back to normal
  setWhyButton();
  update();
  whyPreview = { fen, san: move.san, result: null };
  $("whynot-result").hidden = false;
  $("whynot-result").classList.remove("fine");
  $("whynot-text").textContent = `Testing ${move.san}…`;
  try {
    const before = await evaluateDeep(fen);
    const after = await evaluateDeep(probe.fen());
    if (job !== whyJob || game?.fen() !== fen) return;
    const result = whyNot(fen, move.san, before, after);
    whyPreview = { fen, san: move.san, result };
    $("whynot-text").textContent = result.sentence;
    $("whynot-result").classList.toggle("fine", ["Top", "Strong", "Good"].includes(result.verdict));
    drawArrows();
  } catch (error) {
    if (!/cancel/i.test(error?.message || "")) $("whynot-text").textContent = `Could not test the move: ${error.message || error}`;
  }
}

function playWhy() {
  if (!whyPreview || game?.fen() !== whyPreview.fen) return;
  const { san } = whyPreview;
  clearWhy();
  try { game.move(san); } catch { return; }
  currentNodeId = appendMoveToTree(tree, currentNodeId, san);
  rebuildIndex();
  update();
}

function keepWhy() {
  const result = whyPreview?.result;
  if (!result || game?.fen() !== whyPreview.fen) return;
  const node = getNode(currentNodeId);
  const probe = new Chess(whyPreview.fen);
  const first = probe.move(whyPreview.san);
  let marks = toggleArrow(node.marks || { arrows: [], squares: [] }, first.from, first.to, "B");
  marks = setMarkNote(marks, first.from + first.to, result.sentence);
  result.refutation.slice(0, 2).forEach(({ from, to }) => {
    if (!marks.arrows.some(a => a.from === from && a.to === to)) marks = toggleArrow(marks, from, to, "R");
  });
  node.marks = marks;
  if (!marksOn) setMarksOn(true);
  afterMarksChanged();
  status("The candidate (blue) and its refutation (red) are now your marks. Save to keep them.");
}

function appendUserArrow(layer, from, to, color, opacity = 0.92) {
  const a = squareCenter(from);
  if (!a || !squareCenter(to)) return;
  const shape = userArrowShape(from, to, sq => squareCenter(sq), a.size);
  const points = shape.points.map(p => p.join(",")).join(" ");
  const fill = MARK_FILL[color] || MARK_FILL.G;
  const group = svgEl("g", { opacity, class: "user-arrow" });
  group.append(
    svgEl("polyline", { points, fill: "none", stroke: "#fff", "stroke-width": shape.width + 3.5, "stroke-linecap": "round", "stroke-linejoin": "round" }),
    svgEl("polygon", { points: shape.head, fill: "#fff", stroke: "#fff", "stroke-width": 3.5, "stroke-linejoin": "round" }),
    svgEl("polyline", { points, fill: "none", stroke: fill, "stroke-width": shape.width, "stroke-linecap": "round", "stroke-linejoin": "round" }),
    svgEl("polygon", { points: shape.head, fill }),
  );
  layer.append(group);
}

function appendUserRing(layer, square, color, opacity = 0.95) {
  const c = squareCenter(square);
  if (!c) return;
  const r = c.size * 0.43;
  const group = svgEl("g", { opacity, class: "user-ring" });
  group.append(
    svgEl("circle", { cx: c.x, cy: c.y, r, fill: "none", stroke: "#fff", "stroke-width": c.size * 0.12 }),
    svgEl("circle", { cx: c.x, cy: c.y, r, fill: "none", stroke: MARK_FILL[color] || MARK_FILL.G, "stroke-width": c.size * 0.075 }),
  );
  layer.append(group);
}

function drawMarks(preview = null) {
  const layer = overlayLayer("zhessty-marks");
  if (!layer) return;
  layer.replaceChildren();
  if ($("play").hidden) return;
  const marks = getNode(currentNodeId)?.marks;
  if (marksOn && marks) {
    for (const s of marks.squares) appendUserRing(layer, s.square, s.color);
    for (const a of marks.arrows) appendUserArrow(layer, a.from, a.to, a.color);
  }
  if (preview) {
    if (preview.to && preview.to !== preview.from) appendUserArrow(layer, preview.from, preview.to, preview.color, 0.55);
    else appendUserRing(layer, preview.from, preview.color, 0.55);
  }
}

// ---- Symbols: one move glyph and one position glyph per move ----
const MOVE_NAGS = [1, 2, 3, 4, 5, 6, 7];
const POSITION_NAGS = [10, 13, 14, 15, 16, 17, 18, 19];

function glyphText(node) {
  const nags = node.nags || [];
  const move = nags.filter(n => MOVE_NAGS.includes(n)).map(n => NAG_TO_GLYPH[n]).join("");
  const pos = nags.filter(n => !MOVE_NAGS.includes(n)).map(n => NAG_TO_GLYPH[n] || `$${n}`).join(" ");
  return move + (pos ? ` ${pos}` : "");
}

function renderNagBar() {
  const node = getNode(currentNodeId);
  const pos = (node?.nags || []).find(n => POSITION_NAGS.includes(n));
  $("nag-more").textContent = `${pos ? NAG_TO_GLYPH[pos] : "±"} ▾`;
  $("nag-more").disabled = !node?.san;
  for (const button of document.querySelectorAll("button.nag")) {
    button.disabled = !node?.san;
    button.setAttribute("aria-pressed", String(!!node?.nags?.includes(Number(button.dataset.nag))));
  }
}

function toggleNag(nag) {
  const node = getNode(currentNodeId);
  if (!node?.san) return;
  queueMicrotask(renderMoveChip);
  const group = MOVE_NAGS.includes(nag) ? MOVE_NAGS : POSITION_NAGS;
  const had = node.nags?.includes(nag);
  const rest = (node.nags || []).filter(n => !group.includes(n));
  const next = had ? rest : [...rest, nag].sort((a, b) => a - b);
  if (next.length) node.nags = next; else delete node.nags;
  renderNagBar();
  renderMoves();
  updateBadges();
  updateSaveState();
}

// ---- Import PGN: paste or pick a file, choose a game, add it at the selected position ----
let importGames = [];

const LANGUAGE_NAMES = { en: "English", de: "German", fr: "French", es: "Spanish", it: "Italian", nl: "Dutch", pt: "Portuguese", ru: "Russian", tr: "Turkish", pl: "Polish", sv: "Swedish", cz: "Czech" };

// Book notation: parse it from the selected position, or from an earlier position on the
// current line if that is where the text begins (e.g. the same passage selected again).
function readNotation(text) {
  if (!startFen || !text.trim()) return null;
  const ids = [currentNodeId];
  for (let id = nodesById.get(currentNodeId)?.parentId; id; id = nodesById.get(id)?.parentId) ids.push(id);
  let best = null;
  for (const id of ids) {
    const parsed = parseMoveText(text, replayLine(startFen, pathToNode(tree, id)).fen());
    if (parsed.moves && (!best || parsed.moves > best.parsed.moves)) best = { id, parsed };
  }
  // A study still at the default move 1: if the book's text starts at move N from the diagram
  // ("7 dxc5 Bxc5 8 b4"), adopt that numbering.
  const first = /(\d{1,3})\s*(\.\s*\.\s*\.|…|\.)?\s*(?=[KQRBNa-hO0♔♕♖♗♘♚♛♜♝♞♙♟])/.exec(text);
  const start = startFen.split(" ");
  if (first && start[5] === "1" && Number(first[1]) > 1) {
    const number = Number(first[1]);
    const candidates = [{ id: "root", fen: [...start.slice(0, 5), String(number)].join(" ") }];
    for (const c of candidates) {
      const parsed = parseMoveText(text, c.fen);
      if (parsed.moves && (!best || parsed.moves > best.parsed.moves)) best = { id: c.id, parsed, renumber: number };
    }
  }
  return best;
}

function notationPlan(text) {
  const best = readNotation(text);
  if (!best) return null;
  const { id, parsed } = best;
  const renumber = best.renumber ? ` The diagram becomes move ${best.renumber}, as in the book.` : "";
  const from = id === currentNodeId ? "from the selected position" : `from ${getNode(id)?.san ? `the position after ${getNode(id).san}` : "the start"}`;
  return {
    game: { errors: [] }, source: parsed.tree, targetId: id, notation: true,
    where: `${from} (book notation${parsed.language !== "en" ? `, ${LANGUAGE_NAMES[parsed.language]} piece letters` : ""}).${renumber}`.replace(/\)\.$/, ")"), renumber: best.renumber,
  };
}

function importPlan() {
  const game = importGames[Number($("import-game").value) || 0];
  if (!startFen) return null;
  if (!game) return notationPlan($("import-text").value);
  const here = replayLine(startFen, pathToNode(tree, currentNodeId)).fen();
  const at = findPosition(game, here)[0];
  if (at) return { game, source: subtreeFrom(at.node), targetId: currentNodeId, where: at.path.length ? `after ${lastMoveLabel(at.fen, at.path.at(-1))}` : "from its start" };
  if (currentNodeId !== "root") {
    const atStart = findPosition(game, startFen)[0];
    if (atStart) return { game, source: subtreeFrom(atStart.node), targetId: "root", where: "at the study's starting position" };
  }
  return notationPlan($("import-text").value) || { game, source: null };
}

// "3. Bb5" or "3... Nc6": the move that led to `fen`.
function lastMoveLabel(fen, san) {
  const [, turn, , , , number] = fen.split(" ");
  return turn === "b" ? `${number}. ${san}` : `${Number(number) - 1}... ${san}`;
}

function refreshImport() {
  const info = $("import-info");
  const apply = $("import-apply");
  apply.disabled = true;
  info.classList.remove("error");
  const plan = importPlan();
  if (!plan) { info.textContent = $("import-text").value.trim() ? "No moves found that fit the selected position." : info.dataset.idle; return; }
  const errors = plan.game.errors.length ? ` Note: ${plan.game.errors[0]}` : "";
  if (!plan.source) {
    info.classList.add("error");
    info.textContent = `This game never reaches the selected position or the study's start, so it can't be attached here.${errors}`;
    return;
  }
  const probe = structuredClone(tree);
  const added = mergeTree(probe, plan.targetId, plan.source);
  info.textContent = added && plan.notation
    ? `${added} move${added === 1 ? "" : "s"} read ${plan.where} will be added.`
    : added
    ? `The game reaches this position ${plan.where}. ${added} move${added === 1 ? "" : "s"} will be added, with comments, symbols and arrows.${errors}`
    : `Everything in this game from here is already in your study.${errors}`;
  apply.disabled = !added;
}

function loadImportText(text) {
  try { importGames = parsePgn(text).filter(g => g.moveCount || g.tree.comment); } catch { importGames = []; }
  const select = $("import-game");
  const here = startFen ? replayLine(startFen, pathToNode(tree, currentNodeId)).fen() : "";
  const options = importGames.slice(0, 500).map((g, i) => {
    const reaches = here && i < 300 && findPosition(g, here).length;
    return { text: `${reaches ? "✓ " : ""}${gameLabel(g, i)}`, value: String(i) };
  });
  select.setOptions(options);
  select.hidden = importGames.length < 2;
  const firstMatch = options.findIndex(o => o.text.startsWith("✓ "));
  select.value = String(Math.max(0, firstMatch));
  refreshImport();
}

function applyImport() {
  const plan = importPlan();
  if (!plan?.source) return;
  if (plan.renumber) renumberStudy(plan.renumber);
  const added = mergeTree(tree, plan.targetId, plan.source);
  rebuildIndex();
  update();
  $("import").hidden = true;
  status(`Imported ${added} move${added === 1 ? "" : "s"} ${plan.where}. Save to keep them.`);
}

// ---- The user's own marks: drawing, list with notes, controls ----

function squareAt(clientX, clientY) {
  for (const rect of board?.view?.svg?.querySelectorAll("rect[data-square]") || []) {
    const box = rect.getBoundingClientRect();
    if (clientX >= box.left && clientX < box.right && clientY >= box.top && clientY < box.bottom) return rect.getAttribute("data-square");
  }
  return null;
}

function commitMark(from, to, color) {
  const node = getNode(currentNodeId);
  if (!node) return;
  const marks = from === to ? toggleSquare(node.marks, from, color) : toggleArrow(node.marks, from, to, color);
  if (isEmptyMarks(marks)) delete node.marks; else node.marks = marks;
  if (!marksOn) setMarksOn(true);                        // a new mark should be visible
  afterMarksChanged();
}

function afterMarksChanged() {
  drawMarks();
  updateBadges();
  renderMarksList();
  renderMoves();
  updateSaveState();
}

function renderMarksList() {
  const host = $("marks-list");
  if (!host) return;
  host.replaceChildren();
  const node = getNode(currentNodeId);
  const marks = node?.marks;
  $("marks-clear").disabled = !marks;
  if (!marks) {
    const empty = document.createElement("p");
    empty.className = "hint marks-empty";
    empty.textContent = "No marks on this position yet.";
    host.append(empty);
    return;
  }
  const items = [
    ...marks.arrows.map(a => ({ key: a.from + a.to, label: `${a.from} → ${a.to}`, color: a.color, note: a.note || "" })),
    ...marks.squares.map(s => ({ key: s.square, label: `○ ${s.square}`, color: s.color, note: s.note || "" })),
  ];
  for (const item of items) {
    const row = document.createElement("div");
    row.className = "mark-row";
    const swatch = document.createElement("span");
    swatch.className = "mark-swatch";
    swatch.style.background = MARK_FILL[item.color];
    swatch.title = MARK_COLOR_NAMES[item.color];
    const label = document.createElement("span");
    label.className = "mark-label";
    label.textContent = item.label;
    const note = document.createElement("input");
    note.className = "mark-note";
    note.placeholder = "Note (optional)";
    note.value = item.note;
    note.setAttribute("aria-label", `Note on ${item.label}`);
    note.addEventListener("input", () => {
      const current = getNode(currentNodeId);
      if (!current?.marks) return;
      current.marks = setMarkNote(current.marks, item.key, note.value);
      renderMoves();
      updateSaveState();
    });
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "secondary mark-remove";
    remove.textContent = "×";
    remove.setAttribute("aria-label", `Remove ${item.label}`);
    remove.addEventListener("click", () => {
      const current = getNode(currentNodeId);
      if (!current?.marks) return;
      const marks = item.key.length === 4
        ? toggleArrow(current.marks, item.key.slice(0, 2), item.key.slice(2), item.color)
        : toggleSquare(current.marks, item.key, item.color);
      if (isEmptyMarks(marks)) delete current.marks; else current.marks = marks;
      afterMarksChanged();
    });
    row.append(swatch, label, note, remove);
    host.append(row);
  }
}

function setMarkColor(color) {
  markColor = color;
  remember("zhessty-mark-color", color);
  for (const button of document.querySelectorAll(".mark-color")) button.setAttribute("aria-checked", String(button.dataset.color === color));
}

function setMarksOn(on) {
  marksOn = on;
  remember("zhessty-marks", on ? "on" : "off");
  $("marks-toggle").checked = on;
  drawMarks();
}

function setDrawMode(on) {
  drawMode = on;
  $("draw-mode").setAttribute("aria-pressed", String(on));
  $("board").classList.toggle("drawing", on);
  if (on && board?.isMoveInputEnabled()) board.disableMoveInput();
  if (!on) update();
}

function setLiveButton() {
  if ($("analysis-dot")) $("analysis-dot").hidden = !liveOn;
  $("analyse").setAttribute("aria-pressed", String(liveOn));
  $("analyse").textContent = `Live analysis: ${liveOn ? "on" : "off"}`;
}

function toggleLive() {
  liveOn = !liveOn;
  setLiveButton();
  if (liveOn) {
    syncEngine();
    void gradingLoop();
  } else {
    engine?.stop();
    engineFen = null;
    grader?.cancel();
    message("Live analysis is off.");
    drawArrows();
  }
}

function clearEngine() {
  threatEngine?.dispose();
  threatEngine = null;
  whyEngine?.dispose();
  whyEngine = null;
  engine?.dispose();
  grader?.dispose();
  engine = null;
  grader = null;
  engineFen = null;
  liveOn = false;
  setLiveButton();
  message("Turn on live analysis to follow the board with Stockfish. Evaluations are White-relative.");
}

// --- Move grading -------------------------------------------------------

function pathIds() {
  const ids = [];
  let id = currentNodeId;
  while (id && id !== "root") {
    ids.unshift(id);
    id = nodesById.get(id)?.parentId;
  }
  return ids;
}

function refreshGrades() {
  if (!startFen || !tree) { grades = new Map(); renderMoves(); renderGradeSummary(); return; }
  try {
    grades = gradeNodes(collectPositions(startFen, tree), evalCache);
  } catch { grades = new Map(); }
  renderMoves();
  renderGradeSummary();
  drawLastMove();   // the landing square takes the grade's colour
}

function renderGradeSummary() {
  const el = $("grade-summary");
  const node = getNode(currentNodeId);
  const grade = node?.san ? grades.get(currentNodeId) : null;
  el.hidden = !grade;
  el.className = `grade-summary${grade ? ` grade-${grade.verdict.toLowerCase()}` : ""}`;
  if (!grade) { el.textContent = ""; return; }
  el.textContent = grade.verdict === "Top"
    ? `${node.san}: Top move (depth ${grade.depth})`
    : `${node.san}: ${grade.verdict} — ${grade.loss >= 100000 ? "decisive" : `${grade.loss} cp`} lost · top choice ${grade.bestSan || "—"}`;
  const conflict = bookDisagreement(node.nags, grade);
  if (conflict) {
    const note = document.createElement("span");
    note.className = "book-note";
    note.textContent = `⚑ Book vs engine: ${conflict.text}`;
    el.append(note);
  }
}

async function gradingLoop() {
  if (gradingActive) return;
  gradingActive = true;
  try {
    while (liveOn && startFen) {
      const entries = orderEntries(collectPositions(startFen, tree), pathIds());
      const need = nextNeeded(entries, evalCache);
      if (!need) break;
      grader ??= createDepthEngine({});
      const result = await grader.evaluate(need.fen, need.depth);
      evalCache.set(need.fen, result);
      refreshGrades();
    }
  } catch (error) {
    if (!/cancel/i.test(error?.message || "")) {
      $("grade-summary").hidden = false;
      $("grade-summary").className = "grade-summary";
      $("grade-summary").textContent = `Move grading paused: ${error.message || error}`;
    }
  } finally {
    gradingActive = false;
  }
}

function currentSnapshot() {
  return investigationSnapshot({ startFen, tree, currentNodeId });
}

function rebuildIndex() {
  nodesById = new Map();
  const walk = (node, parentId) => {
    nodesById.set(node.id, { node, parentId });
    for (const child of node.children || []) walk(child, node.id);
  };
  if (tree) walk(tree, null);
}

function getNode(id) {
  return nodesById.get(id)?.node || null;
}

function goToNode(id) {
  if (!getNode(id)) return;
  currentNodeId = id;
  game = replayLine(startFen, pathToNode(tree, id));
  update();
}

function loadComment() {
  const area = $("comment");
  const node = getNode(currentNodeId);
  if (area && node && area.value !== node.comment) area.value = node.comment;
  renderMoveChip();
}

// The selected move as it looks in the notation (number, side, move, symbols), shown above the comment.
function renderMoveChip() {
  const label = $("comment-label");
  const node = getNode(currentNodeId);
  label.replaceChildren();
  if (!node?.san) { label.textContent = "Comment on the starting position"; return; }
  const before = replayLine(startFen, pathToNode(tree, currentNodeId).slice(0, -1));
  const white = before.turn() === "w";
  const chip = document.createElement("span");
  chip.className = `move-chip ${white ? "side-w" : "side-b"}`;
  chip.title = `${white ? "White" : "Black"}'s move ${before.moveNumber()}`;
  const num = document.createElement("span");
  num.className = "num";
  num.textContent = white ? `${before.moveNumber()}.` : `${before.moveNumber()}…`;
  const san = document.createElement("span");
  san.className = "san";
  san.textContent = node.san;
  chip.append(num, san);
  const glyphs = glyphText(node);
  if (glyphs) {
    const g = document.createElement("span");
    g.className = "glyph";
    g.textContent = glyphs;
    chip.append(g);
  }
  label.append(document.createTextNode("Comment on "), chip);
}

function lineEndId() {
  let node = getNode(currentNodeId);
  while (node?.children?.length) node = node.children[0];
  return node?.id || currentNodeId;
}

function updateNavigation() {
  const node = getNode(currentNodeId);
  const parent = getNode(nodesById.get(currentNodeId)?.parentId);
  const siblings = parent?.children || [];
  const index = siblings.findIndex(child => child.id === currentNodeId);
  const previous = branchNeighbor(tree, currentNodeId, -1);
  const next = branchNeighbor(tree, currentNodeId, 1);
  $("back").disabled = !parent;
  const del = $("delete-branch");
  del.disabled = !parent;
  const after = node ? countDescendants(node) : 0;
  del.textContent = !parent ? "Delete move" : after ? `Delete move + ${after} after` : "Delete move";
  $("forward").disabled = !node?.children.length;
  $("line-end").disabled = !node?.children.length;
  $("position-start").disabled = currentNodeId === "root";
  $("previous-branch").disabled = !previous;
  $("next-branch").disabled = !next;
  $("previous-branch").title = previous ? `Go to alternative ${getNode(previous)?.san}` : "No earlier branch on this path";
  $("next-branch").title = next ? `Go to alternative ${getNode(next)?.san}` : "No later branch on this path";
  $("branch-state").textContent = parent
    ? siblings.length > 1
      ? `${index === 0 ? "Main line" : "Variation"} · ${index + 1}/${siblings.length}`
      : previous || next
        ? `${node.san} · branch earlier`
        : node.san
    : "Start";
}

function updateSaveState() {
  const button = $("save");
  const label = $("save-state");
  if (!button || !label) return;
  const dirty = !!startFen && currentSnapshot() !== savedSnapshot;
  button.disabled = saving || !startFen || !currentContext?.key;
  label.classList.toggle("saved", !!startFen && !dirty && !saving);
  label.textContent = !startFen
    ? "Confirm the FEN to enable saving."
    : saving
      ? "Saving investigation…"
      : dirty
        ? "Unsaved changes — click Save."
        : "Saved in Zotero note.";
}

function renderMoves() {
  const moves = $("moves");
  moves.replaceChildren();
  $("position-start").disabled = currentNodeId === "root";
  if (!tree.children.length) {
    const empty = document.createElement("p");
    empty.className = "moves-empty";
    empty.textContent = "No moves yet.";
    moves.append(empty);
    return;
  }
  const renderSequence = (first, gameAtStart, host, prefix = "", depth = 0) => {
    let letterIndex = 0;
    let node = first;
    const reference = new Chess(gameAtStart.fen());
    let row = null;
    while (node) {
      const before = new Chess(reference.fen());
      const color = reference.turn();
      const number = reference.moveNumber();
      if (!row || color === "w") {
        row = document.createElement("div");
        row.className = "move-row";
        const label = document.createElement("span");
        label.className = "move-number";
        label.textContent = color === "b" ? `${number}...` : `${number}.`;
        row.append(label);
        if (color === "b") {
          const vacant = document.createElement("span");
          vacant.className = "move-vacant";
          row.append(vacant);
        }
        host.append(row);
      }
      const move = document.createElement("button");
      const moveId = node.id;
      move.type = "button";
      move.className = "notation-move";
      const conflict = bookDisagreement(node.nags, grades.get(node.id));
      move.textContent = node.san + glyphText(node) + (conflict ? " ⚑" : "") + (node.comment ? " ·" : "") + (node.marks ? " ↗" : "");
      if (conflict) move.classList.add("book-conflict");
      const grade = grades.get(node.id);
      const gradeText = grade
        ? `${grade.verdict}${grade.verdict === "Top" ? "" : ` (${grade.loss >= 100000 ? "decisive" : `${grade.loss}cp`}) — top choice ${grade.bestSan || "—"}`}`
        : "";
      if (grade) move.classList.add("graded", `grade-${grade.verdict.toLowerCase()}`);
      move.title = [gradeText, (node.nags || []).map(n => NAG_NAMES[n]).filter(Boolean).join(", "), conflict ? `⚑ ${conflict.text}` : "", node.comment].filter(Boolean).join("\n");
      move.setAttribute("aria-label", `${color === "w" ? "White" : "Black"} ${node.san}, move ${number}${grade ? `, ${grade.verdict}` : ""}${node.comment ? ", commented" : ""}${node.marks ? ", with board marks" : ""}`);
      move.setAttribute("aria-current", String(currentNodeId === moveId));
      move.addEventListener("click", () => goToNode(moveId));
      move.addEventListener("contextmenu", event => openBranchMenu(event, moveId));
      row.append(move);
      reference.move(node.san);
      const parent = getNode(nodesById.get(node.id)?.parentId);
      for (const alternative of parent?.children.slice(1) || []) {
        if (alternative.id === node.id || parent.children[0].id !== node.id) continue;
        const tag = branchTag(prefix, depth, letterIndex++);
        const variation = document.createElement("div");
        variation.className = "variation";
        variation.dataset.branch = alternative.id;
        variation.dataset.depth = String(depth);
        const collapsed = collapsedBranches.has(alternative.id);
        variation.append(branchHeader(alternative, tag, before, collapsed, prefix));
        host.append(variation);
        if (!collapsed) renderSequence(alternative, before, variation, tag, depth + 1);
      }
      node = node.children[0] || null;
      if (color === "b") row = null;
    }
  };
  renderSequence(tree.children[0], new Chess(startFen), moves);
}

// When the selected move changes (navigation, a new move), open any collapsed branch that hides it.
// Collapsing a branch that contains the selected move is allowed: its header says so.
let lastRevealed = null;
function revealCurrent() {
  if (currentNodeId === lastRevealed) return;
  lastRevealed = currentNodeId;
  for (let id = currentNodeId; id && id !== "root"; id = nodesById.get(id)?.parentId) collapsedBranches.delete(id);
}

function containsCurrent(node) {
  for (let id = currentNodeId; id && id !== "root"; id = nodesById.get(id)?.parentId) if (id === node.id) return true;
  return false;
}

// ---- Opening names (Lichess chess-openings, CC0), looked up by position ----
let openingIndex = null;
let openingLoad = null;
function loadOpenings() {
  openingLoad ??= fetch("resource://zhessty/openings.json")
    .then(r => r.json())
    .then(index => { openingIndex = index; if (startFen) { renderOpening(); renderMoves(); } })
    .catch(() => { openingIndex = {}; });
  return openingLoad;
}

function fensToNode(id) {
  const game = new Chess(startFen);
  const fens = [game.fen()];
  for (const san of pathToNode(tree, id)) { game.move(san); fens.push(game.fen()); }
  return fens;
}

function currentOpening() {
  if (!openingIndex || !startFen) return null;
  try { return openingAlong(openingIndex, fensToNode(currentNodeId)); } catch { return null; }
}

function mainLineOpening() {
  if (!openingIndex || !startFen) return null;
  let node = tree;
  while (node.children.length) node = node.children[0];
  try { return openingAlong(openingIndex, fensToNode(node.id)); } catch { return null; }
}

function renderOpening() {
  const el = $("opening");
  const found = currentOpening();
  el.hidden = !found;
  if (!found) return;
  el.replaceChildren();
  const eco = document.createElement("b");
  eco.textContent = found.eco;
  el.append(eco, document.createTextNode(found.name));
  el.title = `${found.eco} ${found.name} (opening names: Lichess chess-openings)`;
}

// The name a branch adds: the opening at its first move, if it differs from where it branched off.
function autoBranchName(node, gameBefore) {
  if (!openingIndex) return "";
  const after = new Chess(gameBefore.fen());
  try { after.move(node.san); } catch { return ""; }
  const here = lookupOpening(openingIndex, after.fen());
  if (!here) return "";
  const before = lookupOpening(openingIndex, gameBefore.fen());
  return before?.name === here.name ? "" : here.name;
}

// ---- Branches: book-style labels (A, B, A1, A1a), names, collapse, promote, delete ----
const collapsedBranches = new Set();

// Book-style branch tags: A, B … then A1, A2 … then A1a, A1b … then A1a.1 …
function branchTag(prefix, depth, index) {
  if (depth === 0) return String.fromCharCode(65 + (index % 26));
  if (depth === 1) return `${prefix}${index + 1}`;
  if (depth === 2) return `${prefix}${String.fromCharCode(97 + (index % 26))}`;
  return `${prefix}.${index + 1}`;
}

function moveLabelIn(game, san) {
  return `${game.moveNumber()}${game.turn() === "w" ? "." : "..."}${san}`;
}

function countBranchMoves(node) { return 1 + countDescendants(node); }

function branchHeader(node, tag, gameBefore, collapsed, parentTag = "") {
  const header = document.createElement("div");
  header.className = "branch-head";
  header.dataset.node = node.id;
  const moves = countBranchMoves(node);
  // the whole tag area collapses and expands (a large target), as in file trees
  const toggle = document.createElement("button");
  toggle.type = "button";
  toggle.className = "branch-toggle";
  toggle.setAttribute("aria-expanded", String(!collapsed));
  toggle.setAttribute("aria-label", `${collapsed ? "Expand" : "Collapse"} branch ${tag}`);
  toggle.title = collapsed ? "Expand this branch" : "Collapse this branch";
  const chev = document.createElement("span");
  chev.className = "chev";
  chev.textContent = collapsed ? "▸" : "▾";
  toggle.append(chev, document.createTextNode(`${tag})`));
  if (parentTag) {
    const within = document.createElement("span");
    within.className = "branch-within";
    within.textContent = `in ${parentTag}`;
    toggle.append(document.createTextNode(" "), within);   // a real space, so it reads "A1) in A"
  }
  toggle.addEventListener("click", () => toggleBranch(node.id));
  const title = document.createElement("button");
  title.type = "button";
  title.className = "branch-title";
  title.title = "Go to this branch";
  const holdsCurrent = collapsed && containsCurrent(node);
  title.textContent = `${moveLabelIn(gameBefore, node.san)}${collapsed ? ` · ${moves} move${moves === 1 ? "" : "s"} hidden${holdsCurrent ? " · selected move inside" : ""}` : ""}`;
  if (holdsCurrent) header.classList.add("has-current");
  title.addEventListener("click", () => goToNode(node.id));
  const menu = document.createElement("button");
  menu.type = "button";
  menu.className = "branch-menu";
  menu.textContent = "⋯";
  menu.title = "Branch actions: name, promote, collapse, delete";
  menu.setAttribute("aria-label", `Actions for branch ${tag}`);
  menu.setAttribute("aria-haspopup", "menu");
  menu.addEventListener("click", event => {
    event.stopPropagation();   // otherwise the same click reaches "click elsewhere closes the menu"
    const box = menu.getBoundingClientRect();
    openBranchMenu({ preventDefault() {}, clientX: box.left, clientY: box.bottom + 2 }, node.id);
  });
  header.append(toggle, title, menu);
  // the full name on its own line: never cut off
  const auto = node.label ? "" : autoBranchName(node, gameBefore);
  if (node.label || auto) {
    const name = document.createElement("div");
    name.className = `branch-name-line${node.label ? "" : " auto"}`;
    name.textContent = node.label || auto;
    if (!node.label) name.title = "Opening name found automatically; name the branch to replace it";
    header.append(name);
  }
  header.addEventListener("contextmenu", event => openBranchMenu(event, node.id));
  return header;
}

function toggleBranch(id) {
  if (collapsedBranches.has(id)) collapsedBranches.delete(id); else collapsedBranches.add(id);
  renderMoves();
}

function renameBranch(id, header) {
  const node = getNode(id);
  if (!node) return;
  const title = header?.querySelector(".branch-name-line") || header?.querySelector(".branch-title");
  if (!title) return;
  const input = document.createElement("input");
  input.className = "branch-name";
  input.value = node.label || "";
  input.placeholder = "Name, e.g. Exchange Variation";
  input.setAttribute("aria-label", "Branch name");
  let done = false;
  const finish = save => {
    if (done) return;
    done = true;
    if (save) {
      const value = input.value.replace(/[{}\r\n]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 80);
      if (value) node.label = value; else delete node.label;
      updateSaveState();
    }
    renderMoves();
  };
  input.addEventListener("keydown", event => {
    if (event.key === "Enter") { event.preventDefault(); finish(true); }
    if (event.key === "Escape") { event.preventDefault(); finish(false); }
  });
  input.addEventListener("blur", () => finish(true));
  title.replaceWith(input);
  input.focus();
  input.select();
}

function promoteBranch(id) {
  if (!promoteNode(tree, id)) return;
  rebuildIndex();
  update();
  const node = getNode(id);
  const parent = getNode(nodesById.get(id)?.parentId);
  status(parent?.children[0]?.id === id ? `${node.san} is now the main line. Save to keep it.` : `${node.san} moved up. Save to keep it.`);
}

// Delete a move and everything after it; `whole` deletes the branch from its first move.
function deleteMoves(id, whole = false) {
  const startId = whole ? (branchStart(tree, id) || id) : id;
  const node = getNode(startId);
  if (!node || startId === "root") return;
  const after = countDescendants(node);
  const what = after ? `${node.san} and the ${after} move${after === 1 ? "" : "s"} after it` : node.san;
  if (!window.confirm(`Delete ${what}, with their comments and marks? This only becomes permanent when you save.`)) return;
  const parentId = removeNode(tree, startId);
  collapsedBranches.delete(startId);
  rebuildIndex();
  const keep = getNode(currentNodeId) ? currentNodeId : parentId;
  currentNodeId = keep;
  game = replayLine(startFen, pathToNode(tree, keep));
  update();
  status(`Deleted ${what}. Save to keep the change.`);
}

// Right-click menu on a move or a branch header: the same actions as the icons.
function openBranchMenu(event, id) {
  event.preventDefault();
  closeMenu();
  const node = getNode(id);
  if (!node) return;
  const start = nodesById.get(id) && getNode(nodesById.get(id).parentId)?.children[0]?.id !== id ? id : branchStart(tree, id);
  const menu = document.createElement("div");
  menu.id = "move-menu";
  menu.className = "move-menu";
  menu.setAttribute("role", "menu");
  const item = (text, fn, enabled = true) => {
    const b = document.createElement("button");
    b.type = "button";
    b.setAttribute("role", "menuitem");
    b.textContent = text;
    b.disabled = !enabled;
    b.addEventListener("click", () => { closeMenu(); fn(); });
    menu.append(b);
  };
  item(`Go to ${node.san}`, () => goToNode(id));
  // symbols for this move, as a compact grid
  const grid = document.createElement("div");
  grid.className = "menu-glyphs";
  grid.setAttribute("role", "group");
  grid.setAttribute("aria-label", `Symbols for ${node.san}`);
  for (const nag of [...MOVE_NAGS, ...POSITION_NAGS]) {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = NAG_TO_GLYPH[nag];
    b.title = NAG_NAMES[nag];
    b.setAttribute("aria-pressed", String(!!node.nags?.includes(nag)));
    b.addEventListener("click", () => { closeMenu(); if (currentNodeId !== id) goToNode(id); toggleNag(nag); });
    grid.append(b);
  }
  menu.append(grid);
  if (start) {
    const head = getNode(start);
    item(`Name branch (${head.san})…`, () => {
      const header = document.querySelector(`.branch-head[data-node="${start}"]`);
      if (header) renameBranch(start, header);
    });
    item("Promote branch", () => promoteBranch(start));
    item(collapsedBranches.has(start) ? "Expand branch" : "Collapse branch", () => toggleBranch(start));
    item("Delete whole branch", () => deleteMoves(start, false));
  }
  item(`Delete from here (${node.san} onwards)`, () => deleteMoves(id, false));
  document.body.append(menu);
  const { innerWidth: w, innerHeight: h } = window;
  const box = menu.getBoundingClientRect();
  menu.style.left = `${Math.min(event.clientX, w - box.width - 4)}px`;
  menu.style.top = `${Math.min(event.clientY, h - box.height - 4)}px`;
  menu.querySelector("button:not(:disabled)")?.focus();
}

function closeMenu() { document.getElementById("move-menu")?.remove(); }
document.addEventListener("click", event => { if (!event.target.closest?.("#move-menu")) closeMenu(); });
document.addEventListener("keydown", event => { if (event.key === "Escape") closeMenu(); });

function onInput(event) {
  if (!game || $("play").hidden) return false;
  if (event.type === INPUT_EVENT_TYPE.moveInputStarted) {
    return !!game.moves({ square: event.squareFrom, verbose: true }).length;
  }
  if (event.type !== INPUT_EVENT_TYPE.validateMoveInput) return;
  if (whyMode) { void askWhyNot(event.squareFrom, event.squareTo); return false; }   // test, don't play
  try {
    const result = play(game, event.squareFrom, event.squareTo);
    currentNodeId = appendMoveToTree(tree, currentNodeId, result.move.san);
    rebuildIndex();
    update();
    return true;
  } catch {
    return false;
  }
}

// Castling: offer only the rights that are possible for the pieces shown, and let the
// user keep or drop each one. A full FEN typed by hand is respected.
const CASTLE_IDS = ["K", "Q", "k", "q"];

function castlingFromBoxes() {
  const rights = {};
  for (const id of CASTLE_IDS) rights[id] = $(`castle-${id}`).checked && !$(`castle-${id}`).disabled;
  return castlingField(rights);
}

function syncCastling({ fromEditor = false } = {}) {
  const parts = $("fen").value.trim().split(/\s+/);
  const options = castlingOptions(parts[0]);
  // a full FEN typed by hand says which rights exist; after editing the board, newly possible rights are offered again
  const typed = !fromEditor && parts.length >= 3 ? parts[2] : null;
  for (const id of CASTLE_IDS) {
    const box = $(`castle-${id}`);
    // A right that stays possible keeps the user's choice; a newly possible one starts ticked.
    // "Offered before" is tracked explicitly: a box that was never evaluated is not "offered and unticked".
    const wasOffered = box.dataset.offered === "1";
    const keep = wasOffered && box.checked;
    box.dataset.offered = options[id] ? "1" : "0";
    box.disabled = !options[id];
    box.checked = options[id] && (typed !== null ? typed.includes(id) : (wasOffered ? keep : true));
  }
  $("castling").hidden = !CASTLE_IDS.some(id => options[id]);
  syncEnPassant();
}

// En passant: only captures the pawns make possible. Before a side is chosen both sides are
// listed (picking one decides whose move it is); afterwards only the chosen side's. Default: None.
function syncEnPassant() {
  const parts = $("fen").value.trim().split(/\s+/);
  const side = parts.length === 6 ? parts[1] : turn;
  const candidates = side
    ? enPassantOptions(parts[0], side).map(square => ({ square, side }))
    : enPassantAnyOptions(parts[0]);
  const typed = parts.length === 6 ? parts[3] : "-";
  const select = $("ep-square");
  select.setOptions([
    { text: "None", value: "-" },
    ...candidates.map(({ square, side: who }) => ({ text: `${square} (${who === "w" ? "White" : "Black"} to move)`, value: square })),
  ]);
  select.value = candidates.some(c => c.square === typed) ? typed : "-";
  $("enpassant").hidden = candidates.length === 0;
}

function enPassantChanged() {
  const square = $("ep-square").value;
  let parts = $("fen").value.trim().split(/\s+/);
  if (square !== "-") {
    const side = square[1] === "6" ? "w" : "b";          // a capture on rank 6 is White's, on rank 3 Black's
    if (parts.length !== 6 || parts[1] !== side) setTurn(side);
    parts = $("fen").value.trim().split(/\s+/);
  }
  if (parts.length !== 6) return;
  parts[3] = square;
  $("fen").value = parts.join(" ");
  try {
    game = validatedGame($("fen").value);
    update();
    status("Review the position, then start playing.");
  } catch (error) { status(`Correct the position: ${error.message}`, true); }
  syncEnPassant();
}

function castlingChanged() {
  const parts = $("fen").value.trim().split(/\s+/);
  if (parts.length !== 6) return;                      // applied when the side to move is chosen
  parts[2] = castlingFromBoxes();
  $("fen").value = parts.join(" ");
  try {
    game = validatedGame($("fen").value);
    update();
    status("Review the position, then start playing.");
  } catch (error) { status(`Correct the position: ${error.message}`, true); }
}

// ---- Board editor (setup screen): fix pieces the recogniser got wrong ----
let editTool = null;   // a piece letter, "erase", or null (drag pieces to move them)

function setupPlacement() {
  const first = $("fen").value.trim().split(/\s+/)[0];
  try { placementToGrid(first); return first; } catch { return EMPTY_PLACEMENT; }
}

function setEditTool(tool) {
  editTool = tool === editTool ? null : tool;
  for (const button of document.querySelectorAll(".piece-tool")) {
    button.setAttribute("aria-pressed", String(button.dataset.piece === editTool));
  }
  $("board").classList.toggle("placing", !!editTool && editTool !== "erase");
  $("board").classList.toggle("erasing", editTool === "erase");
}

// The Start button says what is still missing instead of just being grey.
function setStartState(problem) {
  const start = $("start");
  const needSide = !problem && !turn;
  start.disabled = !!problem || !turn;
  start.textContent = problem ? "Fix the position first" : !turn ? "Choose who moves ←" : "Start playing";
  $("side-choice").classList.toggle("needed", needSide);
}

// Live feedback while editing: say what is wrong instead of failing at Start.
function checkSetup() {
  const parts = $("fen").value.trim().split(/\s+/);
  try {
    const fen = parts.length === 6 ? $("fen").value.trim() : candidateFen(parts[0], turn || "w", castlingFromBoxes());
    validatedGame(fen);
    setStartState(null);
    status(turn ? "Review the position, then start playing." : "Check the pieces, then choose who moves (bottom).");
  } catch (error) {
    setStartState(error);
    status(`Not a legal position yet: ${String(error.message || error).replace(/^Invalid FEN:?\s*/i, "")}`, true);
  }
}

function commitPlacement(placement, { redraw = true } = {}) {
  const parts = $("fen").value.trim().split(/\s+/);
  parts[0] = placement;
  $("fen").value = parts.join(" ");
  syncCastling({ fromEditor: true });                   // castling boxes follow what is still possible
  if (parts.length === 6) {
    parts[2] = castlingFromBoxes();
    if (!enPassantOptions(parts[0], parts[1]).includes(parts[3])) parts[3] = "-";
    $("fen").value = parts.join(" ");
    syncEnPassant();
  }
  if (redraw) void board.setPosition(placement, false);
  checkSetup();
}

function onSetupInput(event) {
  if (event.type === INPUT_EVENT_TYPE.moveInputStarted) return !editTool && !!board.getPiece(event.squareFrom);
  if (event.type === INPUT_EVENT_TYPE.validateMoveInput) {
    if (event.squareFrom === event.squareTo) return false;
    commitPlacement(movePiece(setupPlacement(), event.squareFrom, event.squareTo), { redraw: false });
    return true;
  }
  return undefined;
}

function enableSetupInput() {
  if (!board) return;
  if (board.isMoveInputEnabled()) board.disableMoveInput();
  board.enableMoveInput(onSetupInput);
}

// The book's move number at the diagram (FEN full-move field).
function moveNumberValue() {
  const n = Number($("move-number").value);
  return Number.isInteger(n) && n >= 1 && n <= 500 ? n : 1;
}

function applyMoveNumber() {
  const parts = $("fen").value.trim().split(/\s+/);
  if (parts.length !== 6) return;
  parts[5] = String(moveNumberValue());
  $("fen").value = parts.join(" ");
  try { game = validatedGame($("fen").value); update(); } catch { /* checkSetup reports it */ }
}

// Renumber the study without touching its moves (only the full-move number differs).
function renumberStudy(number) {
  const parts = startFen.split(" ");
  parts[5] = String(number);
  startFen = parts.join(" ");
  $("move-number").value = String(number);
  game = replayLine(startFen, pathToNode(tree, currentNodeId));
}

function setTurn(side) {
  turn = side;
  applyOrientation();
  $("white").setAttribute("aria-pressed", String(side === "w"));
  $("black").setAttribute("aria-pressed", String(side === "b"));
  const parts = $("fen").value.trim().split(/\s+/);
  if (parts.length === 6) {
    if (parts[1] !== side) parts[3] = "-";
    parts[1] = side;
    $("fen").value = parts.join(" ");
  } else if (parts[0]) {
    $("fen").value = candidateFen(parts[0], side, castlingFromBoxes());
    applyMoveNumber();
  }
  syncEnPassant();
  setStartState(null);
  try {
    game = validatedGame($("fen").value);
    update();
    status("Review the position, then start playing.");
  } catch (error) { status(`Correct the position: ${error.message}`, true); }
}

function setup(placement, page, reliable) {
  tree = createEmptyTree();
  currentNodeId = "root";
  rebuildIndex();
  startFen = "";
  savedSnapshot = "";
  pendingSnapshot = "";
  saving = false;
  $("play").hidden = true;
  $("setup").hidden = false;
  enableSetupInput();
  $("page").textContent = page;
  $("fen").value = placement || "";
  $("move-number").value = "1";
  syncCastling();
  turn = null;
  $("white").setAttribute("aria-pressed", "false");
  $("black").setAttribute("aria-pressed", "false");
  setStartState(placement ? null : new Error("no position"));
  if (!placement) {
    status("No board found. Enter a FEN manually or adjust the annotation rectangle.", true);
    return;
  }
  try {
    game = new Chess(candidateFen(placement, "w"));
    update();
  } catch (error) { status(`Correct the position: ${error.message}`, true); }
  status(reliable ? "Confirm the pieces, then choose who moves at the bottom." : "Low-confidence read. Check the pieces carefully before playing.", !reliable);
}

function restoreInvestigation(payload) {
  const saved = validateInvestigation(payload.investigation);
  if (saved.annotationKey !== payload.key || (saved.attachmentKey && saved.attachmentKey !== payload.attachmentKey)) {
    throw new Error("Saved note belongs to a different annotation.");
  }
  startFen = saved.startFen;
  tree = saved.tree;
  currentNodeId = saved.currentNodeId;
  rebuildIndex();
  turn = startFen.split(/\s+/)[1];
  applyOrientation();
  $("fen").value = startFen;
  $("move-number").value = startFen.split(/\s+/)[5] || "1";
  $("white").setAttribute("aria-pressed", String(turn === "w"));
  $("black").setAttribute("aria-pressed", String(turn === "b"));
  setStartState(null);
  game = replayLine(startFen, pathToNode(tree, currentNodeId));
  $("setup").hidden = true;
  $("play").hidden = false;
  $("page").textContent = labelFor(payload);
  savedSnapshot = currentSnapshot();
  pendingSnapshot = "";
  saving = false;
  update();
  status("Saved investigation loaded.");
}

function requestSave() {
  if (!startFen) return status("Start playing before saving.", true);
  if (!currentContext?.key) return status("This diagram has no Zotero annotation to save against.", true);
  if (saving) return;
  pendingSnapshot = currentSnapshot();
  saving = true;
  updateSaveState();
  window.parent.postMessage({
    source: "zhessty-panel",
    token: panelToken,
    action: "save",
    payload: {
      annotationKey: currentContext.key,
      startFen,
      tree: structuredClone(tree),
      currentNodeId,
      page: currentContext.page || "?",
      opening: mainLineOpening(),
      pgn: investigationToPgn({
        startFen, tree, annotationKey: currentContext.key, attachmentKey: currentContext.attachmentKey,
        page: currentContext.page, annotationComment: currentContext.annotationComment,
        sourceLabel: currentContext.free ? currentContext.page : undefined,
        opening: mainLineOpening(),
      }),
    },
  }, "*");
}

function handleSaved(payload) {
  if (payload?.annotationKey !== currentContext?.key || !saving) return;
  saving = false;
  savedSnapshot = pendingSnapshot || currentSnapshot();
  pendingSnapshot = "";
  updateSaveState();
  status("Investigation saved in Zotero.");
  window.parent.postMessage({ source: "zhessty-panel", token: panelToken, action: "updated" }, "*");
}

function handleSaveError(payload) {
  saving = false;
  pendingSnapshot = "";
  updateSaveState();
  status(`Could not save investigation: ${payload?.message || "unknown error"}`, true);
}

async function open(payload) {
  if (payload?.key === currentContext?.key && startFen) {
    status(currentSnapshot() === savedSnapshot ? "Investigation already open." : "Unsaved investigation retained.");
    return true;
  }
  if (startFen && currentSnapshot() !== savedSnapshot && !window.confirm("Discard unsaved Zhessty changes and open another diagram?")) return false;
  currentContext = payload || {};
  engineFen = null;
  if (flipped) { flipped = false; applyOrientation(); }
  status("Reading diagram locally…");
  $("play").hidden = true;
  $("setup").hidden = false;
  let savedError = null;
  if (payload?.investigation) {
    try {
      restoreInvestigation(payload);
      return true;
    } catch (error) {
      savedError = error;
    }
  }
  if (payload?.free && !payload.dataURI) {
    setup("", labelFor(payload), false);
    status("Type or paste a FEN (or just the piece placement), then choose who moves at the bottom.");
    return true;
  }
  try {
    recognition ??= createRecognizer({
      modelUrl: "resource://zhessty/model/chess-tiles-v2.onnx",
      wasmPaths: "resource://zhessty/ort/",
    });
    const response = await fetch(payload.dataURI);
    const result = await recognition.recognize(await response.blob());
    const placement = result ? resolveOrientation(result.placement).placement : "";
    setup(placement, labelFor(payload), !!result?.reliable);
  } catch (error) {
    setup("", labelFor(payload), false);
    status(`Recognition could not run in Zotero: ${error.message || error}. Enter a FEN manually.`, true);
  }
  if (savedError) {
    $("save").disabled = true;
    currentContext.key = null;
    status(`Saved investigation could not be loaded: ${savedError.message}. Saving is disabled to protect the existing note.`, true);
  }
  return true;
}

// The reader's privileged sender may not expose event.source across compartments.
// Require the per-frame token instead of relying on window identity.
const panelToken = decodeURIComponent(window.location.hash.slice(1));
window.addEventListener("message", event => {
  if (!panelToken || event.data?.source !== "zhessty-plugin" || event.data.token !== panelToken) return;
  if (event.data.action === "saved") { handleSaved(event.data.payload); return; }
  if (event.data.action === "save-error") { handleSaveError(event.data.payload); return; }
  if (event.data.action === "play-text") { playText(String(event.data.payload?.text || "")); return; }
  if (event.data.action !== "open") return;
  void open(event.data.payload).then(accepted => {
    window.parent.postMessage({ source: "zhessty-panel", token: panelToken, action: "open-result", accepted }, "*");
  }).catch(error => status(`Could not open investigation: ${error.message || error}`, true));
});

if (window.location.search.includes("workspace=1")) document.body.classList.add("workspace");
board = new Chessboard($("board"), {
  position: "8/8/8/8/8/8/8/8",
  orientation: COLOR.white,
  style: { cssClass: "memory-board", showCoordinates: true, pieces: { file: "resource://zhessty/standard.svg" } },
});
for (const id of CASTLE_IDS) $(`castle-${id}`).addEventListener("change", castlingChanged);
$("ep-square").addEventListener("change", enPassantChanged);
$("fen").addEventListener("input", () => {
  syncCastling();
  const first = $("fen").value.trim().split(/\s+/)[0];
  try { placementToGrid(first); void board.setPosition(first, false); } catch { /* keep the last good board while typing */ }
  checkSetup();
});
for (const button of document.querySelectorAll(".piece-tool")) button.addEventListener("click", () => setEditTool(button.dataset.piece));
$("board-clear").addEventListener("click", () => commitPlacement(EMPTY_PLACEMENT));
$("board-start").addEventListener("click", () => {
  // the standard starting position: every castling right exists
  for (const id of CASTLE_IDS) { $(`castle-${id}`).dataset.offered = "0"; }
  commitPlacement(START_PLACEMENT);
});
$("board").addEventListener("click", event => {
  if ($("setup").hidden || !editTool) return;
  const square = event.target.closest?.("[data-square]")?.getAttribute("data-square");
  if (!square) return;
  commitPlacement(setPiece(setupPlacement(), square, editTool === "erase" ? "" : editTool));
});
$("white").addEventListener("click", () => setTurn("w"));
$("move-number").addEventListener("input", () => { applyMoveNumber(); checkSetup(); });
$("black").addEventListener("click", () => setTurn("b"));
$("close").addEventListener("click", () => {
  if (startFen && currentSnapshot() !== savedSnapshot && !window.confirm("Close Zhessty and discard unsaved changes?")) return;
  window.parent.postMessage({ source: "zhessty-panel", token: panelToken, action: "close" }, "*");
});
$("workspace").addEventListener("click", () => window.parent.postMessage({ source: "zhessty-panel", token: panelToken, action: "workspace" }, "*"));
$("start").addEventListener("click", () => {
  if (!turn) return status("Choose the side to move.", true);
  try {
    game = validatedGame($("fen").value);
    if (game.turn() !== turn) throw new Error("The FEN side to move differs from your selection.");
    const newFen = game.fen();
    const samePosition = startFen && newFen.split(" ").slice(0, 4).join(" ") === startFen.split(" ").slice(0, 4).join(" ");
    if (samePosition && !freshArmed && newFen !== startFen) {
      // only the move number (or halfmove clock) changed: renumber, keep the moves
      startFen = newFen;
      game = replayLine(startFen, pathToNode(tree, currentNodeId));
      $("setup").hidden = true;
      $("play").hidden = false;
      update();
      status(`Renumbered: the diagram is now move ${newFen.split(" ")[5]}. Save to keep it.`);
      return;
    }
    if (startFen && newFen !== startFen && !freshArmed
      && !window.confirm("Changing the starting FEN will clear the current move tree. Continue?")) return;
    if (freshArmed || newFen !== startFen) {
      tree = createEmptyTree();
      currentNodeId = "root";
      rebuildIndex();
      savedSnapshot = "";
    }
    startFen = newFen;
    if (editTool) setEditTool(editTool);
    freshArmed = false;
    pendingSnapshot = "";
    saving = false;
    $("setup").hidden = true;
    $("play").hidden = false;
    update();
  } catch (error) { status(`Correct the FEN: ${error.message}`, true); }
});
$("back").addEventListener("click", () => { if (currentNodeId !== "root") goToNode(nodesById.get(currentNodeId).parentId); });
$("forward").addEventListener("click", () => {
  const child = getNode(currentNodeId)?.children[0];
  if (child) goToNode(child.id);
});
function switchBranch(offset) {
  const siblingId = branchNeighbor(tree, currentNodeId, offset);
  if (siblingId) goToNode(siblingId);
}
$("previous-branch").addEventListener("click", () => switchBranch(-1));
$("next-branch").addEventListener("click", () => switchBranch(1));
$("position-start").addEventListener("click", () => goToNode("root"));
$("line-end").addEventListener("click", () => goToNode(lineEndId()));
for (const button of document.querySelectorAll(".flip")) {
  button.addEventListener("click", () => { flipped = !flipped; applyOrientation(); });
}
$("delete-branch").addEventListener("click", () => {
  const node = getNode(currentNodeId);
  if (!node || currentNodeId === "root") return;
  const after = countDescendants(node);
  const alternatives = (getNode(nodesById.get(currentNodeId)?.parentId)?.children.length || 1) - 1;
  const what = after
    ? `${node.san} and the ${after} move${after === 1 ? "" : "s"} after it`
    : node.comment ? `${node.san} and its comment` : node.san;
  const note = alternatives ? " The other branches stay." : "";
  if (!window.confirm(`Delete ${what}, with their comments?${note} This only becomes permanent when you save.`)) return;
  const parentId = removeNode(tree, currentNodeId);
  rebuildIndex();
  currentNodeId = parentId;
  game = replayLine(startFen, pathToNode(tree, parentId));
  update();
  status(`Deleted ${what}. Save to keep the change.`);
});
$("save").addEventListener("click", requestSave);
$("analyse").addEventListener("click", toggleLive);
$("arrows-toggle").checked = arrowsOn;
$("arrows-toggle").addEventListener("change", () => {
  arrowsOn = $("arrows-toggle").checked;
  try { window.localStorage.setItem("zhessty-arrows", arrowsOn ? "on" : "off"); } catch { /* optional */ }
  drawArrows();
});
window.addEventListener("pagehide", clearEngine);
$("comment").addEventListener("input", () => {
  const node = getNode(currentNodeId);
  if (!node) return;
  node.comment = $("comment").value;
  updateBadges();
  renderMoves();
  updateSaveState();
});
$("copy-pgn").addEventListener("click", async () => {
  if (!startFen) return;
  const text = investigationToPgn({
    startFen, tree, annotationKey: currentContext.key, attachmentKey: currentContext.attachmentKey,
    page: currentContext.page, annotationComment: currentContext.annotationComment,
        sourceLabel: currentContext.free ? currentContext.page : undefined,
    opening: mainLineOpening(),
  });
  try {
    await navigator.clipboard.writeText(text);
    status("PGN copied, including variations and comments.");
  } catch {
    $("pgn-output").hidden = false;
    $("pgn-output").value = text;
    $("pgn-output").select();
    status("Clipboard unavailable. Select and copy the PGN below.");
  }
});
$("fresh").addEventListener("click", () => {
  if (!window.confirm("Start a new investigation? This will replace the current one only if you later click Save.")) return;
  freshArmed = true;
  $("play").hidden = true;
  $("setup").hidden = false;
  $("fen").value = startFen;
  $("move-number").value = startFen.split(" ")[5] || "1";
  syncCastling();
  enableSetupInput();
  status("Confirm the FEN and side to move, then start a new investigation.");
});
$("edit").addEventListener("click", () => {
  $("play").hidden = true;
  $("setup").hidden = false;
  $("fen").value = startFen;
  $("move-number").value = startFen.split(" ")[5] || "1";
  syncCastling();
  enableSetupInput();
  status("Edit the starting position. Changing the FEN will start a new move tree.");
});
// Drawing marks: right-drag for an arrow, right-click for a circle; in Draw mode the left button does the same.
const boardHost = $("board");
boardHost.addEventListener("contextmenu", event => { if (!$("play").hidden) event.preventDefault(); });
const startDraw = event => {
  if ($("play").hidden || !game) return;
  const button = event.button ?? 0;
  if (!(button === 2 || (drawMode && button === 0))) return;
  const square = squareAt(event.clientX, event.clientY);
  if (!square) return;
  event.preventDefault();
  event.stopPropagation();
  drag = { from: square, to: square, color: colorFromModifiers(event, markColor) };
  drawMarks(drag);
};
const moveDraw = event => {
  if (!drag) return;
  const square = squareAt(event.clientX, event.clientY);
  if (square && square !== drag.to) { drag.to = square; drawMarks(drag); }
};
const endDraw = event => {
  if (!drag) return;
  const done = drag;
  drag = null;
  const square = event.type === "mouseleave" ? null : squareAt(event.clientX, event.clientY);
  if (square) commitMark(done.from, square, done.color);
  else drawMarks();
};
boardHost.addEventListener("mousedown", startDraw, true);
boardHost.addEventListener("mousemove", moveDraw, true);
window.addEventListener("mouseup", endDraw, true);
boardHost.addEventListener("mouseleave", event => { if (drag && event.buttons === 0) endDraw(event); });
for (const button of document.querySelectorAll(".mark-color")) button.addEventListener("click", () => setMarkColor(button.dataset.color));
setMarkColor(markColor);
$("marks-toggle").checked = marksOn;
$("marks-toggle").addEventListener("change", () => setMarksOn($("marks-toggle").checked));
$("draw-mode").addEventListener("click", () => setDrawMode(!drawMode));
$("marks-clear").addEventListener("click", () => {
  const node = getNode(currentNodeId);
  if (!node?.marks) return;
  delete node.marks;
  afterMarksChanged();
  status("Marks on this position cleared. Save to keep the change.");
});
setThreatButton();
$("threat").addEventListener("click", toggleThreat);
$("threat-off").addEventListener("click", () => { if (threatOn) toggleThreat(); });
setWhyButton();
$("whynot").addEventListener("click", toggleWhy);
$("whynot-play").addEventListener("click", playWhy);
$("whynot-keep").addEventListener("click", keepWhy);
$("whynot-clear").addEventListener("click", clearWhy);
$("engine-style").value = engineStyle;
$("engine-style").addEventListener("change", () => {
  engineStyle = $("engine-style").value === "filled" ? "filled" : "outline";
  remember("zhessty-engine-style", engineStyle);
  drawArrows();
});
document.addEventListener("keydown", event => {
  if ($("play").hidden || event.metaKey || event.ctrlKey || event.altKey) return;
  if (event.target.closest?.("input, textarea, select")) return;
  const index = ["1", "2", "3", "4"].indexOf(event.key);
  if (index >= 0) setMarkColor(MARK_COLORS[index]);
  else if (event.key === "d") setDrawMode(!drawMode);
  else if (event.key === "t") toggleThreat();
  else if (event.key === "!") toggleNag(1);
  else if (event.key === "?") toggleNag(2);
  else if (event.key === "w") toggleWhy();
  else if (event.key === "Escape" && whyMode) toggleWhy();
});

for (const button of document.querySelectorAll("button.nag")) button.addEventListener("click", () => {
  toggleNag(Number(button.dataset.nag));
  if (button.closest("#nag-pos")) { $("nag-pos").hidden = true; $("nag-more").setAttribute("aria-expanded", "false"); }
});
$("nag-more").addEventListener("click", event => {
  event.stopPropagation();
  const open = $("nag-pos").hidden;
  $("nag-pos").hidden = !open;
  $("nag-more").setAttribute("aria-expanded", String(open));
});
document.addEventListener("click", event => {
  if (!event.target.closest?.("#nag-pos, #nag-more")) { $("nag-pos").hidden = true; $("nag-more").setAttribute("aria-expanded", "false"); }
});
$("import-info").dataset.idle = $("import-info").textContent;
$("import-open").addEventListener("click", () => { $("import").hidden = false; $("import-text").focus(); refreshImport(); });
$("import-close").addEventListener("click", () => { $("import").hidden = true; });
let importTimer = null;
$("import-text").addEventListener("input", () => { clearTimeout(importTimer); importTimer = setTimeout(() => loadImportText($("import-text").value), 250); });
$("import-file").addEventListener("change", async () => {
  const file = $("import-file").files?.[0];
  if (!file) return;
  if (file.size > 20 * 1024 * 1024) { $("import-info").textContent = "That file is larger than 20 MB."; return; }
  const text = await file.text();
  $("import-text").value = text.length > 200000 ? `${text.slice(0, 200000)}\n…` : text;
  loadImportText(text);
});
$("import-game").addEventListener("change", refreshImport);
$("import-apply").addEventListener("click", applyImport);

// Text selected in the book (sent by the reader's selection popup).
function playText(text) {
  if (!startFen || $("play").hidden) { status("Start playing the diagram first, then select the book's moves.", true); return; }
  const best = readNotation(text);
  if (!best) { status("No moves in the selection fit this line. Select the move first, or include its move number.", true); return; }
  const { parsed } = best;
  if (best.renumber) renumberStudy(best.renumber);
  const added = mergeTree(tree, best.id, parsed.tree);
  rebuildIndex();
  // follow the main line of what was read
  let id = best.id;
  let node = getNode(id);
  let source = parsed.tree;
  while (source.children.length) {
    source = source.children[0];
    const next = node.children.find(c => c.san === source.san);
    if (!next) break;
    node = next;
    id = next.id;
  }
  currentNodeId = id;
  game = replayLine(startFen, pathToNode(tree, id));
  update();
  status(`${best.renumber ? `The diagram is move ${best.renumber} in the book; numbering adjusted. ` : ""}Played ${parsed.moves} move${parsed.moves === 1 ? "" : "s"} from the book${added < parsed.moves ? ` (${parsed.moves - added} already in your study)` : ""}${parsed.language !== "en" ? `, ${LANGUAGE_NAMES[parsed.language]} notation` : ""}. Save to keep them.`);
}

// ---- Tabs below the board: Moves, Analysis, Marks, Tools ----
const TABS = ["moves", "analysis", "annotate", "tools"];
function showTab(name) {
  if (!TABS.includes(name)) name = "moves";
  for (const tab of TABS) {
    $(`tab-${tab}`).setAttribute("aria-selected", String(tab === name));
    $(`tab-${tab}`).tabIndex = tab === name ? 0 : -1;
    $(`pane-${tab}`).hidden = tab !== name;
  }
  remember("zhessty-tab", name);
}
for (const tab of TABS) $(`tab-${tab}`).addEventListener("click", () => showTab(tab));
showTab(stored("zhessty-tab", "moves").replace("marks", "annotate"));

// Badges: analysis on; how many annotations (comment, symbols, arrows and circles) this move has.
function updateBadges() {
  $("analysis-dot").hidden = !liveOn;
  const node = getNode(currentNodeId);
  const marks = node?.marks;
  const count = (marks?.arrows.length || 0) + (marks?.squares.length || 0) + (node?.nags?.length || 0) + (node?.comment?.trim() ? 1 : 0);
  $("marks-count").hidden = !count;
  $("marks-count").textContent = String(count);
}

// Keys as in Vizier: ← previous move, → next move, anywhere except while typing.
// (Zhessty adds ↑/↓ for switching branches, and Home/End.)
window.addEventListener("keydown", event => {
  if ($("play").hidden || event.metaKey || event.ctrlKey || event.altKey) return;
  const target = event.target;
  if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT" || target.isContentEditable)) return;
  const map = { ArrowLeft: "back", ArrowRight: "forward", ArrowUp: "previous-branch", ArrowDown: "next-branch", Home: "position-start", End: "line-end" };
  const button = $(map[event.key]);
  if (button && !button.disabled) { button.click(); event.preventDefault(); }
});

void loadOpenings();
window.parent.postMessage({ source: "zhessty-panel", token: panelToken, action: "ready" }, "*");
