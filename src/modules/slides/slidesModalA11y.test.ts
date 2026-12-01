import {describe, expect, it, vi} from 'vitest';
import {
  evaluateBackdropDismiss,
  handleSlidesModalKeyDown,
  resolveFocusTrapTarget,
  restoreModalFocus,
  type FocusableTarget,
} from './useSlidesModalA11y';

function makeMockEl(label: string, connected = true): FocusableTarget & {
  label: string;
  focusedCount: number;
} {
  const el = {
    label,
    isConnected: connected,
    focusedCount: 0,
    focus() {
      el.focusedCount += 1;
    },
  };
  return el;
}

describe('Slides Modal Accessibility (useSlidesModalA11y)', () => {
  it('wraps Tab and Shift+Tab focus cleanly inside modal container', () => {
    const container = makeMockEl('dialog');
    const first = makeMockEl('first');
    const middle = makeMockEl('middle');
    const last = makeMockEl('last');
    const list = [first, middle, last];

    // Tab on last -> wraps to first
    expect(resolveFocusTrapTarget(list, last, true, false, container)).toBe(first);
    // Shift+Tab on first -> wraps to last
    expect(resolveFocusTrapTarget(list, first, true, true, container)).toBe(last);
    // Tab on middle -> lets native tabbing continue
    expect(resolveFocusTrapTarget(list, middle, true, false, container)).toBeNull();
    // Focus escaped outside container -> snaps back inside
    expect(resolveFocusTrapTarget(list, null, false, false, container)).toBe(first);
    expect(resolveFocusTrapTarget(list, null, false, true, container)).toBe(last);
    // Empty focusables -> falls back to container
    expect(resolveFocusTrapTarget([], null, false, false, container)).toBe(container);
  });

  it('closes on Escape, respects busy lock, and guards unsaved input', () => {
    const container = makeMockEl('dialog');
    const first = makeMockEl('first');
    const last = makeMockEl('last');
    const onClose = vi.fn();
    const onGuarded = vi.fn();

    const makeEvt = (key: string, shiftKey = false) => ({
      key,
      shiftKey,
      preventDefault: vi.fn(),
      stopPropagation: vi.fn(),
    });

    // Normal Escape closes
    const esc1 = makeEvt('Escape');
    expect(
      handleSlidesModalKeyDown(esc1, {
        busy: false,
        hasUnsavedChanges: false,
        focusables: [first, last],
        activeElement: first,
        isInsideContainer: true,
        container,
        onClose,
        onGuardedDismissAttempt: onGuarded,
      }),
    ).toBe('closed');
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(esc1.preventDefault).toHaveBeenCalled();

    // Busy ignores Escape
    const escBusy = makeEvt('Escape');
    expect(
      handleSlidesModalKeyDown(escBusy, {
        busy: true,
        hasUnsavedChanges: false,
        focusables: [first, last],
        activeElement: first,
        isInsideContainer: true,
        container,
        onClose,
        onGuardedDismissAttempt: onGuarded,
      }),
    ).toBe('ignored');
    expect(onClose).toHaveBeenCalledTimes(1);

    // Unsaved changes triggers guarded dismiss instead of closing
    const escDirty = makeEvt('Escape');
    expect(
      handleSlidesModalKeyDown(escDirty, {
        busy: false,
        hasUnsavedChanges: true,
        focusables: [first, last],
        activeElement: first,
        isInsideContainer: true,
        container,
        onClose,
        onGuardedDismissAttempt: onGuarded,
      }),
    ).toBe('guarded');
    expect(onGuarded).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);

    // Tab at last wraps to first and invokes focus()
    const tabLast = makeEvt('Tab', false);
    expect(
      handleSlidesModalKeyDown(tabLast, {
        busy: false,
        hasUnsavedChanges: false,
        focusables: [first, last],
        activeElement: last,
        isInsideContainer: true,
        container,
        onClose,
      }),
    ).toBe('trapped');
    expect(first.focusedCount).toBe(1);
    expect(tabLast.preventDefault).toHaveBeenCalled();
  });

  it('guards backdrop clicks when unsaved changes exist and restores focus on close', () => {
    const onClose = vi.fn();
    const onGuarded = vi.fn();

    // Click inside dialog content -> ignored
    expect(
      evaluateBackdropDismiss({
        isBackdropTarget: false,
        busy: false,
        hasUnsavedChanges: false,
        onClose,
        onGuardedDismissAttempt: onGuarded,
      }),
    ).toBe('ignored');

    // Click backdrop with unsaved input -> guarded
    expect(
      evaluateBackdropDismiss({
        isBackdropTarget: true,
        busy: false,
        hasUnsavedChanges: true,
        onClose,
        onGuardedDismissAttempt: onGuarded,
      }),
    ).toBe('guarded');
    expect(onGuarded).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();

    // Click backdrop when clean -> closed
    expect(
      evaluateBackdropDismiss({
        isBackdropTarget: true,
        busy: false,
        hasUnsavedChanges: false,
        onClose,
        onGuardedDismissAttempt: onGuarded,
      }),
    ).toBe('closed');
    expect(onClose).toHaveBeenCalledTimes(1);

    // Focus restoration respects connection state
    const trigger = makeMockEl('trigger', true);
    expect(restoreModalFocus(trigger)).toBe(true);
    expect(trigger.focusedCount).toBe(1);

    const detached = makeMockEl('detached', false);
    expect(restoreModalFocus(detached)).toBe(false);
    expect(detached.focusedCount).toBe(0);
  });
});
