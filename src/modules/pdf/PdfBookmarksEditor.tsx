import React, {useEffect, useState} from 'react';
import type {PDFDocumentProxy} from 'pdfjs-dist';
import {
  ArrowDown,
  ArrowUp,
  BookOpen,
  IndentDecrease,
  IndentIncrease,
  Plus,
  Save,
  Sparkles,
  Trash2,
} from 'lucide-react';
import type {PdfBookmarkNode} from './pdfTypes';
import type {PdfOutlineItem} from './pdfViewerUtils';
import {
  autoGenerateBookmarksFromHeadings,
  flatOutlineToBookmarkTree,
  writeBookmarksToPdfBytes,
} from './pdfBookmarks';

export interface PdfBookmarksEditorProps {
  pdfBytes: Uint8Array;
  pdfDoc: PDFDocumentProxy;
  outline: PdfOutlineItem[];
  currentPage: number;
  numPages: number;
  onJumpToPage: (pageNum: number) => void;
  onApplyBytes: (nextBytes: Uint8Array, summary: string) => void;
  onToast: (msg: string, tone?: 'info' | 'success' | 'warning' | 'error') => void;
}

interface FlatEditableBookmark {
  id: string;
  title: string;
  pageNumber: number;
  yRatio?: number;
  depth: number;
}

function flattenTree(nodes: PdfBookmarkNode[], depth = 0): FlatEditableBookmark[] {
  const out: FlatEditableBookmark[] = [];
  for (const n of nodes) {
    out.push({
      id: n.id,
      title: n.title,
      pageNumber: n.pageNumber,
      yRatio: n.yRatio,
      depth: Math.min(4, depth),
    });
    if (n.children && n.children.length > 0) {
      out.push(...flattenTree(n.children, depth + 1));
    }
  }
  return out;
}

function unflattenTree(items: FlatEditableBookmark[]): PdfBookmarkNode[] {
  const roots: PdfBookmarkNode[] = [];
  const stack: Array<{depth: number; node: PdfBookmarkNode}> = [];

  for (const item of items) {
    const node: PdfBookmarkNode = {
      id: item.id,
      title: item.title.trim() || 'Bookmark',
      pageNumber: Math.max(1, item.pageNumber),
      yRatio: item.yRatio,
      children: [],
    };
    while (stack.length > 0 && stack[stack.length - 1].depth >= item.depth) {
      stack.pop();
    }
    if (stack.length === 0) {
      roots.push(node);
    } else {
      stack[stack.length - 1].node.children.push(node);
    }
    stack.push({depth: item.depth, node});
  }
  return roots;
}

const INDENT_MAP = ['pl-1', 'pl-3.5', 'pl-6', 'pl-8', 'pl-10'] as const;

export const PdfBookmarksEditor: React.FC<PdfBookmarksEditorProps> = ({
  pdfBytes,
  pdfDoc,
  outline,
  currentPage,
  numPages,
  onJumpToPage,
  onApplyBytes,
  onToast,
}) => {
  const [items, setItems] = useState<FlatEditableBookmark[]>(() =>
    flattenTree(flatOutlineToBookmarkTree(outline)),
  );
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setItems(flattenTree(flatOutlineToBookmarkTree(outline)));
    setDirty(false);
  }, [outline]);

  const handleAddBookmark = () => {
    const created: FlatEditableBookmark = {
      id: `bm_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      title: `Page ${currentPage}`,
      pageNumber: currentPage,
      yRatio: 0,
      depth: 0,
    };
    setItems((prev) => [...prev, created]);
    setDirty(true);
  };

  const handleAutoGenerate = async () => {
    setBusy(true);
    try {
      const tree = await autoGenerateBookmarksFromHeadings(pdfDoc);
      if (tree.length === 0) {
        onToast('No distinct heading font sizes were detected on these pages.', 'info');
      } else {
        setItems(flattenTree(tree));
        setDirty(true);
        onToast(`Generated ${flattenTree(tree).length} bookmarks from headings. Click Save to write to PDF.`, 'success');
      }
    } catch {
      onToast('Could not scan document headings.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveBookmarks = async () => {
    setBusy(true);
    try {
      const tree = unflattenTree(items);
      const nextBytes = await writeBookmarksToPdfBytes(pdfBytes, tree);
      setDirty(false);
      onApplyBytes(
        nextBytes,
        items.length === 0 ? 'Cleared PDF bookmarks' : `Saved ${items.length} PDF bookmark(s)`,
      );
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to save bookmarks.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const moveItem = (idx: number, delta: -1 | 1) => {
    const nextIdx = idx + delta;
    if (nextIdx < 0 || nextIdx >= items.length) return;
    setItems((prev) => {
      const copy = [...prev];
      const [moved] = copy.splice(idx, 1);
      copy.splice(nextIdx, 0, moved);
      return copy;
    });
    setDirty(true);
  };

  const adjustDepth = (idx: number, delta: -1 | 1) => {
    setItems((prev) =>
      prev.map((it, i) => {
        if (i !== idx) return it;
        const maxAllowed = i === 0 ? 0 : Math.min(4, prev[i - 1].depth + 1);
        const nextDepth = Math.max(0, Math.min(maxAllowed, it.depth + delta));
        return {...it, depth: nextDepth};
      }),
    );
    setDirty(true);
  };

  return (
    <div className="flex flex-col gap-2" data-testid="pdf-bookmarks-editor">
      <div className="flex flex-wrap items-center gap-1">
        <button
          type="button"
          onClick={handleAddBookmark}
          className="inline-flex flex-1 items-center justify-center gap-1 rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
          title={`Add bookmark pointing to Page ${currentPage}`}
        >
          <Plus className="h-3.5 w-3.5 text-blue-600" />
          Add
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => void handleAutoGenerate()}
          className="inline-flex flex-1 items-center justify-center gap-1 rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
          title="Auto-generate nested bookmarks from heading font sizes"
        >
          <Sparkles className="h-3.5 w-3.5 text-violet-600" />
          Auto
        </button>
      </div>

      {dirty && (
        <button
          type="button"
          disabled={busy}
          data-testid="pdf-bookmarks-save-btn"
          onClick={() => void handleSaveBookmarks()}
          className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-blue-700 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-blue-800 disabled:opacity-50"
        >
          <Save className="h-3.5 w-3.5" />
          {busy ? 'Saving...' : 'Save Bookmarks to PDF'}
        </button>
      )}

      {items.length === 0 ? (
        <div className="rounded-lg border border-dashed border-slate-200 p-3 text-center text-[11px] text-slate-500 dark:border-slate-800 dark:text-slate-400">
          <BookOpen className="mx-auto mb-1.5 h-4 w-4 text-slate-400" />
          No bookmarks yet. Click <strong>Add</strong> or <strong>Auto</strong> to create an outline.
        </div>
      ) : (
        <ul className="space-y-1.5">
          {items.map((item, idx) => (
            <li
              key={item.id}
              className={`rounded-lg border border-slate-200 bg-slate-50/70 p-1.5 dark:border-slate-800 dark:bg-slate-950/60 ${INDENT_MAP[Math.min(4, item.depth)]}`}
            >
              <div className="flex items-center gap-1">
                <input
                  type="text"
                  aria-label="Bookmark title"
                  value={item.title}
                  onChange={(e) => {
                    const val = e.target.value;
                    setItems((prev) => prev.map((it, i) => (i === idx ? {...it, title: val} : it)));
                    setDirty(true);
                  }}
                  className="min-w-0 flex-1 rounded border border-transparent bg-transparent px-1 py-0.5 text-xs font-medium text-slate-800 hover:border-slate-200 focus:border-blue-500 focus:bg-white focus:outline-none dark:text-slate-100 dark:focus:bg-slate-900"
                />
                <input
                  type="number"
                  min={1}
                  max={Math.max(1, numPages)}
                  aria-label="Bookmark target page"
                  value={item.pageNumber}
                  onChange={(e) => {
                    const p = Math.max(1, Math.min(Math.max(1, numPages), Number.parseInt(e.target.value, 10) || 1));
                    setItems((prev) => prev.map((it, i) => (i === idx ? {...it, pageNumber: p} : it)));
                    setDirty(true);
                  }}
                  onClick={() => onJumpToPage(item.pageNumber)}
                  className="w-10 rounded border border-slate-200 bg-white px-1 py-0.5 text-center text-[11px] tabular-nums text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                />
              </div>
              <div className="mt-1 flex items-center justify-between gap-0.5">
                <div className="flex items-center gap-0.5">
                  <button
                    type="button"
                    disabled={idx === 0}
                    onClick={() => moveItem(idx, -1)}
                    aria-label="Move bookmark up"
                    title="Move up"
                    className="flex h-5 w-5 items-center justify-center rounded text-slate-500 hover:bg-slate-200 disabled:opacity-30 dark:hover:bg-slate-800"
                  >
                    <ArrowUp className="h-3 w-3" />
                  </button>
                  <button
                    type="button"
                    disabled={idx === items.length - 1}
                    onClick={() => moveItem(idx, 1)}
                    aria-label="Move bookmark down"
                    title="Move down"
                    className="flex h-5 w-5 items-center justify-center rounded text-slate-500 hover:bg-slate-200 disabled:opacity-30 dark:hover:bg-slate-800"
                  >
                    <ArrowDown className="h-3 w-3" />
                  </button>
                  <button
                    type="button"
                    disabled={item.depth === 0}
                    onClick={() => adjustDepth(idx, -1)}
                    aria-label="Outdent bookmark"
                    title="Outdent"
                    className="flex h-5 w-5 items-center justify-center rounded text-slate-500 hover:bg-slate-200 disabled:opacity-30 dark:hover:bg-slate-800"
                  >
                    <IndentDecrease className="h-3 w-3" />
                  </button>
                  <button
                    type="button"
                    disabled={idx === 0}
                    onClick={() => adjustDepth(idx, 1)}
                    aria-label="Nest bookmark under previous"
                    title="Nest (indent)"
                    className="flex h-5 w-5 items-center justify-center rounded text-slate-500 hover:bg-slate-200 disabled:opacity-30 dark:hover:bg-slate-800"
                  >
                    <IndentIncrease className="h-3 w-3" />
                  </button>
                </div>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => onJumpToPage(item.pageNumber)}
                    className="rounded px-1.5 py-0.5 text-[10px] font-semibold text-blue-600 hover:bg-blue-50 dark:text-blue-400 dark:hover:bg-blue-950/40"
                  >
                    Go
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setItems((prev) => prev.filter((_, i) => i !== idx));
                      setDirty(true);
                    }}
                    aria-label="Delete bookmark"
                    className="flex h-5 w-5 items-center justify-center rounded text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
};
