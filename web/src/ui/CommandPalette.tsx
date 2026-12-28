import { Dialog as RadixDialog } from 'radix-ui';
import { Search } from 'lucide-react';
import { useEffect, useMemo, useState, type KeyboardEvent, type ReactNode } from 'react';

export interface CommandItem {
  id: string;
  group: string;
  label: string;
  keywords?: string;
  icon?: ReactNode;
  shortcut?: string;
  onSelect: () => void;
}

export interface CommandPaletteProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  items: readonly CommandItem[];
  placeholder?: string;
  emptyText?: string;
}

export function CommandPalette({
  open,
  onOpenChange,
  items,
  placeholder = '搜索命令或跳转…',
  emptyText = '无匹配命令',
}: CommandPaletteProps) {
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);

  useEffect(() => {
    if (open) {
      setQuery('');
      setActiveIndex(0);
    }
  }, [open]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return items;
    return items.filter(
      (item) =>
        item.label.toLowerCase().includes(q) ||
        item.group.toLowerCase().includes(q) ||
        (item.keywords?.toLowerCase().includes(q) ?? false),
    );
  }, [items, query]);

  const grouped = useMemo(() => {
    const map = new Map<string, CommandItem[]>();
    for (const item of filtered) {
      const list = map.get(item.group) ?? [];
      list.push(item);
      map.set(item.group, list);
    }
    return Array.from(map.entries());
  }, [filtered]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  const runItem = (item: CommandItem) => {
    onOpenChange(false);
    item.onSelect();
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (filtered.length === 0) return;
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setActiveIndex((prev) => (prev + 1) % filtered.length);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActiveIndex((prev) => (prev - 1 + filtered.length) % filtered.length);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      const target = filtered[activeIndex];
      if (target) runItem(target);
    }
  };

  let flatIndex = -1;

  return (
    <RadixDialog.Root open={open} onOpenChange={onOpenChange}>
      <RadixDialog.Portal>
        <RadixDialog.Overlay className="ui-overlay" />
        <RadixDialog.Content
          aria-describedby={undefined}
          className="ui-cmdk"
          onKeyDown={handleKeyDown}
        >
          <RadixDialog.Title
            style={{
              position: 'absolute',
              width: 1,
              height: 1,
              overflow: 'hidden',
              clipPath: 'inset(50%)',
            }}
          >
            命令面板
          </RadixDialog.Title>
          <div className="ui-cmdk__input-row">
            <Search size={16} strokeWidth={1.5} style={{ color: 'var(--ui-text-muted)', flexShrink: 0 }} />
            <input
              autoFocus
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={placeholder}
              aria-label="搜索命令"
              className="ui-cmdk__input"
            />
            <kbd className="ui-kbd">Esc</kbd>
          </div>
          <div className="ui-cmdk__list" role="listbox" aria-label="命令列表">
            {filtered.length === 0 ? (
              <div className="ui-cmdk__empty">{emptyText}</div>
            ) : (
              grouped.map(([group, groupItems]) => (
                <div key={group}>
                  <div className="ui-cmdk__group-label">{group}</div>
                  {groupItems.map((item) => {
                    flatIndex += 1;
                    const idx = flatIndex;
                    const active = idx === activeIndex;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        role="option"
                        aria-selected={active}
                        data-active={active ? 'true' : undefined}
                        className="ui-cmdk__item"
                        onMouseEnter={() => setActiveIndex(idx)}
                        onClick={() => runItem(item)}
                      >
                        {item.icon && (
                          <span className="ui-menu__icon" aria-hidden="true">
                            {item.icon}
                          </span>
                        )}
                        <span className="ui-cmdk__item-label">{item.label}</span>
                        {item.shortcut && <kbd className="ui-kbd">{item.shortcut}</kbd>}
                      </button>
                    );
                  })}
                </div>
              ))
            )}
          </div>
        </RadixDialog.Content>
      </RadixDialog.Portal>
    </RadixDialog.Root>
  );
}
