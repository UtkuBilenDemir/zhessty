// Geometry and styling for the user's own marks (solid, with a white halo) and the
// engine arrows (hollow dashed outlines by default), so the two never look alike.

export const MARK_FILL = { G: "#2f9e44", R: "#d6342c", Y: "#e0a800", B: "#1f6fd1" };

const isKnightJump = (from, to) => {
  const dx = Math.abs(to.file - from.file);
  const dy = Math.abs(to.rank - from.rank);
  return (dx === 1 && dy === 2) || (dx === 2 && dy === 1);
};

export const squareIndex = square => ({ file: square.charCodeAt(0) - 97, rank: Number(square[1]) - 1 });

/**
 * Shape of a user arrow in board pixels. `center(square)` gives {x, y}; `unit` is one square.
 * Knight jumps bend into an L (long leg first), like a knight moves, instead of cutting across.
 * Returns { points: [[x,y]...] for the shaft polyline, head: "x,y x,y x,y", width }.
 */
export function userArrowShape(from, to, center, unit) {
  const a = center(from);
  const b = center(to);
  const via = [];
  if (isKnightJump(squareIndex(from), squareIndex(to))) {
    const f = squareIndex(from);
    const t = squareIndex(to);
    // long leg first: if the rank changes by 2, go vertically first
    via.push(Math.abs(t.rank - f.rank) === 2 ? { x: a.x, y: b.y } : { x: b.x, y: a.y });
  }
  const path = [a, ...via, b];
  const last = path[path.length - 2];
  const dx = b.x - last.x;
  const dy = b.y - last.y;
  const length = Math.hypot(dx, dy) || 1;
  const ux = dx / length;
  const uy = dy / length;
  const head = unit * 0.36;
  const halfHead = unit * 0.2;
  const tip = { x: b.x - ux * unit * 0.06, y: b.y - uy * unit * 0.06 };
  const base = { x: b.x - ux * head, y: b.y - uy * head };
  // start a little off the piece's centre so it stays visible
  const first = path[1];
  const sdx = first.x - a.x;
  const sdy = first.y - a.y;
  const slen = Math.hypot(sdx, sdy) || 1;
  const start = { x: a.x + (sdx / slen) * unit * 0.18, y: a.y + (sdy / slen) * unit * 0.18 };
  const points = [start, ...via, base].map(p => [round(p.x), round(p.y)]);
  const headPoints = [
    tip,
    { x: base.x - uy * halfHead, y: base.y + ux * halfHead },
    { x: base.x + uy * halfHead, y: base.y - ux * halfHead },
  ].map(p => `${round(p.x)},${round(p.y)}`).join(" ");
  return { points, head: headPoints, width: unit * 0.15 };
}

const round = n => Math.round(n * 100) / 100;

/** SVG attributes for an engine arrow polygon in the chosen style ("outline" or "filled"). */
export function engineArrowStyle(color, opacity, style = "outline") {
  return style === "filled"
    ? { fill: color, "fill-opacity": opacity.toFixed(2) }
    : {
      fill: color,
      "fill-opacity": "0.16",
      stroke: color,
      "stroke-width": "1.9",
      "stroke-dasharray": "4 2.5",
      "stroke-linejoin": "round",
      "stroke-opacity": "0.9",
    };
}

/** Colour from the mouse modifiers, falling back to the palette colour. Ctrl/Cmd = red, Alt = blue, both = yellow. */
export function colorFromModifiers(event, fallback) {
  const red = event.ctrlKey || event.metaKey;
  if (red && event.altKey) return "Y";
  if (red) return "R";
  if (event.altKey) return "B";
  return fallback;
}
