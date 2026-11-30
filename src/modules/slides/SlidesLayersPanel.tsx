import React, {useState} from 'react';
import {
  BarChart3,
  ChevronDown,
  ChevronRight,
  Eye,
  EyeOff,
  Folder,
  GripVertical,
  Image as ImageIcon,
  Lock,
  Pencil,
  Shapes,
  Table2,
  Type,
  Unlock,
} from 'lucide-react';
import type {SlideElement} from './slidesTypes';

interface SlidesLayersPanelProps {
  elements: SlideElement[];
  selectedIds: string[];
  readOnly?: boolean;
  onSelectElements: (ids: string[]) => void;
  onToggleSelectElement: (id: string) => void;
  onUpdateElement: (id: string, patch: Partial<SlideElement>) => void;
  onReorderElements: (nextBottomToTopIds: string[]) => void;
}

export function getElementDefaultLabel(el: SlideElement): string {
  if (el.name && el.name.trim()) return el.name.trim();
  if (el.type === 'text') {
    const first = el.text.split('\n')[0].trim();
    return first ? first.slice(0, 26) : 'Text Box';
  }
  if (el.type === 'shape') return `Shape (${el.shapeKind})`;
  if (el.type === 'image') return el.alt || 'Image';
  if (el.type === 'table') return `Table (${el.rows.length}×${el.rows[0]?.length ?? 0})`;
  if (el.type === 'chart') return `Chart: ${el.title || el.chartKind}`;
  return `Group (${el.children.length})`;
}

function ElementIcon({type}: {type: SlideElement['type']}) {
  switch (type) {
    case 'text':
      return <Type className="h-3.5 w-3.5 shrink-0 text-sky-600 dark:text-sky-400" />;
    case 'shape':
      return <Shapes className="h-3.5 w-3.5 shrink-0 text-orange-600 dark:text-orange-400" />;
    case 'image':
      return <ImageIcon className="h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />;
    case 'table':
      return <Table2 className="h-3.5 w-3.5 shrink-0 text-indigo-600 dark:text-indigo-400" />;
    case 'chart':
      return <BarChart3 className="h-3.5 w-3.5 shrink-0 text-violet-600 dark:text-violet-400" />;
    case 'group':
      return <Folder className="h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400" />;
  }
}

export const SlidesLayersPanel: React.FC<SlidesLayersPanelProps> = ({
  elements,
  selectedIds,
  readOnly = false,
  onSelectElements,
  onToggleSelectElement,
  onUpdateElement,
  onReorderElements,
}) => {
  // Visual stacking order: front-most element at the top of the list
  const orderedTopToBottom = [...elements].reverse();
  const selectedSet = new Set(selectedIds);

  const [dragId, setDragId] = useState<string | null>(null);
  const [dropId, setDropId] = useState<string | null>(null);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>({});

  const commitRename = (id: string) => {
    const trimmed = renameDraft.trim();
    onUpdateElement(id, {name: trimmed || undefined});
    setRenamingId(null);
  };

  const handleDropOn = (targetId: string) => {
    if (!dragId || dragId === targetId) return;
    const topIds = orderedTopToBottom.map((el) => el.id);
    const fromIdx = topIds.indexOf(dragId);
    const toIdx = topIds.indexOf(targetId);
    if (fromIdx < 0 || toIdx < 0) return;
    const nextTop = [...topIds];
    const [moved] = nextTop.splice(fromIdx, 1);
    nextTop.splice(toIdx, 0, moved);
    onReorderElements([...nextTop].reverse());
  };

  if (elements.length === 0) {
    return (
      <div className="p-3 text-center text-xs text-slate-400">
        No objects on this slide yet.
      </div>
    );
  }

  return (
    <div
      data-testid="slides-layers-panel"
      aria-label="Slide layers"
      className="space-y-1 p-2.5 text-xs"
    >
      <div className="mb-1.5 flex items-center justify-between px-1 text-[11px] font-medium text-slate-500 dark:text-slate-400">
        <span>Front to Back ({elements.length})</span>
        {!readOnly && <span className="text-[10px]">Drag to reorder</span>}
      </div>

      {orderedTopToBottom.map((el) => {
        const isSel = selectedSet.has(el.id);
        const label = getElementDefaultLabel(el);
        const isGroup = el.type === 'group';
        const isExpanded = Boolean(expandedGroups[el.id]);

        return (
          <div key={el.id} className="space-y-0.5">
            <div
              draggable={!readOnly && renamingId !== el.id}
              onDragStart={(e) => {
                if (readOnly) return;
                setDragId(el.id);
                e.dataTransfer.effectAllowed = 'move';
              }}
              onDragOver={(e) => {
                if (readOnly) return;
                e.preventDefault();
                setDropId(el.id);
              }}
              onDrop={(e) => {
                e.preventDefault();
                if (!readOnly) handleDropOn(el.id);
                setDragId(null);
                setDropId(null);
              }}
              onDragEnd={() => {
                setDragId(null);
                setDropId(null);
              }}
              onKeyDown={(e) => {
                if (e.key === 'F2' && !readOnly) {
                  e.preventDefault();
                  setRenamingId(el.id);
                  setRenameDraft(label);
                }
              }}
              className={`group flex items-center gap-1 rounded-md border px-1.5 py-1 transition-colors ${
                dropId === el.id && dragId !== el.id
                  ? 'border-t-2 border-t-orange-500'
                  : ''
              } ${
                isSel
                  ? 'border-orange-400 bg-orange-50 text-orange-950 dark:border-orange-600 dark:bg-orange-950/50 dark:text-orange-100'
                  : 'border-slate-200/80 bg-white text-slate-700 hover:border-slate-300 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-200 dark:hover:border-slate-700'
              } ${el.hidden ? 'opacity-55' : ''}`}
            >
              {!readOnly && (
                <GripVertical className="h-3 w-3 shrink-0 cursor-grab text-slate-300 group-hover:text-slate-500 dark:text-slate-700" />
              )}

              {isGroup ? (
                <button
                  type="button"
                  onClick={() =>
                    setExpandedGroups((prev) => ({...prev, [el.id]: !prev[el.id]}))
                  }
                  aria-label={isExpanded ? 'Collapse group children' : 'Expand group children'}
                  className="rounded p-0.5 text-slate-400 hover:bg-slate-200/70 dark:hover:bg-slate-800"
                >
                  {isExpanded ? (
                    <ChevronDown className="h-3 w-3" />
                  ) : (
                    <ChevronRight className="h-3 w-3" />
                  )}
                </button>
              ) : null}

              <ElementIcon type={el.type} />

              {renamingId === el.id ? (
                <input
                  type="text"
                  autoFocus
                  aria-label="Rename layer"
                  value={renameDraft}
                  onChange={(e) => setRenameDraft(e.target.value)}
                  onBlur={() => commitRename(el.id)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') commitRename(el.id);
                    if (e.key === 'Escape') setRenamingId(null);
                  }}
                  className="min-w-0 flex-1 rounded border border-orange-400 bg-white px-1 py-0.5 text-[11px] outline-none dark:bg-slate-900"
                />
              ) : (
                <button
                  type="button"
                  onClick={(e) => {
                    if (e.metaKey || e.ctrlKey || e.shiftKey) {
                      onToggleSelectElement(el.id);
                    } else {
                      onSelectElements([el.id]);
                    }
                  }}
                  onDoubleClick={() => {
                    if (readOnly) return;
                    setRenamingId(el.id);
                    setRenameDraft(label);
                  }}
                  className="min-w-0 flex-1 truncate text-left text-[11px] font-medium"
                >
                  {label}
                </button>
              )}

              {!readOnly && renamingId !== el.id && (
                <div className="flex shrink-0 items-center gap-0.5">
                  <button
                    type="button"
                    onClick={() => {
                      setRenamingId(el.id);
                      setRenameDraft(label);
                    }}
                    title="Rename layer (F2)"
                    aria-label={`Rename ${label}`}
                    className="rounded p-0.5 text-slate-400 opacity-0 hover:bg-slate-200 hover:text-slate-700 group-hover:opacity-100 dark:hover:bg-slate-800"
                  >
                    <Pencil className="h-3 w-3" />
                  </button>
                  <button
                    type="button"
                    onClick={() => onUpdateElement(el.id, {locked: !el.locked})}
                    title={el.locked ? 'Unlock element' : 'Lock element'}
                    aria-label={el.locked ? `Unlock ${label}` : `Lock ${label}`}
                    className={`rounded p-0.5 hover:bg-slate-200 dark:hover:bg-slate-800 ${
                      el.locked ? 'text-amber-600 dark:text-amber-400' : 'text-slate-400'
                    }`}
                  >
                    {el.locked ? <Lock className="h-3 w-3" /> : <Unlock className="h-3 w-3" />}
                  </button>
                  <button
                    type="button"
                    onClick={() => onUpdateElement(el.id, {hidden: !el.hidden})}
                    title={el.hidden ? 'Show element' : 'Hide element'}
                    aria-label={el.hidden ? `Show ${label}` : `Hide ${label}`}
                    className={`rounded p-0.5 hover:bg-slate-200 dark:hover:bg-slate-800 ${
                      el.hidden ? 'text-slate-600 dark:text-slate-300' : 'text-slate-400'
                    }`}
                  >
                    {el.hidden ? <EyeOff className="h-3 w-3" /> : <Eye className="h-3 w-3" />}
                  </button>
                </div>
              )}
            </div>

            {isGroup && isExpanded && (
              <div className="ml-5 space-y-0.5 border-l border-slate-200 pl-2 dark:border-slate-800">
                {[...el.children].reverse().map((child) => (
                  <div
                    key={child.id}
                    className="flex items-center gap-1.5 rounded px-1.5 py-0.5 text-[10px] text-slate-500 dark:text-slate-400"
                  >
                    <ElementIcon type={child.type} />
                    <span className="truncate">{getElementDefaultLabel(child)}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
};
