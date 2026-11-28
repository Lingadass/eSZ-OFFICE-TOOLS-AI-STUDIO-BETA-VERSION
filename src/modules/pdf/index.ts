/**
 * Public barrel for the PDF module (`src/modules/pdf`).
 * Preserves stable exports across internal splits.
 */
export {default as PdfModule} from './PdfModule';
export type {OfficeModuleProps} from './PdfModule';

export * from './pdfTypes';
export * from './pdfPure';
export * from './pdfCoordUtils';
export * from './pdfAnnotReader';
export * from './pdfAnnotWriter';
export * from './pdfForms';
export * from './pdfPageOps';
export * from './pdfPhase04';
export * from './pdfCommandBus';
export {useEditStore, getDefaultStyleForTool} from './useEditStore';
