import {useCallback, useEffect, useRef} from 'react';

interface UsePdfModalA11yOptions {
  open: boolean;
  busy?: boolean;
  onClose: () => void;
}

/**
 * Shared accessibility & cancellable-job lifecycle hook for PDF modals:
 * - Closes on Escape when not busy
 * - Restores focus to the triggering element when closed
 * - Manages an AbortController for long-running offline PDF operations and aborts on unmount
 */
export function usePdfModalA11y({open, busy = false, onClose}: UsePdfModalA11yOptions) {
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const jobAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    if (open) {
      const active = document.activeElement;
      if (active instanceof HTMLElement) {
        previousFocusRef.current = active;
      }
    } else if (previousFocusRef.current) {
      const prev = previousFocusRef.current;
      previousFocusRef.current = null;
      if (prev.isConnected) {
        prev.focus();
      }
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [open, busy, onClose]);

  useEffect(() => {
    return () => {
      jobAbortRef.current?.abort();
      jobAbortRef.current = null;
    };
  }, []);

  const beginCancellableJob = useCallback(() => {
    jobAbortRef.current?.abort();
    const controller = new AbortController();
    jobAbortRef.current = controller;
    return controller.signal;
  }, []);

  const cancelActiveJob = useCallback(() => {
    jobAbortRef.current?.abort();
    jobAbortRef.current = null;
  }, []);

  const finishCancellableJob = useCallback(() => {
    jobAbortRef.current = null;
  }, []);

  return {
    beginCancellableJob,
    cancelActiveJob,
    finishCancellableJob,
  };
}
