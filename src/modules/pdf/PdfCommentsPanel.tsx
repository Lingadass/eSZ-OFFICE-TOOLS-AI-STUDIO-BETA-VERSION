import React, {useMemo, useState} from 'react';
import {
  CheckCircle2,
  Download,
  Filter,
  MessageSquare,
  Printer,
  Send,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import type {PdfAnnotationItem, PdfAnnotationStatus} from './pdfTypes';
import {useEditStore} from './useEditStore';

export interface PdfCommentsPanelProps {
  fileId: string;
  fileName: string;
  currentPage: number; // 1-based
  focusedAnnotationId: string | null;
  onJumpToPage: (pageNum: number) => void;
  onClose: () => void;
  onToast?: (message: string, variant?: 'success' | 'error' | 'info') => void;
}

type TypeFilter = 'all' | 'sticky' | 'markup' | 'text' | 'shapes';
type StatusFilter = 'all' | 'open' | 'accepted' | 'completed' | 'rejected';
type SortMode = 'page' | 'newest' | 'author';

function matchesTypeFilter(ann: PdfAnnotationItem, filter: TypeFilter): boolean {
  if (filter === 'all') return true;
  if (filter === 'sticky') return ann.tool === 'sticky';
  if (filter === 'markup') {
    return (
      ann.tool === 'highlight' ||
      ann.tool === 'underline' ||
      ann.tool === 'strikethrough' ||
      ann.tool === 'squiggly'
    );
  }
  if (filter === 'text') return ann.tool === 'text' || ann.tool === 'callout';
  return (
    ann.tool === 'rect' ||
    ann.tool === 'rounded-rect' ||
    ann.tool === 'ellipse' ||
    ann.tool === 'line' ||
    ann.tool === 'arrow' ||
    ann.tool === 'polygon' ||
    ann.tool === 'polyline' ||
    ann.tool === 'cloud' ||
    ann.tool === 'freehand' ||
    ann.tool === 'highlighter-pen'
  );
}

function buildCommentSummaryMarkdown(fileName: string, items: PdfAnnotationItem[]): string {
  const lines: string[] = [
    `# Comment Summary — ${fileName}`,
    `Generated: ${new Date().toLocaleString()}`,
    `Total Annotations: ${items.length}`,
    '',
  ];

  for (const item of items) {
    lines.push(
      `## Page ${item.pageIndex + 1} · ${item.tool.toUpperCase()} (${item.status && item.status !== 'none' ? item.status : 'open'})`,
    );
    lines.push(`- **Author:** ${item.author || 'Local User'}`);
    if (item.selectedText) {
      lines.push(`- **Quoted text:** "${item.selectedText.replace(/\s+/g, ' ').trim()}"`);
    }
    if (item.text) {
      lines.push(`- **Comment:** ${item.text}`);
    }
    if (item.replies && item.replies.length > 0) {
      lines.push('- **Replies:**');
      for (const r of item.replies) {
        lines.push(`  - *${r.author}*: ${r.text}`);
      }
    }
    lines.push('');
  }
  return lines.join('\n');
}

export const PdfCommentsPanel: React.FC<PdfCommentsPanelProps> = ({
  fileId,
  fileName,
  currentPage,
  focusedAnnotationId,
  onJumpToPage,
  onClose,
  onToast,
}) => {
  const docState = useEditStore((s) => s.docs[fileId]);
  const authorName = useEditStore((s) => s.authorName);
  const annotations = docState?.history.present.annotations ?? [];

  const [typeFilter, setTypeFilter] = useState<TypeFilter>('all');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [authorFilter, setAuthorFilter] = useState<string>('all');
  const [pageScope, setPageScope] = useState<'all' | 'current'>('all');
  const [sortMode, setSortMode] = useState<SortMode>('page');
  const [replyDrafts, setReplyDrafts] = useState<Record<string, string>>({});

  const authors = useMemo(() => {
    const set = new Set<string>();
    for (const a of annotations) {
      if (a.author) set.add(a.author);
    }
    return Array.from(set).sort();
  }, [annotations]);

  const filtered = useMemo(() => {
    const list = annotations.filter((a) => {
      if (!matchesTypeFilter(a, typeFilter)) return false;
      if (pageScope === 'current' && a.pageIndex + 1 !== currentPage) return false;
      if (authorFilter !== 'all' && (a.author || 'Local User') !== authorFilter) return false;
      const st = a.status || 'none';
      if (statusFilter === 'open' && st !== 'none') return false;
      if (statusFilter !== 'all' && statusFilter !== 'open' && st !== statusFilter) return false;
      return true;
    });

    return list.sort((a, b) => {
      if (sortMode === 'newest') return (b.updatedAt ?? 0) - (a.updatedAt ?? 0);
      if (sortMode === 'author') return (a.author || '').localeCompare(b.author || '');
      if (a.pageIndex !== b.pageIndex) return a.pageIndex - b.pageIndex;
      return a.y - b.y;
    });
  }, [annotations, authorFilter, currentPage, pageScope, sortMode, statusFilter, typeFilter]);

  const handleExportSummary = () => {
    const md = buildCommentSummaryMarkdown(fileName, filtered);
    const blob = new Blob([md], {type: 'text/markdown;charset=utf-8'});
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${fileName.replace(/\.pdf$/i, '')}-comments.md`;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    onToast?.(`Exported ${filtered.length} comment(s) to Markdown.`, 'success');
  };

  const handlePrintSummary = () => {
    const iframe = document.createElement('iframe');
    iframe.style.position = 'fixed';
    iframe.style.width = '0';
    iframe.style.height = '0';
    iframe.style.border = '0';
    document.body.appendChild(iframe);
    const doc = iframe.contentDocument;
    if (!doc) {
      document.body.removeChild(iframe);
      return;
    }

    // Build print DOM strictly via safe DOM nodes (zero innerHTML with PDF-derived strings!)
    const style = doc.createElement('style');
    style.textContent =
      'body{font-family:system-ui,sans-serif;padding:24px;color:#0f172a;} h1{font-size:18px;margin:0 0 8px;} .meta{font-size:12px;color:#475569;margin-bottom:16px;} .card{border:1px solid #cbd5e1;border-radius:8px;padding:10px 12px;margin-bottom:10px;page-break-inside:avoid;} .head{font-weight:700;font-size:12px;margin-bottom:4px;} .quote{font-style:italic;color:#475569;font-size:12px;margin:4px 0;} .body{font-size:13px;margin:4px 0;} .reply{font-size:12px;margin-left:14px;color:#334155;border-left:2px solid #cbd5e1;padding-left:8px;margin-top:4px;}';
    doc.head.appendChild(style);

    const h1 = doc.createElement('h1');
    h1.textContent = `Comment Summary — ${fileName}`;
    doc.body.appendChild(h1);

    const meta = doc.createElement('div');
    meta.className = 'meta';
    meta.textContent = `Generated ${new Date().toLocaleString()} · ${filtered.length} item(s)`;
    doc.body.appendChild(meta);

    for (const item of filtered) {
      const card = doc.createElement('div');
      card.className = 'card';

      const head = doc.createElement('div');
      head.className = 'head';
      head.textContent = `Page ${item.pageIndex + 1} · ${item.tool.toUpperCase()} · ${item.author || 'Local User'} · ${item.status && item.status !== 'none' ? item.status : 'open'}`;
      card.appendChild(head);

      if (item.selectedText) {
        const quote = doc.createElement('div');
        quote.className = 'quote';
        quote.textContent = `"${item.selectedText}"`;
        card.appendChild(quote);
      }

      if (item.text) {
        const body = doc.createElement('div');
        body.className = 'body';
        body.textContent = item.text;
        card.appendChild(body);
      }

      for (const r of item.replies ?? []) {
        const rep = doc.createElement('div');
        rep.className = 'reply';
        rep.textContent = `${r.author}: ${r.text}`;
        card.appendChild(rep);
      }

      doc.body.appendChild(card);
    }

    iframe.contentWindow?.focus();
    iframe.contentWindow?.print();
    window.setTimeout(() => {
      if (iframe.parentNode) iframe.parentNode.removeChild(iframe);
    }, 1500);
  };

  return (
    <aside
      data-pdf-comments-panel="true"
      className="flex h-full w-80 shrink-0 flex-col border-l border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900"
    >
      {/* Header */}
      <div className="flex items-center justify-between border-b border-slate-200 px-3 py-2.5 dark:border-slate-800">
        <div className="flex items-center gap-2">
          <MessageSquare className="h-4 w-4 text-blue-600" />
          <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
            Comments & Markup ({filtered.length})
          </h3>
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            title="Export Comment Summary (.md)"
            onClick={handleExportSummary}
            className="rounded p-1 text-slate-500 hover:bg-slate-100 hover:text-slate-800 dark:hover:bg-slate-800"
          >
            <Download className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            title="Print Comment Summary"
            onClick={handlePrintSummary}
            className="rounded p-1 text-slate-500 hover:bg-slate-100 hover:text-slate-800 dark:hover:bg-slate-800"
          >
            <Printer className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            title="Close comments panel"
            onClick={onClose}
            className="rounded p-1 text-slate-500 hover:bg-slate-100 hover:text-slate-800 dark:hover:bg-slate-800"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Author Identity & Filters */}
      <div className="space-y-2 border-b border-slate-100 bg-slate-50/70 px-3 py-2 text-[11px] dark:border-slate-800 dark:bg-slate-950/50">
        <div className="flex items-center gap-1.5">
          <span className="text-slate-500">Author:</span>
          <input
            type="text"
            value={authorName}
            onChange={(e) => useEditStore.getState().setAuthorName(e.target.value)}
            placeholder="Your name"
            className="h-6 flex-1 rounded border border-slate-200 bg-white px-2 text-[11px] dark:border-slate-700 dark:bg-slate-900"
          />
        </div>

        <div className="grid grid-cols-2 gap-1.5">
          <select
            aria-label="Filter by type"
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value as TypeFilter)}
            className="h-6 rounded border border-slate-200 bg-white px-1.5 text-[11px] dark:border-slate-700 dark:bg-slate-900"
          >
            <option value="all">All Types</option>
            <option value="sticky">Sticky Notes</option>
            <option value="markup">Text Markup</option>
            <option value="text">Text & Callouts</option>
            <option value="shapes">Shapes & Ink</option>
          </select>

          <select
            aria-label="Filter by status"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as StatusFilter)}
            className="h-6 rounded border border-slate-200 bg-white px-1.5 text-[11px] dark:border-slate-700 dark:bg-slate-900"
          >
            <option value="all">All Status</option>
            <option value="open">Open</option>
            <option value="completed">Resolved</option>
            <option value="accepted">Accepted</option>
            <option value="rejected">Rejected</option>
          </select>

          <select
            aria-label="Filter by page"
            value={pageScope}
            onChange={(e) => setPageScope(e.target.value as 'all' | 'current')}
            className="h-6 rounded border border-slate-200 bg-white px-1.5 text-[11px] dark:border-slate-700 dark:bg-slate-900"
          >
            <option value="all">All Pages</option>
            <option value="current">Page {currentPage} Only</option>
          </select>

          <select
            aria-label="Sort comments"
            value={sortMode}
            onChange={(e) => setSortMode(e.target.value as SortMode)}
            className="h-6 rounded border border-slate-200 bg-white px-1.5 text-[11px] dark:border-slate-700 dark:bg-slate-900"
          >
            <option value="page">Sort: Page</option>
            <option value="newest">Sort: Newest</option>
            <option value="author">Sort: Author</option>
          </select>
        </div>

        {authors.length > 1 && (
          <div className="flex items-center gap-1.5">
            <Filter className="h-3 w-3 text-slate-400" />
            <select
              aria-label="Filter by author"
              value={authorFilter}
              onChange={(e) => setAuthorFilter(e.target.value)}
              className="h-6 flex-1 rounded border border-slate-200 bg-white px-1.5 text-[11px] dark:border-slate-700 dark:bg-slate-900"
            >
              <option value="all">All Authors ({authors.length})</option>
              {authors.map((a) => (
                <option key={a} value={a}>
                  {a}
                </option>
              ))}
            </select>
          </div>
        )}
      </div>

      {/* Comment Thread List */}
      <div className="flex-1 space-y-2 overflow-y-auto p-3">
        {filtered.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-200 p-6 text-center text-xs text-slate-500 dark:border-slate-800">
            No comments or annotations match your filter. Select text or use the Sticky Note tool (N) to add one.
          </div>
        ) : (
          filtered.map((item) => {
            const isFocused = focusedAnnotationId === item.id || docState?.selectedIds.includes(item.id);
            const isResolved = item.status === 'completed' || item.status === 'accepted';
            const draft = replyDrafts[item.id] ?? '';

            const setStatus = (st: PdfAnnotationStatus) => {
              useEditStore.getState().setAnnotationStatus(fileId, item.id, st);
            };

            return (
              <div
                key={item.id}
                onClick={() => {
                  onJumpToPage(item.pageIndex + 1);
                  useEditStore.getState().selectIds(fileId, [item.id]);
                }}
                className={`cursor-pointer rounded-xl border p-2.5 text-xs transition-colors ${
                  isFocused
                    ? 'border-blue-500 bg-blue-50/40 dark:bg-blue-950/20'
                    : 'border-slate-200 bg-white hover:border-slate-300 dark:border-slate-800 dark:bg-slate-900'
                }`}
              >
                <div className="mb-1.5 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <span
                      className="h-2.5 w-2.5 rounded-full"
                      style={{backgroundColor: item.color}}
                    />
                    <span className="font-semibold text-slate-800 dark:text-slate-100">
                      {item.author || 'Local User'}
                    </span>
                    <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                      P.{item.pageIndex + 1} · {item.tool}
                    </span>
                  </div>
                  <div className="flex items-center gap-0.5" onClick={(e) => e.stopPropagation()}>
                    <button
                      type="button"
                      title={isResolved ? 'Reopen' : 'Mark Resolved'}
                      onClick={() => setStatus(isResolved ? 'none' : 'completed')}
                      className={`rounded p-1 ${
                        isResolved ? 'text-emerald-600' : 'text-slate-400 hover:text-emerald-600'
                      }`}
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      title="Mark Rejected"
                      onClick={() => setStatus(item.status === 'rejected' ? 'none' : 'rejected')}
                      className={`rounded p-1 ${
                        item.status === 'rejected' ? 'text-rose-600' : 'text-slate-400 hover:text-rose-600'
                      }`}
                    >
                      <XCircle className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      title="Delete annotation"
                      disabled={Boolean(item.locked)}
                      onClick={() => useEditStore.getState().deleteAnnotations(fileId, [item.id])}
                      className="rounded p-1 text-slate-400 hover:text-rose-600 disabled:opacity-40"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>

                {item.selectedText && (
                  <blockquote className="mb-1.5 border-l-2 border-amber-400 pl-2 text-[11px] italic text-slate-600 dark:text-slate-400">
                    “{item.selectedText}”
                  </blockquote>
                )}

                {/* Editable comment note */}
                <textarea
                  rows={item.tool === 'sticky' || item.text ? 2 : 1}
                  value={item.text ?? ''}
                  placeholder="Add comment note..."
                  onClick={(e) => e.stopPropagation()}
                  onChange={(e) =>
                    useEditStore.getState().updateAnnotation(fileId, item.id, {text: e.target.value}, false)
                  }
                  className="w-full resize-none rounded-md border border-slate-200 bg-slate-50/70 px-2 py-1 text-[11px] text-slate-800 focus:border-blue-500 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-800/70 dark:text-slate-100"
                />

                {/* Replies Thread */}
                {item.replies && item.replies.length > 0 && (
                  <div className="mt-2 space-y-1.5 border-l-2 border-slate-200 pl-2.5 dark:border-slate-700">
                    {item.replies.map((rep) => (
                      <div key={rep.id} className="text-[11px]">
                        <span className="font-semibold text-slate-700 dark:text-slate-200">
                          {rep.author}:{' '}
                        </span>
                        <span className="text-slate-600 dark:text-slate-300">{rep.text}</span>
                      </div>
                    ))}
                  </div>
                )}

                {/* Add Reply Input */}
                <form
                  onClick={(e) => e.stopPropagation()}
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!draft.trim()) return;
                    useEditStore.getState().addReply(fileId, item.id, draft);
                    setReplyDrafts((prev) => ({...prev, [item.id]: ''}));
                  }}
                  className="mt-2 flex items-center gap-1"
                >
                  <input
                    type="text"
                    value={draft}
                    onChange={(e) => setReplyDrafts((prev) => ({...prev, [item.id]: e.target.value}))}
                    placeholder="Write a reply..."
                    className="h-6 flex-1 rounded border border-slate-200 bg-white px-2 text-[11px] dark:border-slate-700 dark:bg-slate-800"
                  />
                  <button
                    type="submit"
                    title="Send reply"
                    className="flex h-6 w-6 items-center justify-center rounded bg-blue-600 text-white hover:bg-blue-700"
                  >
                    <Send className="h-3 w-3" />
                  </button>
                </form>
              </div>
            );
          })
        )}
      </div>
    </aside>
  );
};
