import { StrokeManager } from './StrokeManager';
import type { Point } from './types';

const H = (x0: number, x1: number): Point[] => [
  { x: x0, y: 0 },
  { x: x1, y: 0 },
];
function draw(sm: StrokeManager, x0: number, x1: number) {
  sm.startStroke({ x: x0, y: 0 });
  sm.appendStroke({ x: x1, y: 0 });
  return sm.endStroke()!;
}
const spans = (sm: StrokeManager) => sm.getStrokes().map((s) => [s.points[0].x, s.points[1].x]);

describe('StrokeManager.cutStrokes', () => {
  let sm: StrokeManager;
  beforeEach(() => {
    sm = new StrokeManager();
  });

  it('replaces in place, deletes enclosed strokes, and round-trips undo/redo', () => {
    const a = draw(sm, 0, 100);
    draw(sm, 1, 2);
    draw(sm, 200, 300);
    expect(sm.cutStrokes([1], new Map([[0, [H(0, 40), H(60, 100)]]]))).toBe(true);
    const cut = [
      [0, 40],
      [60, 100],
      [200, 300],
    ];
    expect(spans(sm)).toEqual(cut);
    const ids = sm.getStrokes().map((s) => s.timestamp);
    expect(new Set([...ids, a.timestamp]).size).toBe(4);

    sm.undo();
    expect(spans(sm)).toEqual([
      [0, 100],
      [1, 2],
      [200, 300],
    ]);
    expect(sm.getStrokes()[0]).toBe(a);
    sm.redo();
    expect(spans(sm)).toEqual(cut);
    expect(sm.getStrokes().map((s) => s.timestamp)).toEqual(ids);

    for (let i = 0; i < 4; i++) sm.undo();
    expect(sm.getStrokes()).toHaveLength(0);
    expect(sm.canUndo()).toBe(false);
    for (let i = 0; i < 4; i++) sm.redo();
    expect(spans(sm)).toEqual(cut);
  });

  it('pieces inherit layer and frame', () => {
    sm.addLayer();
    sm.addFrame();
    const a = draw(sm, 0, 100);
    expect(a.layerId).toBeDefined();
    expect(a.frameId).toBeDefined();
    sm.cutStrokes([], new Map([[0, [H(0, 40), H(60, 100)]]]));
    expect(sm.getStrokes()).toHaveLength(2);
    for (const s of sm.getStrokes()) {
      expect(s).toMatchObject({ layerId: a.layerId, frameId: a.frameId });
    }
  });

  it.each(['cut', 'lasso', 'delete'] as const)(
    'turning layer sharing off also moves strokes held only by history (%s)',
    (how) => {
      const layer = sm.addLayer({ shared: true })!;
      sm.addFrame();
      draw(sm, 0, 100);
      if (how === 'cut') sm.cutStrokes([], new Map([[0, [H(0, 40)]]]));
      else if (how === 'lasso') sm.lassoDelete([0]);
      else sm.deleteStroke(0);
      sm.updateLayer(layer.id, { shared: false });
      sm.undo();
      expect(sm.isStrokeEditable(sm.getStrokes()[0])).toBe(true);
      sm.redo();
      expect(sm.getStrokes().every((s) => sm.isStrokeEditable(s))).toBe(true);
    },
  );

  it('ignores out-of-range indices and reports no change', () => {
    draw(sm, 0, 100);
    expect(sm.cutStrokes([5], new Map())).toBe(false);
    expect(sm.getStrokes()).toHaveLength(1);
  });

  it('marks the drawing dirty for the gallery', () => {
    draw(sm, 0, 100);
    sm.markSavedToGallery();
    sm.cutStrokes([], new Map([[0, [H(0, 50)]]]));
    expect(sm.isDirtySinceGallerySave()).toBe(true);
  });

  it('cut → clear → undo restores the pieces, then the original', () => {
    draw(sm, 0, 100);
    sm.cutStrokes([], new Map([[0, [H(0, 50)]]]));
    sm.tentativeClear();
    sm.undo();
    expect(spans(sm)).toEqual([[0, 50]]);
    sm.undo();
    expect(spans(sm)).toEqual([[0, 100]]);
  });

  it('cut (twice) → delete a piece → clear → draw leaves only the new stroke in history', () => {
    draw(sm, 0, 100);
    sm.cutStrokes([], new Map([[0, [H(0, 40), H(60, 100)]]]));
    sm.cutStrokes([], new Map([[1, [H(60, 70), H(80, 100)]]]));
    sm.deleteStroke(0);
    sm.tentativeClear();
    draw(sm, 500, 600);
    sm.undo();
    expect(sm.getStrokes()).toHaveLength(0);
    expect(sm.canUndo()).toBe(false);
    sm.redo();
    expect(spans(sm)).toEqual([[500, 600]]);
  });

  it('discarding a stroke that was cut discards its pieces and history', () => {
    const a = draw(sm, 0, 100);
    draw(sm, 200, 300);
    sm.cutStrokes([], new Map([[0, [H(0, 40), H(60, 100)]]]));
    expect(sm.discardStrokes(new Set([a.timestamp]))).toBe(2);
    expect(spans(sm)).toEqual([[200, 300]]);
    sm.undo();
    expect(sm.getStrokes()).toHaveLength(0);
    expect(sm.canUndo()).toBe(false);
  });

  it('pieces survive a save/load round trip as ordinary strokes', () => {
    draw(sm, 0, 100);
    sm.cutStrokes([], new Map([[0, [H(0, 40), H(60, 100)]]]));
    const other = new StrokeManager();
    other.loadState(structuredClone([...sm.getStrokes()]), []);
    expect(spans(other)).toEqual(spans(sm));
    other.undo();
    expect(spans(other)).toEqual([[0, 40]]);
  });
});
