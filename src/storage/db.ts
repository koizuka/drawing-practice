import Dexie, { type EntityTable } from 'dexie';
import type { Stroke } from '../drawing/types';
import type { StoredDocFields } from '../drawing/docState';
import type { TraceSnapshot } from '../trace/types';
import type { GuideLine, GridSettings, MaskRect } from '../guides/types';
import type { ReferenceInfo, ReferenceSource } from '../types';
import type { PexelsLastSearch, PexelsOrientationFilter } from '../utils/pexels';
import type {
  SketchfabCategorySlug,
  SketchfabSearchContext,
  SketchfabTimeFilter,
} from '../utils/sketchfab';
import type { PoseJson } from '../pose/poseTypes';

/**
 * Stroke / guide-line coordinate system version.
 * - Missing or 1 — legacy: world origin = image top-left for image references
 *   (or LOGICAL top-left for YouTube). Strokes/guides need a one-time shift to
 *   the new convention when loaded against a known content size.
 * - 2 — current: world origin = grid center (image / logical-content center).
 *   Free-drawing-only records (source === 'none') are version-agnostic — the
 *   convention is identical for them — but new writes always tag them as v2.
 */
export const COORD_VERSION_CURRENT = 2;

export interface DrawingRecord extends StoredDocFields {
  id?: number;
  strokes: Stroke[];
  // layers / activeLayerId / frames / currentFrameId / fps: see StoredDocFields
  // (src/drawing/docState.ts). Each part is absent while at its default.
  thumbnail: string; // data URL (PNG)
  referenceInfo: string; // legacy: plain string description
  reference?: ReferenceInfo; // structured reference info (v2)
  trace?: TraceSnapshot;
  createdAt: Date;
  elapsedMs: number; // drawing time in milliseconds
  /** See COORD_VERSION_CURRENT. */
  coordVersion?: number;
}

export interface SessionDraft extends StoredDocFields {
  id: 1; // singleton
  strokes: Stroke[];
  redoStack: Stroke[];
  elapsedMs: number;
  source: ReferenceSource;
  referenceInfo: ReferenceInfo | null;
  trace?: TraceSnapshot;
  referenceImageData: string | null; // base64 data URL for images that don't survive reload
  guideState: {
    grid: GridSettings;
    lines: GuideLine[];
    /** Reference masks (see GuideState.masks). Optional for back-compat. */
    masks?: MaskRect[];
    /** Absent ≡ true (masks hidden). */
    masksHidden?: boolean;
  };
  /** Reference panel collapsed (free-drawing layout). Optional for back-compat. */
  referenceCollapsed?: boolean;
  /**
   * Camera state (viewing center in world coords + zoom multiplier + drawing
   * panel rotation in radians). Restored on reload so pan/zoom/rotation
   * survives across sessions. Optional for back-compat with drafts written
   * before this field existed; `rotation` absent ≡ 0 (pre-rotation drafts).
   */
  camera?: { viewCenterX: number; viewCenterY: number; zoom: number; rotation?: number };
  // Layers / frames: inherited optional StoredDocFields (absent ≡ defaults).
  /** Drawing panel flipped horizontally. Optional for back-compat. */
  flipped?: boolean;
  /**
   * Faint reference underlay on the drawing canvas (drawing-panel view
   * preference, like `flipped`). Optional for back-compat; absent ≡ false.
   */
  underlayEnabled?: boolean;
  /**
   * Whether the in-memory strokes had unsaved changes (relative to the last
   * gallery save) at autosave time. Used to restore the save-button enabled
   * state across reload — `false` means a reload immediately after a gallery
   * save shouldn't re-enable Save and risk a duplicate. Optional for
   * back-compat with drafts from before this field existed (defaults to
   * dirty=true so the user can still save).
   */
  gallerySaveDirty?: boolean;
  updatedAt: Date;
  /** See COORD_VERSION_CURRENT. */
  coordVersion?: number;
}

export type UrlHistoryType = 'youtube' | 'pexels' | 'url' | 'image' | 'sketchfab';

export interface UrlHistoryEntry {
  url: string;
  type: UrlHistoryType;
  title?: string;
  lastUsedAt: Date;
  /** Display name for 'image' entries (original file name). */
  fileName?: string;
  /** Resized reference bytes for 'image' entries; see resizeImageForHistory. */
  imageBlob?: Blob;
  /**
   * Small remote thumbnail URL for the dropdown preview. Used by 'pexels'
   * (photo.src.tiny) and 'sketchfab' (resized screenshot data URL or model
   * thumbnail CDN URL). 'youtube' derives its thumbnail from the video id at
   * render time, 'url' uses the entry url itself, and 'image' uses imageBlob.
   */
  thumbnailUrl?: string;
  /**
   * For 'pexels' entries: the search query + orientation that produced this
   * photo when it was selected. Restored when the entry is re-opened so
   * "back to search" returns to the originating search context.
   */
  pexelsSearchContext?: PexelsLastSearch;
  /**
   * For 'sketchfab' entries: the search query + timeFilter + category in
   * effect when this model was Fix-Angled. Restored when the entry is
   * re-opened so the searcher returns to the originating context.
   */
  sketchfabSearchContext?: SketchfabSearchContext;
}

export interface PexelsSearchHistoryEntry {
  /** Dedup key: query.trim().toLowerCase(). */
  key: string;
  /** Display form (preserves the user's original casing). */
  query: string;
  orientation: PexelsOrientationFilter;
  lastUsedAt: Date;
}

export interface SketchfabSearchHistoryEntry {
  /** Dedup key: `${query.trim().toLowerCase()}|${category ?? ''}`. */
  key: string;
  /** Display form (preserves the user's original casing). */
  query: string;
  category?: SketchfabCategorySlug;
  timeFilter: SketchfabTimeFilter;
  lastUsedAt: Date;
}

// Scope database name by deploy path so PR previews don't share data.
// Keep the original name for the main deployment to preserve existing data.
const DB_BASE_NAME = 'DrawingPracticeDB';
const PR_DB_PREFIX = `${DB_BASE_NAME}_`;
const basePath = import.meta.env.BASE_URL ?? '/';
const isMainDeployment = basePath === '/' || basePath === '/drawing-practice/';
const dbName = isMainDeployment ? DB_BASE_NAME : `${PR_DB_PREFIX}${basePath}`;

export interface PoseAssetRecord {
  /** Single-record table: always 'userVrm' (latest user-loaded model only). */
  id: string;
  blob: Blob;
  fileName: string;
  updatedAt: Date;
}

export interface PoseHistoryRecord {
  id?: number;
  /** Sanitized semantic pose as committed to referenceInfo at generation time. */
  pose: PoseJson;
  /** Request-time hint (doubles as the display title). */
  hint?: string;
  /**
   * Small JPEG screenshot of the posed mannequin captured at commit time.
   * Best-effort — absent when the 3D viewer wasn't ready (e.g. hint-only
   * generation racing the VRM load).
   */
  thumbnail?: Blob;
  createdAt: Date;
  /**
   * LRU ordering key: initialized to createdAt, bumped when the entry is
   * re-applied from the history popover. Listing and eviction both use this,
   * so re-using a pose protects it from eviction.
   */
  lastUsedAt: Date;
}

const db = new Dexie(dbName) as Dexie & {
  drawings: EntityTable<DrawingRecord, 'id'>;
  session: EntityTable<SessionDraft, 'id'>;
  urlHistory: EntityTable<UrlHistoryEntry, 'url'>;
  pexelsSearchHistory: EntityTable<PexelsSearchHistoryEntry, 'key'>;
  sketchfabSearchHistory: EntityTable<SketchfabSearchHistoryEntry, 'key'>;
  poseAssets: EntityTable<PoseAssetRecord, 'id'>;
  poseHistory: EntityTable<PoseHistoryRecord, 'id'>;
};

db.version(1).stores({
  drawings: '++id, createdAt',
});

db.version(2).stores({
  drawings: '++id, createdAt',
});

db.version(3).stores({
  drawings: '++id, createdAt',
  session: 'id',
});

db.version(4).stores({
  drawings: '++id, createdAt',
  session: 'id',
  urlHistory: 'url, lastUsedAt',
});

// v5: no index change — anchors the additive fileName/imageBlob fields on
// UrlHistoryEntry so future schema diffs are easy to track.
db.version(5).stores({
  drawings: '++id, createdAt',
  session: 'id',
  urlHistory: 'url, lastUsedAt',
});

// v6: no index change — anchors the additive thumbnailUrl field on
// UrlHistoryEntry (used for the dropdown preview thumbnail).
db.version(6).stores({
  drawings: '++id, createdAt',
  session: 'id',
  urlHistory: 'url, lastUsedAt',
});

// v7: no index change — anchors the additive pexelsSearchContext field on
// UrlHistoryEntry (per-photo Pexels search context restoration).
db.version(7).stores({
  drawings: '++id, createdAt',
  session: 'id',
  urlHistory: 'url, lastUsedAt',
});

// v8: adds the pexelsSearchHistory table for the multi-entry search history
// dropdown (deduped by lowercased query, ordered by lastUsedAt desc).
db.version(8).stores({
  drawings: '++id, createdAt',
  session: 'id',
  urlHistory: 'url, lastUsedAt',
  pexelsSearchHistory: 'key, lastUsedAt',
});

// v9: adds the sketchfabSearchHistory table (same shape as pexels) and anchors
// the additive UrlHistoryEntry.sketchfabSearchContext field for sketchfab URL
// history entries.
db.version(9).stores({
  drawings: '++id, createdAt',
  session: 'id',
  urlHistory: 'url, lastUsedAt',
  pexelsSearchHistory: 'key, lastUsedAt',
  sketchfabSearchHistory: 'key, lastUsedAt',
});

// v10: no index change — anchors the additive SessionDraft.referenceCollapsed
// field (free-drawing layout state).
db.version(10).stores({
  drawings: '++id, createdAt',
  session: 'id',
  urlHistory: 'url, lastUsedAt',
  pexelsSearchHistory: 'key, lastUsedAt',
  sketchfabSearchHistory: 'key, lastUsedAt',
});

// v11: no index change — anchors the additive coordVersion field on
// DrawingRecord and SessionDraft. Tracks the stroke/guide coord-system
// convention (legacy = image-top-left; v2 = grid-center). Stored records
// without coordVersion are treated as legacy and lazy-migrated on load —
// see SplitLayout.handleReferenceImageSize / storage/coordMigration.ts.
db.version(11).stores({
  drawings: '++id, createdAt',
  session: 'id',
  urlHistory: 'url, lastUsedAt',
  pexelsSearchHistory: 'key, lastUsedAt',
  sketchfabSearchHistory: 'key, lastUsedAt',
});

// v12: no index change — anchors the additive `camera` field on SessionDraft
// (persisted view-transform camera state so pan/zoom survives reload).
db.version(12).stores({
  drawings: '++id, createdAt',
  session: 'id',
  urlHistory: 'url, lastUsedAt',
  pexelsSearchHistory: 'key, lastUsedAt',
  sketchfabSearchHistory: 'key, lastUsedAt',
});

// v13: no index change — anchors the additive `flipped` field on SessionDraft
// (persisted horizontal-flip toggle state).
db.version(13).stores({
  drawings: '++id, createdAt',
  session: 'id',
  urlHistory: 'url, lastUsedAt',
  pexelsSearchHistory: 'key, lastUsedAt',
  sketchfabSearchHistory: 'key, lastUsedAt',
});

// v14: no index change — anchors the additive `gallerySaveDirty` field on
// SessionDraft (persisted dirty-since-last-gallery-save flag, used to keep
// the Save button correctly disabled across reload after a save).
db.version(14).stores({
  drawings: '++id, createdAt',
  session: 'id',
  urlHistory: 'url, lastUsedAt',
  pexelsSearchHistory: 'key, lastUsedAt',
  sketchfabSearchHistory: 'key, lastUsedAt',
});

// v15: adds the poseAssets table (user-loaded VRM mannequin Blob, single
// 'userVrm' record) and anchors the additive 'pose' ReferenceInfo variant
// (vrmId / imageUrl / pose / hint) stored inside session.referenceInfo and
// drawings.reference.
db.version(15).stores({
  drawings: '++id, createdAt',
  session: 'id',
  urlHistory: 'url, lastUsedAt',
  pexelsSearchHistory: 'key, lastUsedAt',
  sketchfabSearchHistory: 'key, lastUsedAt',
  poseAssets: 'id',
});

// v16: adds the poseHistory table — every successful pose generation is
// recorded (pose JSON + hint + small screenshot) so good poses can be
// re-applied to the mannequin later, capped at POSE_HISTORY_LIMIT via
// historyEviction (LRU by lastUsedAt — re-applying an entry bumps it).
db.version(16).stores({
  drawings: '++id, createdAt',
  session: 'id',
  urlHistory: 'url, lastUsedAt',
  pexelsSearchHistory: 'key, lastUsedAt',
  sketchfabSearchHistory: 'key, lastUsedAt',
  poseAssets: 'id',
  poseHistory: '++id, lastUsedAt',
});

// v17: no index change — anchors the additive 'perspective' GridSettings
// field ({ yaw, pitch, strength, centerX, centerY }) and the 'perspective'
// GridMode stored inside session.guideState.grid. Old drafts lack the field
// and are healed by migrateGridSettings on restore.
// (no v18) the additive, optional session.guideState.masks / masksHidden
// fields (reference masks) need no index change and no version bump either:
// old drafts simply lack them and GuideManager.importState heals absence /
// garbage via sanitizeMasks (absent masksHidden ≡ true).
// Likewise the additive, optional session.underlayEnabled flag (reference
// underlay on the drawing canvas) needs no bump: absent ≡ false on restore.
// Drawing layers (session.layers / activeLayerId, drawings.layers, and the
// per-stroke optional layerId) are additive and unindexed too: absent ≡ the
// single default layer, healed by sanitizeLayerState on load. Same for
// animation frames (frames / currentFrameId / fps on both tables, per-stroke
// frameId): absent ≡ one default frame, healed by sanitizeFrameState.
// Optional trace snapshots on drafts and drawings are also unindexed.
db.version(17).stores({
  drawings: '++id, createdAt',
  session: 'id',
  urlHistory: 'url, lastUsedAt',
  pexelsSearchHistory: 'key, lastUsedAt',
  sketchfabSearchHistory: 'key, lastUsedAt',
  poseAssets: 'id',
  poseHistory: '++id, lastUsedAt',
});

export { db };

/**
 * Delete IndexedDB databases left behind by closed PR previews.
 * Called on main deployment startup only.
 */
export async function cleanupStalePrDatabases(): Promise<void> {
  if (!isMainDeployment) return;
  if (typeof globalThis.indexedDB === 'undefined') return;
  if (typeof indexedDB.databases !== 'function') return;

  try {
    const allDbs = await indexedDB.databases();
    for (const { name } of allDbs) {
      if (name && name.startsWith(PR_DB_PREFIX)) {
        indexedDB.deleteDatabase(name);
      }
    }
  } catch {
    // indexedDB.databases() may not be available in all browsers
  }
}
