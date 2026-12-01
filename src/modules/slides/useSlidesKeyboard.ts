import {useEffect} from 'react';
import {nudgeElements, reorderElementIds} from './slidesGeometry';
import {useSlidesStore} from './useSlidesStore';

interface UseSlidesKeyboardOptions {
  fileId: string;
  enabled: boolean;
  isPresenting: boolean;
  hasOpenDialog: boolean;
  isEditingText?: boolean;
  onSave: () => void;
  onStartPresent: () => void;
  onOpenFindReplace?: () => void;
  onStartInlineTextEdit?: (elementId: string) => void;
  onStartRenameElement?: (elementId: string) => void;
  onPasteImageFile?: (file: File) => void;
  onToast?: (msg: string, tone?: 'info' | 'success' | 'error') => void;
}

function isEditableDomTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  return target.isContentEditable;
}

export function useSlidesKeyboard({
  fileId,
  enabled,
  isPresenting,
  hasOpenDialog,
  isEditingText = false,
  onSave,
  onStartPresent,
  onOpenFindReplace,
  onStartInlineTextEdit,
  onStartRenameElement,
  onPasteImageFile,
  onToast,
}: UseSlidesKeyboardOptions): void {
  useEffect(() => {
    if (!enabled || isPresenting || hasOpenDialog) return;

    const onKeyDown = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      const key = e.key.toLowerCase();

      // Find & Replace (Ctrl+F / Ctrl+H) works both on canvas and inside rich text editor
      if (mod && (key === 'f' || key === 'h') && onOpenFindReplace) {
        e.preventDefault();
        onOpenFindReplace();
        return;
      }

      // Save (Ctrl+S) works both on canvas and inside rich text editor
      if (mod && key === 's') {
        e.preventDefault();
        onSave();
        return;
      }

      if (isEditingText || isEditableDomTarget(e.target)) return;

      const store = useSlidesStore.getState();
      const doc = store.docs[fileId];
      if (!doc) return;
      const slide = doc.deck.slides.find((s) => s.id === doc.deck.activeSlideId);
      if (!slide) return;

      // Present (F5)
      if (e.key === 'F5') {
        e.preventDefault();
        onStartPresent();
        return;
      }

      // Undo / Redo
      if (mod && key === 'z' && !e.shiftKey) {
        e.preventDefault();
        store.undo(fileId);
        return;
      }
      if (mod && (key === 'y' || (key === 'z' && e.shiftKey))) {
        e.preventDefault();
        store.redo(fileId);
        return;
      }

      // Select all on slide
      if (mod && key === 'a') {
        e.preventDefault();
        store.selectAllOnSlide(fileId);
        return;
      }

      // Copy / Cut / Paste / Duplicate
      if (mod && key === 'c' && doc.selection.length > 0) {
        e.preventDefault();
        const count = store.copySelection(fileId);
        if (count > 0) onToast?.(`Copied ${count} element${count > 1 ? 's' : ''}`, 'info');
        return;
      }
      if (mod && key === 'x' && doc.selection.length > 0) {
        e.preventDefault();
        const count = store.cutSelection(fileId);
        if (count > 0) onToast?.(`Cut ${count} element${count > 1 ? 's' : ''}`, 'info');
        return;
      }
      if (mod && key === 'd' && doc.selection.length > 0) {
        e.preventDefault();
        store.copySelection(fileId);
        store.pasteClipboard(fileId);
        return;
      }

      // Group / Ungroup
      if (mod && key === 'g' && !e.shiftKey) {
        if (doc.selection.length >= 2) {
          e.preventDefault();
          const ok = store.dispatch(fileId, {
            type: 'groupElements',
            slideId: slide.id,
            elementIds: doc.selection,
            label: 'Group elements',
          });
          if (ok) onToast?.('Grouped selected elements', 'info');
        }
        return;
      }
      if (mod && key === 'g' && e.shiftKey) {
        const selectedGroups = slide.elements.filter(
          (el) => doc.selection.includes(el.id) && el.type === 'group' && !el.locked,
        );
        if (selectedGroups.length > 0) {
          e.preventDefault();
          for (const grp of selectedGroups) {
            store.dispatch(fileId, {
              type: 'ungroupElements',
              slideId: slide.id,
              groupId: grp.id,
              label: 'Ungroup elements',
            });
          }
          onToast?.('Ungrouped selection', 'info');
        }
        return;
      }

      // Z-order: Ctrl+] / Ctrl+[ (+ Shift for front/back)
      if (mod && (e.key === ']' || e.key === '}' || e.key === '[' || e.key === '{')) {
        if (doc.selection.length > 0) {
          e.preventDefault();
          const isUp = e.key === ']' || e.key === '}';
          const dir = isUp
            ? e.shiftKey
              ? 'front'
              : 'forward'
            : e.shiftKey
              ? 'back'
              : 'backward';
          const nextOrder = reorderElementIds(
            slide.elements.map((el) => el.id),
            doc.selection,
            dir,
          );
          store.dispatch(fileId, {
            type: 'reorderElements',
            slideId: slide.id,
            nextOrder,
            label: `Move layer ${dir}`,
          });
        }
        return;
      }

      // Delete / Backspace
      if ((e.key === 'Delete' || e.key === 'Backspace') && doc.selection.length > 0) {
        e.preventDefault();
        const unlockedIds = slide.elements
          .filter((el) => doc.selection.includes(el.id) && !el.locked)
          .map((el) => el.id);
        if (unlockedIds.length > 0) {
          store.dispatch(fileId, {
            type: 'deleteElements',
            slideId: slide.id,
            elementIds: unlockedIds,
            label: unlockedIds.length > 1 ? `Delete ${unlockedIds.length} elements` : 'Delete element',
          });
        }
        return;
      }

      // Arrow nudge (1px, Shift = 10px)
      if (
        (e.key === 'ArrowLeft' ||
          e.key === 'ArrowRight' ||
          e.key === 'ArrowUp' ||
          e.key === 'ArrowDown') &&
        doc.selection.length > 0
      ) {
        e.preventDefault();
        const step = e.shiftKey ? 10 : 1;
        const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
        const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
        const selectedEls = slide.elements.filter((el) => doc.selection.includes(el.id));
        const patches = nudgeElements(selectedEls, dx, dy);
        if (patches.length > 0) {
          store.dispatch(fileId, {
            type: 'updateElements',
            slideId: slide.id,
            patches,
            coalesceKey: `nudge:${slide.id}:${doc.selection.join(',')}`,
            label: 'Nudge elements',
          });
        }
        return;
      }

      // Tab / Shift+Tab cycle elements on slide
      if (e.key === 'Tab') {
        const visible = slide.elements.filter((el) => !el.hidden);
        if (visible.length > 0) {
          e.preventDefault();
          const curId = doc.selection[0];
          const curIdx = visible.findIndex((el) => el.id === curId);
          const nextIdx =
            curIdx < 0
              ? 0
              : (curIdx + (e.shiftKey ? -1 : 1) + visible.length) % visible.length;
          store.setSelection(fileId, [visible[nextIdx].id]);
        }
        return;
      }

      // Escape: clear format painter or selection
      if (e.key === 'Escape') {
        if (doc.formatPainterStyle) {
          e.preventDefault();
          store.setFormatPainter(fileId, null);
        } else if (doc.selection.length > 0) {
          e.preventDefault();
          store.clearSelection(fileId);
        }
        return;
      }

      // Enter: edit single selected text element
      if (e.key === 'Enter' && doc.selection.length === 1) {
        const el = slide.elements.find((x) => x.id === doc.selection[0]);
        if (el && el.type === 'text' && !el.locked) {
          e.preventDefault();
          onStartInlineTextEdit?.(el.id);
        }
        return;
      }

      // F2: rename selected element
      if (e.key === 'F2' && doc.selection.length === 1) {
        e.preventDefault();
        onStartRenameElement?.(doc.selection[0]);
      }
    };

    const onPaste = (e: ClipboardEvent) => {
      if (isEditingText || isEditableDomTarget(e.target)) return;
      const items = e.clipboardData?.items;
      if (items) {
        for (let i = 0; i < items.length; i += 1) {
          const item = items[i];
          if (item.type.startsWith('image/')) {
            const file = item.getAsFile();
            if (file && onPasteImageFile) {
              e.preventDefault();
              onPasteImageFile(file);
              return;
            }
          }
        }
      }
      // Fall back to internal cross-slide/cross-file Slides clipboard
      const pasted = useSlidesStore.getState().pasteClipboard(fileId);
      if (pasted.length > 0) {
        e.preventDefault();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('paste', onPaste);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('paste', onPaste);
    };
  }, [
    enabled,
    fileId,
    hasOpenDialog,
    isEditingText,
    isPresenting,
    onOpenFindReplace,
    onPasteImageFile,
    onSave,
    onStartInlineTextEdit,
    onStartPresent,
    onStartRenameElement,
    onToast,
  ]);
}
