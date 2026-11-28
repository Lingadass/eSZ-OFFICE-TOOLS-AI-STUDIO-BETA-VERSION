import {useCallback, useEffect} from 'react';
import type {PdfSaveMode} from './pdfTypes';
import type {PdfPageBaseSize} from './pdfViewerUtils';
import {useEditStore} from './useEditStore';
import {PDF_UI_STRINGS} from './pdfEditStrings';
import {
  type PdfCommandId,
  REPLAY_PDF_COACH_EVENT,
  consumePendingPdfCommand,
  subscribePdfCommand,
} from './pdfCommandBus';
import type {PdfOverlayTab} from './PdfOverlaysModal';

const DEFAULT_THUMB_BASE: PdfPageBaseSize = {width: 595, height: 842, rotate: 0};

export interface UsePdfShortcutsAndCommandsOptions {
  fileId: string;
  isEditing: boolean;
  presentationMode: boolean;
  currentPage: number;
  numPages: number;
  pageBaseSizes: PdfPageBaseSize[];
  searchInputRef: React.RefObject<HTMLInputElement | null>;
  setSearchOpen: React.Dispatch<React.SetStateAction<boolean>>;
  setHandTool: React.Dispatch<React.SetStateAction<boolean>>;
  setOrganizeOpen: React.Dispatch<React.SetStateAction<boolean>>;
  setFormsModal: React.Dispatch<React.SetStateAction<{open: boolean; tab: 'forms' | 'signature'}>>;
  setOverlaysModal: React.Dispatch<React.SetStateAction<{open: boolean; tab: PdfOverlayTab}>>;
  setFindReplaceModal: React.Dispatch<React.SetStateAction<{open: boolean; tab: 'replace' | 'redact'}>>;
  setSecurityModal: React.Dispatch<React.SetStateAction<{open: boolean; tab: 'security' | 'convert' | 'ocr'}>>;
  setCompareOpen: React.Dispatch<React.SetStateAction<boolean>>;
  setOptimizeAuditModal: React.Dispatch<React.SetStateAction<{open: boolean; tab: 'optimize' | 'audit'}>>;
  setVersionsOpen: React.Dispatch<React.SetStateAction<boolean>>;
  onEnterEdit: () => void;
  commitSaveToVault: (silent?: boolean, saveMode?: PdfSaveMode) => Promise<void>;
  handleSaveEditableCopy: () => Promise<void>;
  handleSaveFlattenedCopy: () => Promise<void>;
  handleUndo: () => void;
  handleRedo: () => void;
  jumpToPage: (pageNum: number) => void;
  exitPresentationMode: () => void;
  pushToast: (msg: string, variant?: 'success' | 'error' | 'info' | 'warning') => void;
  announceSr: (msg: string) => void;
}

export function usePdfShortcutsAndCommands(opts: UsePdfShortcutsAndCommandsOptions) {
  const {
    fileId,
    isEditing,
    presentationMode,
    currentPage,
    numPages,
    pageBaseSizes,
    searchInputRef,
    setSearchOpen,
    setHandTool,
    setOrganizeOpen,
    setFormsModal,
    setOverlaysModal,
    setFindReplaceModal,
    setSecurityModal,
    setCompareOpen,
    setOptimizeAuditModal,
    setVersionsOpen,
    onEnterEdit,
    commitSaveToVault,
    handleSaveEditableCopy,
    handleSaveFlattenedCopy,
    handleUndo,
    handleRedo,
    jumpToPage,
    exitPresentationMode,
    pushToast,
    announceSr,
  } = opts;

  // Keyboard shortcuts (Viewer + full Phase 0/1 Edit shortcuts)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inInput =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);

      if (presentationMode) {
        if (e.key === 'Escape') {
          e.preventDefault();
          exitPresentationMode();
          return;
        }
        if (
          e.key === 'ArrowRight' ||
          e.key === 'ArrowDown' ||
          e.key === 'PageDown' ||
          e.key === ' '
        ) {
          e.preventDefault();
          jumpToPage(currentPage + 1);
          return;
        }
        if (e.key === 'ArrowLeft' || e.key === 'ArrowUp' || e.key === 'PageUp') {
          e.preventDefault();
          jumpToPage(currentPage - 1);
          return;
        }
        if (e.key === 'Home') {
          e.preventDefault();
          jumpToPage(1);
          return;
        }
        if (e.key === 'End') {
          e.preventDefault();
          jumpToPage(numPages);
          return;
        }
        return;
      }

      const mod = e.metaKey || e.ctrlKey;
      const keyLower = e.key.toLowerCase();

      if (mod && keyLower === 's') {
        if (!isEditing) return;
        e.preventDefault();
        void commitSaveToVault(false, 'editable');
        return;
      }
      if (mod && keyLower === 'f') {
        e.preventDefault();
        setSearchOpen(true);
        window.setTimeout(() => {
          searchInputRef.current?.focus();
          searchInputRef.current?.select();
        }, 0);
        return;
      }

      if (inInput) return;

      if (!mod && !e.altKey && keyLower === 'h') {
        e.preventDefault();
        setHandTool((prev) => {
          const next = !prev;
          if (next) useEditStore.getState().setActiveTool(fileId, 'select');
          return next;
        });
        return;
      }

      if (!isEditing) return;

      const store = useEditStore.getState();
      const docState = store.docs[fileId];
      const selIds = docState?.selectedIds ?? [];

      if (mod && keyLower === 'z') {
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
        return;
      }
      if (mod && keyLower === 'y') {
        e.preventDefault();
        handleRedo();
        return;
      }

      if (mod && keyLower === 'c' && selIds.length > 0) {
        e.preventDefault();
        const count = store.copySelected(fileId);
        if (count > 0) pushToast(`Copied ${count} annotation${count > 1 ? 's' : ''}`, 'info');
        return;
      }
      if (mod && keyLower === 'x' && selIds.length > 0) {
        e.preventDefault();
        store.cutSelected(fileId);
        return;
      }
      if (mod && keyLower === 'v' && (docState?.clipboard.length ?? 0) > 0) {
        e.preventDefault();
        store.pasteClipboard(fileId, Math.max(0, currentPage - 1));
        return;
      }
      if (mod && keyLower === 'd' && selIds.length > 0) {
        e.preventDefault();
        store.duplicateSelected(fileId);
        return;
      }
      if (mod && keyLower === 'a') {
        const pageHasAnns = (docState?.history.present.annotations ?? []).some(
          (a) => a.pageIndex === Math.max(0, currentPage - 1),
        );
        if (pageHasAnns) {
          e.preventDefault();
          store.selectAllOnPage(fileId, Math.max(0, currentPage - 1));
          return;
        }
      }
      if (mod && keyLower === 'g' && selIds.length > 0) {
        e.preventDefault();
        if (e.shiftKey) store.ungroupSelected(fileId);
        else store.groupSelected(fileId);
        return;
      }

      if (mod || e.altKey) return;

      const toolKeyMap: Record<string, Parameters<typeof store.setActiveTool>[1]> = {
        v: 'select',
        e: 'edit-text',
        t: 'text',
        p: 'freehand',
        r: 'rect',
        o: 'ellipse',
        l: 'line',
        n: 'sticky',
        m: 'highlight',
      };
      if (toolKeyMap[keyLower]) {
        e.preventDefault();
        setHandTool(false);
        store.setActiveTool(fileId, toolKeyMap[keyLower]);
        announceSr(PDF_UI_STRINGS.announcements.toolSelected(toolKeyMap[keyLower]));
        return;
      }

      if ((e.key === 'Delete' || e.key === 'Backspace') && selIds.length > 0) {
        e.preventDefault();
        store.deleteAnnotations(fileId, selIds);
        return;
      }

      if (
        selIds.length > 0 &&
        (e.key === 'ArrowLeft' ||
          e.key === 'ArrowRight' ||
          e.key === 'ArrowUp' ||
          e.key === 'ArrowDown')
      ) {
        e.preventDefault();
        const stepPx = e.shiftKey ? 10 : 1;
        const base = pageBaseSizes[currentPage - 1] ?? pageBaseSizes[0] ?? DEFAULT_THUMB_BASE;
        const dxNorm =
          e.key === 'ArrowLeft' ? -stepPx / base.width : e.key === 'ArrowRight' ? stepPx / base.width : 0;
        const dyNorm =
          e.key === 'ArrowUp' ? -stepPx / base.height : e.key === 'ArrowDown' ? stepPx / base.height : 0;
        store.nudgeSelected(fileId, dxNorm, dyNorm);
        return;
      }

      if ((e.key === '[' || e.key === ']') && selIds.length > 0) {
        e.preventDefault();
        store.reorderZIndex(fileId, selIds, e.key === ']' ? 'forward' : 'backward');
        return;
      }

      if (e.key === 'Escape') {
        if (docState?.formatPainterStyle) {
          store.cancelFormatPainter(fileId);
          return;
        }
        if (selIds.length > 0) {
          store.clearSelection(fileId);
          return;
        }
        if (docState && docState.activeTool !== 'select') {
          store.setActiveTool(fileId, 'select');
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    isEditing,
    presentationMode,
    currentPage,
    numPages,
    pageBaseSizes,
    fileId,
    searchInputRef,
    setSearchOpen,
    setHandTool,
    commitSaveToVault,
    handleUndo,
    handleRedo,
    jumpToPage,
    exitPresentationMode,
    pushToast,
    announceSr,
  ]);

  // Phase 5: Command Palette (Ctrl+K) listener for all PDF actions
  const executePdfCommand = useCallback(
    (cmdId: PdfCommandId) => {
      const store = useEditStore.getState();
      const ensureEdit = () => {
        if (!isEditing) onEnterEdit();
      };

      switch (cmdId) {
        case 'pdf.enter-edit':
          ensureEdit();
          break;
        case 'pdf.tool.hand':
          setHandTool((prev) => {
            const next = !prev;
            if (next) store.setActiveTool(fileId, 'select');
            announceSr(PDF_UI_STRINGS.announcements.handMode(next));
            return next;
          });
          break;
        case 'pdf.tool.select':
        case 'pdf.tool.edit-text':
        case 'pdf.tool.text':
        case 'pdf.tool.highlight':
        case 'pdf.tool.sticky':
        case 'pdf.tool.freehand':
        case 'pdf.tool.rect':
        case 'pdf.tool.ellipse':
        case 'pdf.tool.line':
        case 'pdf.tool.redact': {
          const tool = cmdId.replace('pdf.tool.', '') as Parameters<typeof store.setActiveTool>[1];
          ensureEdit();
          setHandTool(false);
          store.setActiveTool(fileId, tool);
          announceSr(PDF_UI_STRINGS.announcements.toolSelected(tool));
          break;
        }
        case 'pdf.modal.organize':
          ensureEdit();
          setOrganizeOpen(true);
          break;
        case 'pdf.modal.forms':
          setFormsModal({open: true, tab: 'forms'});
          break;
        case 'pdf.modal.sign':
          setFormsModal({open: true, tab: 'signature'});
          break;
        case 'pdf.modal.overlays':
          ensureEdit();
          setOverlaysModal({open: true, tab: 'page-numbers'});
          break;
        case 'pdf.modal.find-replace':
          ensureEdit();
          setFindReplaceModal({open: true, tab: 'replace'});
          break;
        case 'pdf.modal.search-redact':
          ensureEdit();
          setFindReplaceModal({open: true, tab: 'redact'});
          break;
        case 'pdf.modal.security':
          ensureEdit();
          setSecurityModal({open: true, tab: 'security'});
          break;
        case 'pdf.modal.convert':
          ensureEdit();
          setSecurityModal({open: true, tab: 'convert'});
          break;
        case 'pdf.modal.ocr':
          ensureEdit();
          setSecurityModal({open: true, tab: 'ocr'});
          break;
        case 'pdf.modal.compare':
          setCompareOpen(true);
          break;
        case 'pdf.modal.optimize':
          setOptimizeAuditModal({open: true, tab: 'optimize'});
          break;
        case 'pdf.modal.audit':
          setOptimizeAuditModal({open: true, tab: 'audit'});
          break;
        case 'pdf.modal.versions':
        case 'pdf.action.revert-original':
          setVersionsOpen(true);
          break;
        case 'pdf.action.save':
          ensureEdit();
          void commitSaveToVault(false, 'editable');
          break;
        case 'pdf.action.save-copy':
          void handleSaveEditableCopy();
          break;
        case 'pdf.action.save-flattened-copy':
          void handleSaveFlattenedCopy();
          break;
        case 'pdf.action.toggle-stylus-first': {
          const next = !store.stylusFirstMode;
          store.setStylusFirstMode(next);
          pushToast(
            next
              ? PDF_UI_STRINGS.stylusFirst.activeHint
              : PDF_UI_STRINGS.stylusFirst.inactiveHint,
            'info',
          );
          announceSr(PDF_UI_STRINGS.announcements.stylusMode(next));
          break;
        }
        case 'pdf.action.replay-coach':
          ensureEdit();
          window.dispatchEvent(new CustomEvent(REPLAY_PDF_COACH_EVENT));
          break;
      }
    },
    [
      isEditing,
      onEnterEdit,
      fileId,
      setHandTool,
      setOrganizeOpen,
      setFormsModal,
      setOverlaysModal,
      setFindReplaceModal,
      setSecurityModal,
      setCompareOpen,
      setOptimizeAuditModal,
      setVersionsOpen,
      announceSr,
      commitSaveToVault,
      handleSaveEditableCopy,
      handleSaveFlattenedCopy,
      pushToast,
    ],
  );

  useEffect(() => {
    const pending = consumePendingPdfCommand();
    if (pending) executePdfCommand(pending);
    return subscribePdfCommand(executePdfCommand);
  }, [executePdfCommand]);

  // Clipboard image paste (Ctrl+V with an image in OS clipboard) in Edit mode
  useEffect(() => {
    if (!isEditing || presentationMode) return;
    const onPaste = (e: ClipboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)
      ) {
        return;
      }
      const items = e.clipboardData?.items;
      if (!items) return;
      for (let i = 0; i < items.length; i++) {
        const item = items[i];
        if (item.type.startsWith('image/')) {
          const blob = item.getAsFile();
          if (!blob) continue;
          e.preventDefault();
          const reader = new FileReader();
          reader.onload = () => {
            if (typeof reader.result === 'string') {
              useEditStore.getState().addAnnotation(fileId, {
                pageIndex: Math.max(0, currentPage - 1),
                tool: 'image',
                x: 0.25,
                y: 0.25,
                width: 0.36,
                height: 0.26,
                color: '#0F172A',
                opacity: 1,
                strokeWidth: 1,
                lockAspectRatio: true,
                imageDataUrl: reader.result,
              });
              pushToast(`Pasted image onto page ${currentPage}`, 'success');
            }
          };
          reader.readAsDataURL(blob);
          return;
        }
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [isEditing, presentationMode, fileId, currentPage, pushToast]);
}
