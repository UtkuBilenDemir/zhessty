import { Chessboard, COLOR, INPUT_EVENT_TYPE } from "cm-chessboard";
import { Chess } from "chess.js";
import { createRecognizer, resolveOrientation } from "@scoriiu/fenshot";
import { createDepthEngine, createLiveEngine, formatScore } from "./engine.mjs";
import { arrowPolygon, arrowSpecs } from "./arrows.mjs";
import {
  collectPositions, createEvalCache, gradeNodes, nextNeeded, orderEntries,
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
  movePiece,
  pathToNode,
  placementToGrid,
  play,
  removeNode,
  replayLine,
  setPiece,
  validateInvestigation,
  validatedGame,
} from "./position.mjs";
import "cm-chessboard/assets/chessboard.css";

const $ = id => document.getElementById(id);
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
  syncEngine();
  if (board && game) {
    board.disableMoveInput();
    void board.setPosition(game.fen(), false).then(() => {
      if (!$("play").hidden && !game.isGameOver()) {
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
    const signature = result.line.join(" ");
    if (row.dataset.line === signature) continue;
    row.dataset.line = signature;
    [...row.querySelectorAll(".pv-num, .pv-move")].forEach(node => node.remove());
    const parts = fen.split(" ");
    let color = parts[1];
    let number = Number(parts[5]) || 1;
    result.line.forEach((san, index) => {
      if (color === "w" || index === 0) {
        const label = document.createElement("span");
        label.className = "pv-num";
        label.textContent = color === "w" ? `${number}.` : `${number}…`;
        row.append(label);
      }
      const move = document.createElement("button");
      move.type = "button";
      move.className = "pv-move";
      move.textContent = san;
      move.title = "Play this line up to here";
      move.addEventListener("click", () => playEngineLine(fen, result.line, index + 1));
      row.append(move);
      if (color === "b") number += 1;
      color = color === "w" ? "b" : "w";
    });
  }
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

function drawArrows() {
  const svg = board?.view?.svg;
  if (!svg) return;
  let layer = svg.querySelector("g.zhessty-arrows");
  if (!layer) {
    layer = document.createElementNS(SVG_NS, "g");
    layer.setAttribute("class", "zhessty-arrows");
    layer.setAttribute("pointer-events", "none");
    layer.setAttribute("aria-hidden", "true");
    svg.append(layer);
  } else if (layer !== svg.lastElementChild) {
    svg.append(layer);
  }
  layer.replaceChildren();
  if (!arrowsOn || !liveOn || !game || !lastLines || lastLines.fen !== game.fen() || lastLines.depth < 8) return;
  const center = square => {
    const rect = svg.querySelector(`rect[data-square="${square}"]`);
    if (!rect) return null;
    const size = Number(rect.getAttribute("width"));
    return {
      x: Number(rect.getAttribute("x")) + size / 2,
      y: Number(rect.getAttribute("y")) + size / 2,
      size,
    };
  };
  const specs = arrowSpecs(lastLines.lines, game.turn()).sort((a, b) => a.weight - b.weight);
  for (const spec of specs) {
    const from = center(spec.from);
    const to = center(spec.to);
    if (!from || !to) continue;
    const polygon = document.createElementNS(SVG_NS, "polygon");
    polygon.setAttribute("points", arrowPolygon(from.x, from.y, to.x, to.y, spec.width * from.size, from.size));
    polygon.setAttribute("fill", spec.color);
    polygon.setAttribute("fill-opacity", spec.opacity.toFixed(2));
    layer.append(polygon);
  }
}

function setLiveButton() {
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
  $("comment-label").textContent = node?.san
    ? `Comment on ${node.san} (selected move)`
    : "Comment on starting position";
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
  $("previous-branch").disabled = !previous;
  $("next-branch").disabled = !next;
  $("previous-branch").title = previous ? `Go to alternative ${getNode(previous)?.san}` : "No earlier branch on this path";
  $("next-branch").title = next ? `Go to alternative ${getNode(next)?.san}` : "No later branch on this path";
  $("branch-state").textContent = parent
    ? siblings.length > 1
      ? `${index === 0 ? "Main line" : "Variation"} · reply ${index + 1} of ${siblings.length}`
      : previous || next
        ? `Other branch earlier · ${node.san}`
        : `${node.san} · no other branch`
    : "Starting position · choose a move below";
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
  const renderSequence = (first, gameAtStart, host) => {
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
      move.textContent = node.san + (node.comment ? " ·" : "");
      const grade = grades.get(node.id);
      const gradeText = grade
        ? `${grade.verdict}${grade.verdict === "Top" ? "" : ` (${grade.loss >= 100000 ? "decisive" : `${grade.loss}cp`}) — top choice ${grade.bestSan || "—"}`}`
        : "";
      if (grade) move.classList.add("graded", `grade-${grade.verdict.toLowerCase()}`);
      move.title = [gradeText, node.comment].filter(Boolean).join("\n");
      move.setAttribute("aria-label", `${color === "w" ? "White" : "Black"} ${node.san}, move ${number}${grade ? `, ${grade.verdict}` : ""}${node.comment ? ", commented" : ""}`);
      move.setAttribute("aria-current", String(currentNodeId === moveId));
      move.addEventListener("click", () => goToNode(moveId));
      row.append(move);
      reference.move(node.san);
      const parent = getNode(nodesById.get(node.id)?.parentId);
      for (const alternative of parent?.children.slice(1) || []) {
        if (alternative.id === node.id || parent.children[0].id !== node.id) continue;
        const variation = document.createElement("div");
        variation.className = "variation";
        const label = document.createElement("span");
        label.className = "kicker";
        label.textContent = "ALTERNATIVE · CLICK A MOVE TO FOLLOW THIS BRANCH";
        variation.append(label);
        host.append(variation);
        renderSequence(alternative, before, variation);
      }
      node = node.children[0] || null;
      if (color === "b") row = null;
    }
  };
  renderSequence(tree.children[0], new Chess(startFen), moves);
}

function onInput(event) {
  if (!game || $("play").hidden) return false;
  if (event.type === INPUT_EVENT_TYPE.moveInputStarted) {
    return !!game.moves({ square: event.squareFrom, verbose: true }).length;
  }
  if (event.type !== INPUT_EVENT_TYPE.validateMoveInput) return;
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

function syncCastling() {
  const parts = $("fen").value.trim().split(/\s+/);
  const options = castlingOptions(parts[0]);
  const typed = parts.length >= 3 ? parts[2] : null;   // a full FEN already says which rights exist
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
  select.replaceChildren(
    new Option("None", "-"),
    ...candidates.map(({ square, side: who }) => new Option(`${square} (${who === "w" ? "White" : "Black"} to move)`, square)),
  );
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

// Live feedback while editing: say what is wrong instead of failing at Start.
function checkSetup() {
  const parts = $("fen").value.trim().split(/\s+/);
  try {
    const fen = parts.length === 6 ? $("fen").value.trim() : candidateFen(parts[0], turn || "w", castlingFromBoxes());
    validatedGame(fen);
    $("start").disabled = !turn;
    status(turn ? "Review the position, then start playing." : "Check the pieces, then choose the side to move.");
  } catch (error) {
    $("start").disabled = true;
    status(`Not a legal position yet: ${String(error.message || error).replace(/^Invalid FEN:?\s*/i, "")}`, true);
  }
}

function commitPlacement(placement, { redraw = true } = {}) {
  const parts = $("fen").value.trim().split(/\s+/);
  parts[0] = placement;
  $("fen").value = parts.join(" ");
  syncCastling();                                       // castling boxes follow what is still possible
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
  }
  syncEnPassant();
  $("start").disabled = false;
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
  syncCastling();
  turn = null;
  $("white").setAttribute("aria-pressed", "false");
  $("black").setAttribute("aria-pressed", "false");
  $("start").disabled = true;
  if (!placement) {
    status("No board found. Enter a FEN manually or adjust the annotation rectangle.", true);
    return;
  }
  try {
    game = new Chess(candidateFen(placement, "w"));
    update();
  } catch (error) { status(`Correct the position: ${error.message}`, true); }
  status(reliable ? "Confirm the pieces and choose the side to move." : "Low-confidence read. Check the pieces carefully before playing.", !reliable);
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
  $("white").setAttribute("aria-pressed", String(turn === "w"));
  $("black").setAttribute("aria-pressed", String(turn === "b"));
  $("start").disabled = false;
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
      pgn: investigationToPgn({
        startFen, tree, annotationKey: currentContext.key, attachmentKey: currentContext.attachmentKey,
        page: currentContext.page, annotationComment: currentContext.annotationComment,
        sourceLabel: currentContext.free ? currentContext.page : undefined,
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
    status("Type or paste a FEN (or just the piece placement), choose the side to move, then start playing.");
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
$("board-start").addEventListener("click", () => commitPlacement(START_PLACEMENT));
$("board").addEventListener("click", event => {
  if ($("setup").hidden || !editTool) return;
  const square = event.target.closest?.("[data-square]")?.getAttribute("data-square");
  if (!square) return;
  commitPlacement(setPiece(setupPlacement(), square, editTool === "erase" ? "" : editTool));
});
$("white").addEventListener("click", () => setTurn("w"));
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
  renderMoves();
  updateSaveState();
});
$("copy-pgn").addEventListener("click", async () => {
  if (!startFen) return;
  const text = investigationToPgn({
    startFen, tree, annotationKey: currentContext.key, attachmentKey: currentContext.attachmentKey,
    page: currentContext.page, annotationComment: currentContext.annotationComment,
        sourceLabel: currentContext.free ? currentContext.page : undefined,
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
  syncCastling();
  enableSetupInput();
  status("Confirm the FEN and side to move, then start a new investigation.");
});
$("edit").addEventListener("click", () => {
  $("play").hidden = true;
  $("setup").hidden = false;
  $("fen").value = startFen;
  syncCastling();
  enableSetupInput();
  status("Edit the starting position. Changing the FEN will start a new move tree.");
});
window.parent.postMessage({ source: "zhessty-panel", token: panelToken, action: "ready" }, "*");
