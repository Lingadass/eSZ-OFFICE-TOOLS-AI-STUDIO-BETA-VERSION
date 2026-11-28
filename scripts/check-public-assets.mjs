#!/usr/bin/env node
/**
 * Public Assets Hygiene Guard
 * Fails lint/CI if unexpected document files (.pdf, .docx, .doc, .xlsx, .pptx)
 * exist inside public/assets/ outside the explicit allowlist.
 */
import fs from 'node:fs';
import path from 'node:path';

const PUBLIC_ASSETS_DIR = path.resolve(process.cwd(), 'public', 'assets');
const DISALLOWED_EXTENSIONS = new Set(['.pdf', '.docx', '.doc', '.xlsx', '.xls', '.pptx']);

/**
 * Explicit repo-relative allowlist (forward-slash normalized from public/assets/).
 * Keep empty unless an intentional, copyright-clear, non-personal document asset is required.
 */
const ALLOWED_FILES = new Set([]);

function walkDir(dir, baseDir, violations) {
  if (!fs.existsSync(dir)) return;
  const entries = fs.readdirSync(dir, {withFileTypes: true});
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkDir(fullPath, baseDir, violations);
    } else if (entry.isFile()) {
      const ext = path.extname(entry.name).toLowerCase();
      const rel = path.relative(baseDir, fullPath).split(path.sep).join('/');
      if (DISALLOWED_EXTENSIONS.has(ext) && !ALLOWED_FILES.has(rel)) {
        violations.push(`public/assets/${rel}`);
      }
    }
  }
}

const violations = [];
walkDir(PUBLIC_ASSETS_DIR, PUBLIC_ASSETS_DIR, violations);

if (violations.length > 0) {
  console.error(
    `[check-public-assets] Unexpected document files found in public/assets/:\n` +
      violations.map((v) => `  - ${v}`).join('\n') +
      `\nRemove personal/test documents from public/assets/ or add intentional assets to ALLOWED_FILES in scripts/check-public-assets.mjs.`,
  );
  process.exit(1);
}
