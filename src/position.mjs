import { Chess } from "chess.js";
import { isEmptyMarks, marksToPgnComment, mergeMarks, normalizeMarks } from "./marks.mjs";

// An image records pieces, not turn, castling history or en passant. The side
// to move and the castling rights that still exist are chosen by the user.
export function candidateFen(placement, turn, castling = "-", enPassant = "-") {
  if (!["w", "b"].includes(turn)) throw new Error("Choose a side to move.");
  if (!/^(-|K?Q?k?q?)$/.test(castling) || castling === "") throw new Error("Invalid castling rights.");
  if (!/^(-|[a-h][36])$/.test(enPassant)) throw new Error("Invalid en passant square.");
  return `${placement} ${turn} ${castling} ${enPassant} 0 1`;
}

export const START_PLACEMENT = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR";
export const EMPTY_PLACEMENT = "8/8/8/8/8/8/8/8";

/** Piece placement -> 8x8 grid, rank 8 first; "" for an empty square. Throws on malformed placement. */
export function placementToGrid(placement) {
  const rows = String(placement).split("/");
  if (rows.length !== 8) throw new Error("A position needs 8 ranks.");
  return rows.map(row => {
    const cells = [];
    for (const ch of row) {
      if (/[1-8]/.test(ch)) for (let i = 0; i < Number(ch); i += 1) cells.push("");
      else if (/[KQRBNPkqrbnp]/.test(ch)) cells.push(ch);
      else throw new Error(`Unknown piece "${ch}".`);
    }
    if (cells.length !== 8) throw new Error("Each rank needs 8 squares.");
    return cells;
  });
}

export function gridToPlacement(grid) {
  return grid.map(row => {
    let out = "";
    let empty = 0;
    for (const cell of row) {
      if (!cell) empty += 1;
      else {
        if (empty) { out += empty; empty = 0; }
        out += cell;
      }
    }
    return out + (empty ? empty : "");
  }).join("/");
}

function squareIndex(square) {
  if (!/^[a-h][1-8]$/.test(square)) throw new Error(`Invalid square "${square}".`);
  return [8 - Number(square[1]), square.charCodeAt(0) - 97];
}

/** Put a piece on a square (or clear it with ""/null). Returns the new placement. */
export function setPiece(placement, square, piece) {
  const grid = placementToGrid(placement);
  const [r, c] = squareIndex(square);
  if (piece && !/^[KQRBNPkqrbnp]$/.test(piece)) throw new Error("Unknown piece.");
  grid[r][c] = piece || "";
  return gridToPlacement(grid);
}

/** Move whatever is on `from` to `to` (replacing anything there). */
export function movePiece(placement, from, to) {
  const grid = placementToGrid(placement);
  const [fr, fc] = squareIndex(from);
  const [tr, tc] = squareIndex(to);
  const piece = grid[fr][fc];
  if (!piece || (fr === tr && fc === tc)) return gridToPlacement(grid);
  grid[fr][fc] = "";
  grid[tr][tc] = piece;
  return gridToPlacement(grid);
}

function pieceAt(placement, square) {
  const rows = placement.split("/");
  const row = rows[8 - Number(square[1])];
  if (!row) return null;
  let file = 0;
  for (const ch of row) {
    if (/[1-8]/.test(ch)) file += Number(ch);
    else {
      if (file === square.charCodeAt(0) - 97) return ch;
      file += 1;
    }
  }
  return null;
}

/** Which castling rights are even possible: king and rook still on their home squares. */
export function castlingOptions(placement) {
  const at = square => pieceAt(String(placement || ""), square);
  return {
    K: at("e1") === "K" && at("h1") === "R",
    Q: at("e1") === "K" && at("a1") === "R",
    k: at("e8") === "k" && at("h8") === "r",
    q: at("e8") === "k" && at("a8") === "r",
  };
}

/**
 * En passant target squares that could exist right now: the side to move has a pawn beside an
 * enemy pawn that could just have advanced two squares (both squares behind it empty).
 */
export function enPassantOptions(placement, turn) {
  const at = square => pieceAt(String(placement || ""), square);
  const files = "abcdefgh";
  const out = [];
  const white = turn === "w";
  if (!white && turn !== "b") return out;
  const [mine, theirs, pawnRank, behind, origin] = white ? ["P", "p", 5, 6, 7] : ["p", "P", 4, 3, 2];
  for (let i = 0; i < 8; i += 1) {
    const f = files[i];
    if (at(`${f}${pawnRank}`) !== theirs) continue;
    if (at(`${f}${behind}`) || at(`${f}${origin}`)) continue;
    const neighbours = [files[i - 1], files[i + 1]].filter(Boolean);
    if (neighbours.some(n => at(`${n}${pawnRank}`) === mine)) out.push(`${f}${behind}`);
  }
  return out;
}

/** En passant captures possible for either side, with whose move each one implies (before a side is chosen). */
export function enPassantAnyOptions(placement) {
  return [
    ...enPassantOptions(placement, "w").map(square => ({ square, side: "w" })),
    ...enPassantOptions(placement, "b").map(square => ({ square, side: "b" })),
  ];
}

/** FEN castling field from chosen rights, e.g. {K:true,q:true} -> "Kq"; none -> "-". */
export function castlingField(rights) {
  const field = ["K", "Q", "k", "q"].filter(id => rights[id]).join("");
  return field || "-";
}

export function validatedGame(fen) {
  const game = new Chess(fen.trim());
  if (game.isCheckmate() || game.isStalemate()) return game;
  return game;
}

export function play(game, from, to, promotion = "q") {
  const move = game.move({ from, to, promotion });
  return { move, fen: game.fen(), side: game.turn() };
}

export function replayLine(startFen, line, ply = line.length) {
  const game = new Chess(startFen);
  if (!Number.isInteger(ply) || ply < 0 || ply > line.length) throw new RangeError("Invalid move index.");
  for (const san of line.slice(0, ply)) game.move(san);
  return game;
}

export function createEmptyTree() {
  return { id: "root", san: null, comment: "", children: [] };
}

function normalizeNode(node, chess, isRoot, seen) {
  if (!node || typeof node !== "object") throw new Error("Invalid investigation tree node.");
  if (typeof node.id !== "string" || !node.id) throw new Error("Investigation node is missing an id.");
  if (seen.has(node.id)) throw new Error("Investigation tree has duplicate node ids.");
  seen.add(node.id);
  if (seen.size > 10000) throw new RangeError("Investigation tree is too large.");
  if (isRoot) {
    node.san = null;
  } else {
    if (typeof node.san !== "string" || !node.san) throw new Error("Investigation node is missing a move.");
    chess.move(node.san);
  }
  node.comment = typeof node.comment === "string" ? node.comment : "";
  if (node.marks !== undefined) {
    const marks = normalizeMarks(node.marks);
    if (isEmptyMarks(marks)) delete node.marks; else node.marks = marks;
  }
  if (node.label !== undefined) {
    const label = String(node.label ?? "").replace(/[{}\r\n]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 80);
    if (label && !isRoot) node.label = label; else delete node.label;
  }
  if (node.nags !== undefined) {
    const nags = Array.isArray(node.nags) ? [...new Set(node.nags.map(Number).filter(n => Number.isInteger(n) && n > 0 && n < 256))] : [];
    if (nags.length && !isRoot) node.nags = nags; else delete node.nags;
  }
  if (!Array.isArray(node.children)) node.children = [];
  for (const child of node.children) normalizeNode(child, new Chess(chess.fen()), false, seen);
  return node;
}

export function validateTree(tree, startFen) {
  if (!tree || typeof tree !== "object") throw new Error("Saved investigation has no move tree.");
  normalizeNode(tree, new Chess(startFen), true, new Set());
  return tree;
}

export function pathToNode(tree, nodeId) {
  const parents = new Map();
  const stack = [tree];
  while (stack.length) {
    const node = stack.pop();
    for (const child of node.children || []) {
      parents.set(child.id, node);
      stack.push(child);
    }
  }
  if (nodeId !== tree.id && !parents.has(nodeId)) throw new Error("Investigation node does not exist.");
  const path = [];
  let current = nodeId;
  while (current !== tree.id) {
    const parent = parents.get(current);
    path.unshift(parent.children.find(child => child.id === current).san);
    current = parent.id;
  }
  return path;
}

export function treeMainLine(tree) {
  const line = [];
  let node = tree;
  while (node?.children?.length) {
    node = node.children[0];
    line.push(node.san);
  }
  return line;
}

export function branchNeighbor(tree, nodeId, offset) {
  if (!Number.isInteger(offset) || !offset) return null;
  const ancestors = [];
  const visit = (node) => {
    if (node.id === nodeId) return true;
    for (const [index, child] of node.children.entries()) {
      ancestors.push({ parent: node, index });
      if (visit(child)) return true;
      ancestors.pop();
    }
    return false;
  };
  if (!visit(tree)) return null;
  for (let i = ancestors.length - 1; i >= 0; i--) {
    const { parent, index } = ancestors[i];
    const sibling = parent.children[index + offset];
    if (sibling) return sibling.id;
  }
  return null;
}

export function appendMoveToTree(tree, currentId, san) {
  const nodes = new Map();
  const stack = [tree];
  while (stack.length) {
    const node = stack.pop();
    nodes.set(node.id, node);
    for (const child of node.children || []) stack.push(child);
  }
  const current = nodes.get(currentId);
  if (!current) throw new Error("Investigation node does not exist.");
  const existing = (current.children || []).find(child => child.san === san);
  if (existing) return existing.id;
  let max = 0;
  for (const id of nodes.keys()) {
    const match = /^n(\d+)$/.exec(id);
    if (match) max = Math.max(max, Number(match[1]));
  }
  let next = max + 1;
  while (nodes.has(`n${next}`)) next += 1;
  const id = `n${next}`;
  current.children = [...(current.children || []), { id, san, comment: "", children: [] }];
  return id;
}

/** Remove a move and everything after it. Returns the id of the node to continue from (its parent). */
export function removeNode(tree, nodeId) {
  if (nodeId === tree.id) throw new Error("The starting position cannot be deleted.");
  const walk = parent => {
    const index = parent.children.findIndex(child => child.id === nodeId);
    if (index >= 0) {
      parent.children.splice(index, 1);
      return parent.id;
    }
    for (const child of parent.children) {
      const found = walk(child);
      if (found) return found;
    }
    return null;
  };
  const parentId = walk(tree);
  if (!parentId) throw new Error("Investigation node does not exist.");
  return parentId;
}

/** How many moves come after this node, across all its variations. */
export function countDescendants(node) {
  let count = 0;
  const stack = [...(node.children || [])];
  while (stack.length) {
    const next = stack.pop();
    count += 1;
    stack.push(...(next.children || []));
  }
  return count;
}

function migrateLineToTree(startFen, line, cursorPly) {
  replayLine(startFen, line, line.length);
  const root = createEmptyTree();
  let parent = root;
  const nodes = [root];
  line.forEach((san, index) => {
    const node = { id: `n${index + 1}`, san, comment: "", children: [] };
    parent.children.push(node);
    nodes.push(node);
    parent = node;
  });
  return { tree: root, currentNodeId: nodes[cursorPly].id };
}

export function validateInvestigation(data) {
  if (!data || typeof data !== "object") throw new Error("Saved investigation is missing.");
  if (typeof data.startFen !== "string" || !data.startFen.trim()) throw new Error("Saved investigation has no starting position.");
  const startFen = validatedGame(data.startFen).fen();
  let tree;
  let currentNodeId;
  if (data.tree && typeof data.tree === "object") {
    tree = validateTree(data.tree, startFen);
    if (typeof data.currentNodeId === "string" && data.currentNodeId) {
      pathToNode(tree, data.currentNodeId);
      currentNodeId = data.currentNodeId;
    } else {
      let node = tree;
      while (node.children.length) node = node.children[0];
      currentNodeId = node.id;
    }
  } else if (Array.isArray(data.line)) {
    const line = data.line.map(san => String(san));
    const cursorPly = data.cursorPly == null ? line.length : data.cursorPly;
    if (!Number.isInteger(cursorPly) || cursorPly < 0 || cursorPly > line.length) {
      throw new RangeError("Saved investigation cursor is outside its move line.");
    }
    ({ tree, currentNodeId } = migrateLineToTree(startFen, line, cursorPly));
  } else {
    throw new Error("Saved investigation has no move tree or line.");
  }
  return {
    version: 2,
    startFen,
    tree,
    currentNodeId,
    annotationKey: data.annotationKey || null,
    attachmentKey: data.attachmentKey || null,
    page: data.page || "?",
    annotationComment: data.annotationComment || "",
    savedAt: data.savedAt || null,
  };
}

export function investigationSnapshot(data) {
  return JSON.stringify({ startFen: data.startFen, tree: data.tree, currentNodeId: data.currentNodeId });
}

function pgnHeaderValue(value) {
  return String(value ?? "").replace(/["\r\n]+/g, " ").trim();
}

function pgnCommentText(comment) {
  return String(comment || "").replace(/[{}]+/g, " ").replace(/\s+/g, " ").trim();
}

export function investigationToPgn({ startFen, tree, annotationKey = "", attachmentKey = "", page = "?", annotationComment = "", savedAt = null, sourceLabel = "", opening = null }) {
  const canonicalFen = validatedGame(startFen).fen();
  const sequence = (parent, chessIn) => {
    const game = new Chess(chessIn.fen());
    let node = parent;
    let first = true;
    let afterWhite = false;
    const out = [];
    while (node.children?.length) {
      const main = node.children[0];
      const turn = game.turn();
      const number = game.moveNumber();
      const prefix = turn === "w" ? `${number}. ` : first || !afterWhite ? `${number}... ` : "";
      const before = new Chess(game.fen());
      game.move(main.san);
      out.push(prefix + main.san + (main.nags?.length ? ` ${main.nags.map(n => `$${n}`).join(" ")}` : ""));
      const comment = pgnCommentText(main.comment);
      if (comment) out.push(`{${comment}}`);
      const marks = marksToPgnComment(main.marks);
      if (marks) out.push(`{${marks}}`);
      for (const alternative of node.children.slice(1)) {
        // a branch name travels as a comment at the start of the variation, as Lichess and ChessBase write it
        const label = pgnCommentText(alternative.label);
        out.push(`(${label ? `{${label}} ` : ""}${sequence({ children: [alternative] }, before)})`);
      }
      node = main;
      first = false;
      // A comment or a variation interrupts the move text: the next Black move repeats its number.
      afterWhite = turn === "w" && out[out.length - 1].startsWith(prefix + main.san) && !out[out.length - 1].includes("{");
    }
    return out.join(" ");
  };
  const rootComment = pgnCommentText(tree.comment);
  const annotationNote = pgnCommentText(annotationComment);
  const rootMarks = marksToPgnComment(tree.marks);
  const moveText = [annotationNote ? `{Annotation: ${annotationNote}}` : "", rootComment ? `{${rootComment}}` : "", rootMarks ? `{${rootMarks}}` : "", sequence(tree, new Chess(canonicalFen))]
    .filter(Boolean)
    .join(" ");
  const date = (savedAt || new Date().toISOString()).slice(0, 10).replace(/-/g, ".");
  const headers = [
    `[Event "Zhessty investigation"]`,
    `[Site "Zotero / Zhessty"]`,
    `[Date "${date}"]`,
    `[Round "-"]`,
    `[White "?"]`,
    `[Black "?"]`,
    `[Result "*"]`,
    `[SetUp "1"]`,
    `[FEN "${canonicalFen}"]`,
  ];
  if (opening?.eco) headers.push(`[ECO "${pgnHeaderValue(opening.eco)}"]`);
  if (opening?.name) headers.push(`[Opening "${pgnHeaderValue(opening.name)}"]`);
  if (annotationKey) headers.push(`[ZhesstyAnnotation "${pgnHeaderValue(annotationKey)}"]`);
  if (attachmentKey) headers.push(`[ZhesstyAttachment "${pgnHeaderValue(attachmentKey)}"]`);
  headers.push(`[Source "${sourceLabel ? pgnHeaderValue(sourceLabel) : `PDF page ${pgnHeaderValue(page)}`}"]`);
  if (annotationNote) headers.push(`[ZhesstyAnnotationComment "${pgnHeaderValue(annotationNote)}"]`);
  return `${headers.join("\n")}\n\n${moveText} *\n`;
}

/**
 * Merge another tree (e.g. an imported game from this position on) into `tree` at node `targetId`.
 * Matching moves are joined (comments appended if different, marks and NAGs combined); new moves
 * get fresh ids. Returns the number of moves added.
 */
export function mergeTree(tree, targetId, source) {
  const ids = new Set();
  const index = new Map();
  const stack = [tree];
  while (stack.length) {
    const node = stack.pop();
    ids.add(node.id);
    index.set(node.id, node);
    stack.push(...(node.children || []));
  }
  const target = index.get(targetId);
  if (!target) throw new Error("Investigation node does not exist.");
  let max = 0;
  for (const id of ids) { const m = /^n(\d+)$/.exec(id); if (m) max = Math.max(max, Number(m[1])); }
  const freshId = () => { let id; do { id = `n${++max}`; } while (ids.has(id)); ids.add(id); return id; };
  let added = 0;
  const joinInto = (into, from) => {
    if (from.comment && !into.comment.split(" | ").includes(from.comment)) into.comment = into.comment ? `${into.comment} | ${from.comment}` : from.comment;
    if (from.marks) into.marks = into.marks ? mergeMarks(into.marks, from.marks) : normalizeMarks(from.marks);
    if (from.nags?.length && into.san) into.nags = [...new Set([...(into.nags || []), ...from.nags])];
    for (const child of from.children || []) {
      const same = into.children.find(c => c.san === child.san);
      if (same) { joinInto(same, child); continue; }
      const copy = { id: freshId(), san: child.san, comment: "", children: [] };
      added += 1;
      into.children.push(copy);
      joinInto(copy, child);
    }
  };
  joinInto(target, source);
  return added;
}

/** Move an alternative one place up among its siblings; at the top it becomes the main line. */
export function promoteNode(tree, nodeId) {
  const stack = [tree];
  while (stack.length) {
    const node = stack.pop();
    const index = node.children.findIndex(c => c.id === nodeId);
    if (index > 0) {
      [node.children[index - 1], node.children[index]] = [node.children[index], node.children[index - 1]];
      return true;
    }
    if (index === 0) return false;
    stack.push(...node.children);
  }
  return false;
}

/** The first move of the branch a node belongs to (the node that is not its parent's main child), or null on the main line. */
export function branchStart(tree, nodeId) {
  const path = [];
  const find = node => {
    if (node.id === nodeId) return true;
    for (const [i, child] of node.children.entries()) {
      path.push({ child, i });
      if (find(child)) return true;
      path.pop();
    }
    return false;
  };
  if (!find(tree)) return null;
  for (let k = path.length - 1; k >= 0; k--) if (path[k].i > 0) return path[k].child.id;
  return null;
}

/** The position with the other side to move ("what if I passed?"), or null when the side to move is in check. */
export function nullMoveFen(fen) {
  const game = new Chess(fen);
  if (game.inCheck()) return null;
  const parts = game.fen().split(" ");
  const wasWhite = parts[1] === "w";
  parts[1] = wasWhite ? "b" : "w";
  parts[3] = "-";
  parts[4] = String(Number(parts[4]) + 1);
  if (!wasWhite) parts[5] = String(Number(parts[5]) + 1);
  const result = parts.join(" ");
  try { new Chess(result); } catch { return null; }   // e.g. the side now to move could capture the king
  return result;
}
