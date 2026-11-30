import React, {Suspense} from 'react';
import type {PDFDocumentProxy} from 'pdfjs-dist';
import {BookOpen, Layers, Paperclip} from 'lucide-react';
import type {PdfOutlineItem, PdfPageBaseSize} from './pdfViewerUtils';
import {PdfPageThumbnailsSidebar} from './PdfPageThumbnailsSidebar';

const PdfBookmarksEditor = React.lazy(() =>
  import('./PdfBookmarksEditor').then((m) => ({default: m.PdfBookmarksEditor})),
);
const PdfAttachmentsAndLayersPanel = React.lazy(() =>
  import('./PdfAttachmentsAndLayersPanel').then((m) => ({
    default: m.PdfAttachmentsAndLayersPanel,
  })),
);

const OUTLINE_INDENT_CLASSES = ['pl-2.5', 'pl-5', 'pl-7', 'pl-9', 'pl-11', 'pl-12', 'pl-14'] as const;

export interface PdfLeftSidebarProps {
  sidebarTab: 'thumbnails' | 'outline' | 'attachments' | 'layers';
  setSidebarTab: (tab: 'thumbnails' | 'outline' | 'attachments' | 'layers') => void;
  sidebarScrollRef: React.RefObject<HTMLDivElement | null>;
  pdfDoc: PDFDocumentProxy;
  pdfBytes: Uint8Array | null;
  fileName: string;
  numPages: number;
  pageBaseSizes: PdfPageBaseSize[];
  currentPage: number;
  viewRotation: number;
  firstPageRendered: boolean;
  isEditing: boolean;
  outline: PdfOutlineItem[];
  onSelectPage: (pageNum: number) => void;
  onApplyBytes: (next: Uint8Array, summary: string) => void;
  onCreateNewPdf: (name: string, bytes: Uint8Array) => Promise<void>;
  onToast: (msg: string, variant?: 'success' | 'error' | 'info' | 'warning') => void;
}

export const PdfLeftSidebar: React.FC<PdfLeftSidebarProps> = ({
  sidebarTab,
  setSidebarTab,
  sidebarScrollRef,
  pdfDoc,
  pdfBytes,
  fileName,
  numPages,
  pageBaseSizes,
  currentPage,
  viewRotation,
  firstPageRendered,
  isEditing,
  outline,
  onSelectPage,
  onApplyBytes,
  onCreateNewPdf,
  onToast,
}) => {
  return (
    <aside className="absolute inset-y-0 left-0 z-20 flex w-52 shrink-0 flex-col border-r border-slate-200 bg-white shadow-xl lg:static lg:shadow-none dark:border-slate-800 dark:bg-slate-900">
      <div className="grid grid-cols-4 items-center gap-0.5 border-b border-slate-200 p-1.5 dark:border-slate-800">
        <button
          type="button"
          data-testid="pdf-sidebar-tab-thumbnails"
          onClick={() => setSidebarTab('thumbnails')}
          className={`rounded-lg py-1.5 text-[11px] font-semibold ${
            sidebarTab === 'thumbnails'
              ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
              : 'text-slate-600 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800'
          }`}
        >
          Pages
        </button>
        <button
          type="button"
          data-testid="pdf-sidebar-tab-outline"
          onClick={() => setSidebarTab('outline')}
          className={`rounded-lg py-1.5 text-[11px] font-semibold ${
            sidebarTab === 'outline'
              ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
              : 'text-slate-600 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800'
          }`}
        >
          Outline
        </button>
        <button
          type="button"
          data-testid="pdf-sidebar-tab-attachments"
          onClick={() => setSidebarTab('attachments')}
          title="Embedded file attachments"
          className={`inline-flex items-center justify-center gap-0.5 rounded-lg py-1.5 text-[11px] font-semibold ${
            sidebarTab === 'attachments'
              ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
              : 'text-slate-600 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800'
          }`}
        >
          <Paperclip className="h-3 w-3" />
          <span className="sr-only">Attachments</span>
        </button>
        <button
          type="button"
          data-testid="pdf-sidebar-tab-layers"
          onClick={() => setSidebarTab('layers')}
          title="Optional Content Groups (Layers)"
          className={`inline-flex items-center justify-center gap-0.5 rounded-lg py-1.5 text-[11px] font-semibold ${
            sidebarTab === 'layers'
              ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
              : 'text-slate-600 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800'
          }`}
        >
          <Layers className="h-3 w-3" />
          <span className="sr-only">Layers</span>
        </button>
      </div>

      <div ref={sidebarScrollRef} className="flex-1 overflow-y-auto p-2.5">
        {sidebarTab === 'thumbnails' ? (
          <PdfPageThumbnailsSidebar
            pdfDoc={pdfDoc}
            pdfBytes={pdfBytes}
            fileName={fileName}
            numPages={numPages}
            pageBaseSizes={pageBaseSizes}
            currentPage={currentPage}
            viewRotation={viewRotation}
            enabled={firstPageRendered}
            isEditing={isEditing}
            scrollRootRef={sidebarScrollRef}
            onSelectPage={onSelectPage}
            onApplyBytes={onApplyBytes}
            onCreateNewPdf={onCreateNewPdf}
            onToast={onToast}
          />
        ) : sidebarTab === 'attachments' || sidebarTab === 'layers' ? (
          <Suspense
            fallback={<p className="py-4 text-center text-xs text-slate-500">Loading panel…</p>}
          >
            <PdfAttachmentsAndLayersPanel
              mode={sidebarTab}
              pdfBytes={pdfBytes}
              isEditing={isEditing}
              onApplyBytes={onApplyBytes}
              onToast={onToast}
            />
          </Suspense>
        ) : isEditing && pdfBytes && pdfDoc ? (
          <Suspense
            fallback={<p className="py-4 text-center text-xs text-slate-500">Loading outline…</p>}
          >
            <PdfBookmarksEditor
              pdfBytes={pdfBytes}
              pdfDoc={pdfDoc}
              outline={outline}
              currentPage={currentPage}
              numPages={numPages}
              onJumpToPage={onSelectPage}
              onApplyBytes={onApplyBytes}
              onToast={onToast}
            />
          </Suspense>
        ) : outline.length === 0 ? (
          <div className="p-3 text-center text-xs text-slate-500 dark:text-slate-400">
            <BookOpen className="mx-auto mb-2 h-5 w-5 text-slate-400" />
            This PDF has no embedded bookmark outline.
          </div>
        ) : (
          <ul className="space-y-1" data-testid="pdf-sidebar-outline">
            {outline.map((item, idx) => {
              const indentClass =
                OUTLINE_INDENT_CLASSES[
                  Math.min(OUTLINE_INDENT_CLASSES.length - 1, Math.max(0, item.depth))
                ];
              return (
                <li key={`${item.title}_${idx}`}>
                  <button
                    type="button"
                    disabled={!item.pageNumber}
                    onClick={() => item.pageNumber && onSelectPage(item.pageNumber)}
                    data-outline-page={item.pageNumber ?? ''}
                    className={`flex w-full items-center justify-between gap-2 rounded-lg py-2 pr-2.5 text-left text-xs text-slate-700 hover:bg-slate-100 disabled:opacity-50 dark:text-slate-300 dark:hover:bg-slate-800 ${indentClass}`}
                  >
                    <span className="truncate">{item.title}</span>
                    {item.pageNumber && (
                      <span className="shrink-0 text-[11px] tabular-nums text-slate-400">
                        {item.pageNumber}
                      </span>
                    )}
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </aside>
  );
};
