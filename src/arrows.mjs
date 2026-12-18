import { GRADE_COLORS, verdictForLoss } from "./grading.mjs";

// Engine-line arrows. Every arrow has the same shape and the same (low) opacity
// so pieces stay clearly visible; only the shaft width and the Vizier grade
// colour tell the lines apart, both derived from how far a line is behind the best.
const UCI = /^[a-h][1-8][a-h][1-8]/;
export const ARROW_OPACITY = 0.4;

function moverScore(result, turn) {
  const cp = result.mate !== null && result.mate !== undefined
    ? (result.mate > 0 ? 2000 : -2000)
    : result.evalCp ?? 0;
  return turn === "w" ? cp : -cp;
}

/** @returns {{from:string,to:string,rank:number,gap:number,verdict:string,weight:number,width:number,opacity:number,color:string}[]} */
export function arrowSpecs(lines, turn) {
  const items = [...lines.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([rank, result]) => ({ rank, move: result.uci?.[0] || "", score: moverScore(result, turn) }))
    .filter(item => UCI.test(item.move));
  if (!items.length) return [];
  const best = Math.max(...items.map(item => item.score));
  return items.map((item, index) => {
    const gap = Math.max(0, Math.round(best - item.score));
    const verdict = verdictForLoss(gap, index === 0);
    const weight = Math.max(0.12, Math.min(1, Math.exp(-gap / 120)));
    return {
      from: item.move.slice(0, 2),
      to: item.move.slice(2, 4),
      rank: item.rank,
      gap,
      verdict,
      weight,
      width: 0.10 + 0.17 * weight,   // shaft width, in squares
      opacity: ARROW_OPACITY,
      color: GRADE_COLORS[verdict],
    };
  });
}

/**
 * Polygon points for an arrow from (x1,y1) to (x2,y2). The head is always the
 * same size; only the shaft width varies. `unit` is one square.
 */
export function arrowPolygon(x1, y1, x2, y2, shaft, unit) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const length = Math.hypot(dx, dy);
  if (!length) return "";
  const ux = dx / length;
  const uy = dy / length;
  const px = -uy;
  const py = ux;
  const head = Math.min(unit * 0.42, length * 0.6);
  const headHalf = unit * 0.2;
  const start = unit * 0.16;
  const bx = x2 - ux * head;
  const by = y2 - uy * head;
  const sx = x1 + ux * start;
  const sy = y1 + uy * start;
  const h = Math.min(shaft, headHalf * 1.6) / 2;
  const pts = [
    [sx + px * h, sy + py * h],
    [bx + px * h, by + py * h],
    [bx + px * headHalf, by + py * headHalf],
    [x2 - ux * unit * 0.04, y2 - uy * unit * 0.04],
    [bx - px * headHalf, by - py * headHalf],
    [bx - px * h, by - py * h],
    [sx - px * h, sy - py * h],
  ];
  return pts.map(([x, y]) => `${x.toFixed(2)},${y.toFixed(2)}`).join(" ");
}
