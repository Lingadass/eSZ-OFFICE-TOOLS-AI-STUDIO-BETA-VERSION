import React from 'react';
import {Layers, SlidersHorizontal, X} from 'lucide-react';
import {SlidesLayersPanel} from '../SlidesLayersPanel';
import {
  SlidesPropertiesPanel,
  type SlidesPropertiesPanelProps,
} from './SlidesPropertiesPanel';
import type {SlideInspectorTab} from '../slidesTypes';

export interface SlidesInspectorProps extends SlidesPropertiesPanelProps {
  activeTab: SlideInspectorTab;
  selectedIds: string[];
  onChangeTab: (tab: SlideInspectorTab) => void;
  onSelectElements: (ids: string[]) => void;
  onToggleSelectElement: (id: string) => void;
  onReorderElements: (nextBottomToTopIds: string[]) => void;
  onClose: () => void;
}

export const SlidesInspector: React.FC<SlidesInspectorProps> = ({
  activeTab,
  selectedIds,
  onChangeTab,
  onSelectElements,
  onToggleSelectElement,
  onReorderElements,
  onClose,
  ...props
}) => {
  const heading =
    activeTab === 'layers'
      ? `Layers (${props.slide.elements.length})`
      : props.selectedElements.length > 1
        ? `Arrange (${props.selectedElements.length})`
        : props.selectedElements.length === 1
          ? `Format ${props.selectedElements[0].type}`
          : 'Slide Properties';

  return (
    <aside
      aria-label="Slide and element inspector"
      data-testid="slides-inspector"
      data-slides-format-ui="true"
      className="flex h-full w-72 shrink-0 flex-col border-l border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900"
    >
      <div className="flex items-center justify-between border-b border-slate-200 px-3 py-2 dark:border-slate-800">
        <span className="truncate text-xs font-semibold capitalize text-slate-800 dark:text-slate-100">
          {heading}
        </span>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close inspector"
          className="inline-flex h-7 w-7 items-center justify-center rounded-md text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Inspector Tabs: Properties | Layers */}
      <div
        role="tablist"
        aria-label="Inspector tabs"
        className="grid grid-cols-2 border-b border-slate-200 bg-slate-50/70 p-1 dark:border-slate-800 dark:bg-slate-950/60"
      >
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'properties'}
          onClick={() => onChangeTab('properties')}
          className={`inline-flex items-center justify-center gap-1.5 rounded-md py-1.5 text-[11px] font-semibold transition-colors ${
            activeTab === 'properties'
              ? 'bg-white text-orange-700 shadow-xs dark:bg-slate-800 dark:text-orange-300'
              : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
          }`}
        >
          <SlidersHorizontal className="h-3.5 w-3.5" />
          Properties
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'layers'}
          onClick={() => onChangeTab('layers')}
          className={`inline-flex items-center justify-center gap-1.5 rounded-md py-1.5 text-[11px] font-semibold transition-colors ${
            activeTab === 'layers'
              ? 'bg-white text-orange-700 shadow-xs dark:bg-slate-800 dark:text-orange-300'
              : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
          }`}
        >
          <Layers className="h-3.5 w-3.5" />
          Layers ({props.slide.elements.length})
        </button>
      </div>

      <div className="flex-1 overflow-y-auto">
        {activeTab === 'layers' ? (
          <SlidesLayersPanel
            elements={props.slide.elements}
            selectedIds={selectedIds}
            readOnly={props.readOnly}
            onSelectElements={onSelectElements}
            onToggleSelectElement={onToggleSelectElement}
            onUpdateElement={props.onUpdateElement}
            onReorderElements={onReorderElements}
          />
        ) : (
          <SlidesPropertiesPanel {...props} />
        )}
      </div>
    </aside>
  );
};
