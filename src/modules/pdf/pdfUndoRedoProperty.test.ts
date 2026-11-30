import {describe, expect, it} from 'vitest';
import {useEditStore, type PdfEditSnapshot} from './useEditStore';
import type {PdfAnnotationItemTool} from './pdfTypes';

/** Deterministic Mulberry32 PRNG for reproducible property-based testing */
function createRng(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function deepCloneSnapshot(snap: PdfEditSnapshot): PdfEditSnapshot {
  return JSON.parse(JSON.stringify(snap)) as PdfEditSnapshot;
}

const TOOLS: PdfAnnotationItemTool[] = [
  'highlight',
  'rect',
  'ellipse',
  'arrow',
  'sticky',
  'text',
  'freehand',
  'highlighter-pen',
  'cloud',
];

describe('Step 3.5: Property-based undo/redo invariant tests on useEditStore', () => {
  const seeds = [101, 2026, 4242, 99991, 777777];

  for (const seed of seeds) {
    it(`preserves exact undo/redo stack invariants over 60+ randomized commands (seed=${seed})`, () => {
      const fileId = `prop_doc_${seed}`;
      const rng = createRng(seed);
      const store = useEditStore.getState();
      store.resetDoc(fileId);

      const getPresent = (): PdfEditSnapshot =>
        useEditStore.getState().docs[fileId].history.present;

      const initialSnap = deepCloneSnapshot(getPresent());
      const recordedStates: PdfEditSnapshot[] = [initialSnap];

      const pushIfChanged = () => {
        const cur = useEditStore.getState().docs[fileId];
        if (cur.history.past.length + 1 > recordedStates.length) {
          recordedStates.push(deepCloneSnapshot(cur.history.present));
        }
      };

      const pickInt = (max: number) => Math.floor(rng() * max);

      for (let step = 0; step < 65; step++) {
        const doc = useEditStore.getState().docs[fileId];
        const anns = doc.history.present.annotations;
        const textEdits = doc.history.present.textEdits;
        const imageEdits = doc.history.present.imageEdits;
        const op = pickInt(16);

        if (op <= 3 || anns.length === 0) {
          const tool = TOOLS[pickInt(TOOLS.length)];
          const isInk = tool === 'freehand' || tool === 'highlighter-pen';
          useEditStore.getState().addAnnotation(fileId, {
            pageIndex: pickInt(3),
            tool,
            x: Number((0.05 + rng() * 0.6).toFixed(3)),
            y: Number((0.05 + rng() * 0.6).toFixed(3)),
            width: 0.15,
            height: 0.08,
            text: `Note ${step}`,
            points: isInk
              ? [
                  {x: 0.1 + rng() * 0.2, y: 0.1 + rng() * 0.2},
                  {x: 0.3 + rng() * 0.2, y: 0.2 + rng() * 0.2},
                ]
              : undefined,
          });
        } else if (op === 4) {
          useEditStore.getState().addAnnotations(fileId, [
            {pageIndex: 0, tool: 'rect', x: 0.1, y: 0.1, width: 0.1, height: 0.1},
            {pageIndex: 0, tool: 'ellipse', x: 0.3, y: 0.3, width: 0.1, height: 0.1},
          ]);
        } else if (op === 5) {
          const target = anns[pickInt(anns.length)];
          useEditStore.getState().updateAnnotation(fileId, target.id, {
            color: rng() > 0.5 ? '#DC2626' : '#059669',
            strokeWidth: 1 + pickInt(5),
          });
        } else if (op === 6) {
          const target = anns[pickInt(anns.length)];
          useEditStore.getState().deleteAnnotations(fileId, [target.id]);
        } else if (op === 7) {
          const target = anns[pickInt(anns.length)];
          const dirs = ['front', 'back', 'forward', 'backward'] as const;
          useEditStore.getState().reorderZIndex(fileId, [target.id], dirs[pickInt(4)]);
        } else if (op === 8) {
          const target = anns[pickInt(anns.length)];
          useEditStore.getState().selectIds(fileId, [target.id]);
          useEditStore.getState().toggleLockSelected(fileId);
        } else if (op === 9 && anns.length >= 2) {
          const a = anns[0];
          const b = anns[1];
          useEditStore.getState().selectIds(fileId, [a.id, b.id]);
          if (rng() > 0.4) {
            useEditStore.getState().groupSelected(fileId);
          } else {
            useEditStore.getState().ungroupSelected(fileId);
          }
        } else if (op === 10) {
          const target = anns[pickInt(anns.length)];
          useEditStore.getState().selectIds(fileId, [target.id]);
          useEditStore.getState().nudgeSelected(fileId, 0.01, -0.01);
        } else if (op === 11) {
          const target = anns[pickInt(anns.length)];
          useEditStore.getState().selectIds(fileId, [target.id]);
          useEditStore.getState().duplicateSelected(fileId);
        } else if (op === 12) {
          const target = anns[pickInt(anns.length)];
          useEditStore.getState().addReply(fileId, target.id, `Reply #${step}`);
        } else if (op === 13) {
          const id = `te_${pickInt(3)}`;
          if (textEdits.length > 0 && rng() > 0.65) {
            useEditStore.getState().deleteTextEdit(fileId, textEdits[0].id);
          } else {
            useEditStore.getState().upsertTextEdit(fileId, {
              id,
              pageIndex: 0,
              originalBbox: {x: 0.1, y: 0.1, width: 0.3, height: 0.05},
              originalText: 'Old',
              newText: `Edited ${step}`,
              fontFamily: 'Liberation Sans',
              fontSize: 12,
              color: '#0F172A',
              backgroundColor: '#FFFFFF',
              bold: false,
              italic: false,
              align: 'left',
              lineHeight: 1.25,
              createdAt: 1000,
              updatedAt: 1000 + step,
            });
          }
        } else if (op === 14) {
          const id = `ie_${pickInt(3)}`;
          if (imageEdits.length > 0 && rng() > 0.65) {
            useEditStore.getState().deleteImageEdit(fileId, imageEdits[0].id);
          } else {
            useEditStore.getState().upsertImageEdit(fileId, {
              id,
              pageIndex: 0,
              objectName: `img_${id}`,
              originalBbox: {x: 0.2, y: 0.2, width: 0.2, height: 0.2},
              x: 0.22,
              y: 0.22,
              width: 0.2,
              height: 0.2,
              rotation: pickInt(4) * 90,
              opacity: 1,
              createdAt: 1000,
              updatedAt: 1000 + step,
            });
          }
        } else {
          // Transient drag + commitTransientSnapshot OR stroke eraser
          const ink = anns.find((a) => (a.tool === 'freehand' || a.tool === 'highlighter-pen') && !a.locked && a.points?.length);
          if (ink && ink.points && rng() > 0.5) {
            useEditStore.getState().eraseStrokeAt(fileId, ink.pageIndex, ink.points[0], 0.05);
          } else {
            const beforeAnns = deepCloneSnapshot(doc.history.present).annotations;
            const target = anns[pickInt(anns.length)];
            if (!target.locked) {
              useEditStore.getState().updateAnnotation(fileId, target.id, {x: 0.42}, false);
              useEditStore.getState().commitTransientSnapshot(fileId, beforeAnns);
            }
          }
        }

        pushIfChanged();
      }

      const finalSnap = deepCloneSnapshot(getPresent());
      const totalSteps = useEditStore.getState().docs[fileId].history.past.length;
      expect(totalSteps).toBeGreaterThan(20);
      expect(totalSteps).toBe(recordedStates.length - 1);

      // Full undo loop back to exact initial state
      for (let i = totalSteps - 1; i >= 0; i--) {
        expect(useEditStore.getState().undo(fileId)).toBe(true);
        expect(getPresent()).toEqual(recordedStates[i]);
      }
      expect(useEditStore.getState().canUndoDoc(fileId)).toBe(false);
      expect(useEditStore.getState().undo(fileId)).toBe(false);
      expect(getPresent()).toEqual(initialSnap);

      // Full redo loop back to exact final state
      for (let i = 1; i <= totalSteps; i++) {
        expect(useEditStore.getState().redo(fileId)).toBe(true);
        expect(getPresent()).toEqual(recordedStates[i]);
      }
      expect(useEditStore.getState().canRedoDoc(fileId)).toBe(false);
      expect(useEditStore.getState().redo(fileId)).toBe(false);
      expect(getPresent()).toEqual(finalSnap);

      // Mid-history branch: undo halfway, apply new edit -> future must be cleared cleanly
      const half = Math.floor(totalSteps / 2);
      for (let i = 0; i < half; i++) {
        expect(useEditStore.getState().undo(fileId)).toBe(true);
      }
      expect(useEditStore.getState().canRedoDoc(fileId)).toBe(true);
      useEditStore.getState().addAnnotation(fileId, {
        pageIndex: 0,
        tool: 'sticky',
        x: 0.5,
        y: 0.5,
        width: 0.04,
        height: 0.04,
        text: 'Branch commit',
      });
      expect(useEditStore.getState().canRedoDoc(fileId)).toBe(false);

      // Undo all the way back to initial again
      let safety = 0;
      while (useEditStore.getState().undo(fileId) && safety < 200) {
        safety++;
      }
      expect(getPresent()).toEqual(initialSnap);
    });
  }
});
