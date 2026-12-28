import { DropdownMenu as RadixMenu } from 'radix-ui';
import type { ReactNode } from 'react';

export interface MenuItem {
  id: string;
  label: string;
  icon?: ReactNode;
  shortcut?: string;
  tone?: 'default' | 'danger';
  disabled?: boolean;
  onSelect: () => void;
}

export interface MenuGroup {
  label?: string;
  items: readonly MenuItem[];
}

export interface MenuProps {
  trigger: ReactNode;
  groups: readonly MenuGroup[];
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  side?: 'top' | 'right' | 'bottom' | 'left';
  align?: 'start' | 'center' | 'end';
  className?: string;
}

export function Menu({
  trigger,
  groups,
  open,
  onOpenChange,
  side = 'bottom',
  align = 'start',
  className = '',
}: MenuProps) {
  return (
    <RadixMenu.Root open={open} onOpenChange={onOpenChange}>
      <RadixMenu.Trigger asChild>{trigger}</RadixMenu.Trigger>
      <RadixMenu.Portal>
        <RadixMenu.Content
          side={side}
          align={align}
          sideOffset={6}
          collisionPadding={12}
          className={`ui-menu ${className}`.trim()}
        >
          {groups.map((group, groupIndex) => (
            <RadixMenu.Group key={group.label ?? groupIndex}>
              {groupIndex > 0 && <RadixMenu.Separator className="ui-menu__separator" />}
              {group.label && <RadixMenu.Label className="ui-menu__label">{group.label}</RadixMenu.Label>}
              {group.items.map((item) => (
                <RadixMenu.Item
                  key={item.id}
                  disabled={item.disabled}
                  data-tone={item.tone === 'danger' ? 'danger' : undefined}
                  className="ui-menu__item"
                  onSelect={item.onSelect}
                >
                  {item.icon && (
                    <span className="ui-menu__icon" aria-hidden="true">
                      {item.icon}
                    </span>
                  )}
                  <span className="ui-menu__text">{item.label}</span>
                  {item.shortcut && <kbd className="ui-menu__kbd">{item.shortcut}</kbd>}
                </RadixMenu.Item>
              ))}
            </RadixMenu.Group>
          ))}
        </RadixMenu.Content>
      </RadixMenu.Portal>
    </RadixMenu.Root>
  );
}
