import { cutStrokePoints } from './cutStroke';
import { emptyBoundingBox, extendBoundingBox } from './canvasUtils';
import type { Point } from './types';

const P = (...pts: [number, number][]): Point[] => pts.map(([x, y]) => ({ x, y }));
const cut = (points: Point[], polygon: Point[]) => {
  const bb = emptyBoundingBox();
  for (const p of polygon) extendBoundingBox(bb, p);
  return cutStrokePoints(points, polygon, bb);
};
const SQUARE = P([0, 0], [10, 0], [10, 10], [0, 10]);

describe('cutStrokePoints', () => {
  it('trims an end at the crossing', () => {
    expect(cut(P([5, 5], [20, 5], [30, 5]), SQUARE)).toEqual({
      inside: [P([5, 5], [10, 5])],
      outside: [P([10, 5], [20, 5], [30, 5])],
    });
  });

  it('splits in two when a single segment passes right through', () => {
    expect(cut(P([-10, 5], [20, 5]), SQUARE)).toEqual({
      inside: [P([0, 5], [10, 5])],
      outside: [P([-10, 5], [0, 5]), P([10, 5], [20, 5])],
    });
  });

  it('handles repeated crossings', () => {
    const r = cut(P([-5, 2], [15, 2], [15, 8], [-5, 8]), SQUARE);
    expect(r).toEqual({
      inside: [P([0, 2], [10, 2]), P([10, 8], [0, 8])],
      outside: [P([-5, 2], [0, 2]), P([10, 2], [15, 2], [15, 8], [10, 8]), P([0, 8], [-5, 8])],
    });
  });

  it('cuts where only a segment, not a point, leaves a concave lasso', () => {
    const u = P([0, 0], [30, 0], [30, 20], [20, 20], [20, 10], [10, 10], [10, 20], [0, 20]);
    expect(cut(P([5, 15], [25, 15]), u)).toEqual({
      inside: [P([5, 15], [10, 15]), P([20, 15], [25, 15])],
      outside: [P([10, 15], [20, 15])],
    });
  });

  it('crosses exactly at a polygon vertex', () => {
    const diamond = P([0, -10], [10, 0], [0, 10], [-10, 0]);
    expect(cut(P([0, 0], [20, 0]), diamond)).toEqual({
      inside: [P([0, 0], [10, 0])],
      outside: [P([10, 0], [20, 0])],
    });
  });

  it('cuts when a stroke point lies exactly on the outline', () => {
    expect(cut(P([5, 5], [10, 5], [20, 5]), SQUARE)).toEqual({
      inside: [P([5, 5], [10, 5])],
      outside: [P([10, 5], [20, 5])],
    });
  });

  it.each([
    ['as is', SQUARE],
    ['reversed', [...SQUARE].reverse()],
  ])('a stroke starting on the outline and leaving is untouched (%s)', (_, polygon) => {
    const starts: [number, number][] = [
      [0, 0],
      [10, 0],
      [10, 10],
      [0, 10],
      [5, 0],
      [10, 5],
      [5, 10],
      [0, 5],
    ];
    for (const [x, y] of starts) {
      const away: [number, number] = [x + (x - 5) * 3, y + (y - 5) * 3];
      expect(cut(P([x, y], away), polygon)).toBeNull();
      expect(cut(P(away, [x, y]), polygon)).toBeNull();
      // From the center out through a stroke point lying on the outline.
      expect(cut(P([5, 5], [x, y], away), polygon)).toEqual({
        inside: [P([5, 5], [x, y])],
        outside: [P([x, y], away)],
      });
    }
  });

  it('returns no outside runs for an enclosed stroke, null for an untouched one', () => {
    expect(cut(P([2, 2], [8, 8]), SQUARE)?.outside).toEqual([]);
    expect(cut(P([20, 20], [30, 30]), SQUARE)).toBeNull();
    expect(cut(P([-5, 12], [15, 12]), SQUARE)).toBeNull();
  });

  it('drops kept debris shorter than the line width', () => {
    expect(cut(P([5, 5], [10.5, 5]), SQUARE)?.outside).toEqual([]);
  });
});
