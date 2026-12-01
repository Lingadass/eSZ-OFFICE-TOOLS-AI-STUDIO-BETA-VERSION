import React, {Suspense} from 'react';
import type {PDFDocumentProxy} from 'pdfjs-dist';
import type {OfficeFileRecord} from '../../core/types';
import {ErrorBoundary} from '../../shell/ErrorBoundary';
import type {
  PdfAnnotationItem,
  PdfFormFieldInfo,
  PdfHeaderFooterConfig,
  PdfPageNumberConfig,
  PdfWatermarkConfig,
} from './pdfTypes';
import {useEditStore} from './useEditStore';
import type {PdfOverlayTab} from './PdfOverlaysModal';
import {PdfCoachMarks} from './PdfCoachMarks';
import type {PdfVersionSnapshotMeta} from './usePdfSafetyAndRecovery';

const PdfOrganizeModal = React.lazy(() =>
  import('./PdfOrganizeModal').then((m) => ({default: m.PdfOrganizeModal})),
);
const PdfFindReplaceRedactModal = React.lazy(() =>
  import('./PdfFindReplaceRedactModal').then((m) => ({default: m.PdfFindReplaceRedactModal})),
);
const PdfFormsAndSignModal = React.lazy(() =>
  import('./PdfFormsAndSignModal').then((m) => ({default: m.PdfFormsAndSignModal})),
);
const PdfSecurityAndConvertModal = React.lazy(() =>
  import('./PdfSecurityAndConvertModal').then((m) => ({default: m.PdfSecurityAndConvertModal})),
);
const PdfCompareModal = React.lazy(() =>
  import('./PdfCompareModal').then((m) => ({default: m.PdfCompareModal})),
);
const PdfOptimizeAndAuditModal = React.lazy(() =>
  import('./PdfOptimizeAndAuditModal').then((m) => ({default: m.PdfOptimizeAndAuditModal})),
);
const PdfOverlaysModal = React.lazy(() =>
  import('./PdfOverlaysModal').then((m) => ({default: m.PdfOverlaysModal})),
);
const PdfVersionSnapshotsModal = React.lazy(() =>
  import('./PdfVersionSnapshotsModal').then((m) => ({default: m.PdfVersionSnapshotsModal})),
);

export interface PdfModalsHostProps {
  fileId: string;
  fileName: string;
  folderId: string | null;
  isEditing: boolean;
  presentationMode: boolean;
  pdfBytes: Uint8Array | null;
  pdfDoc: PDFDocumentProxy | null;
  numPages: number;
  currentPage: number;
  activePassword: string | undefined;
  vaultPdfFiles: OfficeFileRecord[];
  pendingRedactions: PdfAnnotationItem[];
  watermark: PdfWatermarkConfig;
  headerFooter: PdfHeaderFooterConfig;
  pageNumbers: PdfPageNumberConfig;
  organizeOpen: boolean;
  setOrganizeOpen: (open: boolean) => void;
  findReplaceModal: {open: boolean; tab: 'replace' | 'redact'};
  setFindReplaceModal: React.Dispatch<React.SetStateAction<{open: boolean; tab: 'replace' | 'redact'}>>;
  formsModal: {open: boolean; tab: 'forms' | 'signature'};
  setFormsModal: React.Dispatch<React.SetStateAction<{open: boolean; tab: 'forms' | 'signature'}>>;
  securityModal: {open: boolean; tab: 'security' | 'convert' | 'ocr'};
  setSecurityModal: React.Dispatch<React.SetStateAction<{open: boolean; tab: 'security' | 'convert' | 'ocr'}>>;
  compareOpen: boolean;
  setCompareOpen: (open: boolean) => void;
  optimizeAuditModal: {open: boolean; tab: 'optimize' | 'audit'};
  setOptimizeAuditModal: React.Dispatch<React.SetStateAction<{open: boolean; tab: 'optimize' | 'audit'}>>;
  overlaysModal: {open: boolean; tab: PdfOverlayTab};
  setOverlaysModal: React.Dispatch<React.SetStateAction<{open: boolean; tab: PdfOverlayTab}>>;
  versionsOpen: boolean;
  setVersionsOpen: (open: boolean) => void;
  snapshots: PdfVersionSnapshotMeta[];
  onRestoreSnapshot: (snap: PdfVersionSnapshotMeta) => Promise<void>;
  onRevertToOriginal: () => Promise<void>;
  onCaptureManualSnapshot: () => Promise<void>;
  onApplyBytes: (next: Uint8Array, summary: string, nextPassword?: string) => void | Promise<boolean | void>;
  onCreateFileFromBytes: (
    name: string,
    moduleType: 'pdf' | 'docs' | 'sheets' | 'slides',
    bytes: Uint8Array,
    folderId: string | null,
    openAfter?: boolean,
  ) => Promise<unknown>;
  onJumpToPage: (pageNum: number) => void;
  onReadySignature: (dataUrl: string, placeImmediately: boolean) => void;
  onEnterEdit: () => void;
  setCommentsOpen: (open: boolean) => void;
  pdfForms: {
    fields: PdfFormFieldInfo[];
    pendingSignFieldId: string | null;
    setPendingSignFieldId: (id: string | null) => void;
    unsignedSignatureFields: PdfFormFieldInfo[];
    stampSignatureIntoField: (fieldId: string, dataUrl: string) => void;
    setFormsDesignerOpen: (open: boolean) => void;
    handleAutoFill: () => void;
    handleExportFormData: (format: 'json' | 'csv' | 'xfdf' | 'fdf') => void;
    handleImportFormData: (file: File) => Promise<void>;
  };
  onToast: (msg: string, variant?: 'success' | 'error' | 'info' | 'warning') => void;
}

export const PdfModalsHost: React.FC<PdfModalsHostProps> = ({
  fileId,
  fileName,
  folderId,
  isEditing,
  presentationMode,
  pdfBytes,
  pdfDoc,
  numPages,
  currentPage,
  activePassword,
  vaultPdfFiles,
  pendingRedactions,
  watermark,
  headerFooter,
  pageNumbers,
  organizeOpen,
  setOrganizeOpen,
  findReplaceModal,
  setFindReplaceModal,
  formsModal,
  setFormsModal,
  securityModal,
  setSecurityModal,
  compareOpen,
  setCompareOpen,
  optimizeAuditModal,
  setOptimizeAuditModal,
  overlaysModal,
  setOverlaysModal,
  versionsOpen,
  setVersionsOpen,
  snapshots,
  onRestoreSnapshot,
  onRevertToOriginal,
  onCaptureManualSnapshot,
  onApplyBytes,
  onCreateFileFromBytes,
  onJumpToPage,
  onReadySignature,
  onEnterEdit,
  setCommentsOpen,
  pdfForms,
  onToast,
}) => {
  const closeAllModals = () => {
    setOrganizeOpen(false);
    setFindReplaceModal((m) => ({...m, open: false}));
    setFormsModal((m) => ({...m, open: false}));
    setSecurityModal((m) => ({...m, open: false}));
    setCompareOpen(false);
    setOptimizeAuditModal((m) => ({...m, open: false}));
    setOverlaysModal((m) => ({...m, open: false}));
    setVersionsOpen(false);
  };

  const activeModalKey = `${organizeOpen}-${findReplaceModal.open}-${formsModal.open}-${securityModal.open}-${compareOpen}-${optimizeAuditModal.open}-${overlaysModal.open}-${versionsOpen}`;

  return (
    <>
      <ErrorBoundary
        variant="modal"
        label="PDF tool dialog"
        resetKey={activeModalKey}
        onReset={closeAllModals}
      >
        <Suspense fallback={null}>
          {isEditing && pdfBytes && organizeOpen && (
            <PdfOrganizeModal
              open={organizeOpen}
              onClose={() => setOrganizeOpen(false)}
              fileName={fileName}
              pdfBytes={pdfBytes}
              pdfDoc={pdfDoc}
              initialPage={currentPage}
              vaultPdfFiles={vaultPdfFiles}
              onApplyBytes={(next, summary) => onApplyBytes(next, summary)}
              onCreateNewPdf={async (name, bytes) => {
                await onCreateFileFromBytes(name, 'pdf', bytes, folderId, true);
              }}
              onToast={onToast}
            />
          )}

          {isEditing && pdfBytes && findReplaceModal.open && (
            <PdfFindReplaceRedactModal
              open={findReplaceModal.open}
              initialTab={findReplaceModal.tab}
              fileId={fileId}
              pdfBytes={pdfBytes}
              pdfDoc={pdfDoc}
              activePassword={activePassword}
              pendingRedactions={pendingRedactions}
              onClose={() => setFindReplaceModal((m) => ({...m, open: false}))}
              onJumpToPage={onJumpToPage}
              onApplyBytes={(next, summary) => onApplyBytes(next, summary)}
              onToast={onToast}
            />
          )}

          {pdfBytes && formsModal.open && (
            <PdfFormsAndSignModal
              open={formsModal.open}
              initialTab={formsModal.tab}
              onClose={() => {
                setFormsModal((m) => ({...m, open: false}));
                pdfForms.setPendingSignFieldId(null);
              }}
              pdfBytes={pdfBytes}
              onApplyBytes={(next, summary) => onApplyBytes(next, summary)}
              onReadySignature={onReadySignature}
              onToast={onToast}
              liveFields={pdfForms.fields}
              targetSignatureFieldId={pdfForms.pendingSignFieldId}
              unsignedSignatureFields={pdfForms.unsignedSignatureFields}
              onStampSignatureField={pdfForms.stampSignatureIntoField}
              onOpenFormDesigner={() => {
                if (!isEditing) onEnterEdit();
                pdfForms.setFormsDesignerOpen(true);
                setCommentsOpen(false);
              }}
              onAutoFillForm={pdfForms.handleAutoFill}
              onExportFormData={pdfForms.handleExportFormData}
              onImportFormData={(file) => void pdfForms.handleImportFormData(file)}
            />
          )}

          {isEditing && pdfBytes && securityModal.open && (
            <PdfSecurityAndConvertModal
              open={securityModal.open}
              initialTab={securityModal.tab}
              onClose={() => setSecurityModal((m) => ({...m, open: false}))}
              fileName={fileName}
              numPages={numPages}
              pdfBytes={pdfBytes}
              currentPassword={activePassword}
              pendingRedactions={pendingRedactions}
              onApplyBytes={(next, summary, nextPw) => onApplyBytes(next, summary, nextPw)}
              onClearRedactions={() => {
                const store = useEditStore.getState();
                const currentAnns = store.docs[fileId]?.history.present.annotations ?? [];
                store.replaceAnnotations(
                  fileId,
                  currentAnns.filter((a) => a.tool !== 'redact'),
                  false,
                );
              }}
              onCreateNewPdf={async (name, bytes) => {
                await onCreateFileFromBytes(name, 'pdf', bytes, folderId, true);
              }}
              onCreateVaultFile={async (name, moduleType, bytes) => {
                await onCreateFileFromBytes(name, moduleType, bytes, folderId, true);
              }}
              onToast={onToast}
            />
          )}

          {pdfBytes && compareOpen && (
            <PdfCompareModal
              open={compareOpen}
              onClose={() => setCompareOpen(false)}
              fileName={fileName}
              pdfBytes={pdfBytes}
              vaultPdfFiles={vaultPdfFiles}
              onToast={onToast}
            />
          )}

          {pdfBytes && optimizeAuditModal.open && (
            <PdfOptimizeAndAuditModal
              open={optimizeAuditModal.open}
              initialTab={optimizeAuditModal.tab}
              onClose={() => setOptimizeAuditModal((m) => ({...m, open: false}))}
              fileName={fileName}
              pdfBytes={pdfBytes}
              onApplyBytes={(next, summary) => onApplyBytes(next, summary)}
              onCreateNewPdf={async (name, bytes) => {
                await onCreateFileFromBytes(name, 'pdf', bytes, folderId, true);
              }}
              onToast={onToast}
            />
          )}

          {isEditing && pdfBytes && overlaysModal.open && (
            <PdfOverlaysModal
              open={overlaysModal.open}
              initialTab={overlaysModal.tab}
              onClose={() => setOverlaysModal((m) => ({...m, open: false}))}
              fileName={fileName}
              pdfBytes={pdfBytes}
              pdfDoc={pdfDoc}
              numPages={numPages}
              initialPage={currentPage}
              activePassword={activePassword}
              initialWatermark={watermark}
              initialHeaderFooter={headerFooter}
              initialPageNumbers={pageNumbers}
              onApplyBytes={(next, summary) => onApplyBytes(next, summary)}
              onToast={onToast}
            />
          )}

          {versionsOpen && (
            <PdfVersionSnapshotsModal
              open={versionsOpen}
              onClose={() => setVersionsOpen(false)}
              fileName={fileName}
              snapshots={snapshots}
              onRestoreSnapshot={onRestoreSnapshot}
              onRevertToOriginal={onRevertToOriginal}
              onCaptureManualSnapshot={onCaptureManualSnapshot}
            />
          )}
        </Suspense>
      </ErrorBoundary>

      <PdfCoachMarks visible={isEditing && !presentationMode && Boolean(pdfDoc)} />
    </>
  );
};
