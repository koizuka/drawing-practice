import type { Point } from './types';
import { emptyBoundingBox, extendBoundingBox, type BoundingBox } from './canvasUtils';
import { STROKE_WIDTH } from './constants';
import { finalizeRun, lerp, segmentCrossing } from './cutStroke';

/** The section of a stroke between two neighboring crossings, around a tap. */
export interface StrokeTrim {
  /** Section bounds as distances along the stroke (identify the section). */
  from: number;
  to: number;
  /** The section itself (to be erased). */
  section: Point[];
  /** What remains on either side of it. */
  kept: Point[][];
}

/**
 * Segments per bounding-box chunk of the tapped stroke. Lets most segments of
 * the other strokes skip most of a long stroke.
 */
const CHUNK_SEGMENTS = 32;

/** Closest point of segment a→b to p, as a 0–1 parameter and its distance. */
export function nearestOnSegment(p: Point, a: Point, b: Point): { t: number; dist: number } {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : Math.min(1, Math.max(0, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2));
  return { t, dist: Math.hypot(a.x + dx * t - p.x, a.y + dy * t - p.y) };
}

/**
 * Find the section of `points` around `at`, bounded by the nearest crossings
 * with `others` or with the stroke itself (or by the stroke's own ends).
 * Returns null when nothing bounds it, i.e. the section is the whole stroke.
 *
 * An end of another stroke that visibly touches this one (within the line
 * width) bounds it too. Without that, trimming both overhangs of a corner would
 * fail on the second: after the first trim that stroke ends ON this one, and
 * rounding to the storage grid decides whether they still cross.
 */
export function trimStrokeAt(
  points: readonly Point[],
  others: readonly (readonly Point[])[],
  at: Point,
): StrokeTrim | null {
  if (points.length < 2) return null;

  // cum[i] = distance along the stroke at points[i]. Segment i runs from
  // points[i - 1] to points[i].
  const cum = [0];
  const bb = emptyBoundingBox();
  extendBoundingBox(bb, points[0]);
  const chunks: { first: number; last: number; bb: BoundingBox }[] = [];
  for (let i = 1; i < points.length; i++) {
    cum.push(cum[i - 1] + Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y));
    extendBoundingBox(bb, points[i]);
    if ((i - 1) % CHUNK_SEGMENTS === 0) {
      chunks.push({ first: i, last: i, bb: emptyBoundingBox() });
      extendBoundingBox(chunks[chunks.length - 1].bb, points[i - 1]);
    }
    const chunk = chunks[chunks.length - 1];
    chunk.last = i;
    extendBoundingBox(chunk.bb, points[i]);
  }
  const total = cum[cum.length - 1];
  /** Position on the stroke closest to `p`, or null when farther than `within`. */
  const nearest = (p: Point, within: number): number | null => {
    let dist = within;
    let pos: number | null = null;
    for (const c of chunks) {
      if (
        p.x < c.bb.minX - dist ||
        p.x > c.bb.maxX + dist ||
        p.y < c.bb.minY - dist ||
        p.y > c.bb.maxY + dist
      ) {
        continue;
      }
      for (let i = c.first; i <= c.last; i++) {
        const n = nearestOnSegment(p, points[i - 1], points[i]);
        if (n.dist < dist || (pos === null && n.dist === dist)) {
          dist = n.dist;
          pos = cum[i - 1] + n.t * (cum[i] - cum[i - 1]);
        }
      }
    }
    return pos;
  };

  // Keyed by line-width bucket: accepted bounds are at least that far apart, so
  // a bucket holds one at most and a conflict is in the same or an adjacent one.
  const bounds = new Map<number, number>();
  // Bounds closer than the line width to each other or to an end would only
  // delimit an invisible sliver.
  const addBound = (pos: number) => {
    if (pos < STROKE_WIDTH || pos > total - STROKE_WIDTH) return;
    const bucket = Math.floor(pos / STROKE_WIDTH);
    for (let k = bucket - 1; k <= bucket + 1; k++) {
      const b = bounds.get(k);
      if (b !== undefined && Math.abs(b - pos) < STROKE_WIDTH) return;
    }
    bounds.set(bucket, pos);
  };
  const addCrossings = (p: Point, q: Point, lastSegment: number) => {
    const minX = Math.min(p.x, q.x);
    const maxX = Math.max(p.x, q.x);
    const minY = Math.min(p.y, q.y);
    const maxY = Math.max(p.y, q.y);
    if (maxX < bb.minX || minX > bb.maxX || maxY < bb.minY || minY > bb.maxY) return;
    for (const c of chunks) {
      if (c.first > lastSegment) break;
      if (maxX < c.bb.minX || minX > c.bb.maxX || maxY < c.bb.minY || minY > c.bb.maxY) continue;
      for (let i = c.first; i <= Math.min(c.last, lastSegment); i++) {
        const a = points[i - 1];
        const b = points[i];
        if (
          (a.x < minX && b.x < minX) ||
          (a.x > maxX && b.x > maxX) ||
          (a.y < minY && b.y < minY) ||
          (a.y > maxY && b.y > maxY)
        ) {
          continue;
        }
        const t = segmentCrossing(a, b, p, q);
        if (t === null) continue;
        addBound(cum[i - 1] + t * (cum[i] - cum[i - 1]));
        // A self-crossing is a bound at both places the stroke passes it.
        if (lastSegment < points.length - 1) {
          const j = lastSegment + 2;
          const u = nearestOnSegment(lerp(a, b, t), p, q).t;
          addBound(cum[j - 1] + u * (cum[j] - cum[j - 1]));
        }
      }
    }
  };

  for (const other of others) {
    for (let i = 1; i < other.length; i++) addCrossings(other[i - 1], other[i], points.length - 1);
  }
  // Self-crossings: each segment against those before its direct neighbor.
  for (let j = 3; j < points.length; j++) addCrossings(points[j - 1], points[j], j - 2);
  // Touching ends last, so an actual crossing next to one wins.
  for (const other of others) {
    if (other.length < 2) continue;
    for (const end of [other[0], other[other.length - 1]]) {
      const pos = nearest(end, STROKE_WIDTH);
      if (pos !== null) addBound(pos);
    }
  }
  if (bounds.size === 0) return null;

  const tapped = nearest(at, Infinity) ?? 0;
  let from = 0;
  let to = total;
  for (const b of bounds.values()) {
    if (b <= tapped) from = Math.max(from, b);
    else to = Math.min(to, b);
  }

  const slice = (start: number, end: number): Point[] => {
    const out: Point[] = [];
    for (let i = 1; i < points.length; i++) {
      const s0 = cum[i - 1];
      const s1 = cum[i];
      if (s1 === s0 || s1 <= start || s0 >= end) continue;
      const at = (s: number) => lerp(points[i - 1], points[i], (s - s0) / (s1 - s0));
      if (out.length === 0) out.push(at(Math.max(start, s0)));
      out.push(at(Math.min(end, s1)));
    }
    return out;
  };
  const section = finalizeRun(slice(from, to), 0);
  if (!section) return null;
  const kept: Point[][] = [];
  for (const [s, e] of [
    [0, from],
    [to, total],
  ]) {
    const run = e > s ? finalizeRun(slice(s, e), 0) : null;
    if (run) kept.push(run);
  }
  return { from, to, section, kept };
}
