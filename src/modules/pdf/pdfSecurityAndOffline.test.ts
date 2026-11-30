import fs from 'fs';
import path from 'path';
import {describe, expect, it} from 'vitest';
import {extractBlockedScheme, sanitizePdfExternalUrl} from './pdfViewerUtils';

const ROOT_DIR = path.resolve(process.cwd());
const PDF_SRC_DIR = path.join(ROOT_DIR, 'src/modules/pdf');

function listNonTestPdfFiles(): string[] {
  return fs
    .readdirSync(PDF_SRC_DIR)
    .filter((name) => /\.(ts|tsx)$/.test(name) && !name.includes('.test.'))
    .map((name) => path.join(PDF_SRC_DIR, name));
}

describe('Step 6 — PDF Security, URL Allowlist, CSP & Offline Purity Guards', () => {
  it('enforces strict http:, https:, and mailto: URL allowlist while blocking dangerous schemes', () => {
    expect(sanitizePdfExternalUrl('https://example.org/docs?a=1#sec')).toBe(
      'https://example.org/docs?a=1#sec',
    );
    expect(sanitizePdfExternalUrl('http://localhost:3000/test')).toBe(
      'http://localhost:3000/test',
    );
    expect(sanitizePdfExternalUrl('mailto:team@example.org?subject=Hi')).toBe(
      'mailto:team@example.org?subject=Hi',
    );

    const blockedUrls = [
      'javascript:alert(1)',
      'JAVASCRIPT:alert(1)',
      'java\tscript:alert(1)',
      'java\nscript:alert(1)',
      'data:text/html,<script>alert(1)</script>',
      'vbscript:msgbox(1)',
      'file:///etc/passwd',
      'blob:https://example.org/1234',
      '//evil.example/phish',
      'mailto:',
      'mailto:   ',
      'https://',
      '',
      '   ',
    ];

    for (const raw of blockedUrls) {
      expect(sanitizePdfExternalUrl(raw)).toBeNull();
    }

    expect(extractBlockedScheme('java\tscript:alert(1)')).toBe('javascript');
    expect(extractBlockedScheme('data:text/html,hi')).toBe('data');
    expect(extractBlockedScheme('file:///tmp/a.pdf')).toBe('file');
    expect(extractBlockedScheme('not a url')).toBe('invalid');
  });

  it('keeps strict production CSP, security headers, and ESM root resolution in vite.config.ts', () => {
    const viteConfig = fs.readFileSync(path.join(ROOT_DIR, 'vite.config.ts'), 'utf8');

    expect(viteConfig).toContain("default-src 'self'");
    expect(viteConfig).toContain("object-src 'none'");
    expect(viteConfig).toContain("base-uri 'self'");
    expect(viteConfig).toContain("form-action 'self'");
    expect(viteConfig).toContain("'X-Content-Type-Options': 'nosniff'");
    expect(viteConfig).toContain("'Referrer-Policy': 'strict-origin-when-cross-origin'");
    expect(viteConfig).not.toContain('__dirname');
  });

  it('contains zero unsafe DOM sinks, browser blocking dialogs, localStorage writes, or raw network APIs in PDF modules', () => {
    const files = listNonTestPdfFiles();
    expect(files.length).toBeGreaterThan(20);

    const forbiddenPatterns: Array<{label: string; regex: RegExp}> = [
      {label: 'window.alert', regex: /\bwindow\.alert\s*\(/},
      {label: 'window.confirm', regex: /\bwindow\.confirm\s*\(/},
      {label: 'window.prompt', regex: /\bwindow\.prompt\s*\(/},
      {label: 'window.open', regex: /\bwindow\.open\s*\(/},
      {label: 'dangerouslySetInnerHTML', regex: /\bdangerouslySetInnerHTML\b/},
      {label: '.innerHTML assignment', regex: /\.innerHTML\s*=/},
      {label: 'eval()', regex: /\beval\s*\(/},
      {label: 'new Function', regex: /\bnew\s+Function\s*\(/},
      {label: 'localStorage access', regex: /\blocalStorage\s*\./},
      {label: 'XMLHttpRequest', regex: /\bXMLHttpRequest\b/},
      {label: 'WebSocket', regex: /\bnew\s+WebSocket\b/},
      {label: 'raw fetch()', regex: /\b(?:window\.)?fetch\s*\(/},
    ];

    const violations: string[] = [];
    for (const filePath of files) {
      const content = fs.readFileSync(filePath, 'utf8');
      const rel = path.relative(ROOT_DIR, filePath);
      for (const rule of forbiddenPatterns) {
        if (rule.regex.test(content)) {
          violations.push(`${rel}: matched forbidden pattern "${rule.label}"`);
        }
      }
    }

    expect(violations).toEqual([]);
  });

  it('wires usePdfModalA11y across all 8 PDF modal dialogs for Escape dismissal and focus restoration', () => {
    const modalFiles = [
      'PdfBatchOperationsModal.tsx',
      'PdfCompareModal.tsx',
      'PdfFindReplaceRedactModal.tsx',
      'PdfFormsAndSignModal.tsx',
      'PdfOptimizeAndAuditModal.tsx',
      'PdfOrganizeModal.tsx',
      'PdfOverlaysModal.tsx',
      'PdfSecurityAndConvertModal.tsx',
      'PdfVersionSnapshotsModal.tsx',
    ];

    for (const fileName of modalFiles) {
      const content = fs.readFileSync(path.join(PDF_SRC_DIR, fileName), 'utf8');
      expect(content, `${fileName} must import usePdfModalA11y`).toContain('usePdfModalA11y');
      expect(content, `${fileName} must expose role="dialog"`).toContain('role="dialog"');
      expect(content, `${fileName} must expose aria-modal="true"`).toContain('aria-modal="true"');
    }
  });
});
