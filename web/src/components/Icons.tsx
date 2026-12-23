import type { FC, SVGProps } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowDownLeft,
  ArrowDownUp,
  ArrowLeftRight,
  ArrowUp,
  ArrowUpRight,
  Bookmark,
  Calendar,
  Check,
  CheckCircle2,
  CheckSquare,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  CreditCard,
  Download,
  Eye,
  EyeOff,
  FolderPlus,
  GripVertical,
  Info,
  Landmark,
  List,
  Lock,
  LogOut,
  Monitor,
  Moon,
  MoreHorizontal,
  PanelLeftClose,
  PanelLeftOpen,
  Pause,
  Pencil,
  PieChart,
  Play,
  Plus,
  Receipt,
  RefreshCw,
  Repeat,
  RotateCcw,
  Search,
  Server,
  Settings,
  SlidersHorizontal,
  Sparkles,
  Sun,
  Tag,
  Trash2,
  Upload,
  Wallet,
  X,
} from 'lucide-react';

export interface IconProps extends SVGProps<SVGSVGElement> {
  size?: number;
  filled?: boolean;
}

const STROKE = 1.75;

export const StreamIcon: FC<IconProps> = ({ size = 20, className }) => (
  <List size={size} strokeWidth={STROKE} className={className} aria-hidden="true" />
);

export const StatsIcon: FC<IconProps> = ({ size = 20, className }) => (
  <PieChart size={size} strokeWidth={STROKE} className={className} aria-hidden="true" />
);

export const SubscriptionsIcon: FC<IconProps> = ({ size = 20, className }) => (
  <Repeat size={size} strokeWidth={STROKE} className={className} aria-hidden="true" />
);

export const AssetsIcon: FC<IconProps> = ({ size = 20, className }) => (
  <Wallet size={size} strokeWidth={STROKE} className={className} aria-hidden="true" />
);

export const SettingsIcon: FC<IconProps> = ({ size = 20, className }) => (
  <Settings size={size} strokeWidth={STROKE} className={className} aria-hidden="true" />
);

export const PlusIcon: FC<IconProps> = ({ size = 18, className }) => (
  <Plus size={size} strokeWidth={STROKE} className={className} aria-hidden="true" />
);

export const CloseIcon: FC<IconProps> = ({ size = 16, className }) => (
  <X size={size} strokeWidth={STROKE} className={className} aria-hidden="true" />
);

export const SearchIcon: FC<IconProps> = ({ size = 16, className }) => (
  <Search size={size} strokeWidth={STROKE} className={className} aria-hidden="true" />
);

export const FilterIcon: FC<IconProps> = ({ size = 16, className }) => (
  <SlidersHorizontal size={size} strokeWidth={STROKE} className={className} aria-hidden="true" />
);

export const MoreIcon: FC<IconProps> = ({ size = 16, className }) => (
  <MoreHorizontal size={size} strokeWidth={STROKE} className={className} aria-hidden="true" />
);

export const ChevronRightIcon: FC<IconProps> = ({ size = 16, className }) => (
  <ChevronRight size={size} strokeWidth={STROKE} className={className} aria-hidden="true" />
);

export const ChevronLeftIcon: FC<IconProps> = ({ size = 16, className }) => (
  <ChevronLeft size={size} strokeWidth={STROKE} className={className} aria-hidden="true" />
);

export const ChevronDownIcon: FC<IconProps> = ({ size = 16, className }) => (
  <ChevronDown size={size} strokeWidth={STROKE} className={className} aria-hidden="true" />
);

export const ChevronUpIcon: FC<IconProps> = ({ size = 16, className }) => (
  <ChevronUp size={size} strokeWidth={STROKE} className={className} aria-hidden="true" />
);

export const CheckIcon: FC<IconProps> = ({ size = 16, className }) => (
  <Check size={size} strokeWidth={2} className={className} aria-hidden="true" />
);

export const CheckCircleIcon: FC<IconProps> = ({ size = 16, className }) => (
  <CheckCircle2 size={size} strokeWidth={STROKE} className={className} aria-hidden="true" />
);

export const CheckSquareIcon: FC<IconProps> = ({ size = 16, className }) => (
  <CheckSquare size={size} strokeWidth={STROKE} className={className} aria-hidden="true" />
);

export const EyeIcon: FC<IconProps> = ({ size = 16, className }) => (
  <Eye size={size} strokeWidth={STROKE} className={className} aria-hidden="true" />
);

export const EyeOffIcon: FC<IconProps> = ({ size = 16, className }) => (
  <EyeOff size={size} strokeWidth={STROKE} className={className} aria-hidden="true" />
);

export const SunIcon: FC<IconProps> = ({ size = 16, className }) => (
  <Sun size={size} strokeWidth={STROKE} className={className} aria-hidden="true" />
);

export const MoonIcon: FC<IconProps> = ({ size = 16, className }) => (
  <Moon size={size} strokeWidth={STROKE} className={className} aria-hidden="true" />
);

export const MonitorIcon: FC<IconProps> = ({ size = 16, className }) => (
  <Monitor size={size} strokeWidth={STROKE} className={className} aria-hidden="true" />
);

export const LogoutIcon: FC<IconProps> = ({ size = 16, className }) => (
  <LogOut size={size} strokeWidth={STROKE} className={className} aria-hidden="true" />
);

export const LockIcon: FC<IconProps> = ({ size = 20, className }) => (
  <Lock size={size} strokeWidth={STROKE} className={className} aria-hidden="true" />
);

export const ServerIcon: FC<IconProps> = ({ size = 16, className }) => (
  <Server size={size} strokeWidth={STROKE} className={className} aria-hidden="true" />
);

export const RefreshIcon: FC<IconProps> = ({ size = 16, className }) => (
  <RefreshCw size={size} strokeWidth={STROKE} className={className} aria-hidden="true" />
);

export const DownloadIcon: FC<IconProps> = ({ size = 16, className }) => (
  <Download size={size} strokeWidth={STROKE} className={className} aria-hidden="true" />
);

export const UploadIcon: FC<IconProps> = ({ size = 16, className }) => (
  <Upload size={size} strokeWidth={STROKE} className={className} aria-hidden="true" />
);

export const EditIcon: FC<IconProps> = ({ size = 15, className }) => (
  <Pencil size={size} strokeWidth={STROKE} className={className} aria-hidden="true" />
);

export const TrashIcon: FC<IconProps> = ({ size = 15, className }) => (
  <Trash2 size={size} strokeWidth={STROKE} className={className} aria-hidden="true" />
);

export const RefundIcon: FC<IconProps> = ({ size = 15, className }) => (
  <RotateCcw size={size} strokeWidth={STROKE} className={className} aria-hidden="true" />
);

export const ExpenseIcon: FC<IconProps> = ({ size = 16, className }) => (
  <ArrowUpRight size={size} strokeWidth={STROKE} className={className} aria-hidden="true" />
);

export const IncomeIcon: FC<IconProps> = ({ size = 16, className }) => (
  <ArrowDownLeft size={size} strokeWidth={STROKE} className={className} aria-hidden="true" />
);

export const TransferIcon: FC<IconProps> = ({ size = 16, className }) => (
  <ArrowLeftRight size={size} strokeWidth={STROKE} className={className} aria-hidden="true" />
);

export const RepayIcon: FC<IconProps> = ({ size = 16, className }) => (
  <ArrowDownUp size={size} strokeWidth={STROKE} className={className} aria-hidden="true" />
);

export const CreditCardIcon: FC<IconProps> = ({ size = 16, className }) => (
  <CreditCard size={size} strokeWidth={STROKE} className={className} aria-hidden="true" />
);

export const InfoIcon: FC<IconProps> = ({ size = 16, className }) => (
  <Info size={size} strokeWidth={STROKE} className={className} aria-hidden="true" />
);

export const BankIcon: FC<IconProps> = ({ size = 16, className }) => (
  <Landmark size={size} strokeWidth={STROKE} className={className} aria-hidden="true" />
);

export const AlertIcon: FC<IconProps> = ({ size = 16, className }) => (
  <AlertCircle size={size} strokeWidth={STROKE} className={className} aria-hidden="true" />
);

export const WarningIcon: FC<IconProps> = ({ size = 16, className }) => (
  <AlertTriangle size={size} strokeWidth={STROKE} className={className} aria-hidden="true" />
);

export const SidebarCollapseIcon: FC<IconProps> = ({ size = 16, className }) => (
  <PanelLeftClose size={size} strokeWidth={STROKE} className={className} aria-hidden="true" />
);

export const SidebarExpandIcon: FC<IconProps> = ({ size = 16, className }) => (
  <PanelLeftOpen size={size} strokeWidth={STROKE} className={className} aria-hidden="true" />
);

export const GripIcon: FC<IconProps> = ({ size = 16, className }) => (
  <GripVertical size={size} strokeWidth={STROKE} className={className} aria-hidden="true" />
);

export const PauseIcon: FC<IconProps> = ({ size = 15, className }) => (
  <Pause size={size} strokeWidth={STROKE} className={className} aria-hidden="true" />
);

export const PlayIcon: FC<IconProps> = ({ size = 15, className }) => (
  <Play size={size} strokeWidth={STROKE} className={className} aria-hidden="true" />
);

export const BookmarkIcon: FC<IconProps> = ({ size = 15, className }) => (
  <Bookmark size={size} strokeWidth={STROKE} className={className} aria-hidden="true" />
);

export const ReceiptIcon: FC<IconProps> = ({ size = 15, className }) => (
  <Receipt size={size} strokeWidth={STROKE} className={className} aria-hidden="true" />
);

export const CalendarIcon: FC<IconProps> = ({ size = 15, className }) => (
  <Calendar size={size} strokeWidth={STROKE} className={className} aria-hidden="true" />
);

export const TagIcon: FC<IconProps> = ({ size = 15, className }) => (
  <Tag size={size} strokeWidth={STROKE} className={className} aria-hidden="true" />
);

export const FolderPlusIcon: FC<IconProps> = ({ size = 15, className }) => (
  <FolderPlus size={size} strokeWidth={STROKE} className={className} aria-hidden="true" />
);

export const SparklesIcon: FC<IconProps> = ({ size = 15, className }) => (
  <Sparkles size={size} strokeWidth={STROKE} className={className} aria-hidden="true" />
);

export const ArrowUpIcon: FC<IconProps> = ({ size = 15, className }) => (
  <ArrowUp size={size} strokeWidth={STROKE} className={className} aria-hidden="true" />
);
