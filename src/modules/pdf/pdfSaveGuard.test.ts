import {afterEach, describe, expect, it, vi} from 'vitest';
import {PDFArray, PDFDocument, PDFName, PDFNumber, PDFString, StandardFonts} from 'pdf-lib';
import {StorageQuotaError} from '../../core/storage/opfs';
import {useEditStore} from './useEditStore';
import {
  type AtomicPersistAdapter,
  PDF_QPDF_MAX_CHECK_BYTES,
  acquirePdfSaveLock,
  atomicPersist,
  beginPdfBackgroundJob,
  clearPreviousSavedVersion,
  computeSha256Hex,
  createDefaultAtomicPersistAdapter,
  detectPdfDigitalSignature,
  getActivePdfBackgroundJob,
  getPreviousSavedVersion,
  isPdfSaveInFlight,
  runVerifiedSave,
  setPreviousSavedVersion,
  verifyPdfBytes,
} from './pdfSaveGuard';

async function createSamplePdf(pageCount = 1, text = 'Hello eSZ OFFICE'): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (let i = 0; i < pageCount; i++) {
    const page = doc.addPage([612, 792]);
    page.drawText(`${text} - Page ${i + 1}`, {x: 50, y: 700, size: 16, font});
  }
  return doc.save();
}

async function createFakeEncryptedPdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.addPage([612, 792]);
  // Attach an /Encrypt dictionary in the trailer so pdf-lib treats the PDF as encrypted
  const encDict = doc.context.obj({
    Filter: PDFName.of('Standard'),
    V: PDFNumber.of(2),
    R: PDFNumber.of(3),
    Length: PDFNumber.of(128),
    P: PDFNumber.of(-4),
    O: PDFString.of('0123456789abcdef0123456789abcdef'),
    U: PDFString.of('0123456789abcdef0123456789abcdef'),
  });
  const encRef = doc.context.register(encDict);
  doc.context.trailerInfo.Encrypt = encRef;
  return doc.save();
}

async function createSignedPdfWithByteRange(signerName = 'Alice Signer'): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.addPage([612, 792]);
  const sigValueDict = doc.context.obj({
    Type: PDFName.of('Sig'),
    Filter: PDFName.of('Adobe.PPKLite'),
    SubFilter: PDFName.of('adbe.pkcs7.detached'),
    ByteRange: PDFArray.withContext(doc.context),
    Name: PDFString.of(signerName),
  });
  const br = sigValueDict.get(PDFName.of('ByteRange')) as PDFArray;
  br.push(PDFNumber.of(0));
  br.push(PDFNumber.of(100));
  br.push(PDFNumber.of(200));
  br.push(PDFNumber.of(300));
  const sigValueRef = doc.context.register(sigValueDict);

  const sigFieldDict = doc.context.obj({
    FT: PDFName.of('Sig'),
    T: PDFString.of('Signature1'),
    V: sigValueRef,
  });
  const sigFieldRef = doc.context.register(sigFieldDict);
  const fieldsArr = PDFArray.withContext(doc.context);
  fieldsArr.push(sigFieldRef);
  const acroFormRef = doc.context.register(doc.context.obj({Fields: fieldsArr}));
  doc.catalog.set(PDFName.of('AcroForm'), acroFormRef);
  return doc.save();
}

function createFakeAdapter(overrides?: {
  writeTempErr?: unknown;
  readTempReturn?: Blob | null | 'corrupt-size' | 'corrupt-sha';
  commitResult?: boolean;
  commitErr?: unknown;
}) {
  const liveStore = new Map<string, Blob>();
  const tempStore = new Map<string, Blob>();
  const deletedTemps: string[] = [];

  const adapter: AtomicPersistAdapter = {
    writeTemp: vi.fn(async (tempKey: string, blob: Blob) => {
      if (overrides?.writeTempErr) throw overrides.writeTempErr;
      tempStore.set(tempKey, blob);
      return {storageBackend: 'idb' as const, tempKey};
    }),
    readTemp: vi.fn(async (tempKey: string) => {
      const staged = tempStore.get(tempKey) ?? null;
      if (overrides?.readTempReturn === null) return null;
      if (overrides?.readTempReturn === 'corrupt-size' && staged) {
        const bytes = new Uint8Array(await staged.arrayBuffer());
        return new Blob([bytes.subarray(0, Math.max(1, bytes.byteLength - 4))]);
      }
      if (overrides?.readTempReturn === 'corrupt-sha' && staged) {
        const bytes = new Uint8Array(await staged.arrayBuffer());
        const flipped = new Uint8Array(bytes);
        flipped[0] = flipped[0] ^ 0xff;
        return new Blob([flipped]);
      }
      return staged;
    }),
    deleteTemp: vi.fn(async (tempKey: string) => {
      deletedTemps.push(tempKey);
      tempStore.delete(tempKey);
    }),
    commit: vi.fn(async (fileId: string, blob: Blob) => {
      if (overrides?.commitErr) throw overrides.commitErr;
      if (overrides?.commitResult === false) return false;
      liveStore.set(fileId, blob);
      return true;
    }),
  };

  return {adapter, liveStore, tempStore, deletedTemps};
}

describe('pdfSaveGuard — verifyPdfBytes', () => {
  it('passes a valid PDF with matching page count, render check, and qpdf check', async () => {
    const bytes = await createSamplePdf(2);
    const res = await verifyPdfBytes(bytes, {
      expectedPages: 2,
      renderPageOne: true,
      renderPageOneFn: async () => ({ok: true, pageCount: 2, blank: false}),
      runQpdfCheck: true,
      qpdfCheckFn: async () => ({ok: true}),
    });
    expect(res.ok).toBe(true);
    expect(res.pageCount).toBe(2);
    expect(res.checks).toEqual({
      headerEof: true,
      pdfLibParsed: true,
      pageCountMatched: true,
      pdfJsRendered: 'passed',
      qpdfCheck: 'passed',
    });
  });

  it('rejects empty/short bytes, garbage bytes, and truncated PDFs missing %%EOF', async () => {
    const tooShort = await verifyPdfBytes(new Uint8Array([1, 2, 3]), {renderPageOne: false});
    expect(tooShort.ok).toBe(false);
    expect(tooShort.reason).toMatch(/empty or truncated/i);

    const garbage = new TextEncoder().encode('NOT A PDF FILE AT ALL — RANDOM GARBAGE BYTES 1234567890');
    const garbageRes = await verifyPdfBytes(garbage, {renderPageOne: false});
    expect(garbageRes.ok).toBe(false);
    expect(garbageRes.reason).toMatch(/%PDF-/);

    const valid = await createSamplePdf(1);
    const truncated = valid.subarray(0, valid.byteLength - 16);
    const truncRes = await verifyPdfBytes(truncated, {renderPageOne: false});
    expect(truncRes.ok).toBe(false);
    expect(truncRes.reason).toMatch(/%%EOF/);
  });

  it('rejects structurally corrupt PDF bytes even with %PDF- and %%EOF', async () => {
    const fake = new TextEncoder().encode('%PDF-1.7\n<< /Broken /Object 1234567890 >>\n%%EOF\n');
    const res = await verifyPdfBytes(fake, {renderPageOne: false});
    expect(res.ok).toBe(false);
    expect(res.checks.headerEof).toBe(true);
    expect(res.checks.pdfLibParsed).toBe(false);
  });

  it('enforces expected page count and supports explicit pageDelta or allowPageCountChange', async () => {
    const twoPages = await createSamplePdf(2);

    const mismatch = await verifyPdfBytes(twoPages, {
      expectedPages: 3,
      renderPageOne: false,
    });
    expect(mismatch.ok).toBe(false);
    expect(mismatch.reason).toMatch(/Page count mismatch/i);

    const withDelta = await verifyPdfBytes(twoPages, {
      expectedPages: 1,
      pageDelta: 1,
      renderPageOne: false,
    });
    expect(withDelta.ok).toBe(true);

    const allowChange = await verifyPdfBytes(twoPages, {
      expectedPages: 5,
      allowPageCountChange: true,
      renderPageOne: false,
    });
    expect(allowChange.ok).toBe(true);
  });

  it('rejects encrypted PDF without expected password and accepts it when password is expected', async () => {
    const encBytes = await createFakeEncryptedPdf();

    const noPw = await verifyPdfBytes(encBytes, {renderPageOne: false});
    expect(noPw.ok).toBe(false);
    expect(noPw.reason).toMatch(/encrypt/i);

    const withPw = await verifyPdfBytes(encBytes, {
      expectedPages: 1,
      expectPassword: 'secret',
      renderPageOne: true,
      renderPageOneFn: async (_b, pw) => ({
        ok: pw === 'secret',
        pageCount: 1,
        blank: false,
      }),
    });
    expect(withPw.ok).toBe(true);
    expect(withPw.checks.pdfJsRendered).toBe('passed');
  });

  it('rejects render failures, renderer page count mismatch, blank non-blank page, and qpdf failure', async () => {
    const bytes = await createSamplePdf(1);

    const renderFail = await verifyPdfBytes(bytes, {
      renderPageOne: true,
      renderPageOneFn: async () => ({ok: false, reason: 'Canvas decode error'}),
    });
    expect(renderFail.ok).toBe(false);
    expect(renderFail.checks.pdfJsRendered).toBe('failed');

    const countMismatch = await verifyPdfBytes(bytes, {
      renderPageOne: true,
      renderPageOneFn: async () => ({ok: true, pageCount: 3, blank: false}),
    });
    expect(countMismatch.ok).toBe(false);
    expect(countMismatch.reason).toMatch(/Renderer page count mismatch/i);

    const blankFail = await verifyPdfBytes(bytes, {
      renderPageOne: true,
      sourcePageOneBlank: false,
      renderPageOneFn: async () => ({ok: true, pageCount: 1, blank: true}),
    });
    expect(blankFail.ok).toBe(false);
    expect(blankFail.reason).toMatch(/completely blank/i);

    const qpdfFail = await verifyPdfBytes(bytes, {
      renderPageOne: false,
      runQpdfCheck: true,
      qpdfCheckFn: async () => ({ok: false, reason: 'qpdf exit 2'}),
    });
    expect(qpdfFail.ok).toBe(false);
    expect(qpdfFail.checks.qpdfCheck).toBe('failed');
  });

  it('returns ok:false, unverified:true when verification exceeds timeout or signal is aborted', async () => {
    const bytes = await createSamplePdf(1);

    const timedOut = await verifyPdfBytes(bytes, {
      timeoutMs: 60,
      renderPageOne: true,
      renderPageOneFn: async (_b, _pw, signal) =>
        new Promise((resolve, reject) => {
          const id = setTimeout(() => resolve({ok: true, pageCount: 1}), 2_000);
          signal.addEventListener('abort', () => {
            clearTimeout(id);
            reject(new Error('VERIFICATION_TIMEOUT'));
          });
        }),
    });
    expect(timedOut.ok).toBe(false);
    expect(timedOut.unverified).toBe(true);
    expect(timedOut.reason).toMatch(/timed out/i);

    const preAborted = new AbortController();
    preAborted.abort();
    const cancelled = await verifyPdfBytes(bytes, {
      signal: preAborted.signal,
      renderPageOne: false,
    });
    expect(cancelled.ok).toBe(false);
    expect(cancelled.unverified).toBe(true);
  });

  it('auto-skips qpdf-wasm check with an honest note when file exceeds 50 MB', async () => {
    expect(PDF_QPDF_MAX_CHECK_BYTES).toBe(50 * 1024 * 1024);
    const bytes = await createSamplePdf(1);
    const qpdfSpy = vi.fn(async () => ({ok: true}));
    const res = await verifyPdfBytes(bytes, {
      expectedPages: 1,
      renderPageOne: false,
      runQpdfCheck: true,
      qpdfMaxBytes: bytes.byteLength - 1,
      qpdfCheckFn: qpdfSpy,
    });
    expect(res.ok).toBe(true);
    expect(res.checks.qpdfCheck).toBe('skipped');
    expect(qpdfSpy).not.toHaveBeenCalled();
    expect(res.notes.some((n) => /50 MB/i.test(n))).toBe(true);
  });
});

describe('pdfSaveGuard — atomicPersist', () => {
  afterEach(() => {
    clearPreviousSavedVersion('file-atomic-1');
  });

  it('writes temp, verifies readback length + SHA-256, commits, deletes temp, and stores previous version', async () => {
    const oldBytes = await createSamplePdf(1, 'Old Version');
    const newBytes = await createSamplePdf(1, 'New Version');
    const oldBlob = new Blob([new Uint8Array(oldBytes)], {type: 'application/pdf'});
    const newBlob = new Blob([new Uint8Array(newBytes)], {type: 'application/pdf'});

    const {adapter, liveStore, tempStore, deletedTemps} = createFakeAdapter();
    liveStore.set('file-atomic-1', oldBlob);

    const res = await atomicPersist(
      'file-atomic-1',
      newBlob,
      {subtitle: 'Test (1 pages)', lastPage: 1, previousBlob: oldBlob},
      adapter,
    );

    expect(res.ok).toBe(true);
    expect(res.byteLength).toBe(newBytes.byteLength);
    expect(res.sha256).toBe(await computeSha256Hex(newBytes));
    expect(liveStore.get('file-atomic-1')).toBe(newBlob);
    expect(tempStore.size).toBe(0);
    expect(deletedTemps.length).toBe(1);
    expect(getPreviousSavedVersion('file-atomic-1')?.blob).toBe(oldBlob);
  });

  it('leaves previous version untouched and cleans temp on write failure (including quota error)', async () => {
    const oldBlob = new Blob([new Uint8Array(await createSamplePdf(1, 'Old'))]);
    const newBlob = new Blob([new Uint8Array(await createSamplePdf(1, 'New'))]);

    const {adapter, liveStore, tempStore} = createFakeAdapter({
      writeTempErr: new StorageQuotaError('Quota exceeded'),
    });
    liveStore.set('file-atomic-1', oldBlob);

    const res = await atomicPersist(
      'file-atomic-1',
      newBlob,
      {subtitle: 'Test', previousBlob: oldBlob},
      adapter,
    );

    expect(res.ok).toBe(false);
    expect(res.isQuotaError).toBe(true);
    expect(liveStore.get('file-atomic-1')).toBe(oldBlob);
    expect(tempStore.size).toBe(0);
    expect(adapter.commit).not.toHaveBeenCalled();
  });

  it('aborts commit and cleans temp on readback missing, size mismatch, or SHA-256 mismatch', async () => {
    const oldBlob = new Blob([new Uint8Array(await createSamplePdf(1, 'Old'))]);
    const newBlob = new Blob([new Uint8Array(await createSamplePdf(1, 'New'))]);

    for (const mode of [null, 'corrupt-size', 'corrupt-sha'] as const) {
      const {adapter, liveStore, tempStore} = createFakeAdapter({readTempReturn: mode});
      liveStore.set('file-atomic-1', oldBlob);

      const res = await atomicPersist('file-atomic-1', newBlob, {subtitle: 'Test'}, adapter);
      expect(res.ok).toBe(false);
      expect(liveStore.get('file-atomic-1')).toBe(oldBlob);
      expect(tempStore.size).toBe(0);
      expect(adapter.commit).not.toHaveBeenCalled();
    }
  });

  it('cleans temp and preserves previous version if commit returns false or throws', async () => {
    const oldBlob = new Blob([new Uint8Array(await createSamplePdf(1, 'Old'))]);
    const newBlob = new Blob([new Uint8Array(await createSamplePdf(1, 'New'))]);

    const {adapter: a1, liveStore: l1, tempStore: t1} = createFakeAdapter({commitResult: false});
    l1.set('file-atomic-1', oldBlob);
    const r1 = await atomicPersist('file-atomic-1', newBlob, {subtitle: 'Test'}, a1);
    expect(r1.ok).toBe(false);
    expect(l1.get('file-atomic-1')).toBe(oldBlob);
    expect(t1.size).toBe(0);

    const {adapter: a2, liveStore: l2, tempStore: t2} = createFakeAdapter({
      commitErr: new Error('Disk quota full'),
    });
    l2.set('file-atomic-1', oldBlob);
    const r2 = await atomicPersist('file-atomic-1', newBlob, {subtitle: 'Test'}, a2);
    expect(r2.ok).toBe(false);
    expect(r2.isQuotaError).toBe(true);
    expect(l2.get('file-atomic-1')).toBe(oldBlob);
    expect(t2.size).toBe(0);
  });

  it('wraps saveTabBlob cleanly in createDefaultAtomicPersistAdapter', () => {
    const saveTabBlob = vi.fn(async () => true);
    const adapter = createDefaultAtomicPersistAdapter(saveTabBlob);
    expect(typeof adapter.writeTemp).toBe('function');
    expect(typeof adapter.readTemp).toBe('function');
    expect(typeof adapter.deleteTemp).toBe('function');
    expect(typeof adapter.commit).toBe('function');
  });
});

describe('pdfSaveGuard — runVerifiedSave transaction ordering & locks', () => {
  it('makes 0 store mutations on compute, verify, or persist failure', async () => {
    const validBytes = await createSamplePdf(1);
    const setPdfBytes = vi.fn();
    const clearTextEdits = vi.fn();
    const markClean = vi.fn();
    const clearRecoveryDraft = vi.fn();
    const captureSnapshot = vi.fn(async () => undefined);

    // 1. Compute failure
    const computeFail = await runVerifiedSave({
      fileId: 'tx-1',
      compute: async () => {
        throw new Error('Encoding crashed');
      },
      captureSnapshot,
      commitUiState: () => {
        setPdfBytes();
        clearTextEdits();
        markClean();
        clearRecoveryDraft();
      },
    });
    expect(computeFail.ok).toBe(false);
    expect(computeFail.stage).toBe('compute');
    expect(setPdfBytes).not.toHaveBeenCalled();
    expect(clearTextEdits).not.toHaveBeenCalled();
    expect(markClean).not.toHaveBeenCalled();
    expect(clearRecoveryDraft).not.toHaveBeenCalled();
    expect(captureSnapshot).not.toHaveBeenCalled();

    // 2. Verify failure (truncated bytes)
    const verifyFail = await runVerifiedSave({
      fileId: 'tx-1',
      compute: async () => validBytes.subarray(0, validBytes.byteLength - 12),
      verifyOpts: {expectedPages: 1, renderPageOne: false},
      captureSnapshot,
      persist: async () => ({ok: true}),
      commitUiState: () => {
        setPdfBytes();
        clearTextEdits();
        markClean();
        clearRecoveryDraft();
      },
    });
    expect(verifyFail.ok).toBe(false);
    expect(verifyFail.stage).toBe('verify');
    expect(setPdfBytes).not.toHaveBeenCalled();
    expect(clearTextEdits).not.toHaveBeenCalled();
    expect(markClean).not.toHaveBeenCalled();
    expect(clearRecoveryDraft).not.toHaveBeenCalled();
    expect(captureSnapshot).not.toHaveBeenCalled();

    // 3. Persist failure (quota error)
    const persistFail = await runVerifiedSave({
      fileId: 'tx-1',
      compute: async () => validBytes,
      verifyOpts: {expectedPages: 1, renderPageOne: false},
      captureSnapshot,
      persist: async () => ({ok: false, error: 'Storage quota exceeded', isQuotaError: true}),
      commitUiState: () => {
        setPdfBytes();
        clearTextEdits();
        markClean();
        clearRecoveryDraft();
      },
    });
    expect(persistFail.ok).toBe(false);
    expect(persistFail.stage).toBe('persist');
    expect(persistFail.isQuotaError).toBe(true);
    expect(persistFail.outputBytes).toBe(validBytes);
    expect(captureSnapshot).toHaveBeenCalledTimes(1);
    expect(setPdfBytes).not.toHaveBeenCalled();
    expect(clearTextEdits).not.toHaveBeenCalled();
    expect(markClean).not.toHaveBeenCalled();
    expect(clearRecoveryDraft).not.toHaveBeenCalled();
  });

  it('executes exact transaction sequence compute -> verify -> snapshot -> persist -> commitUiState on success', async () => {
    const validBytes = await createSamplePdf(1);
    const events: string[] = [];

    const res = await runVerifiedSave({
      fileId: 'tx-order',
      compute: async () => {
        events.push('compute');
        return validBytes;
      },
      verifyOpts: {
        expectedPages: 1,
        renderPageOne: true,
        renderPageOneFn: async () => {
          events.push('verify-render');
          return {ok: true, pageCount: 1, blank: false};
        },
      },
      captureSnapshot: async () => {
        events.push('snapshot');
      },
      persist: async () => {
        events.push('persist');
        return {ok: true};
      },
      commitUiState: () => {
        events.push('setPdfBytes');
        events.push('clearEdits');
        events.push('markClean');
        events.push('clearRecoveryDraft');
      },
    });

    expect(res.ok).toBe(true);
    expect(events).toEqual([
      'compute',
      'verify-render',
      'snapshot',
      'persist',
      'setPdfBytes',
      'clearEdits',
      'markClean',
      'clearRecoveryDraft',
    ]);
  });

  it('enforces per-file save mutex and blocks saves while background PDF jobs run', async () => {
    const validBytes = await createSamplePdf(1);

    // Per-file mutex
    const releaseManual = acquirePdfSaveLock('mutex-file');
    expect(releaseManual).not.toBeNull();
    expect(isPdfSaveInFlight('mutex-file')).toBe(true);
    expect(acquirePdfSaveLock('mutex-file')).toBeNull();

    const blockedConcurrent = await runVerifiedSave({
      fileId: 'mutex-file',
      compute: async () => validBytes,
      commitUiState: vi.fn(),
    });
    expect(blockedConcurrent.ok).toBe(false);
    expect(blockedConcurrent.stage).toBe('blocked');
    expect(blockedConcurrent.blockedReason).toMatch(/already in progress/i);

    releaseManual?.();
    releaseManual?.(); // idempotent
    expect(isPdfSaveInFlight('mutex-file')).toBe(false);

    // Background worker guard
    const releaseJob = beginPdfBackgroundJob('PDF OCR');
    expect(getActivePdfBackgroundJob()).toBe('PDF OCR');

    const blockedByJob = await runVerifiedSave({
      fileId: 'mutex-file',
      compute: async () => validBytes,
      commitUiState: vi.fn(),
    });
    expect(blockedByJob.ok).toBe(false);
    expect(blockedByJob.stage).toBe('blocked');
    expect(blockedByJob.blockedReason).toContain('PDF OCR');

    // allowDuringBackgroundJob bypasses worker check
    const allowedInternal = await runVerifiedSave({
      fileId: 'mutex-file',
      allowDuringBackgroundJob: true,
      compute: async () => validBytes,
      verifyOpts: {expectedPages: 1, renderPageOne: false},
      commitUiState: vi.fn(),
    });
    expect(allowedInternal.ok).toBe(true);

    releaseJob();
    releaseJob(); // idempotent
    expect(getActivePdfBackgroundJob()).toBeNull();
  });
});

describe('pdfSaveGuard — password-protected edits & digital signature detection', () => {
  it('never persists unedited bytes or clears recovery draft when password-protected PDF has pending edits', async () => {
    const fileId = 'pw-doc-1';
    const store = useEditStore.getState();
    store.resetDoc(fileId);
    store.addAnnotation(fileId, {
      pageIndex: 0,
      tool: 'highlight',
      x: 0.2,
      y: 0.2,
      width: 0.05,
      height: 0.05,
      color: '#F59E0B',
      opacity: 1,
      strokeWidth: 1,
      text: 'Important confidential review note',
    });

    const activePassword: string | undefined = 'TopSecret123';
    const saveTabBlob = vi.fn(async () => true);
    const clearRecoveryDraft = vi.fn(async () => undefined);
    let modalOpened = false;
    let draftNoticeShown = false;

    const simulatePasswordGuardedSave = async (silent: boolean) => {
      const docEdit = useEditStore.getState().docs[fileId];
      const needsRewrite = Boolean(docEdit?.dirty);
      if (activePassword && needsRewrite) {
        if (silent) {
          draftNoticeShown = true;
          return;
        }
        modalOpened = true;
        return;
      }
      await saveTabBlob();
      await clearRecoveryDraft();
    };

    await simulatePasswordGuardedSave(true);
    expect(draftNoticeShown).toBe(true);
    expect(saveTabBlob).not.toHaveBeenCalled();
    expect(clearRecoveryDraft).not.toHaveBeenCalled();
    expect(useEditStore.getState().docs[fileId]?.dirty).toBe(true);

    await simulatePasswordGuardedSave(false);
    expect(modalOpened).toBe(true);
    expect(saveTabBlob).not.toHaveBeenCalled();
    expect(clearRecoveryDraft).not.toHaveBeenCalled();
    expect(useEditStore.getState().docs[fileId]?.dirty).toBe(true);
    expect(useEditStore.getState().docs[fileId]?.history.present.annotations.length).toBe(1);
  });

  it('detects cryptographic /ByteRange digital signatures and reports clean unsigned PDFs', async () => {
    const unsignedBytes = await createSamplePdf(1);
    const unsignedInfo = await detectPdfDigitalSignature(unsignedBytes);
    expect(unsignedInfo.hasSignedByteRange).toBe(false);
    expect(unsignedInfo.signatureCount).toBe(0);

    const signedBytes = await createSignedPdfWithByteRange('Dr. Priya N.');
    const signedInfo = await detectPdfDigitalSignature(signedBytes);
    expect(signedInfo.hasSignedByteRange).toBe(true);
    expect(signedInfo.signatureCount).toBeGreaterThanOrEqual(1);
    expect(signedInfo.signerNames).toContain('Dr. Priya N.');

    // Indirect signature dict without AcroForm
    const indirectDoc = await PDFDocument.create();
    indirectDoc.addPage([612, 792]);
    const sigObj = indirectDoc.context.obj({
      Type: PDFName.of('Sig'),
      ByteRange: PDFArray.withContext(indirectDoc.context),
      Name: PDFString.of('Indirect Signer'),
    });
    indirectDoc.context.register(sigObj);
    const indirectBytes = await indirectDoc.save();
    const indirectInfo = await detectPdfDigitalSignature(indirectBytes);
    expect(indirectInfo.hasSignedByteRange).toBe(true);
    expect(indirectInfo.signerNames).toContain('Indirect Signer');

    // Raw fallback scan on non-pdf-lib-parseable encrypted bytes
    const rawSigned = new TextEncoder().encode('%PDF-1.7\n<< /Type /Sig /ByteRange [0 10 20 30] >>\n%%EOF');
    const rawInfo = await detectPdfDigitalSignature(rawSigned);
    expect(rawInfo.hasSignedByteRange).toBe(true);
    expect(rawInfo.signatureCount).toBe(1);
  });

  it('manages previous saved version entries and matches WebCrypto and pure-JS SHA-256 fallback', async () => {
    const payload = new TextEncoder().encode('eSZ OFFICE deterministic digest check');
    const shaWebCrypto = await computeSha256Hex(payload);
    expect(shaWebCrypto).toMatch(/^[0-9a-f]{64}$/);

    // Force fallback to pure-JS SHA-256 by making crypto.subtle.digest reject
    const digestSpy = vi
      .spyOn(crypto.subtle, 'digest')
      .mockRejectedValueOnce(new Error('No subtle crypto'));
    const shaFallback = await computeSha256Hex(payload);
    digestSpy.mockRestore();
    expect(shaFallback).toBe(shaWebCrypto);

    const blob = new Blob([payload]);
    setPreviousSavedVersion('v-test', blob, 'Prior');
    expect(getPreviousSavedVersion('v-test')?.label).toBe('Prior');
    clearPreviousSavedVersion('v-test');
    expect(getPreviousSavedVersion('v-test')).toBeNull();
  });

  it('handles 0-page PDFs, Worker-absent qpdf skips, unexpected verifier throws, and best-effort snapshot errors', async () => {
    const emptyDoc = await PDFDocument.create();
    const zeroPageBytes = await emptyDoc.save({addDefaultPage: false});
    const zeroRes = await verifyPdfBytes(zeroPageBytes, {renderPageOne: false});
    expect(zeroRes.ok).toBe(false);
    expect(zeroRes.reason).toMatch(/0 pages/i);

    const valid = await createSamplePdf(1);
    // In Node/Vitest Worker is undefined, so runQpdfCheck without qpdfCheckFn cleanly skips with honest note
    const noWorkerRes = await verifyPdfBytes(valid, {
      expectedPages: 1,
      runQpdfCheck: true,
    });
    expect(noWorkerRes.ok).toBe(true);
    expect(noWorkerRes.checks.qpdfCheck).toBe('skipped');
    expect(noWorkerRes.checks.pdfJsRendered).toBe('skipped');

    // Unexpected throw inside renderPageOneFn is caught cleanly
    const thrownRes = await verifyPdfBytes(valid, {
      renderPageOne: true,
      renderPageOneFn: async () => {
        throw new Error('Unexpected renderer crash');
      },
    });
    expect(thrownRes.ok).toBe(false);
    expect(thrownRes.reason).toContain('Unexpected renderer crash');

    // Snapshot failure in runVerifiedSave is non-fatal and save still succeeds safely
    const commitSpy = vi.fn();
    const res = await runVerifiedSave({
      fileId: 'snap-err-file',
      compute: async () => valid,
      verifyOpts: {expectedPages: 1, renderPageOne: false},
      captureSnapshot: async () => {
        throw new Error('Snapshot disk hiccup');
      },
      commitUiState: commitSpy,
    });
    expect(res.ok).toBe(true);
    expect(commitSpy).toHaveBeenCalledTimes(1);
  });
});
