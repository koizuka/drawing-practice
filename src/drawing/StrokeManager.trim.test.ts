import { StrokeManager } from './StrokeManager';

function draw(sm: StrokeManager, ...pts: [number, number][]) {
  sm.startStroke({ x: pts[0][0], y: pts[0][1] });
  for (const [x, y] of pts.slice(1)) sm.appendStroke({ x, y });
  sm.endStroke();
}
function trim(sm: StrokeManager, x: number, y: number) {
  const index = sm.findNearestStroke({ x, y }, 5)!;
  const t = sm.findTrimSection(index, { x, y });
  if (t) sm.cutStrokes([], new Map([[index, t.kept]]));
  return t;
}
const pts = (sm: StrokeManager) => sm.getStrokes().map((s) => s.points.map((p) => [p.x, p.y]));

describe('StrokeManager.findTrimSection', () => {
  it('cleans both overhangs of slanted corners, whatever the rounding', () => {
    for (let k = 0; k < 40; k++) {
      const sm = new StrokeManager();
      const slope = k * 0.73;
      draw(sm, [0, 0], [100, slope]); // overhangs to the right
      draw(sm, [71.3, -30], [83.7, 90]); // overhangs upwards
      expect(trim(sm, 98, slope * 0.98)).not.toBeNull();
      expect(trim(sm, 71.5, -28)).not.toBeNull();
      const [a, b] = sm.getStrokes();
      const end = a.points[1];
      expect(Math.hypot(end.x - b.points[0].x, end.y - b.points[0].y)).toBeLessThan(1);
      sm.undo();
      sm.undo();
      expect(pts(sm)[0]).toHaveLength(2);
      expect(sm.getStrokes()[0].points[1].x).toBe(100);
    }
  });

  it('bounds by visible strokes on other layers, not hidden layers or other frames', () => {
    const sm = new StrokeManager();
    const draft = sm.getActiveLayer().id;
    draw(sm, [80, -20], [80, 20]);
    const ink = sm.addLayer()!;
    draw(sm, [0, 0], [100, 0]);
    expect(sm.findTrimSection(1, { x: 95, y: 0 })?.from).toBe(80);

    sm.updateLayer(draft, { visible: false });
    expect(sm.findTrimSection(1, { x: 95, y: 0 })).toBeNull();
    sm.updateLayer(draft, { visible: true });

    sm.addFrame();
    sm.setActiveLayer(ink.id);
    draw(sm, [0, 0], [100, 0]);
    expect(sm.findTrimSection(2, { x: 95, y: 0 })).toBeNull();
  });
});

describe('StrokeManager.findNearestStroke', () => {
  it('measures to the drawn line, not only to sampled points', () => {
    const sm = new StrokeManager();
    draw(sm, [0, 0], [100, 0]);
    draw(sm, [50, 8], [50, 60]);
    expect(sm.findNearestStroke({ x: 50, y: 2 }, 20)).toBe(0);
  });
});
