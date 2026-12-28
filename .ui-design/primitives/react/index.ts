/* UI-Design v1.1.0 — Three-Tier Distributed React Primitives */

/* Tier 1: Mandatory Core Base Atoms */
export { Button, type ButtonProps, type ButtonVariant, type ButtonSize } from './Button';
export {
  InlineTrigger,
  type InlineTriggerProps,
  type InlineTriggerTone,
  type InlineTriggerSurface,
} from './InlineTrigger';
export { Badge, type BadgeProps, type BadgeTone } from './Badge';
export { Input, type InputProps, type InputSize } from './Input';
export {
  SegmentedControl,
  type SegmentedControlProps,
  type SegmentedOption,
} from './SegmentedControl';
export { PrecisionSlider, type PrecisionSliderProps } from './PrecisionSlider';

/* Tier 2: Mandatory Core Overlays */
export {
  TooltipProvider,
  Tooltip,
  type TooltipProviderProps,
  type TooltipProps,
} from './Tooltip';
export { Popover, PopoverClose, type PopoverProps } from './Popover';
export { Menu, type MenuProps, type MenuGroup, type MenuItem } from './Menu';
export { Dialog, Sheet, type DialogProps, type SheetProps } from './Dialog';

/* Tier 3: Task-Selected Thin Structural & Capability Components */
export { ComposerCard, type ComposerCardProps } from './ComposerCard';
export {
  SectionHeader,
  PrecisionList,
  PrecisionListRow,
  type SectionHeaderProps,
  type PrecisionListProps,
  type PrecisionListRowProps,
} from './PrecisionList';
export {
  WorkspaceShell,
  Sidebar,
  SidebarNavItem,
  MobileBottomBar,
  type WorkspaceShellProps,
  type SidebarProps,
  type SidebarNavItemProps,
  type MobileBottomBarProps,
  type MobileBottomBarItem,
} from './WorkspaceShell';
export {
  CommandPalette,
  type CommandPaletteProps,
  type CommandItem,
} from './CommandPalette';
