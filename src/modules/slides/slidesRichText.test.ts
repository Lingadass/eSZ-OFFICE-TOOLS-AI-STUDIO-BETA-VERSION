import JSZip from 'jszip';
import {describe, expect, it} from 'vitest';
import {migrateDeck} from './slidesMigrate';
import {
  createBlankDeck,
  deckToPdfBytes,
  deckToPptxWithReport,
  pptxBytesToDeck,
} from './slidesPure';
import {
  applyRunStyleToRange,
  changeParagraphIndentLevel,
  clearRunFormatting,
  ensureTextParagraphs,
  extractRunFormatAtOffset,
  findDeckTextMatches,
  formatRichListMarker,
  getParagraphIndicesForRange,
  getTotalTextLength,
  hasMixedRichRuns,
  layoutRichTextElement,
  normalizeParagraphs,
  paragraphsToPlainText,
  replaceAllDeckMatches,
  replaceRangeInParagraphs,
  replaceSingleDeckMatch,
  resolveRunStyle,
  sanitizePastedHtmlToParagraphs,
  textToParagraphs,
  toAlphaMarker,
  toRomanMarker,
  transformRichTextCase,
  updateParagraphProps,
} from './slidesRichText';
import {slideToSvgString} from './slidesSvgExport';
import {
  CURRENT_SLIDES_SCHEMA_VERSION,
  type PresentationDeck,
  type SlideTextParagraph,
  type TextElement,
} from './slidesTypes';

function makeTextEl(overrides: Partial<TextElement> = {}): TextElement {
  return {
    id: 'txt-1',
    type: 'text',
    x: 48,
    y: 48,
    width: 480,
    height: 220,
    rotation: 0,
    text: 'Hello rich world',
    fontFamily: 'Plus Jakarta Sans',
    fontSize: 24,
    color: '#0F172A',
    align: 'left',
    ...overrides,
  };
}

describe('slidesRichText pure engine', () => {
  it('normalizes, coalesces identical adjacent runs, and enforces valid run ranges', () => {
    const raw: SlideTextParagraph[] = [
      {
        runs: [
          {text: 'Hel', bold: true, fontSize: 500},
          {text: 'lo', bold: true, fontSize: 500},
          {text: '', italic: true},
          {text: ' world', italic: true, superscript: true, subscript: true, letterSpacing: 40},
        ],
        level: 9,
        spaceBefore: 200,
        spaceAfter: 180,
        lineHeight: 8,
        indent: 500,
        hangingIndent: 250,
        customBullet: '>>>>>extra',
        dir: 'rtl',
      },
    ];

    const norm = normalizeParagraphs(raw);
    expect(norm).toHaveLength(1);
    expect(norm[0].runs).toHaveLength(2);
    expect(norm[0].runs[0].text).toBe('Hello');
    expect(norm[0].runs[0].fontSize).toBe(240);
    expect(norm[0].runs[1].superscript).toBe(true);
    expect(norm[0].runs[1].subscript).toBeUndefined();
    expect(norm[0].runs[1].letterSpacing).toBe(24);
    expect(norm[0].level).toBe(4);
    expect(norm[0].spaceBefore).toBe(120);
    expect(norm[0].spaceAfter).toBe(120);
    expect(norm[0].lineHeight).toBe(4);
    expect(norm[0].indent).toBe(200);
    expect(norm[0].hangingIndent).toBe(100);
    expect(norm[0].customBullet).toBe('>>>>');
    expect(norm[0].dir).toBe('rtl');
    expect(normalizeParagraphs([])).toEqual([{runs: [{text: ''}]}]);
  });

  it('converts plain text to paragraphs and detects mixed rich runs', () => {
    const paras = textToParagraphs('Line 1\r\nLine 2', {
      align: 'justify',
      listStyle: 'alpha',
      dir: 'ltr',
      spaceBefore: 4,
      spaceAfter: 8,
    });
    expect(paras).toHaveLength(2);
    expect(paragraphsToPlainText(paras)).toBe('Line 1\nLine 2');
    expect(getTotalTextLength(paras)).toBe('Line 1\nLine 2'.length);

    const simple = makeTextEl({text: 'Simple', paragraphs: textToParagraphs('Simple')});
    expect(hasMixedRichRuns(simple)).toBe(false);

    const rich = makeTextEl({
      paragraphs: [
        {
          runs: [
            {text: 'Normal '},
            {text: 'Bold', bold: true, highlight: '#FEF08A'},
          ],
        },
      ],
    });
    expect(hasMixedRichRuns(rich)).toBe(true);
    expect(ensureTextParagraphs(makeTextEl({text: 'Fallback'}))[0].runs[0].text).toBe('Fallback');
  });

  it('splits, formats, coalesces, extracts, and clears run styles across paragraphs', () => {
    const paras = textToParagraphs('Hello world\nSecond line');
    // Style "world\nSec" (offsets 6..15)
    const styled = applyRunStyleToRange(paras, 6, 15, {
      bold: true,
      color: '#DC2626',
      highlight: '#FEF08A',
      superscript: true,
      link: {type: 'url', value: 'https://example.com'},
    });
    expect(styled[0].runs).toEqual([
      {text: 'Hello '},
      {
        text: 'world',
        bold: true,
        color: '#DC2626',
        highlight: '#FEF08A',
        superscript: true,
        link: {type: 'url', value: 'https://example.com'},
      },
    ]);
    expect(styled[1].runs[0].text).toBe('Sec');
    expect(styled[1].runs[0].bold).toBe(true);
    expect(styled[1].runs[1].text).toBe('ond line');

    // Mutually exclusive subscript clears superscript
    const subbed = applyRunStyleToRange(styled, 6, 11, {subscript: true});
    expect(subbed[0].runs[1].subscript).toBe(true);
    expect(subbed[0].runs[1].superscript).toBeUndefined();

    // Collapsed range applies to entire paragraph/box cleanly
    const collapsed = applyRunStyleToRange(textToParagraphs('One'), 1, 1, {italic: true});
    expect(collapsed[0].runs[0].italic).toBe(true);

    // Extract run format at offset
    const el = makeTextEl({paragraphs: styled, text: paragraphsToPlainText(styled)});
    const fmtAt7 = extractRunFormatAtOffset(el, 7);
    expect(fmtAt7.bold).toBe(true);
    expect(fmtAt7.color).toBe('#DC2626');
    expect(fmtAt7.highlight).toBe('#FEF08A');
    expect(resolveRunStyle(styled[0].runs[1], el).superscript).toBe(true);

    // Clear formatting on first paragraph (clears visual overrides while preserving hyperlinks)
    const cleared = clearRunFormatting(styled, 0, 11);
    expect(cleared[0].runs).toEqual([
      {text: 'Hello '},
      {text: 'world', link: {type: 'url', value: 'https://example.com'}},
    ]);
    expect(cleared[1].runs[0].bold).toBe(true);
  });

  it('transforms case while preserving per-run styling and manages paragraph indent/props', () => {
    const paras: SlideTextParagraph[] = [
      {
        runs: [
          {text: 'hello ', bold: true},
          {text: 'world', italic: true, color: '#2563EB'},
        ],
      },
    ];

    const upper = transformRichTextCase(paras, 0, 11, 'upper');
    expect(upper[0].runs[0]).toEqual({text: 'HELLO ', bold: true});
    expect(upper[0].runs[1]).toEqual({text: 'WORLD', italic: true, color: '#2563EB'});

    const lower = transformRichTextCase(upper, 6, 11, 'lower');
    expect(lower[0].runs[1].text).toBe('world');

    const title = transformRichTextCase(lower, 0, 0, 'title');
    expect(paragraphsToPlainText(title)).toBe('Hello World');

    const multi = textToParagraphs('A\nB\nC');
    expect(getParagraphIndicesForRange(multi, 2, 4)).toEqual([1, 2]);
    const indented = changeParagraphIndentLevel(multi, [1], 2);
    expect(indented[1].level).toBe(2);
    const clamped = changeParagraphIndentLevel(indented, [1], 10);
    expect(clamped[1].level).toBe(4);
    const outdented = changeParagraphIndentLevel(clamped, [1], -9);
    expect(outdented[1].level).toBeUndefined();

    const updated = updateParagraphProps(multi, [0, 2], {align: 'right', listStyle: 'roman'});
    expect(updated[0].align).toBe('right');
    expect(updated[1].align).toBeUndefined();
    expect(updated[2].listStyle).toBe('roman');
  });

  it('formats alpha, roman, bullet, dash, numbered, and custom list markers accurately', () => {
    expect(toAlphaMarker(1)).toBe('a.');
    expect(toAlphaMarker(26)).toBe('z.');
    expect(toAlphaMarker(27)).toBe('aa.');
    expect(toRomanMarker(1)).toBe('i.');
    expect(toRomanMarker(4)).toBe('iv.');
    expect(toRomanMarker(9)).toBe('ix.');
    expect(toRomanMarker(14)).toBe('xiv.');
    expect(toRomanMarker(2024)).toBe('mmxxiv.');

    expect(formatRichListMarker('none', 1, 0)).toBe('');
    expect(formatRichListMarker('bullet', 1, 0)).toBe('•');
    expect(formatRichListMarker('bullet', 1, 1)).toBe('◦');
    expect(formatRichListMarker('bullet', 1, 2)).toBe('▪');
    expect(formatRichListMarker('dash', 1, 0)).toBe('–');
    expect(formatRichListMarker('numbered', 3, 0)).toBe('3.');
    expect(formatRichListMarker('alpha', 2, 0)).toBe('b.');
    expect(formatRichListMarker('roman', 4, 0)).toBe('iv.');
    expect(formatRichListMarker('custom', 1, 0, '★')).toBe('★');
    expect(formatRichListMarker('custom', 1, 0)).toBe('▸');
  });

  it('sanitizes pasted HTML into safe rich runs and strips XSS vectors', () => {
    const html = `
      <div>
        <script>alert('xss')</script>
        <style>body { color: red; }</style>
        <iframe src="https://evil.example"></iframe>
        <p style="text-align: center">
          <strong style="color: #dc2626">Bold</strong>
          <em>Italic</em>
          <u>Under</u>
          <s>Strike</s>
          <mark style="background-color: #fef08a">Hi</mark>
          <sup>2</sup><sub>0</sub>
          <a href="https://example.com/docs" onclick="evil()">SafeLink</a>
          <a href="javascript:alert(1)">BadLink</a>
        </p>
        <ul>
          <li>First bullet
            <ul><li>Nested bullet</li></ul>
          </li>
        </ul>
        <ol><li>Numbered item</li></ol>
      </div>
    `;

    const paras = sanitizePastedHtmlToParagraphs(html);
    const plain = paragraphsToPlainText(paras);
    expect(plain).not.toContain('alert');
    expect(plain).not.toContain('color: red');
    expect(plain).toContain('Bold');
    expect(plain).toContain('SafeLink');
    expect(plain).toContain('BadLink');

    const firstPara = paras.find((p) => p.runs.some((r) => r.text.includes('Bold')));
    expect(firstPara).toBeDefined();
    const boldRun = firstPara?.runs.find((r) => r.text.includes('Bold'));
    expect(boldRun?.bold).toBe(true);
    expect(boldRun?.color?.toLowerCase()).toBe('#dc2626');
    expect(firstPara?.runs.some((r) => r.italic && r.text.includes('Italic'))).toBe(true);
    expect(firstPara?.runs.some((r) => r.underline && r.text.includes('Under'))).toBe(true);
    expect(firstPara?.runs.some((r) => r.strike && r.text.includes('Strike'))).toBe(true);
    expect(firstPara?.runs.some((r) => r.superscript && r.text === '2')).toBe(true);
    expect(firstPara?.runs.some((r) => r.subscript && r.text === '0')).toBe(true);
    const safeLinkRun = firstPara?.runs.find((r) => r.text.includes('SafeLink'));
    expect(safeLinkRun?.link).toEqual({type: 'url', value: 'https://example.com/docs'});
    const badLinkRun = firstPara?.runs.find((r) => r.text.includes('BadLink'));
    expect(badLinkRun?.link).toBeUndefined();

    const nestedPara = paras.find((p) => p.runs.some((r) => r.text.includes('Nested bullet')));
    expect(nestedPara?.listStyle).toBe('bullet');
    expect(nestedPara?.level).toBe(1);

    const numPara = paras.find((p) => p.runs.some((r) => r.text.includes('Numbered item')));
    expect(numPara?.listStyle).toBe('numbered');
  });

  it('finds and replaces text across slides with matchCase, wholeWord, scope, and run style preservation', () => {
    const deck = createBlankDeck('SearchTest.pptx');
    const slide1 = deck.slides[0];
    const richEl = makeTextEl({
      id: 'rich-search',
      text: 'Alpha alpha Alphabet',
      paragraphs: [
        {
          runs: [
            {text: 'Alpha', bold: true, color: '#EA580C'},
            {text: ' alpha Alphabet'},
          ],
        },
      ],
    });
    slide1.elements = [richEl];

    const allMatches = findDeckTextMatches(deck, 'alpha');
    expect(allMatches).toHaveLength(3);

    const caseMatches = findDeckTextMatches(deck, 'Alpha', {matchCase: true});
    expect(caseMatches).toHaveLength(2);

    const wholeMatches = findDeckTextMatches(deck, 'alpha', {wholeWord: true});
    expect(wholeMatches).toHaveLength(2);

    const scopedMatches = findDeckTextMatches(deck, 'alpha', {
      scope: 'current',
      activeSlideId: 'nonexistent',
    });
    expect(scopedMatches).toHaveLength(0);

    // Single replace preserves bold + orange color on first run
    const afterSingle = replaceSingleDeckMatch(deck.slides, caseMatches[0], 'Omega');
    const updatedSingleEl = afterSingle[0].elements[0] as TextElement;
    expect(updatedSingleEl.text).toBe('Omega alpha Alphabet');
    expect(updatedSingleEl.paragraphs?.[0].runs[0]).toEqual({
      text: 'Omega',
      bold: true,
      color: '#EA580C',
    });

    // Replace all whole words
    const {slides: replacedAll, replacedCount} = replaceAllDeckMatches(deck, 'alpha', 'Beta', {
      wholeWord: true,
    });
    expect(replacedCount).toBe(2);
    expect((replacedAll[0].elements[0] as TextElement).text).toBe('Beta Beta Alphabet');

    // Multi-paragraph range replace
    const mergedParas = replaceRangeInParagraphs(textToParagraphs('Foo\nBar'), 2, 5, 'X');
    expect(paragraphsToPlainText(mergedParas)).toBe('FoXar');
  });

  it('lays out multi-run rich text with columns, justify, RTL, list markers, vertical align, and scripts', () => {
    const el = makeTextEl({
      width: 520,
      height: 240,
      columns: 2,
      verticalAlign: 'middle',
      dir: 'rtl',
      listStyle: 'numbered',
      align: 'justify',
      paragraphs: [
        {
          align: 'justify',
          listStyle: 'numbered',
          level: 1,
          spaceBefore: 4,
          spaceAfter: 6,
          runs: [
            {text: 'First word ', bold: true, highlight: '#FEF08A'},
            {text: 'second word ', italic: true, underline: true},
            {text: 'third word fourth word fifth word ', strike: true},
            {text: '2', superscript: true},
            {text: '0', subscript: true},
          ],
        },
        {
          listStyle: 'numbered',
          runs: [{text: 'Another paragraph flowing into columns cleanly.'}],
        },
      ],
      text: 'First word second word third word fourth word fifth word 20\nAnother paragraph flowing into columns cleanly.',
    });

    const layout = layoutRichTextElement(el);
    expect(layout.columnCount).toBe(2);
    expect(layout.segments.length).toBeGreaterThan(3);
    expect(layout.segments.some((s) => s.isMarker && s.text.includes('1.'))).toBe(true);
    expect(layout.segments.some((s) => s.highlight === '#FEF08A')).toBe(true);
    expect(layout.segments.some((s) => s.superscript)).toBe(true);
    expect(layout.segments.some((s) => s.subscript)).toBe(true);

    // Bottom vertical align test
    const bottomEl = makeTextEl({height: 300, verticalAlign: 'bottom', text: 'Bottom'});
    const bottomLayout = layoutRichTextElement(bottomEl);
    expect(bottomLayout.segments[0].y).toBeGreaterThan(200);
  });
});

describe('Stage 2 schema v3 migration & PPTX/PDF/SVG rich text round-trip', () => {
  it('migrates v1/v2 decks to v3 paragraphs idempotently and strips unsafe run links', () => {
    const legacyDeck: PresentationDeck = {
      ...createBlankDeck('Legacy.pptx'),
      schemaVersion: 2,
    };
    const txt = legacyDeck.slides[0].elements.find((e) => e.type === 'text') as TextElement;
    delete txt.paragraphs;
    txt.text = 'Legacy Line 1\nLegacy Line 2';

    const {deck: migrated} = migrateDeck(legacyDeck);
    expect(migrated.schemaVersion).toBe(CURRENT_SLIDES_SCHEMA_VERSION);
    const mTxt = migrated.slides[0].elements.find((e) => e.id === txt.id) as TextElement;
    expect(mTxt.paragraphs).toHaveLength(2);
    expect(mTxt.paragraphs?.[0].runs[0].text).toBe('Legacy Line 1');

    // Inject unsafe run link and re-run migration -> idempotent + strips javascript:
    mTxt.paragraphs![0].runs[0].link = {type: 'url', value: 'javascript:alert(1)'};
    const {deck: reMigrated} = migrateDeck(migrated);
    const rmTxt = reMigrated.slides[0].elements.find((e) => e.id === txt.id) as TextElement;
    expect(rmTxt.paragraphs?.[0].runs[0].link).toBeUndefined();
    expect(rmTxt.text).toBe('Legacy Line 1\nLegacy Line 2');
  });

  it('round-trips rich text runs, highlight, super/sub, justify, columns, and RTL through PPTX, SVG, and PDF', async () => {
    const deck = createBlankDeck('RichRoundTrip.pptx');
    const richText: TextElement = {
      id: 'rt-1',
      type: 'text',
      x: 60,
      y: 60,
      width: 640,
      height: 260,
      rotation: 0,
      text: 'BoldRed Highlight Super2\nJustified RTL',
      fontFamily: 'Plus Jakarta Sans',
      fontSize: 24,
      color: '#0F172A',
      align: 'justify',
      columns: 2,
      dir: 'rtl',
      paragraphs: [
        {
          align: 'justify',
          dir: 'rtl',
          runs: [
            {text: 'BoldRed ', bold: true, color: '#DC2626'},
            {text: 'Highlight ', highlight: '#FEF08A', underline: true},
            {text: 'Super', italic: true, strike: true},
            {text: '2', superscript: true},
          ],
        },
        {
          align: 'justify',
          dir: 'rtl',
          listStyle: 'alpha',
          level: 1,
          runs: [{text: 'Justified RTL', link: {type: 'url', value: 'https://example.com'}}],
        },
      ],
    };
    deck.slides[0].elements = [richText];

    // 1. Export PPTX with fidelity report & verify OOXML tags
    const {bytes: pptxBytes, report} = await deckToPptxWithReport(deck);
    expect(pptxBytes.length).toBeGreaterThan(2000);
    expect(report.nativeFeaturesApplied).toContain('text columns (numCol)');
    expect(report.nativeFeaturesApplied).toContain('RTL text direction (rtl="1")');

    const zip = await JSZip.loadAsync(pptxBytes);
    const slide1Xml = await zip.file('ppt/slides/slide1.xml')?.async('string');
    expect(slide1Xml).toBeTruthy();
    expect(slide1Xml).toContain('numCol="2"');
    expect(slide1Xml).toContain('rtl="1"');
    expect(slide1Xml).toContain('algn="just"');
    expect(slide1Xml).toContain('baseline="30000"');
    expect(slide1Xml).toContain('<a:highlight>');

    // 2. Import PPTX back and confirm rich runs + layout metadata survived
    const imported = await pptxBytesToDeck(pptxBytes, 'RichRoundTrip.pptx');
    const importedText = imported.slides[0].elements.find(
      (e): e is TextElement => e.type === 'text',
    );
    expect(importedText).toBeDefined();
    expect(importedText?.columns).toBe(2);
    expect(importedText?.dir).toBe('rtl');
    expect(importedText?.paragraphs && importedText.paragraphs.length).toBeGreaterThanOrEqual(2);
    const allImportedRuns = importedText?.paragraphs?.flatMap((p) => p.runs) ?? [];
    expect(allImportedRuns.some((r) => r.text.includes('BoldRed') && r.bold)).toBe(true);
    expect(allImportedRuns.some((r) => r.highlight?.toUpperCase() === '#FEF08A')).toBe(true);
    expect(allImportedRuns.some((r) => r.superscript)).toBe(true);

    // 3. Export SVG and verify rich text highlight, underline/strike lines, and text
    const svg = slideToSvgString(deck.slides[0], 0, 1, deck);
    expect(svg).toContain('#FEF08A');
    expect(svg).toContain('BoldRed');
    expect(svg).toContain('<line ');

    // 4. Export PDF and verify valid PDF header & non-empty output
    const pdfBytes = await deckToPdfBytes(deck);
    expect(pdfBytes.length).toBeGreaterThan(1000);
    expect(new TextDecoder().decode(pdfBytes.slice(0, 5))).toBe('%PDF-');
  });
});
