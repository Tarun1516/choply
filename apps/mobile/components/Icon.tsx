// The app's only icon set.
//
// Each glyph is imported from its own module rather than from the package
// barrel: Metro does not tree-shake, so a barrel import pulls every one of
// Phosphor's ~1500 icons into the dev bundle and stalls the first paint.
//
// v4 moved every glyph in the product — every screen, every component, every
// state — onto Phosphor, one family with real optical weights, because Lucide's
// uniform hairline drew a chef's hat and a settings gear at the same visual
// weight and half the metaphors were borrowed rather than drawn for cooking.
// Cooking has first-class glyphs here: CookingPot, BowlSteam, ForkKnife,
// Carrot, Basket, ChefHat.
//
// The navigation bar is the one exception: it is not drawn from an icon set at
// all. `iPhone 17.svg` draws its five glyphs, and `components/DockGlyphs.tsx`
// carries them verbatim. That is deliberate — the bar is the reference artwork.
//
// Sizes are restricted to a scale, because 15 ad-hoc sizes read as noise:
//   14  inline with small text (status pill, chip glyph)
//   18  row leading icon, secondary action
//   20  the standard action icon
//   24  primary action
//   32  the hero / empty-state glyph
//
// Weight tracks size: a 14pt glyph at `regular` reads the same as a 24pt glyph
// at `bold`, which is how an icon family is meant to be used.
import React from 'react';
import { AppleLogo } from 'phosphor-react-native/src/icons/AppleLogo';
import { ArrowBendDownRight } from 'phosphor-react-native/src/icons/ArrowBendDownRight';
import { ArrowDown } from 'phosphor-react-native/src/icons/ArrowDown';
import { ArrowRight } from 'phosphor-react-native/src/icons/ArrowRight';
import { ArrowUp } from 'phosphor-react-native/src/icons/ArrowUp';
import { ArrowUpRight } from 'phosphor-react-native/src/icons/ArrowUpRight';
import { X } from 'phosphor-react-native/src/icons/X';
import { ArrowsDownUp } from 'phosphor-react-native/src/icons/ArrowsDownUp';
import { Basket } from 'phosphor-react-native/src/icons/Basket';
import { Bell } from 'phosphor-react-native/src/icons/Bell';
import { BookOpen } from 'phosphor-react-native/src/icons/BookOpen';
import { BowlFood } from 'phosphor-react-native/src/icons/BowlFood';
import { BowlSteam } from 'phosphor-react-native/src/icons/BowlSteam';
import { Brain } from 'phosphor-react-native/src/icons/Brain';
import { Bread } from 'phosphor-react-native/src/icons/Bread';
import { CalendarDots } from 'phosphor-react-native/src/icons/CalendarDots';
import { Camera } from 'phosphor-react-native/src/icons/Camera';
import { CaretDown } from 'phosphor-react-native/src/icons/CaretDown';
import { CaretLeft } from 'phosphor-react-native/src/icons/CaretLeft';
import { CaretRight } from 'phosphor-react-native/src/icons/CaretRight';
import { ChatCircle } from 'phosphor-react-native/src/icons/ChatCircle';
import { Check } from 'phosphor-react-native/src/icons/Check';
import { CheckCircle } from 'phosphor-react-native/src/icons/CheckCircle';
import { ArrowsClockwise } from 'phosphor-react-native/src/icons/ArrowsClockwise';
import { ShieldCheck } from 'phosphor-react-native/src/icons/ShieldCheck';
import { ChefHat } from 'phosphor-react-native/src/icons/ChefHat';
import { CircleDashed } from 'phosphor-react-native/src/icons/CircleDashed';
import { Clock } from 'phosphor-react-native/src/icons/Clock';
import { Confetti } from 'phosphor-react-native/src/icons/Confetti';
import { Cookie } from 'phosphor-react-native/src/icons/Cookie';
import { CookingPot } from 'phosphor-react-native/src/icons/CookingPot';
import { CreditCard } from 'phosphor-react-native/src/icons/CreditCard';
import { DotsThree } from 'phosphor-react-native/src/icons/DotsThree';
import { DownloadSimple } from 'phosphor-react-native/src/icons/DownloadSimple';
import { Envelope } from 'phosphor-react-native/src/icons/Envelope';
import { FileText } from 'phosphor-react-native/src/icons/FileText';
import { Flame } from 'phosphor-react-native/src/icons/Flame';
import { ArrowBendUpLeft } from 'phosphor-react-native/src/icons/ArrowBendUpLeft';
import { ArrowBendUpRight } from 'phosphor-react-native/src/icons/ArrowBendUpRight';
import { Copy } from 'phosphor-react-native/src/icons/Copy';
import { Flag } from 'phosphor-react-native/src/icons/Flag';
import { Folder } from 'phosphor-react-native/src/icons/Folder';
import { FolderPlus } from 'phosphor-react-native/src/icons/FolderPlus';
import { Trash } from 'phosphor-react-native/src/icons/Trash';
import { ForkKnife } from 'phosphor-react-native/src/icons/ForkKnife';
import { Gear } from 'phosphor-react-native/src/icons/Gear';
import { Heart } from 'phosphor-react-native/src/icons/Heart';
import { Hash } from 'phosphor-react-native/src/icons/Hash';
import { Image as ImageIcon } from 'phosphor-react-native/src/icons/Image';
import { Hourglass } from 'phosphor-react-native/src/icons/Hourglass';
import { House } from 'phosphor-react-native/src/icons/House';
import { Info } from 'phosphor-react-native/src/icons/Info';
import { Lightbulb } from 'phosphor-react-native/src/icons/Lightbulb';
import { Link } from 'phosphor-react-native/src/icons/Link';
import { Lock } from 'phosphor-react-native/src/icons/Lock';
import { MagnifyingGlass } from 'phosphor-react-native/src/icons/MagnifyingGlass';
import { Microphone } from 'phosphor-react-native/src/icons/Microphone';
import { MicrophoneSlash } from 'phosphor-react-native/src/icons/MicrophoneSlash';
import { Minus } from 'phosphor-react-native/src/icons/Minus';
import { MinusCircle } from 'phosphor-react-native/src/icons/MinusCircle';
import { Moon } from 'phosphor-react-native/src/icons/Moon';
import { Pause } from 'phosphor-react-native/src/icons/Pause';
import { Play } from 'phosphor-react-native/src/icons/Play';
import { Plus } from 'phosphor-react-native/src/icons/Plus';
import { PushPin } from 'phosphor-react-native/src/icons/PushPin';
import { Receipt } from 'phosphor-react-native/src/icons/Receipt';
import { ShareNetwork } from 'phosphor-react-native/src/icons/ShareNetwork';
import { Sliders } from 'phosphor-react-native/src/icons/Sliders';
import { Snowflake } from 'phosphor-react-native/src/icons/Snowflake';
import { Sparkle } from 'phosphor-react-native/src/icons/Sparkle';
import { SpeakerHigh } from 'phosphor-react-native/src/icons/SpeakerHigh';
import { SpeakerSlash } from 'phosphor-react-native/src/icons/SpeakerSlash';
import { Square } from 'phosphor-react-native/src/icons/Square';
import { Star } from 'phosphor-react-native/src/icons/Star';
import { Sun } from 'phosphor-react-native/src/icons/Sun';
import { Translate } from 'phosphor-react-native/src/icons/Translate';
import { Tray } from 'phosphor-react-native/src/icons/Tray';
import { Users } from 'phosphor-react-native/src/icons/Users';
import { VideoCamera } from 'phosphor-react-native/src/icons/VideoCamera';
import { Wallet } from 'phosphor-react-native/src/icons/Wallet';
import { Warning } from 'phosphor-react-native/src/icons/Warning';
import { WarningOctagon } from 'phosphor-react-native/src/icons/WarningOctagon';

export const ICON_STROKE = 1.75;

/** `filled` is Phosphor's `fill` weight; otherwise weight follows size. */
import { useTheme } from '@/lib/theme/ThemeProvider';
import AiAgentsIcon from './AiAgentsIcon';
import AskUneatsIcon from './AskUneatsIcon';
import TextScanAiIcon from './TextScanAiIcon';
const ICONS = {
  'alert-triangle': WarningOctagon,
  'triangle-alert': WarningOctagon,
  'arrow-right': ArrowRight,
  'arrow-up': ArrowUp,
  'arrow-down': ArrowDown,
  'file-text': FileText,
  'arrow-up-down': ArrowsDownUp,
  'arrow-up-right': ArrowUpRight,
  apple: AppleLogo,
  basket: Basket,
  bell: Bell,
  'book-open': BookOpen,
  'bowl-food': BowlFood,
  'bowl-steam': BowlSteam,
  brain: Brain,
  bread: Bread,
  'calendar-days': CalendarDots,
  camera: Camera,
  check: Check,
  'check-square': CheckCircle,
  'chef-hat': ChefHat,
  'chevron-down': CaretDown,
  'chevron-left': CaretLeft,
  'chevron-right': CaretRight,
  circle: CircleDashed,
  'circle-check': CheckCircle,
  'check-circle': CheckCircle,
  'arrows-clockwise': ArrowsClockwise,
  'shield-check': ShieldCheck,
  'circle-minus': MinusCircle,
  clock: Clock,
  cookie: Cookie,
  croissant: Bread,
  bot: AiAgentsIcon,
  'cooking-pot': CookingPot,
  'corner-down-right': ArrowBendDownRight,
  'credit-card': CreditCard,
  'dots-three': DotsThree,
  download: DownloadSimple,
  envelope: Envelope,
  flame: Flame,
  'fork-knife': ForkKnife,
  'ask-uneats': AskUneatsIcon,
  'text-scan-ai': TextScanAiIcon,
  copy: Copy,
  flag: Flag,
  folder: Folder,
  'folder-plus': FolderPlus,
  forward: ArrowBendUpRight,
  reply: ArrowBendUpLeft,
  trash: Trash,
  gear: Gear,
  heart: Heart,
  hash: Hash,
  house: House,
  hourglass: Hourglass,
  image: ImageIcon,
  inbox: Tray,
  info: Info,
  languages: Translate,
  'layout-grid': Square,
  lightbulb: Lightbulb,
  link: Link,
  'loader-2': Hourglass,
  lock: Lock,
  mail: Envelope,
  'message-circle': ChatCircle,
  mic: Microphone,
  'mic-off': MicrophoneSlash,
  minus: Minus,
  moon: Moon,
  'more-horizontal': DotsThree,
  'octagon-alert': WarningOctagon,
  pause: Pause,
  'party-popper': Confetti,
  pin: PushPin,
  play: Play,
  plus: Plus,
  'receipt-text': Receipt,
  refrigerator: Snowflake,
  salad: BowlFood,
  search: MagnifyingGlass,
  settings: Gear,
  share: ShareNetwork,
  'shopping-bag': Basket,
  'shopping-cart': Tray,
  'sliders-horizontal': Sliders,
  soup: BowlSteam,
  sparkles: Sparkle,
  square: Square,
  star: Star,
  sun: Sun,
  triangle: Warning,
  users: Users,
  'utensils-crossed': ForkKnife,
  video: VideoCamera,
  'volume-2': SpeakerHigh,
  'volume-x': SpeakerSlash,
  wallet: Wallet,
  x: X,
} as const;

export type IconName = keyof typeof ICONS;

/** The five legal sizes. Anything else is a mistake — snap it to the nearest. */
const SIZES = [14, 18, 20, 24, 32] as const;

interface Props {
  name: IconName;
  size?: number;
  color?: string;
  filled?: boolean;
  /** Kept for call-site compatibility; Phosphor expresses weight by name. */
  stroke?: number;
}

export default function Icon({ name, size = 20, color: tint, filled = false, stroke }: Props) {
  const { text } = useTheme();
  const color = tint ?? text;
  const IconComponent = ICONS[name] ?? Sparkle;
  const snapped = SIZES.reduce((best, s) => (Math.abs(s - size) < Math.abs(best - size) ? s : best), SIZES[0]);
  // Weight tracks optical size, and an explicit `stroke` request or `filled`
  // still wins so existing screens keep their intended emphasis.
  const weight = filled ? 'fill' : stroke && stroke >= 2.2 ? 'bold' : snapped >= 24 ? 'bold' : snapped <= 14 ? 'fill' : 'regular';
  return <IconComponent size={snapped} color={color} weight={weight} />;
}
