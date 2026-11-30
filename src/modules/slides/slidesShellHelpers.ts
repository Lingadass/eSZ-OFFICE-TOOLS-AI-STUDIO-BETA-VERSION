import type {SlidesContextMenuItem, SlidesContextMenuState} from './SlidesContextMenu';
import type {LayerDirection} from './slidesGeometry';
import type {SlideElement, SlideItem} from './slidesTypes';

export interface BuildSlidesContextMenuArgs {
  menu: SlidesContextMenuState | null;
  readOnly: boolean;
  activeSlide: SlideItem;
  slides: SlideItem[];
  selectedElements: SlideElement[];
  hasClipboard: boolean;
  onCut: () => void;
  onCopy: () => void;
  onPaste: () => void;
  onDuplicateElements: () => void;
  onDeleteElements: () => void;
  onLayerAction: (dir: LayerDirection) => void;
  onGroup: () => void;
  onUngroup: () => void;
  onToggleLock: (id: string) => void;
  onToggleHideElement: (id: string) => void;
  onToggleFormatPainter: () => void;
  onSelectAll: () => void;
  onAddText: () => void;
  onAddRect: () => void;
  onAddCenterGuides: () => void;
  onAddSlideAfter: (slideId: string) => void;
  onDuplicateSlide: (slideId: string) => void;
  onToggleHideSlide: (slideId: string) => void;
  onAddSectionAt: (slideId: string) => void;
  onDeleteSlide: (slideId: string) => void;
}

export function buildSlidesContextMenuItems(
  args: BuildSlidesContextMenuArgs,
): SlidesContextMenuItem[] {
  const {menu, readOnly, slides, selectedElements, hasClipboard} = args;
  if (!menu) return [];

  if (menu.target === 'slide' && menu.slideId) {
    const targetSlide = slides.find((s) => s.id === menu.slideId);
    if (!targetSlide) return [];
    const slideId = targetSlide.id;
    return [
      {
        id: 'slide-new',
        label: 'New Slide After',
        disabled: readOnly,
        onSelect: () => args.onAddSlideAfter(slideId),
      },
      {
        id: 'slide-dup',
        label: 'Duplicate Slide',
        disabled: readOnly,
        onSelect: () => args.onDuplicateSlide(slideId),
      },
      {
        id: 'slide-hide',
        label: targetSlide.hidden ? 'Unhide Slide' : 'Hide / Skip Slide',
        disabled: readOnly,
        onSelect: () => args.onToggleHideSlide(slideId),
      },
      {
        id: 'slide-section',
        label: 'Add Section Here',
        disabled: readOnly,
        dividerBefore: true,
        onSelect: () => args.onAddSectionAt(slideId),
      },
      {
        id: 'slide-del',
        label: 'Delete Slide',
        danger: true,
        disabled: readOnly || slides.length <= 1,
        dividerBefore: true,
        onSelect: () => args.onDeleteSlide(slideId),
      },
    ];
  }

  if (menu.target === 'element' && selectedElements.length > 0) {
    const single = selectedElements.length === 1 ? selectedElements[0] : null;
    const allLocked = selectedElements.every((e) => e.locked);
    const items: SlidesContextMenuItem[] = [
      {
        id: 'el-cut',
        label: 'Cut',
        shortcut: 'Ctrl+X',
        disabled: readOnly || allLocked,
        onSelect: args.onCut,
      },
      {
        id: 'el-copy',
        label: 'Copy',
        shortcut: 'Ctrl+C',
        onSelect: args.onCopy,
      },
      {
        id: 'el-paste',
        label: 'Paste',
        shortcut: 'Ctrl+V',
        disabled: readOnly || !hasClipboard,
        onSelect: args.onPaste,
      },
      {
        id: 'el-dup',
        label: 'Duplicate',
        shortcut: 'Ctrl+D',
        disabled: readOnly,
        onSelect: args.onDuplicateElements,
      },
      {
        id: 'el-front',
        label: 'Bring to Front',
        shortcut: 'Ctrl+Shift+]',
        disabled: readOnly,
        dividerBefore: true,
        onSelect: () => args.onLayerAction('front'),
      },
      {
        id: 'el-forward',
        label: 'Bring Forward',
        shortcut: 'Ctrl+]',
        disabled: readOnly,
        onSelect: () => args.onLayerAction('forward'),
      },
      {
        id: 'el-backward',
        label: 'Send Backward',
        shortcut: 'Ctrl+[',
        disabled: readOnly,
        onSelect: () => args.onLayerAction('backward'),
      },
      {
        id: 'el-back',
        label: 'Send to Back',
        shortcut: 'Ctrl+Shift+[',
        disabled: readOnly,
        onSelect: () => args.onLayerAction('back'),
      },
    ];

    if (selectedElements.length >= 2) {
      items.push({
        id: 'el-group',
        label: 'Group Selected',
        shortcut: 'Ctrl+G',
        disabled: readOnly || allLocked,
        dividerBefore: true,
        onSelect: args.onGroup,
      });
    }
    if (single?.type === 'group') {
      items.push({
        id: 'el-ungroup',
        label: 'Ungroup',
        shortcut: 'Ctrl+Shift+G',
        disabled: readOnly || Boolean(single.locked),
        dividerBefore: true,
        onSelect: args.onUngroup,
      });
    }
    if (single) {
      if (single.type === 'text' || single.type === 'shape') {
        items.push({
          id: 'el-painter',
          label: 'Copy Style (Format Painter)',
          disabled: readOnly,
          dividerBefore: true,
          onSelect: args.onToggleFormatPainter,
        });
      }
      items.push(
        {
          id: 'el-lock',
          label: single.locked ? 'Unlock Object' : 'Lock Object',
          disabled: readOnly,
          onSelect: () => args.onToggleLock(single.id),
        },
        {
          id: 'el-hide',
          label: single.hidden ? 'Show Object' : 'Hide Object',
          disabled: readOnly,
          onSelect: () => args.onToggleHideElement(single.id),
        },
      );
    }

    items.push({
      id: 'el-delete',
      label: selectedElements.length > 1 ? `Delete (${selectedElements.length})` : 'Delete',
      shortcut: 'Del',
      danger: true,
      disabled: readOnly || allLocked,
      dividerBefore: true,
      onSelect: args.onDeleteElements,
    });
    return items;
  }

  // Canvas context menu
  return [
    {
      id: 'canvas-paste',
      label: 'Paste',
      shortcut: 'Ctrl+V',
      disabled: readOnly || !hasClipboard,
      onSelect: args.onPaste,
    },
    {
      id: 'canvas-select-all',
      label: 'Select All Objects',
      shortcut: 'Ctrl+A',
      disabled: readOnly || args.activeSlide.elements.length === 0,
      onSelect: args.onSelectAll,
    },
    {
      id: 'canvas-add-text',
      label: 'Insert Text Box',
      disabled: readOnly,
      dividerBefore: true,
      onSelect: args.onAddText,
    },
    {
      id: 'canvas-add-rect',
      label: 'Insert Rounded Rectangle',
      disabled: readOnly,
      onSelect: args.onAddRect,
    },
    {
      id: 'canvas-center-guides',
      label: 'Add Center Guides (H + V)',
      disabled: readOnly,
      dividerBefore: true,
      onSelect: args.onAddCenterGuides,
    },
  ];
}
