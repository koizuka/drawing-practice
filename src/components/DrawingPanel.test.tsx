import { render, fireEvent, act, waitFor, within } from '@testing-library/react';
import { useEffect, useState, type ReactNode } from 'react';
import { vi } from 'vitest';
import { DrawingPanel } from './DrawingPanel';
import { GuideProvider } from '../guides/GuideContext';
import { useGuides } from '../guides/useGuides';
import type { StrokeTrim } from '../drawing/trimStroke';
import type { GuideContextValue } from '../guides/guideContextValue';
import { useTimer, type TimerHandle } from '../hooks/useTimer';
import { StrokeManager } from '../drawing/StrokeManager';
import { VideoSyncBridge } from '../utils/videoSyncBridge';
import type { ReferenceSnapshot } from '../drawing/types';
import { t } from '../i18n';

vi.mock('../storage', () => ({
  saveDrawing: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('../storage/generateThumbnail', () => ({
  generateThumbnail: vi.fn().mockReturnValue('data:image/png;base64,zz'),
}));
const stubDrawingRecord = {
  id: 1,
  strokes: [
    {
      points: [
        { x: 0, y: 0 },
        { x: 5, y: 5 },
      ],
      timestamp: 1,
    },
  ],
  thumbnail: '',
  referenceInfo: '',
  createdAt: new Date('2026-04-15T10:00:00Z'),
  elapsedMs: 1000,
};
vi.mock('./Gallery', () => ({
  Gallery: ({
    onClose,
    onLoadDrawing,
  }: {
    onClose: () => void;
    onLoadDrawing?: (d: unknown) => void;
  }) => (
    <div data-testid="gallery-stub">
      <button onClick={onClose}>close gallery</button>
      {onLoadDrawing && (
        <button onClick={() => onLoadDrawing(stubDrawingRecord)}>load drawing stub</button>
      )}
    </div>
  ),
}));

type StubCanvasProps = {
  mode: string;
  eraseCut?: boolean;
  highlightedStrokeIndex: number | null;
  onHighlightStroke: (index: number | null, trim?: StrokeTrim | null) => void;
  onDeleteHighlightedStroke?: () => void;
  strokeManager: StrokeManager;
  underlayImageUrl?: string | null;
  underlayEnabled?: boolean;
  masksHidden?: boolean;
  onStrokeCountChange: (info?: { flush?: boolean }) => void;
  onStrokeStart?: () => void;
  redrawVersion: number;
  strokeEditVersion?: number;
};
const canvasPropsRef: { current: StubCanvasProps | null } = { current: null };
vi.mock('./DrawingCanvas', () => ({
  DrawingCanvas: (props: StubCanvasProps) => {
    canvasPropsRef.current = props;
    return <div data-testid="drawing-canvas-stub" />;
  },
}));

function snap(overrides: Partial<ReferenceSnapshot> = {}): ReferenceSnapshot {
  return {
    source: 'none',
    referenceMode: 'browse',
    fixedImageUrl: null,
    localImageUrl: null,
    referenceInfo: null,
    ...overrides,
  };
}

type Harness = {
  timer: TimerHandle;
  sm: StrokeManager | null;
  bumpRestore: () => void;
  bumpHistory: () => void;
  setReferenceCollapsed: (v: boolean) => void;
};

function setup(
  opts: {
    captureRef?: () => ReferenceSnapshot;
    onToggleReferenceCollapsed?: () => void;
    collapseLocked?: boolean;
    initialReferenceCollapsed?: boolean;
    templateStrokes?: readonly import('../trace/types').TraceStroke[] | null;
    onTraceResetScores?: () => void;
    onStrokesChanged?: (opts?: { flush?: boolean }) => void;
    onLoadDrawing?: (d: unknown) => void;
    traceTotalCovered?: number;
    traceTotalStrokes?: number;
    traceOverallBestPct?: number | null;
    underlayImageUrl?: string | null;
    underlayEnabled?: boolean;
    onToggleUnderlay?: () => void;
    referenceInfo?: import('../types').ReferenceInfo | null;
    videoBridge?: import('../utils/videoSyncBridge').VideoSyncBridge;
  } = {},
) {
  const sm = new StrokeManager();
  const harness: Harness = {
    timer: null as unknown as TimerHandle,
    sm,
    bumpRestore: () => {},
    bumpHistory: () => {},
    setReferenceCollapsed: () => {},
  };

  function Inner({
    children,
  }: {
    children: (h: {
      timer: TimerHandle;
      restoreVersion: number;
      historySyncVersion: number;
      referenceCollapsed: boolean;
    }) => ReactNode;
  }) {
    const timer = useTimer();
    const [restoreVersion, setRestoreVersion] = useState(0);
    const [historySyncVersion, setHistorySyncVersion] = useState(0);
    const [referenceCollapsed, setReferenceCollapsed] = useState(
      opts.initialReferenceCollapsed ?? false,
    );

    // Mirror handles into the external harness object via effects so the
    // react-hooks/immutability lint rule is satisfied (mutating outside state
    // during render is disallowed). Effects run after commit, and act() waits
    // for them before returning, so the test always sees the latest values.
    useEffect(() => {
      harness.timer = timer;
    });
    useEffect(() => {
      harness.bumpRestore = () => setRestoreVersion((v) => v + 1);
      harness.bumpHistory = () => setHistorySyncVersion((v) => v + 1);
      harness.setReferenceCollapsed = (v: boolean) => setReferenceCollapsed(v);
    }, []);

    return <>{children({ timer, restoreVersion, historySyncVersion, referenceCollapsed })}</>;
  }

  const utils = render(
    <GuideProvider>
      <GuideProbe />
      <Inner>
        {({ timer, restoreVersion, historySyncVersion, referenceCollapsed }) => (
          <DrawingPanel
            timer={timer}
            strokeManager={sm}
            restoreVersion={restoreVersion}
            historySyncVersion={historySyncVersion}
            captureReferenceSnapshot={opts.captureRef}
            onStrokesChanged={opts.onStrokesChanged}
            onLoadDrawing={
              opts.onLoadDrawing as ((d: import('../storage').DrawingRecord) => void) | undefined
            }
            onToggleReferenceCollapsed={opts.onToggleReferenceCollapsed}
            collapseLocked={opts.collapseLocked}
            referenceCollapsed={referenceCollapsed}
            templateStrokes={opts.templateStrokes ?? null}
            onTraceResetScores={opts.onTraceResetScores}
            traceTotalCovered={opts.traceTotalCovered}
            traceTotalStrokes={opts.traceTotalStrokes}
            traceOverallBestPct={opts.traceOverallBestPct ?? null}
            underlayImageUrl={opts.underlayImageUrl ?? null}
            underlayEnabled={opts.underlayEnabled}
            onToggleUnderlay={opts.onToggleUnderlay}
            referenceInfo={opts.referenceInfo}
            videoBridge={opts.videoBridge}
          />
        )}
      </Inner>
    </GuideProvider>,
  );

  return { ...utils, harness };
}

// Latest guide context, for tests that need to add masks / read peek state.
const guidesRef: { current: GuideContextValue | null } = { current: null };
function GuideProbe() {
  const g = useGuides();
  useEffect(() => {
    guidesRef.current = g;
  });
  return null;
}

function findIconButton(container: HTMLElement, iconClass: string): HTMLButtonElement {
  const icon = container.querySelector(`svg.${iconClass}`);
  if (!icon) throw new Error(`icon ${iconClass} not found`);
  const button = icon.closest('button');
  if (!button) throw new Error(`no button wraps ${iconClass}`);
  return button as HTMLButtonElement;
}

function addStroke(sm: StrokeManager, x: number, y: number) {
  sm.startStroke({ x, y });
  sm.appendStroke({ x: x + 10, y: y + 10 });
  sm.endStroke();
}

describe('DrawingPanel autosave flush on discrete edits', () => {
  beforeEach(() => {
    canvasPropsRef.current = null;
  });

  // Notify the panel via the canvas stub so handleStrokeCountChange re-renders
  // it (enabling the undo/redo/trash buttons), mirroring a real stroke commit.
  function drawAndNotify(harness: Harness) {
    addStroke(harness.sm!, 0, 0);
    canvasPropsRef.current!.onStrokeCountChange();
  }

  it('undo flushes autosave immediately (flush: true)', () => {
    const onStrokesChanged = vi.fn();
    const { container, harness } = setup({ onStrokesChanged });
    act(() => {
      drawAndNotify(harness);
    });
    onStrokesChanged.mockClear();
    act(() => {
      fireEvent.click(findIconButton(container, 'lucide-undo-2'));
    });
    expect(onStrokesChanged).toHaveBeenCalledWith({ flush: true });
  });

  it('redo flushes autosave immediately (flush: true)', () => {
    const onStrokesChanged = vi.fn();
    const { container, harness } = setup({ onStrokesChanged });
    act(() => {
      drawAndNotify(harness);
    });
    act(() => {
      fireEvent.click(findIconButton(container, 'lucide-undo-2'));
    });
    onStrokesChanged.mockClear();
    act(() => {
      fireEvent.click(findIconButton(container, 'lucide-redo-2'));
    });
    expect(onStrokesChanged).toHaveBeenCalledWith({ flush: true });
  });

  it('clear (trash) flushes autosave immediately (flush: true)', () => {
    const onStrokesChanged = vi.fn();
    const { container, harness } = setup({ onStrokesChanged });
    act(() => {
      drawAndNotify(harness);
    });
    onStrokesChanged.mockClear();
    act(() => {
      fireEvent.click(within(container).getByRole('button', { name: 'Clear all & reset timer' }));
    });
    expect(onStrokesChanged).toHaveBeenCalledWith({ flush: true });
  });

  it('a lasso-delete commit forwards flush so the erase persists immediately', () => {
    const onStrokesChanged = vi.fn();
    const { harness } = setup({ onStrokesChanged });
    act(() => {
      addStroke(harness.sm!, 0, 0);
    });
    onStrokesChanged.mockClear();
    // DrawingCanvas signals a discrete erase with `flush: true`.
    act(() => {
      canvasPropsRef.current!.onStrokeCountChange({ flush: true });
    });
    expect(onStrokesChanged).toHaveBeenCalledWith({ flush: true });
  });

  it('a freehand stroke commit stays on the 2s debounce (no flush flag)', () => {
    const onStrokesChanged = vi.fn();
    const { harness } = setup({ onStrokesChanged });
    act(() => {
      addStroke(harness.sm!, 0, 0);
    });
    onStrokesChanged.mockClear();
    // A plain stroke commit omits `flush` — it should ride the debounce path.
    act(() => {
      canvasPropsRef.current!.onStrokeCountChange();
    });
    expect(onStrokesChanged).toHaveBeenCalledWith(undefined);
  });
});

describe('DrawingPanel erase button cut variant', () => {
  beforeEach(() => localStorage.removeItem('drawing.lassoCutEnabled'));
  afterEach(() => localStorage.removeItem('drawing.lassoCutEnabled'));

  it('first press selects the tool; pressing again toggles cutting and persists it', () => {
    const { container, unmount } = setup();
    fireEvent.click(findIconButton(container, 'lucide-eraser'));
    expect(canvasPropsRef.current).toMatchObject({ mode: 'erase', eraseCut: false });
    fireEvent.click(findIconButton(container, 'lucide-eraser'));
    expect(canvasPropsRef.current).toMatchObject({ mode: 'erase', eraseCut: true });
    unmount();

    const again = setup();
    fireEvent.click(findIconButton(again.container, 'lucide-scissors'));
    expect(canvasPropsRef.current).toMatchObject({ mode: 'erase', eraseCut: true });
    fireEvent.click(findIconButton(again.container, 'lucide-scissors'));
    expect(canvasPropsRef.current!.eraseCut).toBe(false);
  });

  it('deleting a highlighted section keeps the rest of the stroke', () => {
    const { harness } = setup();
    const sm = harness.sm!;
    act(() => {
      sm.startStroke({ x: 0, y: 0 });
      sm.appendStroke({ x: 100, y: 0 });
      sm.endStroke();
    });
    const kept = [
      [
        { x: 0, y: 0 },
        { x: 80, y: 0 },
      ],
    ];
    act(() =>
      canvasPropsRef.current!.onHighlightStroke(0, { from: 80, to: 100, section: [], kept }),
    );
    expect(canvasPropsRef.current!.highlightedStrokeIndex).toBe(0);
    act(() => canvasPropsRef.current!.onDeleteHighlightedStroke!());
    expect(sm.getStrokes().map((s) => s.points)).toEqual(kept);
    expect(canvasPropsRef.current!.highlightedStrokeIndex).toBeNull();
  });

  it('drops the selection when a reference change swaps the strokes under it', () => {
    const { harness } = setup();
    const sm = harness.sm!;
    const line = (x: number) => {
      sm.startStroke({ x, y: 0 });
      sm.appendStroke({ x: x + 100, y: 0 });
      sm.endStroke();
    };
    act(() => line(0));
    act(() =>
      canvasPropsRef.current!.onHighlightStroke(0, { from: 80, to: 100, section: [], kept: [] }),
    );
    expect(canvasPropsRef.current!.highlightedStrokeIndex).toBe(0);
    // What SplitLayout.changeReference does, then a new stroke at index 0.
    act(() => {
      sm.tentativeClear();
      harness.bumpHistory();
    });
    expect(canvasPropsRef.current!.highlightedStrokeIndex).toBeNull();
    act(() => {
      line(500);
      harness.bumpHistory();
    });
    expect(canvasPropsRef.current!.highlightedStrokeIndex).toBeNull();
    act(() => canvasPropsRef.current!.onDeleteHighlightedStroke!());
    expect(sm.getStrokes()).toHaveLength(1);
  });

  it('the E key only selects the tool', () => {
    setup();
    fireEvent.keyDown(document, { key: 'e' });
    fireEvent.keyDown(document, { key: 'e' });
    expect(canvasPropsRef.current).toMatchObject({ mode: 'erase', eraseCut: false });
  });

  it('ignores a section selection while tracing a template', () => {
    const { harness } = setup({ templateStrokes: [] });
    act(() => {
      addStroke(harness.sm!, 0, 0);
    });
    act(() =>
      canvasPropsRef.current!.onHighlightStroke(0, { from: 1, to: 2, section: [], kept: [] }),
    );
    expect(canvasPropsRef.current!.highlightedStrokeIndex).toBeNull();
    act(() => canvasPropsRef.current!.onHighlightStroke(0));
    expect(canvasPropsRef.current!.highlightedStrokeIndex).toBe(0);
  });

  it('is off while tracing a template, without losing the preference', () => {
    localStorage.setItem('drawing.lassoCutEnabled', '1');
    const { container } = setup({ templateStrokes: [] });
    fireEvent.click(findIconButton(container, 'lucide-eraser'));
    fireEvent.click(findIconButton(container, 'lucide-eraser'));
    expect(canvasPropsRef.current!.eraseCut).toBe(false);
    expect(localStorage.getItem('drawing.lassoCutEnabled')).toBe('1');
  });
});

describe('DrawingPanel undo/redo × timer integration', () => {
  beforeEach(() => {
    canvasPropsRef.current = null;
  });

  it('resets timer when undo drains the history stack', () => {
    const { container, harness } = setup();

    // Draw one stroke; notify DrawingPanel via the canvas stub's callback so
    // handleStrokeCountChange runs (syncs UI + auto-starts timer).
    act(() => {
      addStroke(harness.sm!, 0, 0);
      canvasPropsRef.current!.onStrokeCountChange();
    });

    expect(harness.timer.isRunning).toBe(true);
    const undoBtn = findIconButton(container, 'lucide-undo-2');
    expect(undoBtn).not.toBeDisabled();

    act(() => {
      fireEvent.click(undoBtn);
    });

    expect(harness.sm!.canUndo()).toBe(false);
    expect(harness.timer.isRunning).toBe(false);
    expect(harness.timer.elapsedMs).toBe(0);
  });

  it('does not reset timer when undo only pops a reference entry (strokes remain)', () => {
    const { container, harness } = setup({ captureRef: () => snap({ source: 'image' }) });

    act(() => {
      addStroke(harness.sm!, 0, 0);
      canvasPropsRef.current!.onStrokeCountChange();
      // Parent (SplitLayout) would call recordReferenceChange + bumpHistory for
      // a reference edit. Simulate that here.
      harness.sm!.recordReferenceChange(snap({ source: 'none' }));
      harness.bumpHistory();
    });

    expect(harness.timer.isRunning).toBe(true);

    // First undo pops the reference entry — stroke entry still on the stack.
    const undoBtn = findIconButton(container, 'lucide-undo-2');
    act(() => {
      fireEvent.click(undoBtn);
    });

    expect(harness.sm!.canUndo()).toBe(true); // stroke entry remains
    expect(harness.timer.isRunning).toBe(true);
    expect(harness.timer.elapsedMs).toBeGreaterThanOrEqual(0);
  });

  it('auto-starts timer on redo when strokes are restored from an emptied stack', () => {
    const { container, harness } = setup();

    act(() => {
      addStroke(harness.sm!, 0, 0);
      canvasPropsRef.current!.onStrokeCountChange();
    });
    act(() => {
      fireEvent.click(findIconButton(container, 'lucide-undo-2'));
    });
    expect(harness.timer.isRunning).toBe(false);
    expect(harness.timer.elapsedMs).toBe(0);

    const redoBtn = findIconButton(container, 'lucide-redo-2');
    expect(redoBtn).not.toBeDisabled();

    act(() => {
      fireEvent.click(redoBtn);
    });

    expect(harness.sm!.getStrokes()).toHaveLength(1);
    expect(harness.timer.isRunning).toBe(true);
  });

  it('does not touch the timer when eraser (deleteStroke) removes all strokes', () => {
    const { harness } = setup();

    act(() => {
      addStroke(harness.sm!, 0, 0);
      addStroke(harness.sm!, 100, 100);
      canvasPropsRef.current!.onStrokeCountChange();
    });

    expect(harness.timer.isRunning).toBe(true);
    const runningBeforeErase = harness.timer.isRunning;

    // Simulate eraser deleting both strokes via the manager directly.
    act(() => {
      harness.sm!.deleteStroke(0);
      harness.sm!.deleteStroke(0);
      // DrawingCanvas would normally call this after eraser deletes.
      canvasPropsRef.current!.onStrokeCountChange();
    });

    expect(harness.sm!.getStrokes()).toHaveLength(0);
    // Timer keeps running — eraser intentionally does not reset.
    expect(harness.timer.isRunning).toBe(runningBeforeErase);
  });
});

describe('DrawingPanel toolbar state', () => {
  beforeEach(() => {
    canvasPropsRef.current = null;
  });

  it('disables the clear button when there are no strokes, enables it after drawing', () => {
    const { container, harness } = setup();

    const clearBtn = within(container).getByRole('button', { name: 'Clear all & reset timer' });
    expect(clearBtn).toBeDisabled();

    act(() => {
      addStroke(harness.sm!, 0, 0);
      canvasPropsRef.current!.onStrokeCountChange();
    });

    expect(clearBtn).not.toBeDisabled();
  });

  it('clear button is tentative: hides strokes, pauses timer (does NOT reset), and Undo restores both', () => {
    const { container, harness } = setup();

    act(() => {
      addStroke(harness.sm!, 0, 0);
      canvasPropsRef.current!.onStrokeCountChange();
    });
    expect(harness.timer.isRunning).toBe(true);
    // Use restore() to set a deterministic elapsed value (real time would
    // tick between capture and assert, making equality flaky).
    act(() => {
      harness.timer.restore(2_500);
    });

    const clearBtn = within(container).getByRole('button', { name: 'Clear all & reset timer' });
    act(() => {
      fireEvent.click(clearBtn);
    });

    expect(harness.sm!.getStrokes()).toHaveLength(0);
    expect(harness.sm!.isTentativeClearActive()).toBe(true);
    expect(harness.timer.isRunning).toBe(false);
    // Elapsed time is preserved — Undo will restore strokes alongside the timer reading.
    expect(harness.timer.elapsedMs).toBe(2_500);
    expect(harness.sm!.canUndo()).toBe(true);

    // Undo restores the strokes; timer stays paused with the same elapsed value.
    act(() => {
      fireEvent.click(findIconButton(container, 'lucide-undo-2'));
    });
    expect(harness.sm!.getStrokes()).toHaveLength(1);
    expect(harness.sm!.isTentativeClearActive()).toBe(false);
    expect(harness.timer.elapsedMs).toBe(2_500);
  });

  it('drawing after a tentative clear resets the timer at stroke START (pen-down), not on release', () => {
    const { container, harness } = setup();

    act(() => {
      addStroke(harness.sm!, 0, 0);
      canvasPropsRef.current!.onStrokeCountChange();
    });
    // Simulate accumulated elapsed time so we can observe the reset.
    act(() => {
      harness.timer.restore(5_000);
    });

    act(() => {
      fireEvent.click(within(container).getByRole('button', { name: 'Clear all & reset timer' }));
    });
    expect(harness.sm!.isTentativeClearActive()).toBe(true);
    expect(harness.timer.elapsedMs).toBe(5_000);
    expect(harness.timer.isRunning).toBe(false);

    // Pen touches down: DrawingCanvas fires onStrokeStart. With a tentative
    // clear active this resets the timer to 0 and starts counting immediately —
    // a long opening stroke is now timed, instead of resetting only on release.
    act(() => {
      canvasPropsRef.current!.onStrokeStart?.();
    });
    expect(harness.timer.elapsedMs).toBe(0);
    expect(harness.timer.isRunning).toBe(true);
    // Still tentative until the stroke commits.
    expect(harness.sm!.isTentativeClearActive()).toBe(true);

    // Pen lifts: the stroke commits the tentative clear. The release path must
    // NOT re-reset the already-running timer.
    act(() => {
      addStroke(harness.sm!, 100, 100);
      canvasPropsRef.current!.onStrokeCountChange();
    });

    expect(harness.sm!.getStrokes()).toHaveLength(1);
    expect(harness.sm!.isTentativeClearActive()).toBe(false);
    expect(harness.timer.elapsedMs).toBe(0);
    expect(harness.timer.isRunning).toBe(true);
  });

  it('starts the timer at stroke START on a fresh canvas (does not wait for release)', () => {
    const { harness } = setup();

    expect(harness.timer.isRunning).toBe(false);

    // Pen touches down on an empty canvas — timer should begin counting now,
    // so the first (possibly long) stroke is timed.
    act(() => {
      canvasPropsRef.current!.onStrokeStart?.();
    });
    expect(harness.timer.isRunning).toBe(true);
    expect(harness.timer.elapsedMs).toBe(0);
  });

  it('resume-after-pause: stroke START resumes WITHOUT resetting when merely paused (no tentative clear)', () => {
    const { harness } = setup();

    // Draw, then simulate a non-tentative pause (e.g. Save / open gallery /
    // reference change that left strokes intact) with accumulated elapsed.
    act(() => {
      addStroke(harness.sm!, 0, 0);
      canvasPropsRef.current!.onStrokeCountChange();
    });
    act(() => {
      harness.timer.restore(2_500);
    });
    expect(harness.timer.isRunning).toBe(false);
    expect(harness.sm!.isTentativeClearActive()).toBe(false);

    // Pen-down on the next stroke must RESUME from the accumulated reading, not
    // zero it — the tentative-clear reset guard must not fire here.
    act(() => {
      canvasPropsRef.current!.onStrokeStart?.();
    });
    expect(harness.timer.isRunning).toBe(true);
    expect(harness.timer.elapsedMs).toBe(2_500);
  });

  it('clear button also resets trace scores so leftover red feedback bands do not outlive the strokes', () => {
    // Regression: previously handleClear wiped strokes/timer but left the
    // scoring context's latestFeedback in place, so the red deviation bands
    // from the last attempt kept rendering after the user blew away the
    // strokes that produced them.
    const onTraceResetScores = vi.fn();
    const { container, harness } = setup({
      onTraceResetScores,
      templateStrokes: [
        {
          points: [
            { x: 0, y: 0 },
            { x: 10, y: 0 },
          ],
          length: 10,
          closed: false,
        },
      ],
      traceTotalCovered: 1,
      traceTotalStrokes: 1,
      traceOverallBestPct: 0.5,
    });

    act(() => {
      addStroke(harness.sm!, 0, 0);
      canvasPropsRef.current!.onStrokeCountChange();
    });

    const clearBtn = within(container).getByRole('button', { name: 'Clear all & reset timer' });
    act(() => {
      fireEvent.click(clearBtn);
    });

    expect(onTraceResetScores).toHaveBeenCalledTimes(1);
  });

  it('handleClear runs onTraceResetScores BEFORE tentativeClear so discardStrokes can prune scored strokes from the clear entry', () => {
    // Regression: if reset runs AFTER tentativeClear, discardStrokes
    // early-returns on strokes.length===0 and the scored strokes survive
    // inside the `'clear'` undo entry. Undo would resurrect them as
    // untracked ghosts AND attemptMap is already wiped — a follow-up
    // re-trace cannot replace them, leaving permanent duplicates.
    // Verify the ordering by inspecting the StrokeManager state inside the
    // reset callback: it must observe the strokes still present.
    let strokesAtResetTime: number | null = null;
    const { container, harness } = setup({
      onTraceResetScores: () => {
        strokesAtResetTime = harness.sm!.getStrokes().length;
      },
      templateStrokes: [
        {
          points: [
            { x: 0, y: 0 },
            { x: 10, y: 0 },
          ],
          length: 10,
          closed: false,
        },
      ],
      traceTotalCovered: 1,
      traceTotalStrokes: 1,
      traceOverallBestPct: 0.5,
    });

    act(() => {
      addStroke(harness.sm!, 0, 0);
      canvasPropsRef.current!.onStrokeCountChange();
    });

    act(() => {
      fireEvent.click(within(container).getByRole('button', { name: 'Clear all & reset timer' }));
    });

    expect(strokesAtResetTime).toBe(1);
  });
});

describe('DrawingPanel keyboard shortcuts × Gallery', () => {
  beforeEach(() => {
    canvasPropsRef.current = null;
  });

  function fireKey(opts: KeyboardEventInit) {
    const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...opts });
    document.dispatchEvent(event);
  }

  it('suppresses Ctrl+Z undo while Gallery is open, and re-enables it on close', async () => {
    const { container, harness, findByTestId, queryByTestId } = setup();

    // Arrange: one stroke on the manager, timer started via canvas callback.
    act(() => {
      addStroke(harness.sm!, 0, 0);
      canvasPropsRef.current!.onStrokeCountChange();
    });
    expect(harness.sm!.getStrokes()).toHaveLength(1);

    // Open Gallery (clicking the gallery IconButton also pauses the timer).
    const galleryBtn = findIconButton(container, 'lucide-images');
    act(() => {
      fireEvent.click(galleryBtn);
    });
    // Gallery is lazy-loaded; await the Suspense to resolve to the stub.
    const galleryStub = await findByTestId('gallery-stub');
    expect(galleryStub).toBeInTheDocument();
    expect(harness.timer.isRunning).toBe(false);

    // Ctrl+Z should be ignored — stroke stays.
    act(() => {
      fireKey({ code: 'KeyZ', key: 'z', ctrlKey: true });
    });
    expect(harness.sm!.getStrokes()).toHaveLength(1);

    // Close Gallery via the stub's button.
    act(() => {
      fireEvent.click(galleryStub.querySelector('button')!);
    });
    expect(queryByTestId('gallery-stub')).not.toBeInTheDocument();

    // Now Ctrl+Z should undo.
    act(() => {
      fireKey({ code: 'KeyZ', key: 'z', ctrlKey: true });
    });
    expect(harness.sm!.getStrokes()).toHaveLength(0);
  });
});

describe('DrawingPanel gallery "continue this drawing" confirmation', () => {
  beforeEach(() => {
    canvasPropsRef.current = null;
  });

  async function openGallery(
    container: HTMLElement,
    findByTestId: (id: string) => Promise<HTMLElement>,
  ) {
    act(() => {
      fireEvent.click(findIconButton(container, 'lucide-images'));
    });
    return await findByTestId('gallery-stub');
  }

  it('loads immediately and closes the gallery when the canvas is clean', async () => {
    const onLoadDrawing = vi.fn();
    const { container, findByTestId, queryByTestId, queryByText } = setup({ onLoadDrawing });

    const stub = await openGallery(container, findByTestId);
    act(() => {
      fireEvent.click(stub.querySelector('button:nth-of-type(2)')!);
    });

    expect(
      queryByText('The canvas has unsaved changes. Replace them with this drawing?'),
    ).toBeNull();
    expect(onLoadDrawing).toHaveBeenCalledWith(stubDrawingRecord);
    expect(queryByTestId('gallery-stub')).not.toBeInTheDocument();
  });

  it('asks for confirmation when unsaved strokes exist; cancel keeps the gallery open', async () => {
    const onLoadDrawing = vi.fn();
    const { container, harness, findByTestId, queryByTestId, getByText, queryByText } = setup({
      onLoadDrawing,
    });

    act(() => {
      addStroke(harness.sm!, 0, 0);
      canvasPropsRef.current!.onStrokeCountChange();
    });

    const stub = await openGallery(container, findByTestId);
    act(() => {
      fireEvent.click(stub.querySelector('button:nth-of-type(2)')!);
    });

    expect(
      getByText('The canvas has unsaved changes. Replace them with this drawing?'),
    ).toBeInTheDocument();
    expect(onLoadDrawing).not.toHaveBeenCalled();

    act(() => {
      fireEvent.click(getByText('Cancel'));
    });
    // MUI Dialog unmounts its content after a close transition.
    await waitFor(() =>
      expect(
        queryByText('The canvas has unsaved changes. Replace them with this drawing?'),
      ).toBeNull(),
    );
    expect(queryByTestId('gallery-stub')).toBeInTheDocument();
    expect(onLoadDrawing).not.toHaveBeenCalled();
  });

  it('confirming the overwrite loads the drawing and closes the gallery', async () => {
    const onLoadDrawing = vi.fn();
    const { container, harness, findByTestId, queryByTestId, getByText } = setup({ onLoadDrawing });

    act(() => {
      addStroke(harness.sm!, 0, 0);
      canvasPropsRef.current!.onStrokeCountChange();
    });

    const stub = await openGallery(container, findByTestId);
    act(() => {
      fireEvent.click(stub.querySelector('button:nth-of-type(2)')!);
    });
    act(() => {
      fireEvent.click(getByText('Replace'));
    });

    expect(onLoadDrawing).toHaveBeenCalledWith(stubDrawingRecord);
    expect(queryByTestId('gallery-stub')).not.toBeInTheDocument();
  });

  it('skips confirmation when strokes exist but are already saved to the gallery', async () => {
    const onLoadDrawing = vi.fn();
    const { container, harness, findByTestId, queryByText } = setup({ onLoadDrawing });

    act(() => {
      addStroke(harness.sm!, 0, 0);
      canvasPropsRef.current!.onStrokeCountChange();
      harness.sm!.markSavedToGallery();
    });

    const stub = await openGallery(container, findByTestId);
    act(() => {
      fireEvent.click(stub.querySelector('button:nth-of-type(2)')!);
    });

    expect(
      queryByText('The canvas has unsaved changes. Replace them with this drawing?'),
    ).toBeNull();
    expect(onLoadDrawing).toHaveBeenCalledWith(stubDrawingRecord);
  });
});

describe('DrawingPanel collapse toggle', () => {
  beforeEach(() => {
    canvasPropsRef.current = null;
  });

  // The collapse toggle has 3 states (no-handler / enabled / disabled-locked).
  // The icon class is shared between collapsed and expanded variants of the
  // button (PanelLeftClose vs PanelLeftOpen) and there's no text label, so we
  // grep by aria-label, which mirrors the tooltip text.
  function findCollapseButton(container: HTMLElement): HTMLButtonElement | null {
    return container.querySelector<HTMLButtonElement>(
      'button[aria-label*="reference"i], button[aria-label*="angle"i]',
    );
  }

  it('omits the collapse button when no toggle handler is provided', () => {
    const { container } = setup();
    expect(findCollapseButton(container)).toBeNull();
  });

  it('renders an enabled collapse button with the expand/collapse tooltip', () => {
    const onToggle = vi.fn();
    const { container } = setup({ onToggleReferenceCollapsed: onToggle });
    const btn = findCollapseButton(container);
    expect(btn).not.toBeNull();
    expect(btn).not.toBeDisabled();
    // Default referenceCollapsed=false -> "collapse" tooltip
    expect(btn!.getAttribute('aria-label')).toMatch(/Hide reference/i);

    fireEvent.click(btn!);
    expect(onToggle).toHaveBeenCalledTimes(1);
  });

  it('disables the collapse button and shows the locked tooltip when collapseLocked', () => {
    const onToggle = vi.fn();
    const { container } = setup({
      onToggleReferenceCollapsed: onToggle,
      collapseLocked: true,
    });
    const btn = findCollapseButton(container);
    expect(btn).not.toBeNull();
    expect(btn).toBeDisabled();
    expect(btn!.getAttribute('aria-label')).toMatch(/Fix the angle first/i);

    // Disabled buttons should not fire onClick. Use fireEvent — disabled MUI
    // IconButtons swallow the event natively.
    fireEvent.click(btn!);
    expect(onToggle).not.toHaveBeenCalled();
  });

  // The FLIP animation only runs when the user clicks the toggle; a
  // referenceCollapsed change driven by draft-restore (or any other parent
  // state path) must NOT animate, otherwise reload would briefly slide the
  // toolbar across the viewport for no reason. The implementation gates the
  // useLayoutEffect on a pendingFlipRef populated only by the click handler.
  it('does not write FLIP transform styles when referenceCollapsed flips without a click', () => {
    const onToggle = vi.fn();
    const { container, harness } = setup({
      onToggleReferenceCollapsed: onToggle,
      initialReferenceCollapsed: false,
    });

    const toolbar = container
      .querySelector<HTMLDivElement>('button[aria-label*="reference"i]')!
      .closest('div')!;
    expect(toolbar).not.toBeNull();

    act(() => {
      harness.setReferenceCollapsed(true);
    });

    // No click happened, so no element inside the toolbar should have an
    // inline transform applied by the FLIP effect.
    const elementsWithTransform = Array.from(toolbar.querySelectorAll('*')).filter(
      (el) => (el as HTMLElement).style.transform !== '',
    );
    expect(elementsWithTransform).toHaveLength(0);
    expect(onToggle).not.toHaveBeenCalled();
  });
});

// The input-freeze hint resets its continuous-draw streak when DrawingCanvas
// sees strokeEditVersion change. That signal MUST bump only on discrete edits
// (undo/redo/clear/delete), never on freehand commits — otherwise the streak
// resets after every stroke and the hint can never become eligible in the
// many-short-strokes pattern. (Regression guard: a previous version keyed the
// reset on redrawVersion, which also bumps on every commit, silently disabling
// the hint.)
describe('DrawingPanel freeze-hint streak signal (strokeEditVersion)', () => {
  beforeEach(() => {
    canvasPropsRef.current = null;
  });

  function drawAndNotify(harness: Harness) {
    addStroke(harness.sm!, 0, 0);
    canvasPropsRef.current!.onStrokeCountChange();
  }

  it('does NOT bump strokeEditVersion on freehand stroke commits', () => {
    const { harness } = setup();
    const editV0 = canvasPropsRef.current!.strokeEditVersion;
    const redrawV0 = canvasPropsRef.current!.redrawVersion;

    act(() => {
      drawAndNotify(harness);
    });
    act(() => {
      drawAndNotify(harness);
    });
    act(() => {
      drawAndNotify(harness);
    });

    // Freehand commits must leave the freeze-streak signal untouched...
    expect(canvasPropsRef.current!.strokeEditVersion).toBe(editV0);
    // ...even though redrawVersion does advance on each commit (the trap that
    // the earlier redrawVersion-keyed reset fell into).
    expect(canvasPropsRef.current!.redrawVersion).toBeGreaterThan(redrawV0);
  });

  it('bumps strokeEditVersion on a discrete edit (clear) so the streak resets around a button press', () => {
    const { container, harness } = setup();
    act(() => {
      drawAndNotify(harness);
    }); // enable the trash button
    const editV = canvasPropsRef.current!.strokeEditVersion ?? 0;

    act(() => {
      fireEvent.click(within(container).getByRole('button', { name: 'Clear all & reset timer' }));
    });

    expect(canvasPropsRef.current!.strokeEditVersion).toBe(editV + 1);
  });
});

describe('DrawingPanel reference underlay + mask stand-in', () => {
  beforeEach(() => {
    canvasPropsRef.current = null;
    guidesRef.current = null;
  });

  const underlayButton = (container: HTMLElement) =>
    container.querySelector<HTMLButtonElement>('button[aria-label$="reference underlay"]');

  it('renders the underlay toggle only when an underlay URL exists', () => {
    const none = setup();
    expect(underlayButton(none.container)).toBeNull();
    none.unmount();

    const onToggle = vi.fn();
    const { container } = setup({
      underlayImageUrl: 'https://example.com/ref.png',
      underlayEnabled: false,
      onToggleUnderlay: onToggle,
    });
    const btn = underlayButton(container)!;
    expect(btn).not.toBeNull();
    expect(btn.getAttribute('aria-label')).toBe('Show reference underlay');
    fireEvent.click(btn);
    expect(onToggle).toHaveBeenCalledTimes(1);
    expect(canvasPropsRef.current?.underlayImageUrl).toBe('https://example.com/ref.png');
  });

  it('labels the toggle "hide" while the underlay is on', () => {
    const { container } = setup({
      underlayImageUrl: 'https://example.com/ref.png',
      underlayEnabled: true,
    });
    expect(underlayButton(container)!.getAttribute('aria-label')).toBe('Hide reference underlay');
    expect(canvasPropsRef.current?.underlayEnabled).toBe(true);
  });

  it('shows the mask reveal stand-in only when collapsed with masks', () => {
    const eye = (c: HTMLElement) =>
      c.querySelector('svg.lucide-eye, svg.lucide-eye-off')?.closest('button') ?? null;

    // Expanded + masks → reference toolbar owns it; no stand-in.
    const expanded = setup({ onToggleReferenceCollapsed: vi.fn() });
    act(() => {
      guidesRef.current!.addMask(0, 0, 50, 50);
    });
    expect(eye(expanded.container)).toBeNull();
    expanded.unmount();

    // Collapsed without masks → nothing to reveal.
    const collapsed = setup({
      onToggleReferenceCollapsed: vi.fn(),
      initialReferenceCollapsed: true,
    });
    expect(eye(collapsed.container)).toBeNull();

    // Collapsed + masks → stand-in appears and drives the context.
    act(() => {
      guidesRef.current!.addMask(0, 0, 50, 50);
    });
    const btn = eye(collapsed.container);
    expect(btn).not.toBeNull();
    fireEvent.click(btn!);
    expect(guidesRef.current!.masksHidden).toBe(false);
  });

  it('keeps the shared toolbar buttons in the same order when collapsed', () => {
    const buttons = (c: HTMLElement) =>
      Array.from(c.querySelectorAll('button')).map(
        (b) => b.getAttribute('aria-label') ?? b.querySelector('svg')?.getAttribute('class') ?? '',
      );
    const props = {
      onToggleReferenceCollapsed: vi.fn(),
      underlayImageUrl: 'https://example.com/ref.png',
    };
    const addMask = () => act(() => guidesRef.current!.addMask(0, 0, 50, 50));

    const expanded = setup(props);
    addMask();
    const expandedOrder = buttons(expanded.container);
    expanded.unmount();

    const collapsed = setup({ ...props, initialReferenceCollapsed: true });
    addMask();
    const collapsedOrder = buttons(collapsed.container);

    // The grid button is always here; the mask reveal stand-in is the only
    // insertion, at the head of the right-aligned view group. Index 0 is the
    // collapse toggle, whose own label changes.
    expect(expandedOrder).toContain(t('gridMenu'));
    const at = collapsedOrder.indexOf(t('gridMenu')) - 1;
    expect(at).toBeGreaterThan(collapsedOrder.indexOf('Clear all & reset timer'));
    expect(collapsedOrder.splice(at, 1)).toEqual([t('revealMasks')]);
    expect(collapsedOrder.slice(1)).toEqual(expandedOrder.slice(1));
  });

  it('passes the effective (peek-aware) hidden state to the canvas', () => {
    setup({ underlayImageUrl: 'https://example.com/ref.png', underlayEnabled: true });
    act(() => {
      guidesRef.current!.addMask(0, 0, 50, 50);
    });
    expect(canvasPropsRef.current?.masksHidden).toBe(true);
    act(() => {
      guidesRef.current!.setMasksPeeking(true);
    });
    expect(canvasPropsRef.current?.masksHidden).toBe(false);
    // Persisted state untouched by the peek.
    expect(guidesRef.current!.masksHidden).toBe(true);
  });
});

describe('DrawingPanel rotoscope sync', () => {
  const ytRef = {
    source: 'youtube',
    title: 'v',
    author: '',
    youtubeVideoId: 'vid1',
  } as unknown as import('../types').ReferenceInfo;

  function fakeBridge(now: number) {
    const bridge = new VideoSyncBridge();
    const seekTo = vi.fn();
    bridge.attach({ seekTo, play: vi.fn(), pause: vi.fn(), getCurrentTime: () => now });
    return { bridge, seekTo };
  }

  beforeEach(() => {
    localStorage.setItem('drawing.timelineOpen', '1');
  });
  afterEach(() => {
    localStorage.removeItem('drawing.timelineOpen');
  });

  it('anchors the current frame to the video position and seeks on frame changes', () => {
    const { bridge, seekTo } = fakeBridge(5);
    const { container, harness, getByRole } = setup({ referenceInfo: ytRef, videoBridge: bridge });
    const sm = harness.sm!;
    act(() => {
      sm.addFrame({ atEnd: true });
      sm.addFrame({ atEnd: true });
      sm.setCurrentFrame(sm.getFrames()[1]);
      harness.bumpHistory();
    });
    fireEvent.click(getByRole('button', { name: /Sync frames to the video/ }));
    // Frame 1 = 5 s, 1/8 s per frame (default 8 fps).
    expect(sm.getVideoSync()).toEqual({ videoId: 'vid1', offset: 5 - 0.125, step: 0.125 });
    expect(seekTo).toHaveBeenLastCalledWith(5, { play: false });

    const cell = container.querySelector('[data-frame-index="2"]') as HTMLElement;
    fireEvent.click(cell);
    expect(seekTo).toHaveBeenLastCalledWith(5.125, { play: false });

    // A player that becomes ready re-receives the park seek.
    seekTo.mockClear();
    act(() => bridge.notifyReady());
    expect(seekTo).toHaveBeenLastCalledWith(5.125, { play: false });

    // Toggling again clears the sync.
    fireEvent.click(getByRole('button', { name: 'Stop syncing frames to the video' }));
    expect(sm.getVideoSync()).toBeUndefined();
  });

  it('cannot anchor before the player has reported a position', () => {
    const bridge = new VideoSyncBridge();
    const seekTo = vi.fn();
    let now: number | null = null;
    bridge.attach({ seekTo, play: vi.fn(), pause: vi.fn(), getCurrentTime: () => now });
    const { harness, getByRole } = setup({ referenceInfo: ytRef, videoBridge: bridge });
    const toggle = getByRole('button', { name: /Sync frames to the video/ });
    expect(toggle).toBeDisabled();
    now = 7;
    act(() => bridge.notifyReady()); // readiness re-renders the panel
    expect(getByRole('button', { name: /Sync frames to the video/ })).not.toBeDisabled();
    fireEvent.click(getByRole('button', { name: /Sync frames to the video/ }));
    expect(harness.sm!.getVideoSync()?.offset).toBe(7);
  });

  it('turning sync off pauses the video; playback realigns on readiness / mode changes', () => {
    const bridge = new VideoSyncBridge();
    const seekTo = vi.fn();
    const pause = vi.fn();
    bridge.attach({ seekTo, play: vi.fn(), pause, getCurrentTime: () => 2 });
    const { harness, getByRole } = setup({ referenceInfo: ytRef, videoBridge: bridge });
    const sm = harness.sm!;
    act(() => {
      sm.addFrame({ atEnd: true });
      sm.setCurrentFrame(sm.getFrames()[0]);
      harness.bumpHistory();
    });
    fireEvent.click(getByRole('button', { name: /Sync frames to the video/ }));
    fireEvent.click(getByRole('button', { name: 'Play' }));
    expect(seekTo).toHaveBeenLastCalledWith(2, { play: true }); // realtime start
    seekTo.mockClear();
    act(() => bridge.notifyReady()); // player became ready mid-playback
    expect(seekTo).toHaveBeenCalledWith(expect.any(Number), { play: true });
    fireEvent.click(getByRole('button', { name: 'Stop syncing frames to the video' }));
    expect(pause).toHaveBeenCalled();
    expect(sm.getVideoSync()).toBeUndefined();
  });

  it('shows no sync toggle for non-video references', () => {
    const { queryByRole } = setup({ referenceInfo: null });
    expect(queryByRole('button', { name: /Sync frames to the video/ })).toBeNull();
  });
});
