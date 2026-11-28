import {describe, expect, it} from 'vitest';
import {
  PDF_COMMAND_ACTIONS,
  consumePendingPdfCommand,
  dispatchPdfCommand,
  filterPdfCommands,
  subscribePdfCommand,
} from './pdfCommandBus';
import {
  containsComplexUnicode,
  containsTamilScript,
  decodePdfUtf16BeHex,
  encodePdfUtf16BeHex,
} from './pdfUnicodeText';
import {PDF_UI_STRINGS} from './pdfEditStrings';
import {createBlankPdfBytes} from './pdfPure';
import {savePdfHybrid} from './pdfAnnotWriter';
import {readPdfAnnotationsFromBytes} from './pdfAnnotReader';
import {useEditStore} from './useEditStore';
import {
  JobCancelledError,
  runCancellableJob,
  type CancellableJobProgress,
} from '../../core/workers/workerPool';

describe('Phase 5 — UX Quality Bar, Command Palette, Tamil/Unicode & Cancellable Jobs', () => {
  it('filters PDF Command Palette actions accurately by keyword, category, and shortcut', () => {
    expect(PDF_COMMAND_ACTIONS.length).toBeGreaterThanOrEqual(25);

    const optMatches = filterPdfCommands('optimize');
    expect(optMatches.some((c) => c.id === 'pdf.modal.optimize')).toBe(true);

    const tamilMatches = filterPdfCommands('tamil');
    expect(tamilMatches.some((c) => c.id === 'pdf.tool.text')).toBe(true);

    const revertMatches = filterPdfCommands('revert');
    expect(revertMatches.some((c) => c.id === 'pdf.action.revert-original')).toBe(true);

    const stylusMatches = filterPdfCommands('stylus');
    expect(stylusMatches.some((c) => c.id === 'pdf.action.toggle-stylus-first')).toBe(true);
  });

  it('queues and dispatches PDF commands cleanly across route transitions', () => {
    dispatchPdfCommand('pdf.modal.compare');
    expect(consumePendingPdfCommand()).toBe('pdf.modal.compare');
    expect(consumePendingPdfCommand()).toBeNull();

    // Subscribing in Node (no window) should still return a safe cleanup function
    const unsub = subscribePdfCommand(() => undefined);
    expect(typeof unsub).toBe('function');
    unsub();
  });

  it('detects Tamil & complex Unicode scripts and round-trips UTF-16BE hex strings losslessly', () => {
    const tamilSample = 'வணக்கம் eSZ OFFICE — தமிழ் ஆவணம் 2026';
    const latinSample = 'Hello eSZ OFFICE — Offline PDF Editor';

    expect(containsTamilScript(tamilSample)).toBe(true);
    expect(containsComplexUnicode(tamilSample)).toBe(true);
    expect(containsTamilScript(latinSample)).toBe(false);
    expect(containsComplexUnicode(latinSample)).toBe(false);

    const hex = encodePdfUtf16BeHex(tamilSample);
    expect(hex.startsWith('FEFF')).toBe(true);
    expect(decodePdfUtf16BeHex(hex)).toBe(tamilSample);
  });

  it('preserves Tamil Unicode text losslessly across editable PDF save and reload', async () => {
    const baseBytes = await createBlankPdfBytes('Tamil Unicode Test');
    const tamilText = 'வணக்கம் உலகம் — eSZ OFFICE';

    const saved = await savePdfHybrid(
      baseBytes,
      [
        {
          id: 'ann_tamil_1',
          pageIndex: 0,
          tool: 'text',
          x: 0.1,
          y: 0.15,
          width: 0.5,
          height: 0.1,
          color: '#0F172A',
          opacity: 1,
          strokeWidth: 1,
          text: tamilText,
          fontFamily: 'Liberation Sans',
          fontSize: 14,
        },
      ],
      {mode: 'editable'},
    );

    expect(saved.byteLength).toBeGreaterThan(baseBytes.byteLength);
    const reloaded = await readPdfAnnotationsFromBytes(saved);
    const match = reloaded.find((a) => a.id === 'ann_tamil_1');
    expect(match).toBeDefined();
    expect(match?.text).toBe(tamilText);
  });

  it('runs cancellable jobs with delayed >500ms progress reporting and AbortController support', async () => {
    const events: CancellableJobProgress[] = [];

    // Fast job (<500ms) never flashes visible progress bar
    const fastVal = await runCancellableJob({
      label: 'Quick Task',
      showProgressAfterMs: 500,
      onProgress: (p) => events.push({...p}),
      run: async ({report}) => {
        report(50, 'halfway');
        return 42;
      },
    });
    expect(fastVal).toBe(42);
    expect(events.some((e) => e.visible)).toBe(false);

    // Aborted job throws JobCancelledError cleanly
    const controller = new AbortController();
    controller.abort();
    await expect(
      runCancellableJob({
        label: 'Heavy Optimization',
        controller,
        run: async ({throwIfAborted}) => {
          throwIfAborted();
          return 'never';
        },
      }),
    ).rejects.toBeInstanceOf(JobCancelledError);
  });

  it('toggles Stylus-First mode in useEditStore and provides complete i18n-ready PDF_UI_STRINGS', () => {
    const store = useEditStore.getState();
    store.setStylusFirstMode(true);
    expect(useEditStore.getState().stylusFirstMode).toBe(true);
    store.setStylusFirstMode(false);
    expect(useEditStore.getState().stylusFirstMode).toBe(false);

    expect(PDF_UI_STRINGS.coachMarks.steps.length).toBe(4);
    expect(PDF_UI_STRINGS.safety.redactionPermanentTitle).toContain('permanent');
    expect(PDF_UI_STRINGS.announcements.toolSelected('highlight')).toContain('highlight');
  });
});
