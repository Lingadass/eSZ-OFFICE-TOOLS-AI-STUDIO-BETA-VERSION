import {useCallback, useEffect, useRef, type RefObject} from 'react';

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'textarea:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

export interface UseSlidesModalA11yOptions {
  open: boolean;
  containerRef: RefObject<HTMLElement | null>;
  busy?: boolean;
  hasUnsavedChanges?: boolean;
  onClose: () => void;
  onGuardedDismissAttempt?: () => void;
}

export interface FocusableTarget {
  focus: () => void;
  isConnected?: boolean;
}

export function getFocusableElements(container: HTMLElement | null): HTMLElement[] {
  if (!container) return [];
  return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
    (el) => !el.hasAttribute('disabled') && el.getAttribute('aria-hidden') !== 'true',
  );
}

/**
 * Pure Tab/Shift+Tab focus-trap resolver. Returns the target element to focus
 * if wrapping is required, or null when native Tab order should proceed.
 */
export function resolveFocusTrapTarget<T>(
  focusables: T[],
  activeElement: T | null,
  isInsideContainer: boolean,
  shiftKey: boolean,
  fallbackContainer: T,
): T | null {
  if (focusables.length === 0) return fallbackContainer;
  const first = focusables[0];
  const last = focusables[focusables.length - 1];
  if (shiftKey) {
    if (!activeElement || activeElement === first || !isInsideContainer) {
      return last;
    }
  } else if (!activeElement || activeElement === last || !isInsideContainer) {
    return first;
  }
  return null;
}

/**
 * Pure keyboard handler for Slides dialogs (Escape close / unsaved guard / Tab focus trap).
 */
export function handleSlidesModalKeyDown<T extends FocusableTarget>(
  event: {
    key: string;
    shiftKey?: boolean;
    preventDefault: () => void;
    stopPropagation: () => void;
  },
  ctx: {
    busy: boolean;
    hasUnsavedChanges: boolean;
    focusables: T[];
    activeElement: T | null;
    isInsideContainer: boolean;
    container: T;
    onClose: () => void;
    onGuardedDismissAttempt?: () => void;
  },
): 'closed' | 'guarded' | 'trapped' | 'ignored' {
  if (event.key === 'Escape') {
    if (ctx.busy) return 'ignored';
    event.preventDefault();
    event.stopPropagation();
    if (ctx.hasUnsavedChanges && ctx.onGuardedDismissAttempt) {
      ctx.onGuardedDismissAttempt();
      return 'guarded';
    }
    ctx.onClose();
    return 'closed';
  }

  if (event.key === 'Tab') {
    const next = resolveFocusTrapTarget(
      ctx.focusables,
      ctx.activeElement,
      ctx.isInsideContainer,
      Boolean(event.shiftKey),
      ctx.container,
    );
    if (next) {
      event.preventDefault();
      next.focus();
      return 'trapped';
    }
  }

  return 'ignored';
}

/**
 * Pure backdrop-click evaluator respecting busy and unsaved-change guards.
 */
export function evaluateBackdropDismiss(params: {
  isBackdropTarget: boolean;
  busy: boolean;
  hasUnsavedChanges: boolean;
  onClose: () => void;
  onGuardedDismissAttempt?: () => void;
}): 'closed' | 'guarded' | 'ignored' {
  if (!params.isBackdropTarget || params.busy) return 'ignored';
  if (params.hasUnsavedChanges) {
    params.onGuardedDismissAttempt?.();
    return 'guarded';
  }
  params.onClose();
  return 'closed';
}

/**
 * Restores focus to a previously active element when a modal closes, if still connected.
 */
export function restoreModalFocus(previous: FocusableTarget | null): boolean {
  if (!previous || previous.isConnected === false) return false;
  previous.focus();
  return true;
}

/**
 * Shared accessibility hook for all Slides modals and dialogs:
 * - Captures previously focused element and restores focus on close
 * - Traps Tab / Shift+Tab keyboard focus inside the modal container
 * - Closes on Escape (respecting `busy` and `hasUnsavedChanges` guards)
 * - Guards backdrop clicks when unsaved input is present
 */
export function useSlidesModalA11y({
  open,
  containerRef,
  busy = false,
  hasUnsavedChanges = false,
  onClose,
  onGuardedDismissAttempt,
}: UseSlidesModalA11yOptions) {
  const previousFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (open) {
      const active = document.activeElement;
      if (active instanceof HTMLElement) {
        previousFocusRef.current = active;
      }
      const container = containerRef.current;
      if (container) {
        const focusables = getFocusableElements(container);
        if (focusables.length > 0) {
          focusables[0].focus();
        } else {
          container.focus();
        }
      }
    } else if (previousFocusRef.current) {
      const prev = previousFocusRef.current;
      previousFocusRef.current = null;
      restoreModalFocus(prev);
    }
  }, [open, containerRef]);

  useEffect(() => {
    if (!open) return;

    const onKeyDown = (e: KeyboardEvent) => {
      const container = containerRef.current;
      if (!container) return;
      const active = document.activeElement as HTMLElement | null;
      handleSlidesModalKeyDown(e, {
        busy,
        hasUnsavedChanges,
        focusables: getFocusableElements(container),
        activeElement: active,
        isInsideContainer: Boolean(active && container.contains(active)),
        container,
        onClose,
        onGuardedDismissAttempt,
      });
    };

    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [open, busy, hasUnsavedChanges, onClose, onGuardedDismissAttempt, containerRef]);

  const handleBackdropClick = useCallback(
    (e: React.MouseEvent<HTMLElement>) => {
      evaluateBackdropDismiss({
        isBackdropTarget: e.target === e.currentTarget,
        busy,
        hasUnsavedChanges,
        onClose,
        onGuardedDismissAttempt,
      });
    },
    [busy, hasUnsavedChanges, onClose, onGuardedDismissAttempt],
  );

  return {handleBackdropClick};
}
