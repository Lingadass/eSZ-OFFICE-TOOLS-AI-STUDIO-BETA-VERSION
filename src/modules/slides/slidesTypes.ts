export const SLIDE_WIDTH = 960;
export const SLIDE_HEIGHT = 540;
export const SLIDE_INCH_W = 10;
export const SLIDE_INCH_H = 5.625;
export const CURRENT_SLIDES_SCHEMA_VERSION = 3;

export type SlideAspectRatio = '16:9' | '4:3';

export type SlideLayoutKind =
  | 'title'
  | 'title-content'
  | 'two-column'
  | 'section'
  | 'comparison'
  | 'image-caption'
  | 'blank';

export type SlideTransitionKind = 'none' | 'fade' | 'slide' | 'zoom';

export type ShapeKind =
  | 'rect'
  | 'rounded-rect'
  | 'ellipse'
  | 'triangle'
  | 'diamond'
  | 'pentagon'
  | 'hexagon'
  | 'star'
  | 'plus'
  | 'callout'
  | 'arrow-right'
  | 'arrow-left'
  | 'arrow-up'
  | 'arrow-down'
  | 'double-arrow'
  | 'line'
  | 'curved-line';

export type StrokeDashStyle = 'solid' | 'dashed' | 'dotted';

export type TextTransformKind = 'none' | 'uppercase' | 'lowercase' | 'capitalize';

export type TextVerticalAlign = 'top' | 'middle' | 'bottom';

export type TextAlignKind = 'left' | 'center' | 'right' | 'justify';

export type SlideListStyle =
  | 'none'
  | 'bullet'
  | 'numbered'
  | 'alpha'
  | 'roman'
  | 'dash'
  | 'custom';

export type TextAutoFitMode = 'none' | 'shrink' | 'resize-shape';

export type TextDirection = 'ltr' | 'rtl';

export type ImageMaskShape = 'rect' | 'rounded' | 'circle' | 'pill';

export type ImageObjectFit = 'fill' | 'cover' | 'contain';

export interface LinearGradientSpec {
  type: 'linear';
  from: string;
  to: string;
  angle: number; // degrees, 0 = left-to-right, 90 = top-to-bottom, 135 = diagonal
}

export interface ElementShadow {
  enabled: boolean;
  color: string;
  blur: number;
  offsetX: number;
  offsetY: number;
  opacity?: number;
}

export interface ImageCropRect {
  x: number; // normalized 0..1
  y: number; // normalized 0..1
  width: number; // normalized 0.1..1
  height: number; // normalized 0.1..1
}

export interface ImageFilters {
  brightness?: number; // -0.6..0.6 (0 = normal)
  contrast?: number; // -60..60 (0 = normal)
  grayscale?: number; // 0..1 (0 = off, 1 = full grayscale)
  blur?: number; // 0..16 px
}

export interface SlideBackgroundImage {
  assetId?: string;
  src?: string;
  fit?: 'cover' | 'contain';
  opacity?: number; // 0.05..1
}

export type SlideChartKind = 'bar' | 'line' | 'pie';

export type SlideViewMode = 'normal' | 'sorter' | 'outline';

export type SlideInspectorTab = 'properties' | 'layers';

export interface SlideElementLink {
  type: 'url' | 'slide';
  value: string;
}

export interface SlideTextRun {
  text: string;
  fontFamily?: string;
  fontSize?: number;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
  color?: string;
  highlight?: string;
  superscript?: boolean;
  subscript?: boolean;
  letterSpacing?: number;
  link?: SlideElementLink;
}

export interface SlideTextParagraph {
  runs: SlideTextRun[];
  align?: TextAlignKind;
  level?: number; // 0..4
  listStyle?: SlideListStyle;
  customBullet?: string;
  spaceBefore?: number; // px
  spaceAfter?: number; // px
  lineHeight?: number;
  indent?: number; // px
  hangingIndent?: number; // px
  dir?: TextDirection;
}

export interface RichTextSelectionRange {
  start: number;
  end: number;
}

export interface SlideElementBase {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
  opacity?: number;
  name?: string;
  locked?: boolean;
  hidden?: boolean;
  groupId?: string;
  zIndex?: number;
  flipX?: boolean;
  flipY?: boolean;
  altText?: string;
  link?: SlideElementLink;
  lockAspectRatio?: boolean;
  shadow?: ElementShadow;
}

export interface TextElement extends SlideElementBase {
  type: 'text';
  text: string;
  paragraphs?: SlideTextParagraph[];
  fontFamily: string;
  fontSize: number;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strikethrough?: boolean;
  highlight?: string;
  superscript?: boolean;
  subscript?: boolean;
  align?: TextAlignKind;
  verticalAlign?: TextVerticalAlign;
  letterSpacing?: number;
  textTransform?: TextTransformKind;
  color: string;
  fill?: string;
  borderColor?: string;
  borderWidth?: number;
  cornerRadius?: number;
  padding?: number;
  lineHeight?: number;
  spaceBefore?: number;
  spaceAfter?: number;
  listStyle?: SlideListStyle;
  customBullet?: string;
  columns?: 1 | 2 | 3;
  autoFitMode?: TextAutoFitMode;
  dir?: TextDirection;
  spellCheck?: boolean;
  role?: 'title' | 'subtitle' | 'body' | 'caption';
  autoShrink?: boolean;
  originalFontSize?: number;
  hasOverflow?: boolean;
}

export interface ShapeElement extends SlideElementBase {
  type: 'shape';
  shapeKind: ShapeKind;
  fill: string;
  gradientFill?: LinearGradientSpec;
  stroke: string;
  strokeWidth: number;
  dashStyle?: StrokeDashStyle;
  cornerRadius?: number;
  label?: string;
  labelColor?: string;
  labelFontSize?: number;
  labelBold?: boolean;
}

export interface ImageElement extends SlideElementBase {
  type: 'image';
  src: string;
  assetId?: string;
  alt: string;
  cornerRadius?: number;
  objectFit?: ImageObjectFit;
  crop?: ImageCropRect;
  maskShape?: ImageMaskShape;
  filters?: ImageFilters;
  borderColor?: string;
  borderWidth?: number;
}

export interface TableElement extends SlideElementBase {
  type: 'table';
  rows: string[][];
  headerBg: string;
  headerColor: string;
  cellBg: string;
  cellColor: string;
  borderColor: string;
  fontSize: number;
}

export interface ChartElement extends SlideElementBase {
  type: 'chart';
  chartKind: SlideChartKind;
  title: string;
  labels: string[];
  values: number[];
  colors: string[];
}

export interface GroupElement extends SlideElementBase {
  type: 'group';
  children: SlideElement[];
}

export type SlideElement =
  | TextElement
  | ShapeElement
  | ImageElement
  | TableElement
  | ChartElement
  | GroupElement;

export interface SlideGuide {
  id: string;
  orientation: 'horizontal' | 'vertical';
  position: number;
}

export interface SlideSection {
  id: string;
  name: string;
  collapsed?: boolean;
}

export interface SlideItem {
  id: string;
  layout: SlideLayoutKind;
  background: string;
  backgroundGradient?: LinearGradientSpec;
  backgroundImage?: SlideBackgroundImage;
  transition: SlideTransitionKind;
  notes: string;
  elements: SlideElement[];
  hidden?: boolean;
  sectionId?: string;
  name?: string;
  guides?: SlideGuide[];
}

export interface SlideMasterSettings {
  footerText: string;
  showSlideNumbers: boolean;
  showAccentBar: boolean;
}

export interface PresentationDeck {
  title: string;
  themeId: string;
  aspectRatio: SlideAspectRatio;
  master: SlideMasterSettings;
  slides: SlideItem[];
  activeSlideId: string;
  sections?: SlideSection[];
  schemaVersion?: number;
  assets?: Record<string, string>;
}

export interface SlideTheme {
  id: string;
  name: string;
  description: string;
  background: string;
  surface: string;
  primary: string;
  accent: string;
  headingColor: string;
  bodyColor: string;
  mutedColor: string;
  headingFont: string;
  bodyFont: string;
  chartPalette: string[];
}

export interface DeckTemplate {
  id: string;
  name: string;
  category: string;
  description: string;
  themeId: string;
  buildSlides: (theme: SlideTheme) => SlideItem[];
}

export interface PersistedSlidesMeta {
  version: 1 | 2 | 3;
  deck: PresentationDeck;
}

export interface SlidesFormatStyle {
  sourceType: SlideElement['type'];
  opacity?: number;
  shadow?: ElementShadow;
  // Text style properties
  fontFamily?: string;
  fontSize?: number;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strikethrough?: boolean;
  highlight?: string;
  superscript?: boolean;
  subscript?: boolean;
  align?: TextAlignKind;
  verticalAlign?: TextVerticalAlign;
  letterSpacing?: number;
  textTransform?: TextTransformKind;
  color?: string;
  fill?: string;
  borderColor?: string;
  borderWidth?: number;
  lineHeight?: number;
  spaceBefore?: number;
  spaceAfter?: number;
  dir?: TextDirection;
  columns?: 1 | 2 | 3;
  autoFitMode?: TextAutoFitMode;
  // Shape style properties
  gradientFill?: LinearGradientSpec;
  stroke?: string;
  strokeWidth?: number;
  dashStyle?: StrokeDashStyle;
  cornerRadius?: number;
  labelColor?: string;
  labelFontSize?: number;
  labelBold?: boolean;
  // Image style properties
  maskShape?: ImageMaskShape;
  objectFit?: ImageObjectFit;
  filters?: ImageFilters;
}

export type SlideRibbonTab = 'home' | 'insert' | 'design' | 'transitions' | 'slideshow';

export type SlideDialogKind =
  | null
  | 'templates'
  | 'outline'
  | 'chart'
  | 'table'
  | 'export'
  | 'master'
  | 'fidelity-report'
  | 'find-replace'
  | 'fonts';

export interface SlidesExportFidelityIssue {
  slideIndex: number;
  elementId?: string;
  elementLabel: string;
  feature: string;
  reason: string;
  fallback: string;
}

export interface SlidesExportFidelityReport {
  format: 'pptx' | 'pdf' | 'svg';
  exportedSlides: number;
  exportedElements: number;
  nativeFeaturesApplied: string[];
  approximations: SlidesExportFidelityIssue[];
}

export const SLIDE_FONT_FAMILIES = [
  'Calibri',
  'Arial',
  'Cambria',
  'Times New Roman',
  'Courier New',
  'Carlito',
  'Caladea',
  'Liberation Sans',
  'Liberation Serif',
  'Liberation Mono',
  'Plus Jakarta Sans',
  'DM Sans',
  'Georgia',
  'Trebuchet MS',
  'Verdana',
  'Tahoma',
  'Segoe UI',
];

export const SLIDE_FONT_SIZES = [12, 14, 16, 18, 20, 24, 28, 32, 36, 42, 48, 56, 64];
