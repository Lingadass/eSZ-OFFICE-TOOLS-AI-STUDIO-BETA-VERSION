import React, {useEffect, useRef} from 'react';

export interface SlidesContextMenuItem {
  id: string;
  label: string;
  shortcut?: string;
  danger?: boolean;
  disabled?: boolean;
  dividerBefore?: boolean;
  onSelect: () => void;
}

export interface SlidesContextMenuState {
  x: number;
  y: number;
  target: 'element' | 'slide' | 'canvas';
  slideId?: string;
  elementId?: string;
}

interface SlidesContextMenuProps {
  menu: SlidesContextMenuState | null;
  items: SlidesContextMenuItem[];
  onClose: () => void;
}

export const SlidesContextMenu: React.FC<SlidesContextMenuProps> = ({menu, items, onClose}) => {
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!menu) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    const onPointerDown = (e: MouseEvent | TouchEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('mousedown', onPointerDown);
    window.addEventListener('touchstart', onPointerDown);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('touchstart', onPointerDown);
    };
  }, [menu, onClose]);

  if (!menu || items.length === 0) return null;

  const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
  const vh = typeof window !== 'undefined' ? window.innerHeight : 720;
  const estWidth = 224;
  const estHeight = Math.min(400, items.length * 34 + 16);
  const left = Math.max(8, Math.min(vw - estWidth - 8, menu.x));
  const top = Math.max(8, Math.min(vh - estHeight - 8, menu.y));

  return (
    <div
      ref={menuRef}
      role="menu"
      aria-label={`Slides ${menu.target} context menu`}
      data-testid="slides-context-menu"
      style={{left: `${Math.round(left)}px`, top: `${Math.round(top)}px`}}
      className="fixed z-50 w-56 overflow-hidden rounded-xl border border-slate-200 bg-white/95 py-1.5 shadow-2xl backdrop-blur-md dark:border-slate-700 dark:bg-slate-900/95"
    >
      {items.map((item) => (
        <React.Fragment key={item.id}>
          {item.dividerBefore && (
            <div role="separator" className="my-1 h-px bg-slate-200 dark:bg-slate-800" />
          )}
          <button
            type="button"
            role="menuitem"
            disabled={item.disabled}
            onClick={() => {
              item.onSelect();
              onClose();
            }}
            className={`flex w-full items-center justify-between gap-2 px-3 py-1.5 text-left text-xs font-medium transition-colors disabled:opacity-40 ${
              item.danger
                ? 'text-rose-700 hover:bg-rose-50 dark:text-rose-400 dark:hover:bg-rose-950/50'
                : 'text-slate-800 hover:bg-slate-100 dark:text-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            <span className="truncate">{item.label}</span>
            {item.shortcut && (
              <kbd className="shrink-0 font-mono text-[10px] text-slate-400 dark:text-slate-500">
                {item.shortcut}
              </kbd>
            )}
          </button>
        </React.Fragment>
      ))}
    </div>
  );
};
