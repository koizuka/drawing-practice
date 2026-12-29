import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import { vi } from 'vitest';
import { SplitLayout } from './SplitLayout';
import { loadDraft, saveDraft } from '../storage/sessionStore';
import { saveDrawing } from '../storage';
import type { SessionDraft } from '../storage/db';
import { concentricTemplate } from '../templates/concentric';

vi.mock('../storage/sessionStore', () => ({
  saveDraft: vi.fn().mockResolvedValue(undefined),
  loadDraft: vi.fn().mockResolvedValue(undefined),
  clearDraft: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('../storage', async () => {
  const actual = await vi.importActual<typeof import('../storage')>('../storage');
  return {
    ...actual,
    saveDrawing: vi.fn().mockResolvedValue(1),
  };
});

// jsdom has no Web Locks API, so the real hook reports 'acquired'; tests can
// flip this to simulate another tab owning the session lock.
const sessionLockMock = vi.hoisted(() => ({
  status: 'acquired' as 'pending' | 'acquired' | 'denied',
}));
vi.mock('../hooks/useSessionLock', () => ({
  useSessionLock: () => sessionLockMock.status,
}));

const getPhotoMock = vi.fn();
const searchPhotosMock = vi.fn();
vi.mock('../utils/pexels', async () => {
  const actual = await vi.importActual<typeof import('../utils/pexels')>('../utils/pexels');
  return {
    ...actual,
    getPhoto: (id: number) => getPhotoMock(id),
    searchPhotos: (...args: unknown[]) => searchPhotosMock(...args),
  };
});

function pexelsPhoto(id: number, photographer: string) {
  return {
    id,
    width: 1920,
    height: 1280,
    url: `https://www.pexels.com/photo/sample-${id}/`,
    photographer,
    photographer_url: `https://www.pexels.com/@${photographer.toLowerCase().replace(/\s+/g, '-')}`,
    photographer_id: 1,
    alt: 'A sample pose',
    src: {
      original: `https://images.pexels.com/photos/${id}/pexels-photo-${id}.jpeg`,
      large2x: `https://images.pexels.com/photos/${id}/pexels-photo-${id}.jpeg?w=1880`,
      large: '',
      medium: '',
      small: '',
      portrait: '',
      landscape: '',
      tiny: '',
    },
  };
}

describe('SplitLayout', () => {
  it('renders both panels', async () => {
    render(<SplitLayout />);
    // Panels mount only after the loadDraft promise resolves (the !draft
    // branch flips restoreCompleted=true). Wait for the source picker.
    expect(await screen.findByText('Sketchfab')).toBeInTheDocument();
    expect(screen.getByText('Image File')).toBeInTheDocument();
    // DrawingPanel renders toolbar buttons
    expect(screen.getByLabelText(/^Pen/)).toBeInTheDocument();
    expect(screen.getByLabelText(/^Erase/)).toBeInTheDocument();
  });

  describe('reference undo integration', () => {
    /**
     * Helper: find the Undo/Redo buttons in the DrawingPanel toolbar. They are
     * wrapped in <span> for disabled Tooltip support, which breaks the normal
     * label inheritance, so we look up the SVG icon by its lucide class name
     * and return the nearest button ancestor.
     */
    function findDrawingToolbarButton(
      container: HTMLElement,
      iconClass: string,
    ): HTMLButtonElement {
      const icon = container.querySelector(`svg.${iconClass}`);
      if (!icon) throw new Error(`icon ${iconClass} not found`);
      const button = icon.closest('button');
      if (!button) throw new Error(`no button wraps ${iconClass}`);
      return button as HTMLButtonElement;
    }

    const undoBtn = (c: HTMLElement) => findDrawingToolbarButton(c, 'lucide-undo-2');
    const redoBtn = (c: HTMLElement) => findDrawingToolbarButton(c, 'lucide-redo-2');

    it('enables undo after opening Sketchfab and reverts to none on undo', async () => {
      const { container } = render(<SplitLayout />);

      // Initial state: source selection visible, undo disabled
      expect(await screen.findByText('Image File')).toBeInTheDocument();
      expect(undoBtn(container)).toBeDisabled();

      // Click the center "Sketchfab" button
      fireEvent.click(screen.getByText('Sketchfab'));

      // Selection buttons are gone (Sketchfab browse UI replaces them)
      expect(screen.queryByText('Image File')).not.toBeInTheDocument();
      // Undo is now enabled because a reference change was recorded
      expect(undoBtn(container)).not.toBeDisabled();

      // Click undo → back to none state
      fireEvent.click(undoBtn(container));

      expect(screen.getByText('Image File')).toBeInTheDocument();
      expect(undoBtn(container)).toBeDisabled();
      // Redo should now be enabled
      expect(redoBtn(container)).not.toBeDisabled();
    });

    it('restores the previous reference when Close is undone', async () => {
      const { container } = render(<SplitLayout />);
      await screen.findByText('Sketchfab');

      // Open Sketchfab
      fireEvent.click(screen.getByText('Sketchfab'));
      expect(screen.queryByText('Image File')).not.toBeInTheDocument();

      // Click the Close button (X icon in reference toolbar)
      const closeIcon = container.querySelector('svg.lucide-x');
      if (!closeIcon) throw new Error('close icon not found');
      const closeButton = closeIcon.closest('button')!;
      fireEvent.click(closeButton);

      // Back to none state
      expect(screen.getByText('Image File')).toBeInTheDocument();

      // Undo → should return to Sketchfab browse mode
      fireEvent.click(undoBtn(container));
      expect(screen.queryByText('Image File')).not.toBeInTheDocument();

      // Another undo → back to initial none
      fireEvent.click(undoBtn(container));
      expect(screen.getByText('Image File')).toBeInTheDocument();
      expect(undoBtn(container)).toBeDisabled();
    });

    it('redo re-applies reference changes', async () => {
      const { container } = render(<SplitLayout />);
      await screen.findByText('Sketchfab');

      // Sketchfab → none → sketchfab chain via undo/redo
      fireEvent.click(screen.getByText('Sketchfab'));
      fireEvent.click(undoBtn(container));
      expect(screen.getByText('Image File')).toBeInTheDocument();
      expect(redoBtn(container)).not.toBeDisabled();

      // Redo re-applies
      fireEvent.click(redoBtn(container));
      expect(screen.queryByText('Image File')).not.toBeInTheDocument();
      expect(redoBtn(container)).toBeDisabled();
    });

    it('a new reference change clears the redo stack', async () => {
      const { container } = render(<SplitLayout />);
      await screen.findByText('Sketchfab');

      // Sketchfab → undo → Sketchfab again
      fireEvent.click(screen.getByText('Sketchfab'));
      fireEvent.click(undoBtn(container));
      expect(redoBtn(container)).not.toBeDisabled();

      // Click Sketchfab again — this records a new ref change, clearing redo
      fireEvent.click(screen.getByText('Sketchfab'));
      expect(redoBtn(container)).toBeDisabled();
    });

    it('detects a YouTube URL in the URL field and switches to YouTube reference', async () => {
      const { container } = render(<SplitLayout />);
      await screen.findByText('Sketchfab');
      expect(undoBtn(container)).toBeDisabled();

      const urlInput = screen.getByPlaceholderText(/https:\/\//i) as HTMLInputElement;
      fireEvent.change(urlInput, {
        target: { value: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' },
      });
      fireEvent.click(screen.getByText('Load'));

      // YouTube iframe is rendered
      const iframe = container.querySelector(
        'iframe[title="YouTube reference"]',
      ) as HTMLIFrameElement;
      expect(iframe).not.toBeNull();
      expect(iframe.src).toContain('dQw4w9WgXcQ');

      // Source selection UI is gone
      expect(screen.queryByText('Image File')).not.toBeInTheDocument();

      // Undo is enabled and reverts to none
      expect(undoBtn(container)).not.toBeDisabled();
      fireEvent.click(undoBtn(container));
      expect(screen.getByText('Image File')).toBeInTheDocument();
    });

    it('enables undo after opening Pexels and reverts to none on undo', async () => {
      // Pexels source button now opens the API-key dialog first when no key
      // is configured, instead of navigating to the searcher. Pre-populate the
      // key so this test exercises the original "open searcher → undo" flow.
      // try/finally so an assertion failure can't leak the key into later tests.
      localStorage.setItem('pexelsApiKey', 'test-key');
      try {
        const { container } = render(<SplitLayout />);
        await screen.findByText('Pexels');

        expect(screen.getByText('Pexels')).toBeInTheDocument();
        expect(undoBtn(container)).toBeDisabled();

        fireEvent.click(screen.getByText('Pexels'));

        // Source selection UI is replaced with Pexels searcher
        expect(screen.queryByText('Image File')).not.toBeInTheDocument();
        // Search input (from PexelsSearcher placeholder) is visible — wait for
        // the lazy chunk to resolve before asserting on its DOM.
        expect(await screen.findByPlaceholderText(/Search photos/i)).toBeInTheDocument();
        expect(undoBtn(container)).not.toBeDisabled();

        fireEvent.click(undoBtn(container));
        expect(screen.getByText('Image File')).toBeInTheDocument();
      } finally {
        localStorage.removeItem('pexelsApiKey');
      }
    });

    it('detects a Pexels URL in the URL field and switches to Pexels reference', async () => {
      getPhotoMock.mockResolvedValueOnce(pexelsPhoto(12345, 'Alice Photographer'));

      const { container } = render(<SplitLayout />);
      await screen.findByText('Sketchfab');
      expect(undoBtn(container)).toBeDisabled();

      const urlInput = screen.getByPlaceholderText(/https:\/\//i) as HTMLInputElement;
      fireEvent.change(urlInput, {
        target: { value: 'https://www.pexels.com/photo/sample-12345/' },
      });
      fireEvent.click(screen.getByText('Load'));

      await waitFor(() => expect(screen.queryByText('Image File')).not.toBeInTheDocument());
      await waitFor(() => expect(screen.getByText('Alice Photographer')).toBeInTheDocument());

      expect(getPhotoMock).toHaveBeenCalledWith(12345);
      expect(undoBtn(container)).not.toBeDisabled();

      fireEvent.click(undoBtn(container));
      expect(screen.getByText('Image File')).toBeInTheDocument();
    });
  });

  describe('reference info overlay collapse', () => {
    async function loadPexels(id: number, photographer: string) {
      getPhotoMock.mockResolvedValueOnce(pexelsPhoto(id, photographer));
      // Wait for the source picker (panels mount post-restore).
      const urlInput = (await screen.findByPlaceholderText(/https:\/\//i)) as HTMLInputElement;
      fireEvent.change(urlInput, {
        target: { value: `https://www.pexels.com/photo/sample-${id}/` },
      });
      fireEvent.click(screen.getByText('Load'));
      await waitFor(() => expect(screen.getByText(photographer)).toBeInTheDocument());
    }

    it('collapses the overlay when the collapse button is clicked', async () => {
      render(<SplitLayout />);
      await loadPexels(12345, 'Alice Photographer');

      fireEvent.click(screen.getByLabelText('Collapse info'));

      expect(screen.queryByText('Alice Photographer')).not.toBeInTheDocument();
      expect(screen.getByLabelText('Show info')).toBeInTheDocument();
    });

    it('re-expands the overlay when the info icon is clicked', async () => {
      render(<SplitLayout />);
      await loadPexels(12345, 'Alice Photographer');

      fireEvent.click(screen.getByLabelText('Collapse info'));
      expect(screen.queryByText('Alice Photographer')).not.toBeInTheDocument();

      fireEvent.click(screen.getByLabelText('Show info'));
      expect(screen.getByText('Alice Photographer')).toBeInTheDocument();
      expect(screen.getByLabelText('Collapse info')).toBeInTheDocument();
    });

    it('keeps the photographer link clickable while expanded', async () => {
      render(<SplitLayout />);
      await loadPexels(12345, 'Alice Photographer');

      const link = screen.getByText('Alice Photographer').closest('a') as HTMLAnchorElement;
      expect(link).not.toBeNull();
      expect(link.href).toBe('https://www.pexels.com/@alice-photographer');
      expect(link.target).toBe('_blank');
    });

    it('re-expands automatically when a new reference is loaded', async () => {
      const { container } = render(<SplitLayout />);
      await loadPexels(12345, 'Alice Photographer');

      fireEvent.click(screen.getByLabelText('Collapse info'));
      expect(screen.getByLabelText('Show info')).toBeInTheDocument();

      // Close the reference (toolbar X is the first lucide-x in DOM order —
      // the collapsed overlay shows Info, not X, so no ambiguity).
      const closeIcon = container.querySelector('svg.lucide-x');
      if (!closeIcon) throw new Error('toolbar close icon not found');
      fireEvent.click(closeIcon.closest('button')!);
      await waitFor(() => expect(screen.getByText('Image File')).toBeInTheDocument());

      // Load a different Pexels photo — overlay should mount fresh (expanded).
      await loadPexels(67890, 'Bob Photographer');

      expect(screen.getByText('Bob Photographer')).toBeInTheDocument();
      expect(screen.getByLabelText('Collapse info')).toBeInTheDocument();
      expect(screen.queryByLabelText('Show info')).not.toBeInTheDocument();
    });
  });

  describe('reference panel collapse', () => {
    it('toggles the reference panel hidden state and swaps the icon', async () => {
      const { container } = render(<SplitLayout />);

      // Initial: reference panel visible after restore-gate releases (no draft
      // resolves the loadDraft promise to undefined and flips restoreCompleted).
      await waitFor(() => expect(screen.getByText('Image File')).toBeVisible());
      const collapseBtn = screen.getByLabelText(/Hide reference/) as HTMLButtonElement;
      expect(collapseBtn).toBeInTheDocument();

      // Hide reference. The source picker is still in the DOM but its
      // wrapping flex panel is display:none.
      fireEvent.click(collapseBtn);
      expect(screen.getByText('Image File')).not.toBeVisible();

      // Toggle now reads "Show reference" (icon flipped).
      const expandBtn = screen.getByLabelText(/Show reference/) as HTMLButtonElement;
      expect(expandBtn).toBeInTheDocument();

      // Restore — source picker should be visible again.
      fireEvent.click(expandBtn);
      expect(screen.getByText('Image File')).toBeVisible();
      expect(screen.getByLabelText(/Hide reference/)).toBeInTheDocument();

      // Drawing canvas remains mounted throughout.
      expect(container.querySelector('canvas')).not.toBeNull();
    });
  });

  describe('draft restore', () => {
    const loadDraftMock = vi.mocked(loadDraft);

    afterEach(() => {
      loadDraftMock.mockResolvedValue(undefined);
    });

    it('restores trace scores through undo, autosave, redo and a gallery save', async () => {
      const template = concentricTemplate;
      const stroke = { points: template.strokes[0].points, timestamp: 1000 };
      const trace: SessionDraft['trace'] = {
        templateId: template.id,
        totalStrokes: 5,
        attemptHistory: [[1000, 0, 1.5]],
        scores: [{ templateStrokeIdx: 0, attempts: 2, bestErrorPct: 0.5 }],
        totalCovered: 1,
        overallBestPct: 0.5,
      };
      loadDraftMock.mockResolvedValueOnce({
        id: 1,
        coordVersion: 2,
        strokes: [stroke],
        redoStack: [],
        elapsedMs: 1000,
        source: 'trace-template',
        referenceInfo: {
          source: 'trace-template',
          templateId: template.id,
          title: 'Rings',
          author: '',
        },
        referenceImageData: null,
        guideState: { grid: { mode: 'none' }, lines: [] },
        updatedAt: new Date(),
        trace,
      });
      const { container } = render(<SplitLayout />);
      const badge = await screen.findByLabelText('Traced');
      await waitFor(() => expect(badge).toHaveTextContent('Traced 1/5'));
      expect(badge).toHaveTextContent('Best 0.5%');
      vi.mocked(saveDraft).mockClear();
      fireEvent.click(container.querySelector('svg.lucide-undo-2')!.closest('button')!);
      expect(badge).toHaveTextContent('Traced 0/5');
      const draft = vi.mocked(saveDraft).mock.calls.at(-1)![0];
      expect(draft.redoStack[0].timestamp).toBe(1000);
      expect(draft.trace).toEqual({ ...trace, totalCovered: 0, overallBestPct: null });
      fireEvent.click(container.querySelector('svg.lucide-redo-2')!.closest('button')!);
      expect(badge).toHaveTextContent('Best 0.5%');
      vi.mocked(saveDrawing).mockClear();
      fireEvent.click(container.querySelector('svg.lucide-save')!.closest('button')!);
      await waitFor(() => expect(vi.mocked(saveDrawing).mock.calls.at(-1)?.[5]).toEqual(trace));
    });

    it('restores strokes, elapsed time, and URL reference from a saved draft', async () => {
      const draft: SessionDraft = {
        id: 1,
        strokes: [
          {
            points: [
              { x: 0, y: 0 },
              { x: 10, y: 10 },
            ],
            timestamp: 1000,
          },
          {
            points: [
              { x: 20, y: 20 },
              { x: 30, y: 30 },
            ],
            timestamp: 2000,
          },
        ],
        redoStack: [],
        elapsedMs: 90_000, // 1:30
        source: 'url',
        referenceInfo: {
          source: 'url',
          title: 'My saved reference',
          author: '',
          imageUrl: 'https://example.com/pic.jpg',
        },
        referenceImageData: null,
        guideState: {
          grid: { mode: 'normal' },
          lines: [],
        },
        updatedAt: new Date(),
        // Mark with the current coord version so the restore loads strokes
        // immediately. Legacy drafts without coordVersion would defer the load
        // until the reference reports its size — covered by a separate test.
        coordVersion: 2,
      };
      loadDraftMock.mockResolvedValueOnce(draft);

      const { container } = render(<SplitLayout />);

      // The timer shows the restored elapsed time.
      await waitFor(() => {
        expect(screen.getByText('1:30')).toBeInTheDocument();
      });

      // The undo button becomes enabled because the restored strokes populate
      // the undo stack (via StrokeManager.loadState, which seeds `add` entries).
      const undoIcon = container.querySelector('svg.lucide-undo-2');
      const undoBtn = undoIcon!.closest('button') as HTMLButtonElement;
      expect(undoBtn).not.toBeDisabled();

      // The source-selection UI should be gone since source is 'url', not 'none'.
      expect(screen.queryByText('Image File')).not.toBeInTheDocument();
    });

    it('restores referenceCollapsed=true so the reference panel starts hidden', async () => {
      const draft: SessionDraft = {
        id: 1,
        strokes: [],
        redoStack: [],
        elapsedMs: 0,
        source: 'none',
        referenceInfo: null,
        referenceImageData: null,
        guideState: { grid: { mode: 'normal' }, lines: [] },
        referenceCollapsed: true,
        updatedAt: new Date(),
      };
      loadDraftMock.mockResolvedValueOnce(draft);

      render(<SplitLayout />);

      // After restore, the reference panel's source picker is hidden and the
      // toggle is in "Show reference" state.
      await waitFor(() => {
        expect(screen.getByLabelText(/Show reference/)).toBeInTheDocument();
      });
      expect(screen.getByText('Image File')).not.toBeVisible();
    });

    it('does nothing when no draft is stored', async () => {
      loadDraftMock.mockResolvedValueOnce(undefined);

      const { container } = render(<SplitLayout />);

      // Source-selection UI is still visible, timer reads 0:00, undo disabled.
      await waitFor(() => {
        expect(screen.getByText('Image File')).toBeInTheDocument();
      });
      expect(screen.getByText('0:00')).toBeInTheDocument();
      const undoIcon = container.querySelector('svg.lucide-undo-2');
      const undoBtn = undoIcon!.closest('button') as HTMLButtonElement;
      expect(undoBtn).toBeDisabled();
    });
  });

  describe('reference underlay', () => {
    const loadDraftMock = vi.mocked(loadDraft);
    const saveDraftMock = vi.mocked(saveDraft);

    afterEach(() => {
      loadDraftMock.mockResolvedValue(undefined);
      saveDraftMock.mockClear();
    });

    function urlDraft(overrides: Partial<SessionDraft> = {}): SessionDraft {
      return {
        id: 1,
        strokes: [],
        redoStack: [],
        elapsedMs: 0,
        source: 'url',
        referenceInfo: {
          source: 'url',
          title: '',
          author: '',
          imageUrl: 'https://example.com/pic.jpg',
        },
        referenceImageData: null,
        guideState: { grid: { mode: 'none' }, lines: [] },
        updatedAt: new Date(),
        coordVersion: 2,
        ...overrides,
      };
    }

    const showBtn = () => screen.queryByLabelText('Show reference underlay');
    const hideBtn = () => screen.queryByLabelText('Hide reference underlay');

    // Add a mask through the real UI (mask mode must already be armed via the
    // reference toolbar): drag on the ImageViewer canvas — the first canvas in
    // the DOM, since the reference panel precedes the drawing panel.
    function addMaskViaUi(container: HTMLElement, from: number, to: number) {
      const canvas = container.querySelectorAll('canvas')[0];
      fireEvent.mouseDown(canvas, { clientX: from, clientY: from });
      fireEvent.mouseMove(canvas, { clientX: to, clientY: to });
      fireEvent.mouseUp(canvas, { clientX: to, clientY: to });
    }

    it('appears only with a fixed image and auto-enables on the first mask (0 → >0 only)', async () => {
      loadDraftMock.mockResolvedValueOnce(urlDraft());
      const { container } = render(<SplitLayout />);

      await waitFor(() => expect(showBtn()).toBeInTheDocument());

      fireEvent.click(container.querySelector('svg.lucide-square-dashed')!.closest('button')!);
      addMaskViaUi(container, 50, 150);
      await waitFor(() => expect(hideBtn()).toBeInTheDocument());

      // User turns it off, then adds a 2nd mask: no re-enable (1 → 2).
      fireEvent.click(hideBtn()!);
      expect(showBtn()).toBeInTheDocument();
      addMaskViaUi(container, 200, 300);
      expect(showBtn()).toBeInTheDocument();
      expect(hideBtn()).not.toBeInTheDocument();
    });

    it('auto-enables on the first mask when another tab owns the session lock', async () => {
      // Denied lock: panels mount without any draft restore, so
      // restoreCompleted never flips — the auto-enable must still work.
      sessionLockMock.status = 'denied';
      try {
        // A Pexels photo URL resolves through the mocked API (no image preload
        // in jsdom) and lands as a fixed image.
        getPhotoMock.mockResolvedValueOnce(pexelsPhoto(24680, 'Lock Tester'));
        const { container } = render(<SplitLayout />);
        await screen.findByText('Image File');
        fireEvent.change(screen.getByPlaceholderText(/https:\/\//i), {
          target: { value: 'https://www.pexels.com/photo/sample-24680/' },
        });
        fireEvent.click(screen.getByText('Load'));
        await waitFor(() => expect(showBtn()).toBeInTheDocument());

        fireEvent.click(container.querySelector('svg.lucide-square-dashed')!.closest('button')!);
        addMaskViaUi(container, 50, 150);
        await waitFor(() => expect(hideBtn()).toBeInTheDocument());
      } finally {
        sessionLockMock.status = 'acquired';
      }
    });

    it('is not offered for sources without a fixed image', async () => {
      render(<SplitLayout />);
      await screen.findByText('Image File');
      expect(showBtn()).not.toBeInTheDocument();
      expect(hideBtn()).not.toBeInTheDocument();
    });

    it('round-trips underlayEnabled through autosave', async () => {
      loadDraftMock.mockResolvedValueOnce(urlDraft({ underlayEnabled: true }));
      render(<SplitLayout />);

      await waitFor(() => expect(hideBtn()).toBeInTheDocument());
      saveDraftMock.mockClear();

      // Discrete toggle → immediate flush carrying the new value.
      fireEvent.click(hideBtn()!);
      await waitFor(() => expect(saveDraftMock).toHaveBeenCalled());
      expect(saveDraftMock.mock.calls.at(-1)![0].underlayEnabled).toBe(false);
    });

    it('honours a persisted false even when the restored draft has masks', async () => {
      loadDraftMock.mockResolvedValueOnce(
        urlDraft({
          underlayEnabled: false,
          guideState: {
            grid: { mode: 'none' },
            lines: [],
            masks: [{ id: 'mask-1', x: 0, y: 0, w: 50, h: 50 }],
            masksHidden: true,
          },
        }),
      );
      render(<SplitLayout />);

      await waitFor(() => expect(showBtn()).toBeInTheDocument());
      expect(hideBtn()).not.toBeInTheDocument();
    });
  });

  describe('autosave on reference change', () => {
    const saveDraftMock = vi.mocked(saveDraft);
    const loadDraftMock = vi.mocked(loadDraft);

    afterEach(() => {
      saveDraftMock.mockClear();
      loadDraftMock.mockResolvedValue(undefined);
    });

    it('writes the new reference to the draft immediately (no debounce wait)', async () => {
      loadDraftMock.mockResolvedValueOnce(undefined);
      render(<SplitLayout />);

      // Wait for restore to settle so suppressAutosaveRef is cleared.
      await waitFor(() => {
        expect(screen.getByText('Sketchfab')).toBeInTheDocument();
      });
      saveDraftMock.mockClear();

      fireEvent.click(screen.getByText('Sketchfab'));

      // Immediate flush: saveDraft must fire synchronously after the click,
      // well before the 2s debounce. If it doesn't, a fast reload would lose
      // the user's reference confirmation.
      await waitFor(
        () => {
          expect(saveDraftMock).toHaveBeenCalled();
        },
        { timeout: 500 },
      );

      const lastCall = saveDraftMock.mock.calls.at(-1)![0];
      expect(lastCall.source).toBe('sketchfab');
    });

    it('persists the updated reference info on a Pexels URL paste', async () => {
      getPhotoMock.mockResolvedValueOnce(pexelsPhoto(67890, 'Bob Photographer'));
      loadDraftMock.mockResolvedValueOnce(undefined);
      render(<SplitLayout />);

      await waitFor(() => {
        expect(screen.getByText('Sketchfab')).toBeInTheDocument();
      });
      saveDraftMock.mockClear();

      const urlInput = screen.getByPlaceholderText(/https:\/\//i) as HTMLInputElement;
      fireEvent.change(urlInput, {
        target: { value: 'https://www.pexels.com/photo/sample-67890/' },
      });
      fireEvent.click(screen.getByText('Load'));

      await waitFor(
        () => {
          const pexelsCalls = saveDraftMock.mock.calls.filter((c) => c[0].source === 'pexels');
          expect(pexelsCalls.length).toBeGreaterThan(0);
        },
        { timeout: 500 },
      );
    });

    it('does not depend on the 2s debounce timer firing (pure immediate-flush path)', async () => {
      // Use fake timers so the 2s changeVersion debounce *cannot* fire — only
      // the immediate flushVersion path can produce a saveDraft call. If this
      // test fails, the user's reported "reverts to previous value within 2s"
      // bug is real (the changeReference flushVersion bump isn't reaching
      // useAutosave's flush effect).
      vi.useFakeTimers({ shouldAdvanceTime: true });
      try {
        loadDraftMock.mockResolvedValueOnce(undefined);
        render(<SplitLayout />);

        await waitFor(() => {
          expect(screen.getByText('Sketchfab')).toBeInTheDocument();
        });
        saveDraftMock.mockClear();

        fireEvent.click(screen.getByText('Sketchfab'));

        // Drain microtasks (the flush effect's doSave is async). Do NOT advance
        // any timers — if save only fires after 2s of debounce, this assertion
        // will fail.
        await Promise.resolve();
        await Promise.resolve();
        await Promise.resolve();

        expect(saveDraftMock).toHaveBeenCalled();
        const args = saveDraftMock.mock.calls.at(-1)![0];
        expect(args.source).toBe('sketchfab');
      } finally {
        vi.useRealTimers();
      }
    });
  });

  describe('gesture-drawing session', () => {
    const loadDraftMock = vi.mocked(loadDraft);
    const saveDrawingMock = vi.mocked(saveDrawing);

    beforeEach(() => {
      saveDrawingMock.mockReset().mockResolvedValue(1);
      searchPhotosMock.mockReset();
      // Always return a small page; tests that need exhaustion vary the next_page.
      searchPhotosMock.mockResolvedValue({
        photos: [pexelsPhoto(1001, 'Sess Alice'), pexelsPhoto(1002, 'Sess Bob')],
        page: 1,
        per_page: 24,
        total_results: 2,
        next_page: undefined,
      });
      // Pexels API key required by the searcher's "browse" mode rendering.
      localStorage.setItem('pexelsApiKey', 'test-key');
    });

    afterEach(() => {
      localStorage.removeItem('pexelsApiKey');
      localStorage.removeItem('pexels.gestureSessionDuration');
      loadDraftMock.mockResolvedValue(undefined);
    });

    /** Helper: open Pexels source, run a search, and return the rendered container. */
    async function openPexelsSearch(query: string) {
      // Wait for source picker (panels mount post-restore).
      await screen.findByText('Pexels');
      fireEvent.click(screen.getByText('Pexels'));
      const input = await screen.findByPlaceholderText(/Search photos/i);
      fireEvent.change(input, { target: { value: query } });
      fireEvent.keyDown(input, { key: 'Enter' });
      await screen.findByText('Sess Alice');
    }

    it('shows the Start session control on Pexels search results', async () => {
      render(<SplitLayout />);
      await openPexelsSearch('pose');
      expect(screen.getByRole('button', { name: /start session/i })).toBeInTheDocument();
      // Default duration buttons are present.
      expect(screen.getByRole('button', { name: '30s' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: '2 min' })).toBeInTheDocument();
    });

    it('mounts the HUD on session start and unmounts it on Exit', async () => {
      render(<SplitLayout />);
      await openPexelsSearch('pose');

      fireEvent.click(screen.getByRole('button', { name: /start session/i }));

      // HUD appears with countdown controls.
      const hud = await screen.findByTestId('gesture-hud');
      expect(hud).toBeInTheDocument();
      // Pause + Skip + Exit are all present.
      expect(screen.getByLabelText('Pause')).toBeInTheDocument();
      expect(screen.getByLabelText('Skip')).toBeInTheDocument();
      const exitBtn = screen.getByLabelText('Exit session');
      expect(exitBtn).toBeInTheDocument();

      fireEvent.click(exitBtn);

      await waitFor(() => {
        expect(screen.queryByTestId('gesture-hud')).not.toBeInTheDocument();
      });
    });

    it('Skip discards the current pose without calling saveDrawing', async () => {
      render(<SplitLayout />);
      await openPexelsSearch('pose');

      fireEvent.click(screen.getByRole('button', { name: /start session/i }));
      await screen.findByTestId('gesture-hud');

      const skipBtn = screen.getByLabelText('Skip');
      await act(async () => {
        fireEvent.click(skipBtn);
      });

      // Skip path: no save fires (drawing was empty anyway, but the contract
      // is "skip never saves regardless of stroke state").
      expect(saveDrawingMock).not.toHaveBeenCalled();
      // HUD is still active for the next pose.
      expect(screen.getByTestId('gesture-hud')).toBeInTheDocument();
    });
  });
});
