import React, {useState} from 'react';
import {SlideFilmstrip} from './SlidesFilmstrip';
import {SlidesInspector} from './SlidesInspector/SlidesInspector';
import type {
  SlideAspectRatio,
  SlideElement,
  SlideInspectorTab,
  SlideItem,
  SlideMasterSettings,
  SlideTransitionKind,
} from './slidesTypes';

export {SlideFilmstrip};

/**
 * Legacy compatibility wrapper kept until SlidesModule.tsx switches to SlidesInspector directly in S0.6.
 */
interface LegacySlideInspectorProps {
  slide: SlideItem;
  selectedElement: SlideElement | null;
  aspectRatio?: SlideAspectRatio;
  master: SlideMasterSettings;
  onSelectElement: (id: string | null) => void;
  onUpdateElement: (id: string, patch: Partial<SlideElement>) => void;
  onDeleteElement: (id: string) => void;
  onLayerAction: (dir: 'front' | 'back') => void;
  onAlignElement: (align: 'left' | 'center' | 'right' | 'top' | 'middle' | 'bottom') => void;
  onChangeBackground: (hex: string) => void;
  onChangeTransition: (tr: SlideTransitionKind) => void;
  onUpdateMaster: (patch: Partial<SlideMasterSettings>) => void;
  onClose: () => void;
}

export const SlideInspector: React.FC<LegacySlideInspectorProps> = ({
  slide,
  selectedElement,
  aspectRatio = '16:9',
  master,
  onSelectElement,
  onUpdateElement,
  onDeleteElement,
  onLayerAction,
  onAlignElement,
  onChangeBackground,
  onChangeTransition,
  onUpdateMaster,
  onClose,
}) => {
  const [tab, setTab] = useState<SlideInspectorTab>('properties');
  const selectedElements = selectedElement ? [selectedElement] : [];
  const selectedIds = selectedElement ? [selectedElement.id] : [];

  return (
    <SlidesInspector
      activeTab={tab}
      onChangeTab={setTab}
      slide={slide}
      slides={[slide]}
      selectedElements={selectedElements}
      selectedIds={selectedIds}
      aspectRatio={aspectRatio}
      master={master}
      onSelectElements={(ids) => onSelectElement(ids[0] ?? null)}
      onToggleSelectElement={(id) => onSelectElement(id)}
      onUpdateElement={onUpdateElement}
      onDeleteElements={(ids) => {
        if (ids[0]) onDeleteElement(ids[0]);
      }}
      onLayerAction={(dir) => onLayerAction(dir === 'front' || dir === 'forward' ? 'front' : 'back')}
      onAlignElements={(align) => onAlignElement(align)}
      onReorderElements={() => {}}
      onUpdateSlide={(patch) => {
        if (patch.background !== undefined) onChangeBackground(patch.background);
        if (patch.transition !== undefined) onChangeTransition(patch.transition);
      }}
      onUpdateMaster={onUpdateMaster}
      onClose={onClose}
    />
  );
};
