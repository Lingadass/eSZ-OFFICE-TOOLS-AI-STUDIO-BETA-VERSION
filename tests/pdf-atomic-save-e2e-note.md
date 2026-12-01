# PDF Atomic Save — Manual Failure-Injection & Playwright-Style Verification Note

This note documents how to verify the **Safe Save** zero-data-loss recovery flow end-to-end in a real browser (Chromium / Edge DevTools or Playwright CDP) by injecting a deterministic storage quota failure.

## Prerequisites
1. Start the local dev server (`npm run dev`, port `3000`) and open a multi-page PDF in **Edit** mode.
2. Add at least one visible edit (e.g., highlight, sticky note, or text box) so the tab displays the **Unsaved changes** badge (`[data-testid="tab-unsaved-indicator"]`).

## Scenario A — Storage Quota Failure Injection (DevTools / Playwright CDP)

### Manual Steps (Chrome DevTools)
1. Open **DevTools → Application → Storage**.
2. Check **Simulate custom storage quota** and set it to `1 MB` (or `0.1 MB` — smaller than the staged temp copy of the PDF).
3. Click **Save** (`[data-testid="pdf-save-btn"]`) or press `Ctrl+S`.
4. **Expected assertions**:
   - The persistent failure banner `[data-testid="pdf-save-error-banner"]` appears with text `"Couldn't save — your edits are still here."`
   - Quota-specific guidance appears with working links to **Open Storage Panel** (`/settings`) and **Empty Trash** (`/files`).
   - Edit mode remains active (clicking **Done** does NOT discard edits or leave Edit mode while dirty).
   - All annotations / text edits remain visible on the canvas and in `db.recoverySnapshots`.
   - The previously persisted vault blob is byte-for-byte unchanged and no orphaned `__pdf_tmp_*` record remains in `fileBlobs` or OPFS.
5. Click **Download recovery copy** (`[data-testid="pdf-save-error-download"]`) and confirm a valid `*-recovery.pdf` (or `*-recovery.pdf` + `*-pending-edits.json`) downloads locally.
6. Uncheck **Simulate custom storage quota** in DevTools, then click **Retry** (`[data-testid="pdf-save-error-retry"]`).
7. **Expected assertions**:
   - Save succeeds, `[data-testid="pdf-save-error-banner"]` disappears, `[data-testid="tab-unsaved-indicator"]` clears, and `[data-testid="pdf-undo-save-banner"]` offers one-click **Undo save**.
   - Reloading the page displays all saved edits cleanly.

### Playwright CDP Snippet (Reference)
```ts
const cdp = await page.context().newCDPSession(page);
await cdp.send('Storage.overrideQuotaForOrigin', {
  origin: new URL(page.url()).origin,
  quotaSize: 64 * 1024, // 64 KB — forces StorageQuotaError on temp write
});
await page.getByTestId('pdf-save-btn').click();
await expect(page.getByTestId('pdf-save-error-banner')).toBeVisible();
await expect(page.getByText("Couldn't save — your edits are still here.")).toBeVisible();
await expect(page.getByRole('link', {name: /Open Storage Panel/i})).toBeVisible();
// Restore quota and retry
await cdp.send('Storage.overrideQuotaForOrigin', {
  origin: new URL(page.url()).origin,
  quotaSize: 512 * 1024 * 1024,
});
await page.getByTestId('pdf-save-error-retry').click();
await expect(page.getByTestId('pdf-save-error-banner')).toBeHidden();
await expect(page.getByTestId('pdf-undo-save-banner')).toBeVisible();
```

## Scenario B — Password-Protected PDF & Signed PDF Checks
1. Open a password-protected PDF, unlock it, enter Edit mode, and add an annotation.
2. Wait > 5 seconds for autosave: confirm `[data-testid="pdf-password-draft-chip"]` (`"Edits kept in draft — password-protected file"`) appears and the original encrypted file is untouched.
3. Click **Save**: confirm `[data-testid="pdf-password-save-modal"]` opens with **Save editable copy without password**, **Save and re-encrypt with the same password**, and **Cancel**.
4. Open a PDF containing a cryptographic `/ByteRange` signature: confirm `[data-testid="pdf-signed-warning-banner"]` appears and the primary button defaults to **Save Copy**.
