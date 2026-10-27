// Icon: single icon entry point backed by lucide-react-native (design §5).
// Stroke width is fixed at 2; sizes follow the 24 (rows) / 20 (body) /
// 16 (caption) steps. Colour defaults to the current theme's text colour so
// glyphs always inherit the surrounding semantic token.
import {
  Apple,
  ArrowRight,
  ArrowUp,
  BookOpen,
  Bot,
  Brain,
  CalendarDays,
  Camera,
  Check,
  ChefHat,
  ChevronLeft,
  ChevronRight,
  Circle,
  Clock,
  CookingPot,
  Cookie,
  CornerDownRight,
  Croissant,
  Flame,
  Heart,
  House,
  Image,
  Info,
  Lightbulb,
  Loader2,
  Lock,
  Mail,
  MessageCircle,
  Mic,
  MicOff,
  Minus,
  OctagonAlert,
  Pause,
  PartyPopper,
  Pin,
  Play,
  Plus,
  ReceiptText,
  Refrigerator,
  Salad,
  Settings,
  ShoppingCart,
  Soup,
  Sparkles,
  Square,
  Star,
  TriangleAlert,
  Users,
  UtensilsCrossed,
  Volume2,
  VolumeX,
  Wallet,
  X,
} from 'lucide-react-native';
import { useTheme } from '@/lib/theme/ThemeProvider';

const ICONS = {
  'alert-triangle': TriangleAlert,
  apple: Apple,
  'arrow-right': ArrowRight,
  'arrow-up': ArrowUp,
  'book-open': BookOpen,
  bot: Bot,
  brain: Brain,
  'calendar-days': CalendarDays,
  camera: Camera,
  check: Check,
  'chef-hat': ChefHat,
  'chevron-left': ChevronLeft,
  'chevron-right': ChevronRight,
  circle: Circle,
  clock: Clock,
  'cooking-pot': CookingPot,
  cookie: Cookie,
  'corner-down-right': CornerDownRight,
  croissant: Croissant,
  flame: Flame,
  heart: Heart,
  house: House,
  image: Image,
  info: Info,
  lightbulb: Lightbulb,
  'loader-2': Loader2,
  lock: Lock,
  mail: Mail,
  'message-circle': MessageCircle,
  mic: Mic,
  'mic-off': MicOff,
  minus: Minus,
  'octagon-alert': OctagonAlert,
  pause: Pause,
  'party-popper': PartyPopper,
  pin: Pin,
  play: Play,
  plus: Plus,
  'receipt-text': ReceiptText,
  refrigerator: Refrigerator,
  salad: Salad,
  settings: Settings,
  'shopping-cart': ShoppingCart,
  soup: Soup,
  sparkles: Sparkles,
  square: Square,
  star: Star,
  users: Users,
  'utensils-crossed': UtensilsCrossed,
  'volume-2': Volume2,
  'volume-x': VolumeX,
  wallet: Wallet,
  x: X,
} as const;

export type IconName = keyof typeof ICONS;

interface Props {
  name: IconName;
  /** 24 rows, 20 body, 16 caption; smaller values for badge/error glyphs. */
  size?: number;
  color?: string;
  strokeWidth?: number;
  /** Fill the glyph with `color` (heart/star active states). */
  filled?: boolean;
}

export default function Icon({ name, size = 24, color, strokeWidth = 2, filled = false }: Props) {
  const theme = useTheme();
  const Glyph = ICONS[name];
  const resolved = color ?? theme.text;
  return <Glyph size={size} color={resolved} fill={filled ? resolved : 'none'} strokeWidth={strokeWidth} />;
}
