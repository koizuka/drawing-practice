import type { Point } from './types';
import { pointInPolygon, type BoundingBox } from './canvasUtils';
import { STROKE_WIDTH } from './constants';
import { quantizeStroke } from './quantize';

/** A stroke's points split at a lasso boundary, in drawing order. */
export interface StrokeCut {
  /** Runs inside the polygon (to be erased). Never empty. */
  inside: Point[][];
  /** Runs outside the polygon (to be kept). Empty ⇒ the stroke goes entirely. */
  outside: Point[][];
}

/** Shortest piece of a segment (as a fraction of it) worth classifying. */
const MIN_PIECE = 1e-9;

export function lerp(a: Point, b: Point, t: number): Point {
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
}

/**
 * Parameter (0–1) along a→b where it crosses segment p→q, or null. Both side
 * tests are half-open (`> 0`), so a crossing exactly at a vertex shared by two
 * segments of a path is counted by one of them, not by both or neither.
 */
export function segmentCrossing(a: Point, b: Point, p: Point, q: Point): number | null {
  // Which side of a→b's line each of p, q is on...
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const sp = dx * (p.y - a.y) - dy * (p.x - a.x);
  const sq = dx * (q.y - a.y) - dy * (q.x - a.x);
  if (sp > 0 === sq > 0) return null;
  // ...and which side of p→q's line each of a, b is on.
  const ex = q.x - p.x;
  const ey = q.y - p.y;
  const sa = ex * (a.y - p.y) - ey * (a.x - p.x);
  const sb = ex * (b.y - p.y) - ey * (b.x - p.x);
  if (sa > 0 === sb > 0) return null;
  return sa / (sa - sb);
}

/** Parameters (0–1, ascending) where segment a→b crosses the polygon outline. */
function crossings(a: Point, b: Point, polygon: readonly Point[]): number[] {
  const minX = Math.min(a.x, b.x);
  const maxX = Math.max(a.x, b.x);
  const minY = Math.min(a.y, b.y);
  const maxY = Math.max(a.y, b.y);
  const out: number[] = [];
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const p = polygon[j];
    const q = polygon[i];
    if (
      (p.x < minX && q.x < minX) ||
      (p.x > maxX && q.x > maxX) ||
      (p.y < minY && q.y < minY) ||
      (p.y > maxY && q.y > maxY)
    ) {
      continue;
    }
    const t = segmentCrossing(a, b, p, q);
    if (t !== null) out.push(t);
  }
  return out.sort((m, n) => m - n);
}

/** Snap a run to the storage grid; null when nothing drawable is left of it. */
export function finalizeRun(points: Point[], minLength: number): Point[] | null {
  const q = quantizeStroke({ points, timestamp: 0 }).points;
  if (q.length < 2) return null;
  let length = 0;
  for (let i = 1; i < q.length; i++) {
    length += Math.hypot(q[i].x - q[i - 1].x, q[i].y - q[i - 1].y);
  }
  return length >= minLength ? q : null;
}

/**
 * Split a polyline where it crosses the (implicitly closed) lasso polygon.
 * Returns null when no part of it lies inside. `bbox` is the polygon's bounding
 * box, for cheap rejection.
 *
 * Kept runs shorter than the line width would only show as a dot of debris
 * next to the cut, so they are dropped.
 */
export function cutStrokePoints(
  points: readonly Point[],
  polygon: readonly Point[],
  bbox: BoundingBox,
): StrokeCut | null {
  if (points.length < 2 || polygon.length < 3) return null;

  const inside: Point[][] = [];
  const outside: Point[][] = [];
  let run: Point[] = [points[0]];
  // Side of the current run; unknown until its first piece is classified.
  let runIn: boolean | null = null;
  const closeRun = () => {
    const done = finalizeRun(run, runIn ? 0 : STROKE_WIDTH);
    if (done) (runIn ? inside : outside).push(done);
  };

  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    const mayTouch = !(
      (a.x < bbox.minX && b.x < bbox.minX) ||
      (a.x > bbox.maxX && b.x > bbox.maxX) ||
      (a.y < bbox.minY && b.y < bbox.minY) ||
      (a.y > bbox.maxY && b.y > bbox.maxY)
    );
    const stops = mayTouch ? [...crossings(a, b, polygon), 1] : [1];
    let from = 0;
    for (const to of stops) {
      // Classify every piece by its own midpoint. The stroke's points can lie
      // exactly on the outline, where pointInPolygon is arbitrary, so neither
      // they nor the previous piece's side may decide for this one. For the
      // same reason zero-length pieces are skipped.
      if (to - from < MIN_PIECE) continue;
      const pieceIn = mayTouch && pointInPolygon(lerp(a, b, (from + to) / 2), polygon);
      if (runIn !== null && pieceIn !== runIn) {
        const cut = lerp(a, b, from);
        run.push(cut);
        closeRun();
        run = [cut];
      }
      runIn = pieceIn;
      from = to;
    }
    run.push(b);
  }
  closeRun();

  return inside.length > 0 ? { inside, outside } : null;
}
