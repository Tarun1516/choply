// Chart geometry — the arithmetic behind the charts, with no dependency.
//
// Bklit UI draws its area and line charts with d3-shape's `curveMonotoneX`,
// which is the right curve for a chart: it passes through every point and never
// overshoots between them (a plain Catmull-Rom invents dips that the data does
// not contain). d3 is a large dependency for three functions, so this is the
// monotone-cubic algorithm itself, plus the arc builder a ring gauge needs.

export interface Point {
  x: number;
  y: number;
}

const sign = (n: number): number => (n < 0 ? -1 : n > 0 ? 1 : 0);

/**
 * Fritsch–Carlson monotone tangent for an interior point, matching d3's
 * `curveMonotoneX`. Clamping every slope to three times the smaller neighbour
 * is what guarantees the segment cannot overshoot.
 */
function tangent(prev: Point, cur: Point, next: Point): number {
  const h0 = cur.x - prev.x;
  const h1 = next.x - cur.x;
  const s0 = h0 === 0 ? 0 : (cur.y - prev.y) / h0;
  const s1 = h1 === 0 ? 0 : (next.y - cur.y) / h1;
  const p = h0 + h1 === 0 ? 0 : (s0 * h1 + s1 * h0) / (h0 + h1);
  const m = Math.min(Math.abs(s0), Math.abs(s1), 0.5 * Math.abs(p));
  return (sign(s0) + sign(s1)) * m || 0;
}

/** One-sided tangent for an endpoint. */
function endpointTangent(from: Point, to: Point, inner: number): number {
  const h = to.x - from.x;
  if (h === 0) return inner;
  const s = (to.y - from.y) / h;
  return (3 * s - inner) / 2;
}

function tangents(points: Point[]): number[] {
  const n = points.length;
  const t = new Array<number>(n).fill(0);
  if (n < 3) return t;
  const at = (i: number): Point => points[i] ?? points[n - 1] ?? { x: 0, y: 0 };
  for (let i = 1; i < n - 1; i += 1) t[i] = tangent(at(i - 1), at(i), at(i + 1));
  t[0] = endpointTangent(at(0), at(1), t[1] ?? 0);
  t[n - 1] = endpointTangent(at(n - 1), at(n - 2), t[n - 2] ?? 0);
  return t;
}

/** An SVG path through every point, smooth and overshoot-free. */
export function smoothPath(points: Point[]): string {
  const n = points.length;
  if (n === 0) return '';
  const at = (i: number): Point => points[i] ?? points[n - 1] ?? { x: 0, y: 0 };
  if (n === 1) return `M${at(0).x},${at(0).y}`;
  const t = tangents(points);
  let d = `M${at(0).x},${at(0).y}`;
  for (let i = 0; i < n - 1; i += 1) {
    const a = at(i);
    const b = at(i + 1);
    const h = (b.x - a.x) / 3;
    d += `C${a.x + h},${a.y + (t[i] ?? 0) * h} ${b.x - h},${b.y - (t[i + 1] ?? 0) * h} ${b.x},${b.y}`;
  }
  return d;
}

/** The same curve closed down to `baseline`, for a gradient-filled area. */
export function smoothAreaPath(points: Point[], baseline: number): string {
  if (points.length === 0) return '';
  const first = points[0] ?? { x: 0, y: 0 };
  const last = points[points.length - 1] ?? first;
  return `${smoothPath(points)}L${last.x},${baseline}L${first.x},${baseline}Z`;
}

/** A straight polyline — for the sparkline, where the curve is noise. */
export function linePath(points: Point[]): string {
  if (points.length === 0) return '';
  return `M${points.map((p) => `${p.x},${p.y}`).join('L')}`;
}

function polar(cx: number, cy: number, r: number, angle: number): Point {
  return { x: cx + r * Math.sin(angle), y: cy - r * Math.cos(angle) };
}

/**
 * A ring segment path: from `start` to `end` (radians, clockwise from 12
 * o'clock), between the outer and inner radius. Used by the ring gauge and the
 * donut, where `inner === outer - stroke`.
 */
export function arcPath(cx: number, cy: number, outer: number, inner: number, start: number, end: number): string {
  const large = Math.abs(end - start) > Math.PI ? 1 : 0;
  const o0 = polar(cx, cy, outer, start);
  const o1 = polar(cx, cy, outer, end);
  const i1 = polar(cx, cy, inner, end);
  const i0 = polar(cx, cy, inner, start);
  if (inner <= 0) {
    // A pie slice: straight to the centre, no inner arc.
    return `M${cx},${cy}L${o0.x},${o0.y}A${outer},${outer} 0 ${large} 1 ${o1.x},${o1.y}Z`;
  }
  return `M${o0.x},${o0.y}A${outer},${outer} 0 ${large} 1 ${o1.x},${o1.y}L${i1.x},${i1.y}A${inner},${inner} 0 ${large} 0 ${i0.x},${i0.y}Z`;
}

/** Circumference of the circle a `strokeDasharray` sweep is applied to. */
export const circleLength = (r: number): number => 2 * Math.PI * r;

/** `1.5k`-style short labels, as Bklit formats its y axis. */
export function compactNumber(value: number): string {
  const abs = Math.abs(value);
  if (abs >= 1_000_000) return `${(value / 1_000_000).toFixed(abs >= 10_000_000 ? 0 : 1)}M`;
  if (abs >= 1_000) return `${(value / 1_000).toFixed(abs >= 10_000 ? 0 : 1)}k`;
  return `${Math.round(value)}`;
}
