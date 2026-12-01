import {PDFDict, PDFDocument, PDFName} from 'pdf-lib';
import {isQuotaExceededError} from '../../core/storage/fileRules';
import {
  StorageQuotaError,
  deleteTempBlob,
  readTempBlob,
  writeTempBlob,
} from '../../core/storage/opfs';

export const PDF_VERIFY_TIMEOUT_MS = 5_000;
export const PDF_QPDF_MAX_CHECK_BYTES = 50 * 1024 * 1024; // 50 MB
export const PDF_VERIFY_MAX_THUMB_PX = 256;

// ─── Background Worker Job Tracker & Save Mutex ─────────────────────────────

const activeBackgroundJobs = new Map<symbol, string>();
const inFlightSaveFiles = new Set<string>();

/**
 * Registers a running heavy PDF background job (OCR, Optimize, Convert, Redact, Organize).
 * Returns a release callback to invoke in `finally`.
 */
export function beginPdfBackgroundJob(label: string): () => void {
  const token = Symbol(label);
  activeBackgroundJobs.set(token, label);
  let released = false;
  return () => {
    if (released) return;
    released = true;
    activeBackgroundJobs.delete(token);
  };
}

export function getActivePdfBackgroundJob(): string | null {
  for (const label of activeBackgroundJobs.values()) {
    return label;
  }
  return null;
}

export function isPdfSaveInFlight(fileId: string): boolean {
  return inFlightSaveFiles.has(fileId);
}

export function acquirePdfSaveLock(fileId: string): (() => void) | null {
  if (inFlightSaveFiles.has(fileId)) return null;
  inFlightSaveFiles.add(fileId);
  let released = false;
  return () => {
    if (released) return;
    released = true;
    inFlightSaveFiles.delete(fileId);
  };
}

// ─── One-Click Undo Save Buffer (previous verified version per file) ────────

export interface PreviousSavedVersionEntry {
  fileId: string;
  blob: Blob;
  savedAt: number;
  label: string;
}

const previousSavedVersions = new Map<string, PreviousSavedVersionEntry>();

export function getPreviousSavedVersion(fileId: string): PreviousSavedVersionEntry | null {
  return previousSavedVersions.get(fileId) ?? null;
}

export function setPreviousSavedVersion(
  fileId: string,
  blob: Blob,
  label = 'Previous saved version',
): void {
  previousSavedVersions.set(fileId, {
    fileId,
    blob,
    savedAt: Date.now(),
    label,
  });
}

export function clearPreviousSavedVersion(fileId: string): void {
  previousSavedVersions.delete(fileId);
}

// ─── SHA-256 Digest Helper (WebCrypto + Pure JS Fallback) ───────────────────

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

function sha256FallbackHex(bytes: Uint8Array): string {
  const len = bytes.length;
  const bitLen = len * 8;
  const paddedLen = Math.ceil((len + 9) / 64) * 64;
  const buf = new Uint8Array(paddedLen);
  buf.set(bytes);
  buf[len] = 0x80;
  const view = new DataView(buf.buffer);
  view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false);
  view.setUint32(paddedLen - 4, bitLen >>> 0, false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;

  const w = new Uint32Array(64);
  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i++) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i++) {
      const s0 = ((w[i - 15] >>> 7) | (w[i - 15] << 25)) ^ ((w[i - 15] >>> 18) | (w[i - 15] << 14)) ^ (w[i - 15] >>> 3);
      const s1 = ((w[i - 2] >>> 17) | (w[i - 2] << 15)) ^ ((w[i - 2] >>> 19) | (w[i - 2] << 13)) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;
    for (let i = 0; i < 64; i++) {
      const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;
      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }
    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  return [h0, h1, h2, h3, h4, h5, h6, h7]
    .map((v) => v.toString(16).padStart(8, '0'))
    .join('');
}

export async function computeSha256Hex(bytes: Uint8Array): Promise<string> {
  if (typeof crypto !== 'undefined' && crypto.subtle && typeof crypto.subtle.digest === 'function') {
    try {
      const copy = new Uint8Array(bytes.byteLength);
      copy.set(bytes);
      const digest = await crypto.subtle.digest('SHA-256', copy.buffer);
      return Array.from(new Uint8Array(digest))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
    } catch {
      // Fall back to pure JS SHA-256
    }
  }
  return sha256FallbackHex(bytes);
}

async function readBlobToBytes(blob: Blob): Promise<Uint8Array> {
  if (typeof blob.arrayBuffer === 'function') {
    return new Uint8Array(await blob.arrayBuffer());
  }
  return new Promise<Uint8Array>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
    reader.onerror = () => reject(reader.error ?? new Error('Failed to read blob bytes.'));
    reader.readAsArrayBuffer(blob);
  });
}

// ─── Digital Signature Detection (/ByteRange) ───────────────────────────────

export interface PdfDigitalSignatureInfo {
  hasSignedByteRange: boolean;
  signatureCount: number;
  signerNames: string[];
}

/**
 * Detects whether a PDF contains cryptographic digital signature fields with `/ByteRange`.
 * Uses pdf-lib AcroForm / field dictionary inspection with a raw ASCII fallback for encrypted PDFs.
 */
export async function detectPdfDigitalSignature(
  bytes: Uint8Array,
): Promise<PdfDigitalSignatureInfo> {
  let signatureCount = 0;
  const signerNames: string[] = [];

  try {
    const doc = await PDFDocument.load(bytes, {
      ignoreEncryption: true,
      updateMetadata: false,
    });
    try {
      const form = doc.getForm();
      for (const field of form.getFields()) {
        const dict = field.acroField.dict;
        const ft = dict.get(PDFName.of('FT'));
        const vRef = dict.get(PDFName.of('V'));
        if (ft && ft.toString() === '/Sig' && vRef) {
          const vObj = doc.context.lookup(vRef);
          if (vObj instanceof PDFDict && vObj.has(PDFName.of('ByteRange'))) {
            signatureCount += 1;
            const nameObj = vObj.get(PDFName.of('Name'));
            if (nameObj) {
              const rawName = nameObj.toString().replace(/^\(|\)$/g, '').trim();
              if (rawName) signerNames.push(rawName);
            }
          }
        }
      }
    } catch {
      // No AcroForm dictionary
    }

    // Also scan indirect objects in case a signature dictionary is referenced directly by an annotation
    if (signatureCount === 0) {
      for (const [, obj] of doc.context.enumerateIndirectObjects()) {
        if (obj instanceof PDFDict) {
          const typeObj = obj.get(PDFName.of('Type'));
          if (
            obj.has(PDFName.of('ByteRange')) &&
            (!typeObj || typeObj.toString() === '/Sig')
          ) {
            signatureCount += 1;
            const nameObj = obj.get(PDFName.of('Name'));
            if (nameObj) {
              const rawName = nameObj.toString().replace(/^\(|\)$/g, '').trim();
              if (rawName) signerNames.push(rawName);
            }
          }
        }
      }
    }
  } catch {
    // Fallback byte scan below
  }

  if (signatureCount === 0) {
    // Fast bounded scan for `/ByteRange` in raw PDF bytes (handles encrypted/unusual streams)
    const sample = new TextDecoder('latin1').decode(
      bytes.byteLength > 2 * 1024 * 1024 ? bytes.subarray(0, 2 * 1024 * 1024) : bytes,
    );
    const matches = sample.match(/\/ByteRange\s*\[/g);
    if (matches && matches.length > 0) {
      signatureCount = matches.length;
    }
  }

  return {
    hasSignedByteRange: signatureCount > 0,
    signatureCount,
    signerNames,
  };
}

// ─── PDF Byte Verification ──────────────────────────────────────────────────

export interface PdfVerifyRenderCheckResult {
  ok: boolean;
  pageCount?: number;
  blank?: boolean;
  reason?: string;
}

export interface PdfVerifyQpdfCheckResult {
  ok: boolean;
  reason?: string;
}

export interface VerifyPdfBytesOptions {
  /** Expected total page count (combined with `pageDelta` unless `allowPageCountChange` is true). */
  expectedPages?: number;
  /** Explicit signed delta for page-organize ops (e.g., +1 insert, -2 delete). */
  pageDelta?: number;
  /** Set true for merge/split/extract/arbitrary page-count changes where exact count is unknown. */
  allowPageCountChange?: boolean;
  /** Password expected to open the PDF (when verifying encrypted output). */
  expectPassword?: string;
  /** Whether to run pdf.js page-1 thumbnail render check (default: true in DOM/OffscreenCanvas envs). */
  renderPageOne?: boolean;
  /** Whether the source page 1 was known blank (suppresses blank-output suspicion). */
  sourcePageOneBlank?: boolean;
  /** Whether to run optional qpdf-wasm --check in a worker (default: false unless requested, auto-skipped > 50 MB). */
  runQpdfCheck?: boolean;
  /** Byte threshold above which qpdf-wasm --check is skipped (default: PDF_QPDF_MAX_CHECK_BYTES = 50 MB). */
  qpdfMaxBytes?: number;
  /** Maximum verification wall time before returning unverified timeout (default: 5000 ms). */
  timeoutMs?: number;
  /** External abort signal. */
  signal?: AbortSignal;
  /** Optional injectable pdf.js page-1 render verifier (for deterministic unit testing). */
  renderPageOneFn?: (
    bytes: Uint8Array,
    password: string | undefined,
    signal: AbortSignal,
  ) => Promise<PdfVerifyRenderCheckResult>;
  /** Optional injectable qpdf --check verifier (for deterministic unit testing). */
  qpdfCheckFn?: (
    bytes: Uint8Array,
    password: string | undefined,
    signal: AbortSignal,
  ) => Promise<PdfVerifyQpdfCheckResult>;
}

export interface PdfVerifyResult {
  ok: boolean;
  unverified?: boolean;
  reason?: string;
  pageCount: number;
  checks: {
    headerEof: boolean;
    pdfLibParsed: boolean;
    pageCountMatched: boolean;
    pdfJsRendered: 'passed' | 'skipped' | 'failed';
    qpdfCheck: 'passed' | 'skipped' | 'failed';
  };
  notes: string[];
}

function isAbortError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as {name?: string; message?: string};
  return e.name === 'AbortError' || e.message === 'VERIFICATION_TIMEOUT';
}

function hasCanvasRenderingSupport(): boolean {
  if (typeof OffscreenCanvas !== 'undefined') return true;
  if (typeof document !== 'undefined' && typeof document.createElement === 'function') {
    try {
      const c = document.createElement('canvas');
      return typeof c.getContext === 'function' && Boolean(c.getContext('2d'));
    } catch {
      return false;
    }
  }
  return false;
}

/**
 * Verifies generated PDF bytes before persisting to storage:
 * 1. `%PDF-` header + `%%EOF` tail check
 * 2. `pdf-lib` re-parse (rejecting unexpected encryption)
 * 3. Expected page count match (with optional explicit delta)
 * 4. Optional lazy-loaded `pdf.js` page-1 <= 256px render check
 * 5. Optional lazy-loaded `qpdf-wasm --check` in worker (auto-skipped > 50 MB)
 * Time-boxed to <= 5s via AbortSignal.
 */
export async function verifyPdfBytes(
  bytes: Uint8Array,
  options: VerifyPdfBytesOptions = {},
): Promise<PdfVerifyResult> {
  const {
    expectedPages,
    pageDelta = 0,
    allowPageCountChange = false,
    expectPassword,
    renderPageOne,
    sourcePageOneBlank = true,
    runQpdfCheck = false,
    qpdfMaxBytes = PDF_QPDF_MAX_CHECK_BYTES,
    timeoutMs = PDF_VERIFY_TIMEOUT_MS,
    signal: externalSignal,
    renderPageOneFn,
    qpdfCheckFn,
  } = options;

  const checks: PdfVerifyResult['checks'] = {
    headerEof: false,
    pdfLibParsed: false,
    pageCountMatched: false,
    pdfJsRendered: 'skipped',
    qpdfCheck: 'skipped',
  };
  const notes: string[] = [];

  const controller = new AbortController();
  let timedOut = false;

  const onExternalAbort = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) {
      return {
        ok: false,
        unverified: true,
        reason: 'PDF verification was cancelled before completion.',
        pageCount: 0,
        checks,
        notes: ['Verification cancelled'],
      };
    }
    externalSignal.addEventListener('abort', onExternalAbort, {once: true});
  }

  const effectiveTimeout = Math.max(50, Math.min(PDF_VERIFY_TIMEOUT_MS, timeoutMs));
  let timeoutId: ReturnType<typeof setTimeout> | null = null;

  const timeoutPromise = new Promise<never>((_, reject) => {
    timeoutId = setTimeout(() => {
      timedOut = true;
      controller.abort();
      reject(new Error('VERIFICATION_TIMEOUT'));
    }, effectiveTimeout);
  });

  const runVerification = async (): Promise<PdfVerifyResult> => {
    // 1. Header & EOF check
    if (!(bytes instanceof Uint8Array) || bytes.byteLength < 32) {
      return {
        ok: false,
        reason: 'Generated PDF is empty or truncated (< 32 bytes).',
        pageCount: 0,
        checks,
        notes,
      };
    }

    const headDecoder = new TextDecoder('latin1');
    const headText = headDecoder.decode(bytes.subarray(0, Math.min(1024, bytes.byteLength)));
    const tailStart = Math.max(0, bytes.byteLength - 2048);
    const tailText = headDecoder.decode(bytes.subarray(tailStart));

    if (!headText.includes('%PDF-')) {
      return {
        ok: false,
        reason: 'Missing %PDF- header — output is not a valid PDF document.',
        pageCount: 0,
        checks,
        notes,
      };
    }
    if (!tailText.includes('%%EOF')) {
      return {
        ok: false,
        reason: 'Missing %%EOF trailer — generated PDF appears truncated.',
        pageCount: 0,
        checks,
        notes,
      };
    }
    checks.headerEof = true;

    if (controller.signal.aborted) throw new Error('VERIFICATION_TIMEOUT');

    // 2. Re-parse with pdf-lib (ignoreEncryption ONLY when expectPassword is provided)
    let pageCount = 0;
    try {
      const parsed = await PDFDocument.load(bytes, {
        ignoreEncryption: Boolean(expectPassword),
        updateMetadata: false,
      });
      if (!expectPassword && parsed.isEncrypted) {
        return {
          ok: false,
          reason: 'PDF is password-encrypted but no password was expected for verification.',
          pageCount: 0,
          checks,
          notes,
        };
      }
      pageCount = parsed.getPageCount();
      checks.pdfLibParsed = true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to parse PDF structure.';
      const isEncryptedMsg = /encrypt/i.test(msg);
      return {
        ok: false,
        reason: isEncryptedMsg
          ? 'PDF is encrypted and cannot be verified without its password.'
          : `PDF structural parse failed: ${msg}`,
        pageCount: 0,
        checks,
        notes,
      };
    }

    // 3. Page count check
    if (pageCount <= 0) {
      return {
        ok: false,
        reason: 'Verified PDF contains 0 pages.',
        pageCount,
        checks,
        notes,
      };
    }
    if (
      typeof expectedPages === 'number' &&
      expectedPages > 0 &&
      !allowPageCountChange
    ) {
      const targetPages = expectedPages + pageDelta;
      if (pageCount !== targetPages) {
        return {
          ok: false,
          reason: `Page count mismatch: expected ${targetPages} page${targetPages === 1 ? '' : 's'}, got ${pageCount}.`,
          pageCount,
          checks,
          notes,
        };
      }
    }
    checks.pageCountMatched = true;

    if (controller.signal.aborted) throw new Error('VERIFICATION_TIMEOUT');

    // 4. Lazy-loaded pdf.js page-1 render check (<= 256px)
    const shouldRender =
      renderPageOne !== undefined
        ? renderPageOne
        : Boolean(renderPageOneFn) || hasCanvasRenderingSupport();

    if (shouldRender) {
      const renderFn =
        renderPageOneFn ?? (await import('./pdfSaveGuardDrivers')).defaultRenderPageOneWithPdfJs;
      const renderRes = await renderFn(bytes, expectPassword, controller.signal);
      if (!renderRes.ok) {
        checks.pdfJsRendered = 'failed';
        return {
          ok: false,
          reason: renderRes.reason || 'PDF page 1 failed to render during verification.',
          pageCount,
          checks,
          notes,
        };
      }
      if (
        typeof renderRes.pageCount === 'number' &&
        renderRes.pageCount > 0 &&
        renderRes.pageCount !== pageCount
      ) {
        checks.pdfJsRendered = 'failed';
        return {
          ok: false,
          reason: `Renderer page count mismatch (${renderRes.pageCount} vs ${pageCount}).`,
          pageCount,
          checks,
          notes,
        };
      }
      if (renderRes.blank && !sourcePageOneBlank) {
        checks.pdfJsRendered = 'failed';
        return {
          ok: false,
          reason: 'Page 1 rendered completely blank even though the source page had content.',
          pageCount,
          checks,
          notes,
        };
      }
      checks.pdfJsRendered = 'passed';
    } else {
      checks.pdfJsRendered = 'skipped';
      notes.push('Skipped visual page-1 render check in this environment.');
    }

    if (controller.signal.aborted) throw new Error('VERIFICATION_TIMEOUT');

    // 5. Optional lazy-loaded qpdf-wasm --check in worker (skip > 50 MB and note honestly)
    if (runQpdfCheck) {
      if (bytes.byteLength > qpdfMaxBytes) {
        checks.qpdfCheck = 'skipped';
        notes.push('Skipped deep qpdf structural check (file exceeds 50 MB).');
      } else if (!qpdfCheckFn && typeof Worker === 'undefined') {
        checks.qpdfCheck = 'skipped';
        notes.push('Skipped deep qpdf structural check (Web Workers unavailable).');
      } else {
        const qpdfFn =
          qpdfCheckFn ?? (await import('./pdfSaveGuardDrivers')).defaultRunQpdfCheck;
        const qpdfRes = await qpdfFn(bytes, expectPassword, controller.signal);
        if (!qpdfRes.ok) {
          checks.qpdfCheck = 'failed';
          return {
            ok: false,
            reason: qpdfRes.reason || 'qpdf structural verification failed.',
            pageCount,
            checks,
            notes,
          };
        }
        checks.qpdfCheck = 'passed';
      }
    }

    return {
      ok: true,
      pageCount,
      checks,
      notes,
    };
  };

  try {
    return await Promise.race([runVerification(), timeoutPromise]);
  } catch (err) {
    if (timedOut || isAbortError(err)) {
      return {
        ok: false,
        unverified: true,
        reason: `PDF verification timed out after ${(effectiveTimeout / 1000).toFixed(1)}s — file was not overwritten.`,
        pageCount: 0,
        checks,
        notes: [...notes, `Verification timed out after ${(effectiveTimeout / 1000).toFixed(1)}s (unverified).`],
      };
    }
    return {
      ok: false,
      reason: err instanceof Error ? err.message : 'Unexpected PDF verification error.',
      pageCount: 0,
      checks,
      notes,
    };
  } finally {
    if (timeoutId !== null) clearTimeout(timeoutId);
    if (externalSignal) {
      externalSignal.removeEventListener('abort', onExternalAbort);
    }
  }
}

// ─── Atomic Persist (write-new → verify-readback → commit) ──────────────────

export interface AtomicPersistMeta {
  subtitle: string;
  lastPage?: number;
  previousBlob?: Blob | null;
}

export interface AtomicPersistAdapter {
  writeTemp: (
    tempKey: string,
    blob: Blob,
  ) => Promise<{storageBackend: 'opfs' | 'idb'; tempKey: string}>;
  readTemp: (tempKey: string, storageBackend: 'opfs' | 'idb') => Promise<Blob | null>;
  deleteTemp: (tempKey: string) => Promise<void>;
  commit: (fileId: string, blob: Blob, meta: AtomicPersistMeta) => Promise<boolean>;
}

export interface AtomicPersistResult {
  ok: boolean;
  error?: string;
  isQuotaError?: boolean;
  sha256?: string;
  byteLength?: number;
}

export function createDefaultAtomicPersistAdapter(
  saveTabBlob: (
    fileId: string,
    blob: Blob,
    subtitle: string,
    lastPage?: number,
  ) => Promise<boolean>,
): AtomicPersistAdapter {
  return {
    writeTemp: (tempKey, blob) => writeTempBlob(tempKey, blob),
    readTemp: (tempKey, backend) => readTempBlob(tempKey, backend),
    deleteTemp: (tempKey) => deleteTempBlob(tempKey),
    commit: (fileId, blob, meta) =>
      saveTabBlob(fileId, blob, meta.subtitle, meta.lastPage),
  };
}

function classifyQuotaError(err: unknown): boolean {
  if (err instanceof StorageQuotaError) return true;
  if (isQuotaExceededError(err)) return true;
  if (err instanceof Error && /quota|storage full|space/i.test(err.message)) return true;
  return false;
}

/**
 * Atomic write-new -> verify-readback (byte length + SHA-256) -> commit semantics.
 * Keeps previous version untouched on any failure and always cleans up the temp staging entry.
 */
export async function atomicPersist(
  fileId: string,
  blob: Blob,
  meta: AtomicPersistMeta,
  adapter: AtomicPersistAdapter,
): Promise<AtomicPersistResult> {
  const tempKey = `__pdf_tmp_${fileId}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  let stagedKey: string | null = null;

  try {
    const expectedBytes = await readBlobToBytes(blob);
    const expectedLength = expectedBytes.byteLength;
    const expectedSha = await computeSha256Hex(expectedBytes);

    // 1. Write new blob to temp key (never touches live file record)
    const staged = await adapter.writeTemp(tempKey, blob);
    stagedKey = staged.tempKey;

    // 2. Read back staged temp blob & compare byte length + SHA-256
    const readBack = await adapter.readTemp(staged.tempKey, staged.storageBackend);
    if (!readBack) {
      throw new Error('Storage readback verification failed: temporary file could not be read back.');
    }
    const readBackBytes = await readBlobToBytes(readBack);
    if (readBackBytes.byteLength !== expectedLength) {
      throw new Error(
        `Storage readback size mismatch (wrote ${expectedLength} bytes, read back ${readBackBytes.byteLength} bytes).`,
      );
    }
    const readBackSha = await computeSha256Hex(readBackBytes);
    if (readBackSha !== expectedSha) {
      throw new Error('Storage readback checksum mismatch (SHA-256 verification failed).');
    }

    // 3. Commit live pointer/record (existing saveTabBlob / Dexie / OPFS contract)
    const committed = await adapter.commit(fileId, blob, meta);
    if (!committed) {
      throw new Error('Could not commit verified PDF to local vault storage.');
    }

    // Store previous version for one-click Undo save until next successful save
    if (meta.previousBlob) {
      setPreviousSavedVersion(fileId, meta.previousBlob);
    }

    // 4. Cleanup temp staging record
    await adapter.deleteTemp(stagedKey).catch(() => undefined);
    stagedKey = null;

    return {
      ok: true,
      sha256: expectedSha,
      byteLength: expectedLength,
    };
  } catch (err) {
    if (stagedKey) {
      await adapter.deleteTemp(stagedKey).catch(() => undefined);
    } else {
      await adapter.deleteTemp(tempKey).catch(() => undefined);
    }
    const isQuotaError = classifyQuotaError(err);
    const error = isQuotaError
      ? 'Device storage quota exceeded. Free space in Storage/Trash or download a recovery copy.'
      : err instanceof Error
        ? err.message
        : 'Failed to persist PDF safely to local storage.';
    return {
      ok: false,
      error,
      isQuotaError,
    };
  }
}

// ─── Shared Transactional Save Runner (runVerifiedSave) ─────────────────────

export type VerifiedSaveFailureStage = 'blocked' | 'compute' | 'verify' | 'persist';

export interface RunVerifiedSaveOptions {
  fileId: string;
  /** Step 1: Compute output PDF bytes without mutating any store or UI state. */
  compute: () => Promise<Uint8Array>;
  /** Step 2: Verification options passed to `verifyPdfBytes`. */
  verifyOpts?: VerifyPdfBytesOptions;
  /** Step 3 (optional): Capture pre-save version snapshot of current bytes. */
  captureSnapshot?: () => Promise<unknown>;
  /** Step 4 (optional): Persist verified bytes (e.g. `atomicPersist` or `createFileFromBytes`). */
  persist?: (bytes: Uint8Array, verification: PdfVerifyResult) => Promise<AtomicPersistResult>;
  /** Step 5: ONLY called after compute + verify + persist all succeed. */
  commitUiState: (bytes: Uint8Array, verification: PdfVerifyResult) => Promise<void> | void;
  /** Skip checking background worker lock (used for internal modal self-commits). */
  allowDuringBackgroundJob?: boolean;
}

export interface RunVerifiedSaveResult {
  ok: boolean;
  stage?: VerifiedSaveFailureStage;
  error?: string;
  isQuotaError?: boolean;
  unverified?: boolean;
  blockedReason?: string;
  outputBytes?: Uint8Array;
  verification?: PdfVerifyResult;
  notes: string[];
}

/**
 * Shared atomic, verified save transaction used across every PDF save path:
 *   0. Acquire per-file mutex & check active OCR/Optimize/Convert workers
 *   1. compute outputBytes (no store mutation)
 *   2. verifyPdfBytes(outputBytes) -> fail => abort, keep edits intact
 *   3. captureSnapshot (optional version snapshot of previous bytes)
 *   4. persist (atomicPersist / vault write) -> fail => abort, keep edits intact
 *   5. ONLY NOW: commitUiState (setPdfBytes, clear edits, markClean, clearRecoveryDraft)
 */
export async function runVerifiedSave(
  options: RunVerifiedSaveOptions,
): Promise<RunVerifiedSaveResult> {
  const {
    fileId,
    compute,
    verifyOpts,
    captureSnapshot,
    persist,
    commitUiState,
    allowDuringBackgroundJob = false,
  } = options;

  if (!allowDuringBackgroundJob) {
    const activeJob = getActivePdfBackgroundJob();
    if (activeJob) {
      return {
        ok: false,
        stage: 'blocked',
        blockedReason: `Please wait for "${activeJob}" to finish before saving.`,
        error: `Please wait for "${activeJob}" to finish before saving.`,
        notes: [],
      };
    }
  }

  const releaseLock = acquirePdfSaveLock(fileId);
  if (!releaseLock) {
    return {
      ok: false,
      stage: 'blocked',
      blockedReason: 'A save is already in progress for this document.',
      error: 'A save is already in progress for this document.',
      notes: [],
    };
  }

  try {
    // Step 1: Compute bytes (no store mutation)
    let outputBytes: Uint8Array;
    try {
      outputBytes = await compute();
    } catch (err) {
      return {
        ok: false,
        stage: 'compute',
        error: err instanceof Error ? err.message : 'Failed to build updated PDF bytes.',
        isQuotaError: classifyQuotaError(err),
        notes: [],
      };
    }

    // Step 2: Verify generated PDF bytes
    const verification = await verifyPdfBytes(outputBytes, verifyOpts);
    if (!verification.ok) {
      return {
        ok: false,
        stage: 'verify',
        error: verification.reason || 'Generated PDF failed integrity verification.',
        unverified: verification.unverified,
        outputBytes,
        verification,
        notes: verification.notes,
      };
    }

    // Step 3: Capture version snapshot of previous bytes (best-effort)
    if (captureSnapshot) {
      try {
        await captureSnapshot();
      } catch {
        // Snapshot failure must not corrupt or silently clear user edits; continue safely
      }
    }

    // Step 4: Persist atomically (write-new -> verify-readback -> commit)
    if (persist) {
      const persistRes = await persist(outputBytes, verification);
      if (!persistRes.ok) {
        return {
          ok: false,
          stage: 'persist',
          error: persistRes.error || 'Could not persist PDF to local storage.',
          isQuotaError: persistRes.isQuotaError,
          outputBytes,
          verification,
          notes: verification.notes,
        };
      }
    }

    // Step 5: ONLY NOW mutate UI / edit store / recovery draft
    await commitUiState(outputBytes, verification);

    return {
      ok: true,
      outputBytes,
      verification,
      notes: verification.notes,
    };
  } finally {
    releaseLock();
  }
}
