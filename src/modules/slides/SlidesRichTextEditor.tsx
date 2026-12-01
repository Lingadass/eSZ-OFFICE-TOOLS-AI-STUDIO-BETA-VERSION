import React, {useCallback, useEffect, useMemo, useRef} from 'react';
import {sanitizePastedText} from './slidesMigrate';
import {
  applyRunStyleToRange,
  changeParagraphIndentLevel,
  ensureTextParagraphs,
  extractRunFormatAtOffset,
  formatRichListMarker,
  getParagraphIndicesForRange,
  normalizeParagraphs,
  paragraphsToPlainText,
  replaceRangeInParagraphs,
  resolveRunStyle,
  sanitizePastedHtmlToParagraphs,
  type RunStylePatch,
} from './slidesRichText';
import {fitTextToSlideBox, getSlideFontCssStack} from './slidesTextFit';
import type {
  RichTextSelectionRange,
  SlideListStyle,
  SlideTextParagraph,
  SlideTextRun,
  TextAlignKind,
  TextDirection,
  TextElement,
} from './slidesTypes';

export interface SlidesRichTextEditorProps {
  element: TextElement;
  effectiveScale: number;
  selection: RichTextSelectionRange | null;
  onSelectionChange: (range: RichTextSelectionRange | null) => void;
  onUpdate: (patch: Partial<TextElement>, coalesceKey?: string) => void;
  onClose: () => void;
}

function isMarkerNode(node: Node): boolean {
  return node.nodeType === 1 && (node as HTMLElement).dataset?.marker === '1';
}

function collectTextNodesInParagraph(paraEl: Node): Text[] {
  const out: Text[] = [];
  const walk = (n: Node) => {
    if (isMarkerNode(n)) return;
    if (n.nodeType === 3) {
      out.push(n as Text);
      return;
    }
    for (const child of Array.from(n.childNodes)) {
      walk(child);
    }
  };
  walk(paraEl);
  return out;
}

function getParagraphElements(root: HTMLElement): HTMLElement[] {
  const children = Array.from(root.children).filter(
    (el): el is HTMLElement => el.tagName === 'DIV' || el.tagName === 'P',
  );
  return children.length > 0 ? children : [root];
}

function getDomSelectionOffsets(root: HTMLElement): RichTextSelectionRange | null {
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0) return null;
  const range = sel.getRangeAt(0);
  if (!root.contains(range.startContainer) || !root.contains(range.endContainer)) {
    return null;
  }

  const paraEls = getParagraphElements(root);

  const resolvePoint = (container: Node, offset: number): number => {
    let acc = 0;
    for (let pIdx = 0; pIdx < paraEls.length; pIdx += 1) {
      const pEl = paraEls[pIdx];
      const textNodes = collectTextNodesInParagraph(pEl);

      if (container === pEl) {
        let local = 0;
        const limit = Math.min(offset, pEl.childNodes.length);
        for (let i = 0; i < limit; i += 1) {
          const child = pEl.childNodes[i];
          if (isMarkerNode(child)) continue;
          local += (child.textContent ?? '').length;
        }
        return acc + local;
      }

      if (pEl.contains(container)) {
        if (container.nodeType === 3) {
          let local = 0;
          for (const tn of textNodes) {
            if (tn === container) {
              return acc + local + Math.min(offset, tn.length);
            }
            local += tn.length;
          }
        } else {
          // Element inside paragraph (e.g. a run <span>)
          let local = 0;
          let found = false;
          const walkCount = (node: Node) => {
            if (found || isMarkerNode(node)) return;
            if (node === container) {
              const limit = Math.min(offset, node.childNodes.length);
              for (let i = 0; i < limit; i += 1) {
                const c = node.childNodes[i];
                if (!isMarkerNode(c)) local += (c.textContent ?? '').length;
              }
              found = true;
              return;
            }
            if (node.nodeType === 3) {
              local += (node.textContent ?? '').length;
              return;
            }
            for (const c of Array.from(node.childNodes)) {
              walkCount(c);
              if (found) return;
            }
          };
          walkCount(pEl);
          return acc + local;
        }
      }

      const paraLen = textNodes.reduce((sum, tn) => sum + tn.length, 0);
      acc += paraLen + 1; // +1 for newline between paragraphs
    }
    return Math.max(0, acc - 1);
  };

  const a = resolvePoint(range.startContainer, range.startOffset);
  const b = resolvePoint(range.endContainer, range.endOffset);
  return {start: Math.min(a, b), end: Math.max(a, b)};
}

function restoreDomSelectionOffsets(root: HTMLElement, start: number, end: number): void {
  const sel = window.getSelection();
  if (!sel) return;
  const paraEls = getParagraphElements(root);

  const locate = (targetOffset: number): {node: Node; offset: number} => {
    let acc = 0;
    for (let pIdx = 0; pIdx < paraEls.length; pIdx += 1) {
      const pEl = paraEls[pIdx];
      const textNodes = collectTextNodesInParagraph(pEl);
      const paraLen = textNodes.reduce((sum, tn) => sum + tn.length, 0);
      if (targetOffset <= acc + paraLen || pIdx === paraEls.length - 1) {
        let remain = Math.max(0, targetOffset - acc);
        for (const tn of textNodes) {
          if (remain <= tn.length) {
            return {node: tn, offset: remain};
          }
          remain -= tn.length;
        }
        return {node: pEl, offset: pEl.childNodes.length};
      }
      acc += paraLen + 1;
    }
    return {node: root, offset: root.childNodes.length};
  };

  try {
    const sPt = locate(start);
    const ePt = locate(end);
    const range = document.createRange();
    range.setStart(sPt.node, sPt.offset);
    range.setEnd(ePt.node, ePt.offset);
    sel.removeAllRanges();
    sel.addRange(range);
  } catch {
    // Ignore transient DOM selection errors
  }
}

function readRunDataset(el: HTMLElement, inherited: RunStylePatch): RunStylePatch {
  const next: RunStylePatch = {...inherited};
  const ds = el.dataset;
  if (ds.ff) next.fontFamily = ds.ff;
  if (ds.fs) {
    const n = Number(ds.fs);
    if (Number.isFinite(n)) next.fontSize = n;
  }
  if (ds.bold === '1') next.bold = true;
  else if (ds.bold === '0') next.bold = false;
  if (ds.italic === '1') next.italic = true;
  else if (ds.italic === '0') next.italic = false;
  if (ds.underline === '1') next.underline = true;
  else if (ds.underline === '0') next.underline = false;
  if (ds.strike === '1') next.strike = true;
  else if (ds.strike === '0') next.strike = false;
  if (ds.color) next.color = ds.color;
  if (ds.highlight) next.highlight = ds.highlight;
  if (ds.sup === '1') {
    next.superscript = true;
    next.subscript = undefined;
  }
  if (ds.sub === '1') {
    next.subscript = true;
    next.superscript = undefined;
  }
  if (ds.ls) {
    const n = Number(ds.ls);
    if (Number.isFinite(n) && n !== 0) next.letterSpacing = n;
  }
  if ((ds.linkType === 'url' || ds.linkType === 'slide') && ds.linkVal) {
    next.link = {type: ds.linkType, value: ds.linkVal};
  }
  const tag = el.tagName.toLowerCase();
  if (tag === 'b' || tag === 'strong') next.bold = true;
  if (tag === 'i' || tag === 'em') next.italic = true;
  if (tag === 'u') next.underline = true;
  if (tag === 's' || tag === 'del' || tag === 'strike') next.strike = true;
  if (tag === 'sup') next.superscript = true;
  if (tag === 'sub') next.subscript = true;
  return next;
}

function parseDomToParagraphs(root: HTMLElement): SlideTextParagraph[] {
  const paraEls = getParagraphElements(root);
  const out: SlideTextParagraph[] = [];

  for (const pEl of paraEls) {
    const runs: SlideTextRun[] = [];
    const walkRuns = (node: Node, style: RunStylePatch) => {
      if (isMarkerNode(node)) return;
      if (node.nodeType === 3) {
        const text = (node.textContent ?? '').replace(/\u200B/g, '');
        if (text.length > 0) {
          runs.push({...style, text});
        }
        return;
      }
      if (node.nodeType !== 1) return;
      const el = node as HTMLElement;
      if (el.tagName === 'BR') return;
      const nextStyle = readRunDataset(el, style);
      for (const child of Array.from(el.childNodes)) {
        walkRuns(child, nextStyle);
      }
    };

    for (const child of Array.from(pEl.childNodes)) {
      walkRuns(child, {});
    }

    const ds = pEl.dataset;
    const para: SlideTextParagraph = {
      runs: runs.length > 0 ? runs : [{text: ''}],
    };
    if (
      ds.align === 'left' ||
      ds.align === 'center' ||
      ds.align === 'right' ||
      ds.align === 'justify'
    ) {
      para.align = ds.align;
    }
    if (ds.level) {
      const lvl = Number(ds.level);
      if (Number.isFinite(lvl) && lvl > 0) para.level = Math.max(0, Math.min(4, lvl));
    }
    if (
      ds.list === 'bullet' ||
      ds.list === 'numbered' ||
      ds.list === 'alpha' ||
      ds.list === 'roman' ||
      ds.list === 'dash' ||
      ds.list === 'custom'
    ) {
      para.listStyle = ds.list;
    }
    if (ds.bullet) para.customBullet = ds.bullet;
    if (ds.sb) {
      const n = Number(ds.sb);
      if (Number.isFinite(n) && n > 0) para.spaceBefore = n;
    }
    if (ds.sa) {
      const n = Number(ds.sa);
      if (Number.isFinite(n) && n > 0) para.spaceAfter = n;
    }
    if (ds.dir === 'ltr' || ds.dir === 'rtl') para.dir = ds.dir;
    out.push(para);
  }

  return normalizeParagraphs(out);
}

function renderParagraphsIntoDom(
  root: HTMLElement,
  paragraphs: SlideTextParagraph[],
  element: TextElement,
  scale: number,
  fontScale: number,
): void {
  // Strictly imperative DOM construction — zero innerHTML / dangerouslySetInnerHTML
  while (root.firstChild) {
    root.removeChild(root.firstChild);
  }
  const listCounters: Record<string, number> = {};

  paragraphs.forEach((para, pIdx) => {
    const pDiv = document.createElement('div');
    const pDir: TextDirection = para.dir ?? element.dir ?? 'ltr';
    const pAlign: TextAlignKind = para.align ?? element.align ?? (pDir === 'rtl' ? 'right' : 'left');
    const pList: SlideListStyle = para.listStyle ?? element.listStyle ?? 'none';
    const pLevel = Math.max(0, Math.min(4, para.level ?? 0));
    const pBullet = para.customBullet ?? element.customBullet;
    const pSb = para.spaceBefore ?? (pIdx > 0 ? (element.spaceBefore ?? 0) : 0);
    const pSa = para.spaceAfter ?? (element.spaceAfter ?? 0);

    pDiv.setAttribute('dir', pDir);
    if (para.align) pDiv.dataset.align = para.align;
    if (para.level) pDiv.dataset.level = String(para.level);
    if (para.listStyle && para.listStyle !== 'none') pDiv.dataset.list = para.listStyle;
    if (para.customBullet) pDiv.dataset.bullet = para.customBullet;
    if (para.spaceBefore) pDiv.dataset.sb = String(para.spaceBefore);
    if (para.spaceAfter) pDiv.dataset.sa = String(para.spaceAfter);
    if (para.dir) pDiv.dataset.dir = para.dir;

    pDiv.style.textAlign = pAlign;
    pDiv.style.minHeight = '1.2em';
    if (pSb > 0) pDiv.style.marginTop = `${pSb * scale}px`;
    if (pSa > 0) pDiv.style.marginBottom = `${pSa * scale}px`;
    const indentPx = ((para.indent ?? 0) + pLevel * 20) * scale;
    if (indentPx > 0) {
      if (pDir === 'rtl') pDiv.style.paddingRight = `${indentPx}px`;
      else pDiv.style.paddingLeft = `${indentPx}px`;
    }

    if (pList !== 'none') {
      const key = `${pList}:${pLevel}`;
      listCounters[key] = (listCounters[key] ?? 0) + 1;
      const marker = formatRichListMarker(pList, listCounters[key], pLevel, pBullet);
      if (marker) {
        const markerSpan = document.createElement('span');
        markerSpan.setAttribute('contenteditable', 'false');
        markerSpan.dataset.marker = '1';
        markerSpan.style.userSelect = 'none';
        markerSpan.style.display = 'inline-block';
        markerSpan.style.minWidth = '1.2em';
        markerSpan.style.fontFamily = getSlideFontCssStack(element.fontFamily);
        markerSpan.style.fontSize = `${Math.max(10, element.fontSize * fontScale * scale)}px`;
        markerSpan.style.color = element.color;
        markerSpan.appendChild(document.createTextNode(`${marker} `));
        pDiv.appendChild(markerSpan);
      }
    }

    const hasAnyText = para.runs.some((r) => r.text.length > 0);
    if (!hasAnyText) {
      const br = document.createElement('br');
      pDiv.appendChild(br);
    } else {
      for (const run of para.runs) {
        const resolved = resolveRunStyle(run, element);
        const span = document.createElement('span');
        if (run.fontFamily) span.dataset.ff = run.fontFamily;
        if (run.fontSize !== undefined) span.dataset.fs = String(run.fontSize);
        if (run.bold !== undefined) span.dataset.bold = run.bold ? '1' : '0';
        if (run.italic !== undefined) span.dataset.italic = run.italic ? '1' : '0';
        if (run.underline !== undefined) span.dataset.underline = run.underline ? '1' : '0';
        if (run.strike !== undefined) span.dataset.strike = run.strike ? '1' : '0';
        if (run.color) span.dataset.color = run.color;
        if (run.highlight) span.dataset.highlight = run.highlight;
        if (run.superscript) span.dataset.sup = '1';
        if (run.subscript) span.dataset.sub = '1';
        if (run.letterSpacing) span.dataset.ls = String(run.letterSpacing);
        if (run.link) {
          span.dataset.linkType = run.link.type;
          span.dataset.linkVal = run.link.value;
        }

        const effSize = Math.max(
          9,
          resolved.fontSize *
            fontScale *
            scale *
            (resolved.superscript || resolved.subscript ? 0.68 : 1),
        );
        span.style.fontFamily = getSlideFontCssStack(resolved.fontFamily);
        span.style.fontSize = `${effSize}px`;
        span.style.fontWeight = resolved.bold ? '700' : '400';
        span.style.fontStyle = resolved.italic ? 'italic' : 'normal';
        const deco = [
          resolved.underline || resolved.link ? 'underline' : '',
          resolved.strike ? 'line-through' : '',
        ]
          .filter(Boolean)
          .join(' ');
        span.style.textDecoration = deco || 'none';
        span.style.color = resolved.color;
        if (resolved.highlight) span.style.backgroundColor = resolved.highlight;
        if (resolved.letterSpacing) {
          span.style.letterSpacing = `${resolved.letterSpacing * fontScale * scale}px`;
        }
        if (resolved.superscript) span.style.verticalAlign = 'super';
        else if (resolved.subscript) span.style.verticalAlign = 'sub';

        span.appendChild(document.createTextNode(run.text));
        pDiv.appendChild(span);
      }
    }

    root.appendChild(pDiv);
  });
}

function spliceParagraphsAtRange(
  base: SlideTextParagraph[],
  start: number,
  end: number,
  inserted: SlideTextParagraph[],
): SlideTextParagraph[] {
  // Replace [start, end] with a sentinel, then expand inserted paragraphs cleanly
  if (inserted.length === 0) return replaceRangeInParagraphs(base, start, end, '');
  const plainInserted = paragraphsToPlainText(inserted);
  if (inserted.length === 1 && inserted[0].runs.length === 1) {
    const r = inserted[0].runs[0];
    const hasCustomStyle =
      r.bold ||
      r.italic ||
      r.underline ||
      r.strike ||
      r.color ||
      r.highlight ||
      r.superscript ||
      r.subscript ||
      r.fontFamily ||
      r.fontSize ||
      r.link;
    if (!hasCustomStyle) {
      return replaceRangeInParagraphs(base, start, end, plainInserted);
    }
  }
  // Remove [start, end] first, then split at `start` and splice inserted paragraphs
  const afterDelete = replaceRangeInParagraphs(base, start, end, '');
  let cursor = 0;
  const out: SlideTextParagraph[] = [];
  let spliced = false;

  for (const para of afterDelete) {
    const pLen = para.runs.reduce((sum, r) => sum + r.text.length, 0);
    const pStart = cursor;
    const pEnd = cursor + pLen;
    cursor = pEnd + 1;

    if (spliced || start < pStart || start > pEnd) {
      out.push(para);
      continue;
    }

    const beforeRuns: SlideTextRun[] = [];
    const afterRuns: SlideTextRun[] = [];
    let rCur = pStart;
    for (const run of para.runs) {
      const rStart = rCur;
      const rEnd = rCur + run.text.length;
      rCur = rEnd;
      if (rEnd <= start) {
        beforeRuns.push({...run});
      } else if (rStart >= start) {
        afterRuns.push({...run});
      } else {
        const cut = start - rStart;
        if (cut > 0) beforeRuns.push({...run, text: run.text.slice(0, cut)});
        if (cut < run.text.length) afterRuns.push({...run, text: run.text.slice(cut)});
      }
    }

    if (inserted.length === 1) {
      out.push({
        ...para,
        runs: [...beforeRuns, ...inserted[0].runs, ...afterRuns],
      });
    } else {
      const first = inserted[0];
      const middle = inserted.slice(1, -1);
      const last = inserted[inserted.length - 1];
      out.push({...para, ...first, runs: [...beforeRuns, ...first.runs]});
      for (const m of middle) out.push(m);
      out.push({...last, runs: [...last.runs, ...afterRuns]});
    }
    spliced = true;
  }

  return normalizeParagraphs(out);
}

export const SlidesRichTextEditor: React.FC<SlidesRichTextEditorProps> = ({
  element,
  effectiveScale,
  selection,
  onSelectionChange,
  onUpdate,
  onClose,
}) => {
  const editorRef = useRef<HTMLDivElement | null>(null);
  const isComposingRef = useRef(false);
  const lastCommittedSigRef = useRef<string>('');
  const pasteFormattedNextRef = useRef(false);
  const selectionRef = useRef<RichTextSelectionRange | null>(selection);
  selectionRef.current = selection;

  const paragraphs = useMemo(() => ensureTextParagraphs(element), [element]);
  const plainText = useMemo(() => paragraphsToPlainText(paragraphs), [paragraphs]);

  const fit = useMemo(
    () =>
      fitTextToSlideBox({
        text: plainText,
        listStyle: element.listStyle,
        customBullet: element.customBullet,
        width: element.width,
        height: element.height,
        fontSize: element.fontSize,
        lineHeight: element.lineHeight ?? 1.35,
        padding: element.padding ?? 4,
        bold: element.bold,
        italic: element.italic,
        fontFamily: element.fontFamily,
        allowAutoShrink: element.autoShrink !== false,
        autoFitMode: element.autoFitMode,
        columns: element.columns,
        spaceBefore: element.spaceBefore,
        spaceAfter: element.spaceAfter,
      }),
    [element, plainText],
  );
  const fontScale = element.fontSize > 0 ? fit.fittedFontSize / element.fontSize : 1;

  const renderSig = useMemo(
    () =>
      JSON.stringify({
        paragraphs,
        fontFamily: element.fontFamily,
        fontSize: element.fontSize,
        bold: element.bold,
        italic: element.italic,
        underline: element.underline,
        strikethrough: element.strikethrough,
        color: element.color,
        highlight: element.highlight,
        superscript: element.superscript,
        subscript: element.subscript,
        align: element.align,
        listStyle: element.listStyle,
        customBullet: element.customBullet,
        spaceBefore: element.spaceBefore,
        spaceAfter: element.spaceAfter,
        dir: element.dir,
        effectiveScale,
        fontScale,
      }),
    [element, paragraphs, effectiveScale, fontScale],
  );

  // Render paragraphs into contentEditable DOM whenever external formatting/state changes
  useEffect(() => {
    const root = editorRef.current;
    if (!root || isComposingRef.current) return;
    const paraSig = JSON.stringify(paragraphs);
    if (lastCommittedSigRef.current === paraSig && root.childNodes.length > 0) {
      // Typing update already reflected in live DOM — keep browser caret intact
      return;
    }
    const saved = getDomSelectionOffsets(root) ?? selectionRef.current;
    renderParagraphsIntoDom(root, paragraphs, element, effectiveScale, fontScale);
    lastCommittedSigRef.current = paraSig;
    if (saved) {
      restoreDomSelectionOffsets(root, saved.start, saved.end);
    }
  }, [renderSig, paragraphs, element, effectiveScale, fontScale]);

  // Focus editor on mount and place caret at end
  useEffect(() => {
    const root = editorRef.current;
    if (!root) return;
    root.focus();
    const len = plainText.length;
    restoreDomSelectionOffsets(root, len, len);
    onSelectionChange({start: len, end: len});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [element.id]);

  // Listen to selection changes while focused
  useEffect(() => {
    const handleSelChange = () => {
      const root = editorRef.current;
      if (!root || isComposingRef.current) return;
      const offsets = getDomSelectionOffsets(root);
      if (offsets) onSelectionChange(offsets);
    };
    document.addEventListener('selectionchange', handleSelChange);
    return () => document.removeEventListener('selectionchange', handleSelChange);
  }, [onSelectionChange]);

  const checkAutoResizeShape = useCallback(() => {
    if (element.autoFitMode !== 'resize-shape') return;
    const root = editorRef.current;
    if (!root || effectiveScale <= 0) return;
    const neededH = Math.ceil(root.scrollHeight / effectiveScale) + 6;
    if (neededH > element.height + 4) {
      onUpdate({height: Math.min(720, neededH)}, `resize:${element.id}`);
    }
  }, [effectiveScale, element.autoFitMode, element.height, element.id, onUpdate]);

  const commitFromDom = useCallback(() => {
    const root = editorRef.current;
    if (!root || isComposingRef.current) return;
    const nextParas = parseDomToParagraphs(root);
    const nextPlain = paragraphsToPlainText(nextParas);
    lastCommittedSigRef.current = JSON.stringify(nextParas);
    onUpdate({paragraphs: nextParas, text: nextPlain}, `text:${element.id}`);
    const offsets = getDomSelectionOffsets(root);
    if (offsets) onSelectionChange(offsets);
    checkAutoResizeShape();
  }, [checkAutoResizeShape, element.id, onSelectionChange, onUpdate]);

  const applyProgrammaticParagraphs = useCallback(
    (nextParas: SlideTextParagraph[], nextRange: RichTextSelectionRange) => {
      lastCommittedSigRef.current = '';
      const nextPlain = paragraphsToPlainText(nextParas);
      onSelectionChange(nextRange);
      onUpdate({paragraphs: nextParas, text: nextPlain});
      requestAnimationFrame(() => {
        const root = editorRef.current;
        if (root) {
          root.focus();
          restoreDomSelectionOffsets(root, nextRange.start, nextRange.end);
          checkAutoResizeShape();
        }
      });
    },
    [checkAutoResizeShape, onSelectionChange, onUpdate],
  );

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (isComposingRef.current) return;
    const mod = e.ctrlKey || e.metaKey;
    const key = e.key.toLowerCase();

    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      commitFromDom();
      onClose();
      return;
    }

    if (mod && e.shiftKey && key === 'v') {
      pasteFormattedNextRef.current = true;
      return;
    }

    if (mod && (key === 'b' || key === 'i' || key === 'u')) {
      e.preventDefault();
      e.stopPropagation();
      const root = editorRef.current;
      const curRange = (root ? getDomSelectionOffsets(root) : null) ??
        selectionRef.current ?? {start: 0, end: plainText.length};
      const currentFmt = extractRunFormatAtOffset(element, curRange.start);
      const patch: RunStylePatch =
        key === 'b'
          ? {bold: !currentFmt.bold}
          : key === 'i'
            ? {italic: !currentFmt.italic}
            : {underline: !currentFmt.underline};
      const nextParas = applyRunStyleToRange(paragraphs, curRange.start, curRange.end, patch);
      applyProgrammaticParagraphs(nextParas, curRange);
      return;
    }

    if (e.key === 'Tab') {
      e.preventDefault();
      e.stopPropagation();
      const root = editorRef.current;
      const curRange = (root ? getDomSelectionOffsets(root) : null) ??
        selectionRef.current ?? {start: 0, end: 0};
      const pIndices = getParagraphIndicesForRange(paragraphs, curRange.start, curRange.end);
      const nextParas = changeParagraphIndentLevel(paragraphs, pIndices, e.shiftKey ? -1 : 1);
      applyProgrammaticParagraphs(nextParas, curRange);
    }
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLDivElement>) => {
    e.preventDefault();
    const useFormatted = pasteFormattedNextRef.current;
    pasteFormattedNextRef.current = false;

    const root = editorRef.current;
    const curRange = (root ? getDomSelectionOffsets(root) : null) ??
      selectionRef.current ?? {start: plainText.length, end: plainText.length};

    const html = useFormatted ? e.clipboardData?.getData('text/html') : '';
    if (useFormatted && html && html.trim().length > 0) {
      const pastedParas = sanitizePastedHtmlToParagraphs(html);
      const insertedLen = paragraphsToPlainText(pastedParas).length;
      const nextParas = spliceParagraphsAtRange(
        paragraphs,
        curRange.start,
        curRange.end,
        pastedParas,
      );
      const caret = curRange.start + insertedLen;
      applyProgrammaticParagraphs(nextParas, {start: caret, end: caret});
      return;
    }

    const rawPlain = e.clipboardData?.getData('text/plain') ?? '';
    const clean = sanitizePastedText(rawPlain);
    const nextParas = replaceRangeInParagraphs(paragraphs, curRange.start, curRange.end, clean);
    const caret = curRange.start + clean.length;
    applyProgrammaticParagraphs(nextParas, {start: caret, end: caret});
  };

  const handleBlur = (e: React.FocusEvent<HTMLDivElement>) => {
    const nextTarget = e.relatedTarget as HTMLElement | null;
    if (nextTarget && nextTarget.closest('[data-slides-format-ui="true"]')) {
      return;
    }
    commitFromDom();
    onClose();
  };

  const columns = element.columns === 2 || element.columns === 3 ? element.columns : 1;
  const justifyContent =
    element.verticalAlign === 'middle'
      ? 'center'
      : element.verticalAlign === 'bottom'
        ? 'flex-end'
        : 'flex-start';

  return (
    <div
      ref={editorRef}
      role="textbox"
      aria-multiline="true"
      aria-label="Edit slide rich text"
      data-testid="slides-rich-text-editor"
      contentEditable
      suppressContentEditableWarning
      spellCheck={element.spellCheck !== false}
      dir={element.dir ?? 'ltr'}
      onCompositionStart={() => {
        isComposingRef.current = true;
      }}
      onCompositionEnd={() => {
        isComposingRef.current = false;
        commitFromDom();
      }}
      onInput={commitFromDom}
      onKeyDown={handleKeyDown}
      onPaste={handlePaste}
      onBlur={handleBlur}
      style={{
        position: 'absolute',
        left: element.x * effectiveScale,
        top: element.y * effectiveScale,
        width: Math.max(80, element.width * effectiveScale),
        minHeight: Math.max(36, element.height * effectiveScale),
        display: columns > 1 ? 'block' : 'flex',
        flexDirection: 'column',
        justifyContent,
        columnCount: columns > 1 ? columns : undefined,
        columnGap: columns > 1 ? `${16 * effectiveScale}px` : undefined,
        lineHeight: fit.fittedLineHeight,
        padding: `${(element.padding ?? 4) * effectiveScale}px`,
        transform: element.rotation ? `rotate(${element.rotation}deg)` : undefined,
        transformOrigin: 'top left',
        whiteSpace: 'pre-wrap',
        wordBreak: 'break-word',
        boxSizing: 'border-box',
      }}
      className="z-20 overflow-y-auto rounded border-2 border-orange-500 bg-white/95 outline-none dark:bg-slate-900/95"
    />
  );
};
