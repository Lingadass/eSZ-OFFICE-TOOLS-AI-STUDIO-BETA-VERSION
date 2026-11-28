import {create} from 'zustand';
import {
  type HistoryState,
  canRedo,
  canUndo,
  createHistory,
  pushHistory,
  redoHistory,
  undoHistory,
} from '../../core/workspace/history';
import {getSetting, setSetting} from '../../core/storage/fileRepository';
import type {
  PdfAnnotationItem,
  PdfAnnotationItemTool,
  PdfAnnotationReply,
  PdfAnnotationStatus,
  PdfAnnotationTool,
  PdfCustomStamp,
  PdfImageEditItem,
  PdfMeasureScale,
  PdfPoint,
  PdfTextEditItem,
  PdfToolDefaultStyle,
} from './pdfTypes';
import {migratePdfAnnotation} from './pdfTypes';
import {distancePointToPolyline, getDefaultPointsPerUnit} from './pdfCoordUtils';

const TOOL_DEFAULTS_SETTING_KEY = 'pdf_edit_tool_defaults_v1';
const CUSTOM_STAMPS_SETTING_KEY = 'pdf_custom_stamps_v1';
const AUTHOR_SETTING_KEY = 'pdf_edit_author_v1';
const STYLUS_FIRST_SETTING_KEY = 'pdf_stylus_first_v1';

export interface PdfEditSnapshot {
  annotations: PdfAnnotationItem[];
  textEdits: PdfTextEditItem[];
  imageEdits: PdfImageEditItem[];
}

export interface PdfDocumentEditState {
  history: HistoryState<PdfEditSnapshot>;
  selectedIds: string[];
  activeTextEditId: string | null;
  activeImageEditId: string | null;
  activeTool: PdfAnnotationTool;
  clipboard: PdfAnnotationItem[];
  formatPainterStyle: Partial<PdfAnnotationItem> | null;
  smoothing: number;
  measureScale: PdfMeasureScale;
  pendingStamp: {
    name: string;
    label: string;
    color: string;
    isDynamic?: boolean;
    imageDataUrl?: string;
  };
  pendingImageDataUrl: string | null;
  dirty: boolean;
  hydratedFromPdf: boolean;
}

const DEFAULT_BASE_STYLE: PdfToolDefaultStyle = {
  color: '#1D4ED8',
  fillColor: 'transparent',
  strokeColor: '#1D4ED8',
  opacity: 1,
  strokeWidth: 2,
  strokeStyle: 'solid',
  lineEndStart: 'none',
  lineEndEnd: 'none',
  fontFamily: 'Liberation Sans',
  fontSize: 13,
  bold: false,
  italic: false,
  underline: false,
  align: 'left',
  lineHeight: 1.35,
  borderRadius: 0,
  blendMode: 'normal',
};

export function getDefaultStyleForTool(
  tool: PdfAnnotationTool,
  overrides?: Record<string, Partial<PdfToolDefaultStyle>>,
): PdfToolDefaultStyle {
  let preset: Partial<PdfToolDefaultStyle> = {};
  if (tool === 'highlight') {
    preset = {color: '#FACC15', fillColor: '#FACC15', strokeColor: 'transparent', opacity: 0.38, blendMode: 'multiply'};
  } else if (tool === 'highlighter-pen') {
    preset = {color: '#FACC15', strokeColor: '#FACC15', opacity: 0.38, strokeWidth: 14, blendMode: 'multiply'};
  } else if (tool === 'underline') {
    preset = {color: '#1D4ED8', strokeColor: '#1D4ED8', strokeWidth: 2};
  } else if (tool === 'strikethrough') {
    preset = {color: '#DC2626', strokeColor: '#DC2626', strokeWidth: 2};
  } else if (tool === 'squiggly') {
    preset = {color: '#DC2626', strokeColor: '#DC2626', strokeWidth: 1.8};
  } else if (tool === 'sticky') {
    preset = {color: '#D97706', fillColor: '#FEF08A', strokeColor: '#D97706', fontSize: 12};
  } else if (tool === 'arrow') {
    preset = {color: '#DC2626', strokeColor: '#DC2626', strokeWidth: 2.5, lineEndEnd: 'arrow'};
  } else if (tool === 'line') {
    preset = {color: '#1D4ED8', strokeColor: '#1D4ED8', strokeWidth: 2};
  } else if (tool === 'rounded-rect') {
    preset = {color: '#1D4ED8', strokeColor: '#1D4ED8', fillColor: 'transparent', borderRadius: 10};
  } else if (tool === 'cloud') {
    preset = {color: '#DC2626', strokeColor: '#DC2626', fillColor: 'transparent', strokeWidth: 2};
  } else if (tool === 'text') {
    preset = {color: '#0F172A', strokeColor: 'transparent', fillColor: 'transparent', fontFamily: 'Liberation Sans', fontSize: 13};
  } else if (tool === 'callout') {
    preset = {color: '#0F172A', strokeColor: '#1D4ED8', fillColor: '#FFFFFF', fontFamily: 'Liberation Sans', fontSize: 12, lineEndEnd: 'arrow'};
  } else if (tool === 'stamp') {
    preset = {color: '#15803D', strokeColor: '#15803D', opacity: 0.9, strokeWidth: 2};
  } else if (tool === 'redact') {
    preset = {color: '#000000', fillColor: '#000000', strokeColor: '#EF4444', opacity: 1};
  } else if (tool === 'link') {
    preset = {color: '#2563EB', strokeColor: '#2563EB', fillColor: '#DBEAFE', opacity: 0.25, strokeWidth: 1.5, strokeStyle: 'dashed'};
  } else if (tool === 'measure-distance' || tool === 'measure-area') {
    preset = {color: '#7C3AED', strokeColor: '#7C3AED', fillColor: '#EDE9FE', opacity: 0.85, strokeWidth: 2};
  } else if (tool === 'add-text') {
    preset = {color: '#0F172A', strokeColor: 'transparent', fillColor: 'transparent', fontFamily: 'Liberation Sans', fontSize: 13};
  } else if (tool === 'whiteout') {
    preset = {color: '#FFFFFF', fillColor: '#FFFFFF', strokeColor: 'transparent', opacity: 1, strokeWidth: 1};
  }

  return {
    ...DEFAULT_BASE_STYLE,
    ...preset,
    ...(overrides?.[tool] ?? {}),
  };
}

function createInitialDocState(): PdfDocumentEditState {
  return {
    history: createHistory<PdfEditSnapshot>(
      {annotations: [], textEdits: [], imageEdits: []},
      150, // >= 100 steps required by Phase 0 spec
    ),
    selectedIds: [],
    activeTextEditId: null,
    activeImageEditId: null,
    activeTool: 'select',
    clipboard: [],
    formatPainterStyle: null,
    smoothing: 45,
    measureScale: {pointsPerUnit: getDefaultPointsPerUnit('mm'), unit: 'mm'},
    pendingStamp: {name: 'Approved', label: 'APPROVED', color: '#15803D', isDynamic: false},
    pendingImageDataUrl: null,
    dirty: false,
    hydratedFromPdf: false,
  };
}

function makeUid(prefix: string): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

function cloneSnapshot(snap: PdfEditSnapshot): PdfEditSnapshot {
  return {
    annotations: snap.annotations.map((a) => ({
      ...a,
      points: a.points ? a.points.map((p) => ({...p})) : undefined,
      quadPoints: a.quadPoints ? a.quadPoints.map((q) => [...q] as typeof q) : undefined,
      replies: a.replies ? a.replies.map((r) => ({...r})) : [],
      leaderPoints: a.leaderPoints ? a.leaderPoints.map((p) => ({...p})) : undefined,
      startPoint: a.startPoint ? {...a.startPoint} : undefined,
      endPoint: a.endPoint ? {...a.endPoint} : undefined,
      linkTarget: a.linkTarget ? {...a.linkTarget} : undefined,
      crop: a.crop ? {...a.crop} : undefined,
      measureScale: a.measureScale ? {...a.measureScale} : undefined,
    })),
    textEdits: snap.textEdits.map((t) => ({...t, originalBbox: {...t.originalBbox}})),
    imageEdits: snap.imageEdits.map((i) => ({...i, originalBbox: {...i.originalBbox}})),
  };
}

interface PdfEditStoreState {
  docs: Record<string, PdfDocumentEditState>;
  toolDefaults: Record<string, Partial<PdfToolDefaultStyle>>;
  customStamps: PdfCustomStamp[];
  authorName: string;
  stylusFirstMode: boolean;
  prefsLoaded: boolean;

  loadPersistedPrefs: () => Promise<void>;
  setAuthorName: (name: string) => void;
  setStylusFirstMode: (enabled: boolean) => void;
  updateToolDefault: (tool: PdfAnnotationTool, patch: Partial<PdfToolDefaultStyle>) => void;
  addCustomStamp: (stamp: Omit<PdfCustomStamp, 'id' | 'createdAt'>) => PdfCustomStamp;
  deleteCustomStamp: (stampId: string) => void;

  ensureDoc: (fileId: string) => PdfDocumentEditState;
  resetDoc: (fileId: string) => void;
  hydratePdfAnnotations: (fileId: string, annotations: PdfAnnotationItem[]) => void;

  setActiveTool: (fileId: string, tool: PdfAnnotationTool) => void;
  setSmoothing: (fileId: string, smoothing: number) => void;
  setMeasureScale: (fileId: string, scale: PdfMeasureScale) => void;
  setPendingStamp: (fileId: string, stamp: PdfDocumentEditState['pendingStamp']) => void;
  setPendingImageDataUrl: (fileId: string, dataUrl: string | null) => void;
  markClean: (fileId: string) => void;

  // Selection commands
  selectIds: (fileId: string, ids: string[]) => void;
  toggleSelectId: (fileId: string, id: string) => void;
  selectAllOnPage: (fileId: string, pageIndex: number) => void;
  clearSelection: (fileId: string) => void;

  // Undoable annotation commands
  addAnnotation: (fileId: string, raw: Partial<PdfAnnotationItem> & {pageIndex: number; tool: PdfAnnotationItemTool}) => PdfAnnotationItem;
  addAnnotations: (fileId: string, items: Array<Partial<PdfAnnotationItem> & {pageIndex: number; tool: PdfAnnotationItemTool}>) => PdfAnnotationItem[];
  updateAnnotation: (fileId: string, id: string, patch: Partial<PdfAnnotationItem>, recordHistory?: boolean) => void;
  updateAnnotationsBatch: (fileId: string, patches: Array<{id: string; patch: Partial<PdfAnnotationItem>}>, recordHistory?: boolean) => void;
  commitTransientSnapshot: (fileId: string, beforeAnnotations: PdfAnnotationItem[]) => void;
  deleteAnnotations: (fileId: string, ids: string[]) => void;
  replaceAnnotations: (fileId: string, nextAnnotations: PdfAnnotationItem[], recordHistory?: boolean) => void;

  // Clipboard & transform commands
  copySelected: (fileId: string) => number;
  cutSelected: (fileId: string) => number;
  pasteClipboard: (fileId: string, targetPageIndex: number) => PdfAnnotationItem[];
  duplicateSelected: (fileId: string) => PdfAnnotationItem[];
  nudgeSelected: (fileId: string, dxNorm: number, dyNorm: number) => void;
  toggleLockSelected: (fileId: string) => void;
  reorderZIndex: (fileId: string, ids: string[], direction: 'front' | 'back' | 'forward' | 'backward') => void;
  groupSelected: (fileId: string) => void;
  ungroupSelected: (fileId: string) => void;

  // Style transfer commands
  applyStyleToSimilar: (fileId: string, sourceId: string) => number;
  pickFormatPainter: (fileId: string, sourceId: string) => void;
  applyFormatPainter: (fileId: string, targetId: string) => boolean;
  cancelFormatPainter: (fileId: string) => void;

  // Comment thread commands
  addReply: (fileId: string, annId: string, text: string, authorOverride?: string) => PdfAnnotationReply | null;
  setAnnotationStatus: (fileId: string, annId: string, status: PdfAnnotationStatus) => void;

  // Stroke-level eraser command
  eraseStrokeAt: (fileId: string, pageIndex: number, pt: PdfPoint, radiusNorm?: number) => boolean;

  // Phase 2: Existing PDF text & image edit commands (all undoable)
  selectTextEdit: (fileId: string, id: string | null) => void;
  upsertTextEdit: (fileId: string, item: PdfTextEditItem, recordHistory?: boolean) => void;
  deleteTextEdit: (fileId: string, id: string) => void;
  clearTextEdits: (fileId: string, recordHistory?: boolean) => void;

  selectImageEdit: (fileId: string, id: string | null) => void;
  upsertImageEdit: (fileId: string, item: PdfImageEditItem, recordHistory?: boolean) => void;
  deleteImageEdit: (fileId: string, id: string) => void;
  clearImageEdits: (fileId: string, recordHistory?: boolean) => void;

  // Undo / Redo
  undo: (fileId: string) => boolean;
  redo: (fileId: string) => boolean;
  canUndoDoc: (fileId: string) => boolean;
  canRedoDoc: (fileId: string) => boolean;
}

function getOrCreateDoc(docs: Record<string, PdfDocumentEditState>, fileId: string): PdfDocumentEditState {
  return docs[fileId] ?? createInitialDocState();
}

export const useEditStore = create<PdfEditStoreState>((set, get) => ({
  docs: {},
  toolDefaults: {},
  customStamps: [],
  authorName: 'Local User',
  stylusFirstMode: false,
  prefsLoaded: false,

  loadPersistedPrefs: async () => {
    if (get().prefsLoaded) return;
    try {
      const [rawDefaults, rawStamps, rawAuthor, rawStylusFirst] = await Promise.all([
        getSetting<string>(TOOL_DEFAULTS_SETTING_KEY, ''),
        getSetting<string>(CUSTOM_STAMPS_SETTING_KEY, ''),
        getSetting<string>(AUTHOR_SETTING_KEY, 'Local User'),
        getSetting<boolean>(STYLUS_FIRST_SETTING_KEY, false),
      ]);
      const parsedDefaults = rawDefaults ? (JSON.parse(rawDefaults) as Record<string, Partial<PdfToolDefaultStyle>>) : {};
      const parsedStamps = rawStamps ? (JSON.parse(rawStamps) as PdfCustomStamp[]) : [];
      set({
        toolDefaults: typeof parsedDefaults === 'object' && parsedDefaults ? parsedDefaults : {},
        customStamps: Array.isArray(parsedStamps) ? parsedStamps : [],
        authorName: typeof rawAuthor === 'string' && rawAuthor.trim() ? rawAuthor : 'Local User',
        stylusFirstMode: Boolean(rawStylusFirst),
        prefsLoaded: true,
      });
    } catch {
      set({prefsLoaded: true});
    }
  },

  setAuthorName: (name) => {
    const clean = name.trim() || 'Local User';
    set({authorName: clean});
    void setSetting(AUTHOR_SETTING_KEY, clean).catch(() => undefined);
  },

  setStylusFirstMode: (enabled) => {
    const clean = Boolean(enabled);
    set({stylusFirstMode: clean});
    void setSetting(STYLUS_FIRST_SETTING_KEY, clean).catch(() => undefined);
  },

  updateToolDefault: (tool, patch) => {
    set((state) => {
      const next = {
        ...state.toolDefaults,
        [tool]: {
          ...(state.toolDefaults[tool] ?? {}),
          ...patch,
        },
      };
      void setSetting(TOOL_DEFAULTS_SETTING_KEY, JSON.stringify(next)).catch(() => undefined);
      return {toolDefaults: next};
    });
  },

  addCustomStamp: (stamp) => {
    const created: PdfCustomStamp = {
      ...stamp,
      id: makeUid('stamp'),
      createdAt: Date.now(),
    };
    set((state) => {
      const next = [created, ...state.customStamps].slice(0, 40);
      void setSetting(CUSTOM_STAMPS_SETTING_KEY, JSON.stringify(next)).catch(() => undefined);
      return {customStamps: next};
    });
    return created;
  },

  deleteCustomStamp: (stampId) => {
    set((state) => {
      const next = state.customStamps.filter((s) => s.id !== stampId);
      void setSetting(CUSTOM_STAMPS_SETTING_KEY, JSON.stringify(next)).catch(() => undefined);
      return {customStamps: next};
    });
  },

  ensureDoc: (fileId) => {
    const existing = get().docs[fileId];
    if (existing) return existing;
    const fresh = createInitialDocState();
    set((state) => ({docs: {...state.docs, [fileId]: fresh}}));
    return fresh;
  },

  resetDoc: (fileId) => {
    set((state) => ({
      docs: {
        ...state.docs,
        [fileId]: createInitialDocState(),
      },
    }));
  },

  hydratePdfAnnotations: (fileId, annotations) => {
    const migrated = annotations.map((a, i) => migratePdfAnnotation(a, i + 1));
    set((state) => {
      const doc = getOrCreateDoc(state.docs, fileId);
      return {
        docs: {
          ...state.docs,
          [fileId]: {
            ...doc,
            history: createHistory<PdfEditSnapshot>(
              {
                annotations: migrated,
                textEdits: doc.history.present.textEdits,
                imageEdits: doc.history.present.imageEdits,
              },
              150,
            ),
            selectedIds: [],
            dirty: false,
            hydratedFromPdf: true,
          },
        },
      };
    });
  },

  setActiveTool: (fileId, tool) => {
    set((state) => {
      const doc = getOrCreateDoc(state.docs, fileId);
      return {
        docs: {
          ...state.docs,
          [fileId]: {
            ...doc,
            activeTool: tool,
            formatPainterStyle: tool === 'select' ? doc.formatPainterStyle : null,
          },
        },
      };
    });
  },

  setSmoothing: (fileId, smoothing) => {
    set((state) => {
      const doc = getOrCreateDoc(state.docs, fileId);
      return {
        docs: {
          ...state.docs,
          [fileId]: {...doc, smoothing: Math.max(0, Math.min(100, smoothing))},
        },
      };
    });
  },

  setMeasureScale: (fileId, scale) => {
    set((state) => {
      const doc = getOrCreateDoc(state.docs, fileId);
      return {
        docs: {
          ...state.docs,
          [fileId]: {...doc, measureScale: scale},
        },
      };
    });
  },

  setPendingStamp: (fileId, stamp) => {
    set((state) => {
      const doc = getOrCreateDoc(state.docs, fileId);
      return {
        docs: {
          ...state.docs,
          [fileId]: {...doc, pendingStamp: stamp},
        },
      };
    });
  },

  setPendingImageDataUrl: (fileId, dataUrl) => {
    set((state) => {
      const doc = getOrCreateDoc(state.docs, fileId);
      return {
        docs: {
          ...state.docs,
          [fileId]: {...doc, pendingImageDataUrl: dataUrl},
        },
      };
    });
  },

  markClean: (fileId) => {
    set((state) => {
      const doc = getOrCreateDoc(state.docs, fileId);
      return {docs: {...state.docs, [fileId]: {...doc, dirty: false}}};
    });
  },

  selectIds: (fileId, ids) => {
    set((state) => {
      const doc = getOrCreateDoc(state.docs, fileId);
      // Expand selection to full groups if any selected item belongs to a group
      const anns = doc.history.present.annotations;
      const expanded = new Set<string>(ids);
      for (const id of ids) {
        const item = anns.find((a) => a.id === id);
        if (item?.groupId) {
          for (const mate of anns) {
            if (mate.groupId === item.groupId) expanded.add(mate.id);
          }
        }
      }
      return {
        docs: {
          ...state.docs,
          [fileId]: {...doc, selectedIds: Array.from(expanded)},
        },
      };
    });
  },

  toggleSelectId: (fileId, id) => {
    const doc = getOrCreateDoc(get().docs, fileId);
    const exists = doc.selectedIds.includes(id);
    const next = exists ? doc.selectedIds.filter((s) => s !== id) : [...doc.selectedIds, id];
    get().selectIds(fileId, next);
  },

  selectAllOnPage: (fileId, pageIndex) => {
    const doc = getOrCreateDoc(get().docs, fileId);
    const pageIds = doc.history.present.annotations
      .filter((a) => a.pageIndex === pageIndex)
      .map((a) => a.id);
    get().selectIds(fileId, pageIds);
  },

  clearSelection: (fileId) => {
    set((state) => {
      const doc = getOrCreateDoc(state.docs, fileId);
      if (doc.selectedIds.length === 0 && !doc.formatPainterStyle) return state;
      return {
        docs: {
          ...state.docs,
          [fileId]: {...doc, selectedIds: [], formatPainterStyle: null},
        },
      };
    });
  },

  addAnnotation: (fileId, raw) => {
    const state = get();
    const doc = getOrCreateDoc(state.docs, fileId);
    const maxZ = doc.history.present.annotations.reduce((m, a) => Math.max(m, a.zIndex ?? 0), 0);
    const defaults = getDefaultStyleForTool(raw.tool, state.toolDefaults);
    const ann = migratePdfAnnotation(
      {
        ...defaults,
        ...raw,
        id: raw.id || makeUid('ann'),
        author: raw.author || state.authorName,
        zIndex: raw.zIndex ?? maxZ + 1,
        createdAt: raw.createdAt ?? Date.now(),
        updatedAt: Date.now(),
      },
      maxZ + 1,
    );

    const nextSnap = cloneSnapshot(doc.history.present);
    nextSnap.annotations.push(ann);

    set((s) => ({
      docs: {
        ...s.docs,
        [fileId]: {
          ...getOrCreateDoc(s.docs, fileId),
          history: pushHistory(getOrCreateDoc(s.docs, fileId).history, nextSnap),
          selectedIds: [ann.id],
          dirty: true,
        },
      },
    }));
    return ann;
  },

  addAnnotations: (fileId, items) => {
    if (items.length === 0) return [];
    const state = get();
    const doc = getOrCreateDoc(state.docs, fileId);
    let maxZ = doc.history.present.annotations.reduce((m, a) => Math.max(m, a.zIndex ?? 0), 0);
    const created: PdfAnnotationItem[] = [];
    const nextSnap = cloneSnapshot(doc.history.present);

    for (const raw of items) {
      maxZ += 1;
      const defaults = getDefaultStyleForTool(raw.tool, state.toolDefaults);
      const ann = migratePdfAnnotation(
        {
          ...defaults,
          ...raw,
          id: raw.id || makeUid('ann'),
          author: raw.author || state.authorName,
          zIndex: raw.zIndex ?? maxZ,
          createdAt: raw.createdAt ?? Date.now(),
          updatedAt: Date.now(),
        },
        maxZ,
      );
      created.push(ann);
      nextSnap.annotations.push(ann);
    }

    set((s) => ({
      docs: {
        ...s.docs,
        [fileId]: {
          ...getOrCreateDoc(s.docs, fileId),
          history: pushHistory(getOrCreateDoc(s.docs, fileId).history, nextSnap),
          selectedIds: created.map((c) => c.id),
          dirty: true,
        },
      },
    }));
    return created;
  },

  updateAnnotation: (fileId, id, patch, recordHistory = true) => {
    get().updateAnnotationsBatch(fileId, [{id, patch}], recordHistory);
  },

  updateAnnotationsBatch: (fileId, patches, recordHistory = true) => {
    if (patches.length === 0) return;
    set((state) => {
      const doc = getOrCreateDoc(state.docs, fileId);
      const patchMap = new Map(patches.map((p) => [p.id, p.patch]));
      const nextSnap = cloneSnapshot(doc.history.present);
      let changed = false;

      nextSnap.annotations = nextSnap.annotations.map((ann) => {
        const patch = patchMap.get(ann.id);
        if (!patch) return ann;
        if (ann.locked && patch.locked !== false) return ann;
        changed = true;
        return {
          ...ann,
          ...patch,
          updatedAt: Date.now(),
        };
      });

      if (!changed) return state;

      const nextHistory = recordHistory
        ? pushHistory(doc.history, nextSnap)
        : {...doc.history, present: nextSnap};

      return {
        docs: {
          ...state.docs,
          [fileId]: {
            ...doc,
            history: nextHistory,
            dirty: true,
          },
        },
      };
    });
  },

  commitTransientSnapshot: (fileId, beforeAnnotations) => {
    set((state) => {
      const doc = getOrCreateDoc(state.docs, fileId);
      const beforeSnap: PdfEditSnapshot = {
        ...doc.history.present,
        annotations: beforeAnnotations,
      };
      const currentSnap = cloneSnapshot(doc.history.present);
      const baseHistory: HistoryState<PdfEditSnapshot> = {
        ...doc.history,
        present: beforeSnap,
      };
      return {
        docs: {
          ...state.docs,
          [fileId]: {
            ...doc,
            history: pushHistory(baseHistory, currentSnap),
            dirty: true,
          },
        },
      };
    });
  },

  deleteAnnotations: (fileId, ids) => {
    if (ids.length === 0) return;
    const idSet = new Set(ids);
    set((state) => {
      const doc = getOrCreateDoc(state.docs, fileId);
      const remaining = doc.history.present.annotations.filter(
        (a) => !(idSet.has(a.id) && !a.locked),
      );
      if (remaining.length === doc.history.present.annotations.length) return state;
      const nextSnap: PdfEditSnapshot = {
        ...cloneSnapshot(doc.history.present),
        annotations: remaining,
      };
      return {
        docs: {
          ...state.docs,
          [fileId]: {
            ...doc,
            history: pushHistory(doc.history, nextSnap),
            selectedIds: doc.selectedIds.filter((s) => !idSet.has(s)),
            dirty: true,
          },
        },
      };
    });
  },

  replaceAnnotations: (fileId, nextAnnotations, recordHistory = false) => {
    set((state) => {
      const doc = getOrCreateDoc(state.docs, fileId);
      const migrated = nextAnnotations.map((a, i) => migratePdfAnnotation(a, i + 1));
      const nextSnap: PdfEditSnapshot = {
        ...cloneSnapshot(doc.history.present),
        annotations: migrated,
      };
      return {
        docs: {
          ...state.docs,
          [fileId]: {
            ...doc,
            history: recordHistory
              ? pushHistory(doc.history, nextSnap)
              : {...doc.history, present: nextSnap},
            selectedIds: [],
          },
        },
      };
    });
  },

  copySelected: (fileId) => {
    const doc = getOrCreateDoc(get().docs, fileId);
    const idSet = new Set(doc.selectedIds);
    const copied = doc.history.present.annotations
      .filter((a) => idSet.has(a.id))
      .map((a) => ({...a}));
    if (copied.length === 0) return 0;
    set((state) => ({
      docs: {
        ...state.docs,
        [fileId]: {...getOrCreateDoc(state.docs, fileId), clipboard: copied},
      },
    }));
    return copied.length;
  },

  cutSelected: (fileId) => {
    const count = get().copySelected(fileId);
    if (count > 0) {
      const doc = getOrCreateDoc(get().docs, fileId);
      get().deleteAnnotations(fileId, doc.selectedIds);
    }
    return count;
  },

  pasteClipboard: (fileId, targetPageIndex) => {
    const doc = getOrCreateDoc(get().docs, fileId);
    if (doc.clipboard.length === 0) return [];
    const offset = 0.025;
    const groupRemap = new Map<string, string>();
    const clones = doc.clipboard.map((item) => {
      let nextGroupId: string | undefined;
      if (item.groupId) {
        nextGroupId = groupRemap.get(item.groupId) ?? makeUid('grp');
        groupRemap.set(item.groupId, nextGroupId);
      }
      return {
        ...item,
        id: makeUid('ann'),
        pageIndex: targetPageIndex,
        x: Math.min(0.92, item.x + offset),
        y: Math.min(0.92, item.y + offset),
        locked: false,
        groupId: nextGroupId,
        points: item.points?.map((p) => ({
          ...p,
          x: Math.min(0.99, p.x + offset),
          y: Math.min(0.99, p.y + offset),
        })),
        startPoint: item.startPoint
          ? {x: Math.min(0.99, item.startPoint.x + offset), y: Math.min(0.99, item.startPoint.y + offset)}
          : undefined,
        endPoint: item.endPoint
          ? {x: Math.min(0.99, item.endPoint.x + offset), y: Math.min(0.99, item.endPoint.y + offset)}
          : undefined,
        leaderPoints: item.leaderPoints?.map((p) => ({
          x: Math.min(0.99, p.x + offset),
          y: Math.min(0.99, p.y + offset),
        })),
        quadPoints: item.quadPoints?.map(
          (q) =>
            [
              Math.min(0.99, q[0] + offset),
              Math.min(0.99, q[1] + offset),
              Math.min(0.99, q[2] + offset),
              Math.min(0.99, q[3] + offset),
              Math.min(0.99, q[4] + offset),
              Math.min(0.99, q[5] + offset),
              Math.min(0.99, q[6] + offset),
              Math.min(0.99, q[7] + offset),
            ] as typeof q,
        ),
      };
    });
    return get().addAnnotations(fileId, clones);
  },

  duplicateSelected: (fileId) => {
    const doc = getOrCreateDoc(get().docs, fileId);
    const first = doc.history.present.annotations.find((a) => doc.selectedIds.includes(a.id));
    if (!first) return [];
    get().copySelected(fileId);
    return get().pasteClipboard(fileId, first.pageIndex);
  },

  nudgeSelected: (fileId, dxNorm, dyNorm) => {
    const doc = getOrCreateDoc(get().docs, fileId);
    if (doc.selectedIds.length === 0) return;
    const idSet = new Set(doc.selectedIds);
    const patches = doc.history.present.annotations
      .filter((a) => idSet.has(a.id) && !a.locked)
      .map((a) => ({
        id: a.id,
        patch: {
          x: Math.max(0, Math.min(1 - a.width, a.x + dxNorm)),
          y: Math.max(0, Math.min(1 - a.height, a.y + dyNorm)),
          points: a.points?.map((p) => ({
            ...p,
            x: Math.max(0, Math.min(1, p.x + dxNorm)),
            y: Math.max(0, Math.min(1, p.y + dyNorm)),
          })),
          startPoint: a.startPoint
            ? {x: Math.max(0, Math.min(1, a.startPoint.x + dxNorm)), y: Math.max(0, Math.min(1, a.startPoint.y + dyNorm))}
            : undefined,
          endPoint: a.endPoint
            ? {x: Math.max(0, Math.min(1, a.endPoint.x + dxNorm)), y: Math.max(0, Math.min(1, a.endPoint.y + dyNorm))}
            : undefined,
          leaderPoints: a.leaderPoints?.map((p) => ({
            x: Math.max(0, Math.min(1, p.x + dxNorm)),
            y: Math.max(0, Math.min(1, p.y + dyNorm)),
          })),
          quadPoints: a.quadPoints?.map(
            (q) =>
              [
                q[0] + dxNorm, q[1] + dyNorm,
                q[2] + dxNorm, q[3] + dyNorm,
                q[4] + dxNorm, q[5] + dyNorm,
                q[6] + dxNorm, q[7] + dyNorm,
              ] as typeof q,
          ),
        },
      }));
    get().updateAnnotationsBatch(fileId, patches, true);
  },

  toggleLockSelected: (fileId) => {
    const doc = getOrCreateDoc(get().docs, fileId);
    const selected = doc.history.present.annotations.filter((a) => doc.selectedIds.includes(a.id));
    if (selected.length === 0) return;
    const anyUnlocked = selected.some((a) => !a.locked);
    get().updateAnnotationsBatch(
      fileId,
      selected.map((a) => ({id: a.id, patch: {locked: anyUnlocked}})),
      true,
    );
  },

  reorderZIndex: (fileId, ids, direction) => {
    if (ids.length === 0) return;
    const doc = getOrCreateDoc(get().docs, fileId);
    const idSet = new Set(ids);
    const all = [...doc.history.present.annotations].sort((a, b) => (a.zIndex ?? 0) - (b.zIndex ?? 0));
    const maxZ = all.reduce((m, a) => Math.max(m, a.zIndex ?? 0), 0);
    const minZ = all.reduce((m, a) => Math.min(m, a.zIndex ?? 1), 1);

    const patches = all
      .filter((a) => idSet.has(a.id))
      .map((a, idx) => {
        let nextZ = a.zIndex ?? idx + 1;
        if (direction === 'front') nextZ = maxZ + idx + 1;
        else if (direction === 'back') nextZ = Math.max(0, minZ - ids.length + idx);
        else if (direction === 'forward') nextZ = nextZ + 1.5;
        else if (direction === 'backward') nextZ = Math.max(0, nextZ - 1.5);
        return {id: a.id, patch: {zIndex: nextZ}};
      });

    get().updateAnnotationsBatch(fileId, patches, true);
  },

  groupSelected: (fileId) => {
    const doc = getOrCreateDoc(get().docs, fileId);
    if (doc.selectedIds.length < 2) return;
    const groupId = makeUid('grp');
    get().updateAnnotationsBatch(
      fileId,
      doc.selectedIds.map((id) => ({id, patch: {groupId}})),
      true,
    );
  },

  ungroupSelected: (fileId) => {
    const doc = getOrCreateDoc(get().docs, fileId);
    if (doc.selectedIds.length === 0) return;
    get().updateAnnotationsBatch(
      fileId,
      doc.selectedIds.map((id) => ({id, patch: {groupId: undefined}})),
      true,
    );
  },

  applyStyleToSimilar: (fileId, sourceId) => {
    const doc = getOrCreateDoc(get().docs, fileId);
    const src = doc.history.present.annotations.find((a) => a.id === sourceId);
    if (!src) return 0;
    const stylePatch: Partial<PdfAnnotationItem> = {
      color: src.color,
      fillColor: src.fillColor,
      strokeColor: src.strokeColor,
      strokeWidth: src.strokeWidth,
      strokeStyle: src.strokeStyle,
      opacity: src.opacity,
      fontFamily: src.fontFamily,
      fontSize: src.fontSize,
      bold: src.bold,
      italic: src.italic,
      underline: src.underline,
      align: src.align,
      lineHeight: src.lineHeight,
      lineEndStart: src.lineEndStart,
      lineEndEnd: src.lineEndEnd,
      borderRadius: src.borderRadius,
    };
    const targets = doc.history.present.annotations.filter(
      (a) => a.tool === src.tool && a.id !== src.id && !a.locked,
    );
    if (targets.length === 0) return 0;
    get().updateAnnotationsBatch(
      fileId,
      targets.map((t) => ({id: t.id, patch: stylePatch})),
      true,
    );
    return targets.length;
  },

  pickFormatPainter: (fileId, sourceId) => {
    const doc = getOrCreateDoc(get().docs, fileId);
    const src = doc.history.present.annotations.find((a) => a.id === sourceId);
    if (!src) return;
    set((state) => ({
      docs: {
        ...state.docs,
        [fileId]: {
          ...getOrCreateDoc(state.docs, fileId),
          activeTool: 'select',
          formatPainterStyle: {
            color: src.color,
            fillColor: src.fillColor,
            strokeColor: src.strokeColor,
            strokeWidth: src.strokeWidth,
            strokeStyle: src.strokeStyle,
            opacity: src.opacity,
            fontFamily: src.fontFamily,
            fontSize: src.fontSize,
            bold: src.bold,
            italic: src.italic,
            underline: src.underline,
            align: src.align,
            lineHeight: src.lineHeight,
          },
        },
      },
    }));
  },

  applyFormatPainter: (fileId, targetId) => {
    const doc = getOrCreateDoc(get().docs, fileId);
    if (!doc.formatPainterStyle) return false;
    get().updateAnnotation(fileId, targetId, doc.formatPainterStyle, true);
    set((state) => ({
      docs: {
        ...state.docs,
        [fileId]: {...getOrCreateDoc(state.docs, fileId), formatPainterStyle: null},
      },
    }));
    return true;
  },

  cancelFormatPainter: (fileId) => {
    set((state) => ({
      docs: {
        ...state.docs,
        [fileId]: {...getOrCreateDoc(state.docs, fileId), formatPainterStyle: null},
      },
    }));
  },

  addReply: (fileId, annId, text, authorOverride) => {
    const trimmed = text.trim();
    if (!trimmed) return null;
    const state = get();
    const doc = getOrCreateDoc(state.docs, fileId);
    const target = doc.history.present.annotations.find((a) => a.id === annId);
    if (!target) return null;
    const reply: PdfAnnotationReply = {
      id: makeUid('rep'),
      author: authorOverride?.trim() || state.authorName,
      text: trimmed,
      createdAt: Date.now(),
    };
    get().updateAnnotation(
      fileId,
      annId,
      {replies: [...(target.replies ?? []), reply]},
      true,
    );
    return reply;
  },

  setAnnotationStatus: (fileId, annId, status) => {
    get().updateAnnotation(fileId, annId, {status}, true);
  },

  eraseStrokeAt: (fileId, pageIndex, pt, radiusNorm = 0.025) => {
    const doc = getOrCreateDoc(get().docs, fileId);
    const hits = doc.history.present.annotations.filter((a) => {
      if (a.pageIndex !== pageIndex || a.locked) return false;
      if (a.tool !== 'freehand' && a.tool !== 'highlighter-pen') return false;
      if (!a.points || a.points.length === 0) return false;
      return distancePointToPolyline(pt, a.points) <= radiusNorm;
    });
    if (hits.length === 0) return false;
    get().deleteAnnotations(
      fileId,
      hits.map((h) => h.id),
    );
    return true;
  },

  selectTextEdit: (fileId, id) => {
    set((state) => ({
      docs: {
        ...state.docs,
        [fileId]: {
          ...getOrCreateDoc(state.docs, fileId),
          activeTextEditId: id,
          activeImageEditId: id ? null : getOrCreateDoc(state.docs, fileId).activeImageEditId,
          selectedIds: id ? [] : getOrCreateDoc(state.docs, fileId).selectedIds,
        },
      },
    }));
  },

  upsertTextEdit: (fileId, item, recordHistory = true) => {
    set((state) => {
      const current = getOrCreateDoc(state.docs, fileId);
      const present = cloneSnapshot(current.history.present);
      const existingIdx = present.textEdits.findIndex((t) => t.id === item.id);
      if (existingIdx >= 0) {
        present.textEdits[existingIdx] = {...item, updatedAt: Date.now()};
      } else {
        present.textEdits.push({...item, updatedAt: Date.now()});
      }
      return {
        docs: {
          ...state.docs,
          [fileId]: {
            ...current,
            history: recordHistory
              ? pushHistory(current.history, present)
              : {...current.history, present},
            activeTextEditId: item.id,
            dirty: true,
          },
        },
      };
    });
  },

  deleteTextEdit: (fileId, id) => {
    set((state) => {
      const current = getOrCreateDoc(state.docs, fileId);
      const present = cloneSnapshot(current.history.present);
      present.textEdits = present.textEdits.filter((t) => t.id !== id);
      return {
        docs: {
          ...state.docs,
          [fileId]: {
            ...current,
            history: pushHistory(current.history, present),
            activeTextEditId: current.activeTextEditId === id ? null : current.activeTextEditId,
            dirty: true,
          },
        },
      };
    });
  },

  clearTextEdits: (fileId, recordHistory = false) => {
    set((state) => {
      const current = getOrCreateDoc(state.docs, fileId);
      const present = cloneSnapshot(current.history.present);
      present.textEdits = [];
      return {
        docs: {
          ...state.docs,
          [fileId]: {
            ...current,
            history: recordHistory
              ? pushHistory(current.history, present)
              : {...current.history, present},
            activeTextEditId: null,
          },
        },
      };
    });
  },

  selectImageEdit: (fileId, id) => {
    set((state) => ({
      docs: {
        ...state.docs,
        [fileId]: {
          ...getOrCreateDoc(state.docs, fileId),
          activeImageEditId: id,
          activeTextEditId: id ? null : getOrCreateDoc(state.docs, fileId).activeTextEditId,
          selectedIds: id ? [] : getOrCreateDoc(state.docs, fileId).selectedIds,
        },
      },
    }));
  },

  upsertImageEdit: (fileId, item, recordHistory = true) => {
    set((state) => {
      const current = getOrCreateDoc(state.docs, fileId);
      const present = cloneSnapshot(current.history.present);
      const existingIdx = present.imageEdits.findIndex((img) => img.id === item.id);
      if (existingIdx >= 0) {
        present.imageEdits[existingIdx] = {...item, updatedAt: Date.now()};
      } else {
        present.imageEdits.push({...item, updatedAt: Date.now()});
      }
      return {
        docs: {
          ...state.docs,
          [fileId]: {
            ...current,
            history: recordHistory
              ? pushHistory(current.history, present)
              : {...current.history, present},
            activeImageEditId: item.deleted ? null : item.id,
            dirty: true,
          },
        },
      };
    });
  },

  deleteImageEdit: (fileId, id) => {
    set((state) => {
      const current = getOrCreateDoc(state.docs, fileId);
      const present = cloneSnapshot(current.history.present);
      present.imageEdits = present.imageEdits.filter((img) => img.id !== id);
      return {
        docs: {
          ...state.docs,
          [fileId]: {
            ...current,
            history: pushHistory(current.history, present),
            activeImageEditId: current.activeImageEditId === id ? null : current.activeImageEditId,
            dirty: true,
          },
        },
      };
    });
  },

  clearImageEdits: (fileId, recordHistory = false) => {
    set((state) => {
      const current = getOrCreateDoc(state.docs, fileId);
      const present = cloneSnapshot(current.history.present);
      present.imageEdits = [];
      return {
        docs: {
          ...state.docs,
          [fileId]: {
            ...current,
            history: recordHistory
              ? pushHistory(current.history, present)
              : {...current.history, present},
            activeImageEditId: null,
          },
        },
      };
    });
  },

  undo: (fileId) => {
    const doc = getOrCreateDoc(get().docs, fileId);
    if (!canUndo(doc.history)) return false;
    set((state) => {
      const current = getOrCreateDoc(state.docs, fileId);
      return {
        docs: {
          ...state.docs,
          [fileId]: {
            ...current,
            history: undoHistory(current.history),
            selectedIds: [],
            activeTextEditId: null,
            activeImageEditId: null,
            dirty: true,
          },
        },
      };
    });
    return true;
  },

  redo: (fileId) => {
    const doc = getOrCreateDoc(get().docs, fileId);
    if (!canRedo(doc.history)) return false;
    set((state) => {
      const current = getOrCreateDoc(state.docs, fileId);
      return {
        docs: {
          ...state.docs,
          [fileId]: {
            ...current,
            history: redoHistory(current.history),
            selectedIds: [],
            activeTextEditId: null,
            activeImageEditId: null,
            dirty: true,
          },
        },
      };
    });
    return true;
  },

  canUndoDoc: (fileId) => canUndo(getOrCreateDoc(get().docs, fileId).history),
  canRedoDoc: (fileId) => canRedo(getOrCreateDoc(get().docs, fileId).history),
}));
