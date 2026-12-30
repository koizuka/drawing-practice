import { trimStrokeAt } from './trimStroke';
import type { Point } from './types';

const P = (...pts: [number, number][]): Point[] => pts.map(([x, y]) => ({ x, y }));
const LINE = P([0, 0], [50, 0], [100, 0]);
const V = (x: number) => P([x, -20], [x, 20]);

describe('trimStrokeAt', () => {
  it('selects an overhang up to the crossing', () => {
    expect(trimStrokeAt(LINE, [V(80)], { x: 95, y: 3 })).toEqual({
      from: 80,
      to: 100,
      section: P([80, 0], [100, 0]),
      kept: [P([0, 0], [50, 0], [80, 0])],
    });
  });

  it('selects between two crossings, leaving both sides', () => {
    const r = trimStrokeAt(LINE, [V(20), V(80), V(90)], { x: 40, y: 0 })!;
    expect(r.section).toEqual(P([20, 0], [50, 0], [80, 0]));
    expect(r.kept).toEqual([P([0, 0], [20, 0]), P([80, 0], [100, 0])]);
  });

  it('returns null when nothing crosses, including a near miss', () => {
    expect(trimStrokeAt(LINE, [], { x: 50, y: 0 })).toBeNull();
    expect(trimStrokeAt(LINE, [P([80, 3], [80, 20])], { x: 95, y: 0 })).toBeNull();
  });

  it('treats an end resting on the stroke as a bound, on either side of it', () => {
    for (const y of [-0.05, 0, 0.05]) {
      expect(trimStrokeAt(LINE, [P([80, y], [80, 20])], { x: 95, y: 0 })?.section).toEqual(
        P([80, 0], [100, 0]),
      );
    }
  });

  it('ignores crossings within the line width of an end', () => {
    expect(trimStrokeAt(LINE, [V(0.5), V(99.6)], { x: 50, y: 0 })).toBeNull();
  });

  it('cuts at self-crossings: the tail of a loop, and the loop itself', () => {
    // Right along y=0, loops back up and down through (50, 0).
    const loop = P([0, 0], [100, 0], [100, 40], [50, 40], [50, -30]);
    const tail = trimStrokeAt(loop, [], { x: 50, y: -25 })!;
    expect(tail.section).toEqual(P([50, 0], [50, -30]));
    expect(tail.kept).toEqual([P([0, 0], [100, 0], [100, 40], [50, 40], [50, 0])]);
    const body = trimStrokeAt(loop, [], { x: 100, y: 20 })!;
    expect(body.section).toEqual(P([50, 0], [100, 0], [100, 40], [50, 40], [50, 0]));
    expect(body.kept).toEqual([P([0, 0], [50, 0]), P([50, 0], [50, -30])]);
  });

  it('finds the same section on a densely sampled long stroke', () => {
    const dense = P(...Array.from({ length: 1001 }, (_, i): [number, number] => [i / 2, 0]));
    const r = trimStrokeAt(dense, [V(120.25), V(401), P([300, 0.05], [300, 20])], {
      x: 200,
      y: 1,
    })!;
    expect(r.from).toBeCloseTo(120.25);
    expect(r.to).toBeCloseTo(300);
  });

  it('counts a crossing at a sampled point of both strokes once', () => {
    const r = trimStrokeAt(LINE, [P([50, -20], [50, 0], [50, 20])], { x: 70, y: 0 })!;
    expect(r.section).toEqual(P([50, 0], [100, 0]));
    expect(r.kept).toEqual([P([0, 0], [50, 0])]);
  });
});
