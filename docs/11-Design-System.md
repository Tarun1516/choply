# Choply — Design System

> **Mobile authority (2026-11-28):** the mobile app ships on the "Cook's Ledger" world documented in `apps/mobile/DESIGN.md` — ink `#170249` leads every ordinary action, saffron `#E85D04` is the single warm moment per screen (start-cooking CTA, End Recipe), teal `#0F766E` marks AI presence. The token tables below remain the brand baseline and the fallback for any new surface; where the two disagree on mobile, DESIGN.md wins.


| | |
|---|---|
| **Product** | Choply — Cooking Partner |
| **Document** | 11 — Design System |
| **Version** | v1.0 |
| **Status** | Locked palette · implementation-ready |
| **Platforms** | iOS 15+ / Android 10+ · React Native + Expo + NativeWind (Tailwind) |
| **Audience** | AI coding agents and engineers — buildable without any design tool |

> This document is **normative**. Colors in §2 are LOCKED — reproduce them exactly. Everything else (typography scale, spacing, component specs) is the single source of truth for UI implementation. If a screen or component is not specified here, compose it from these tokens and primitives; do not invent new colors.

---

## 1. Brand Principles

Choply is a **cooking partner, not a database**. Every visual decision follows from that.

1. **Warm and appetizing.** Food looks better on cream than on cold white. Backgrounds are Warm Flour, not pure white; cards are Card Cream; the primary is Ember Saffron — the color of a hot tawa, not a corporate blue. UI should make the user hungry, not feel like accounting software.
2. **Partner, not tool.** AI surfaces (chat, agents, live session) are visually distinct via Curry Leaf Teal — a second brand voice. When the app *acts* (agent runs, partner speaks, task auto-completes) the UI acknowledges it warmly: animation, haptic, Herb-green tick. The app celebrates with you.
3. **Kitchen-readable at arm's length.** Hands are wet, the phone is propped against a flour tin, the user glances from 60 cm away. Live-session text is large, high-contrast, and sparse. Tap targets are ≥44 pt everywhere. Critical actions (End Recipe, timer dismiss) are reachable one-handed.
4. **Dark-mode-first for live cooking.** Kitchens at night are dim; a blazing white screen is unusable next to a stove and drains OLED. The Live Partner session is dark by default, always. The rest of the app follows the user setting (light default, dark optional).
5. **Color carries meaning — but never alone.** Status colors (Herb/Ghee/Chili) are always paired with an icon and a text label. A red dot is never the only signal.
6. **Photography is the hero.** Recipe cards are full-bleed food photography with minimal chrome. UI frames the food; it never competes with it.
7. **One accent per screen.** Saffron for user action, teal for AI presence, turmeric for celebration/planning. If a screen needs a fourth strong color, the layout is wrong.

---

## 2. Color

### 2.1 Locked brand tokens — Light mode (verbatim)

| Token | Hex | Role |
|---|---|---|
| Primary – Ember Saffron | `#E85D04` | Main CTAs, "Start Cooking Partner", active tab accent |
| Primary Dark – Tandoor Clay | `#BB4D00` | Pressed states, gradient end |
| Primary Soft – Paprika Mist | `#FFF0E6` | Light primary backgrounds, chips, selected rows |
| Secondary – Turmeric | `#F4A261` | Secondary buttons, highlights, streaks, badges |
| AI Accent – Curry Leaf Teal | `#0F766E` | AI chat, agent hub, live session indicator, mic active |
| AI Soft | `#E6F4F1` | AI message bubbles, partner panel |
| Background – Warm Flour | `#FFFBF7` | App background (not pure white — more appetizing) |
| Surface – Card Cream | `#FFFFFF` | Cards, sheets |
| Surface Muted | `#F5EDE6` | Input fills, inventory sections |
| Text Primary – Cast Iron | `#1C1917` | Headings, body |
| Text Secondary – Cocoa | `#57534E` | Meta, timestamps, secondary subtitles |
| Text Inverse | `#FFFFFF` | On primary buttons |
| Border / Divider | `#E7E0D8` | Lists, recipe cards |
| Success – Herb | `#16A34A` | Task complete, in stock |
| Warning – Ghee | `#D97706` | Low stock, expiring soon |
| Error – Chili | `#DC2626` | Expired, safety warning, destructive |
| Info – Steam Blue | `#0284C7` | Neutral info (rare) |

### 2.2 Locked brand tokens — Dark mode (verbatim)

> Kitchen / night cook — important for Cooking Partner.

| Token | Hex |
|---|---|
| Background | `#0C0A09` |
| Surface | `#1C1917` |
| Surface elevated | `#292524` |
| Primary | `#FB923C` (brighter ember for OLED) |
| AI Accent | `#2DD4BF` |
| Text primary | `#FAFAF9` |
| Text secondary | `#A8A29E` |
| Border | `#44403C` |

Dark-mode derivatives (not separately locked; derive as follows): Primary Soft dark = `#3B1E0E` (saffron-tinted surface), AI Soft dark = `#123331`, Primary pressed dark = `#FDBA74`, status colors unchanged (Herb/Ghee/Chili/Info are already dark-mode-safe on `#0C0A09`; see §10).

### 2.3 Locked gradients (verbatim)

- **Primary gradient:** `#E85D04 → #F4A261`
- **AI gradient:** `#0F766E → #14B8A6`
- **Dark hero:** `#1C1917 → #7C2D12` (subtle ember edge)

Gradient usage rules: primary gradient only on hero CTA (Start Cooking Partner), paywall headers, and onboarding key art. AI gradient only on AI identity surfaces (Agent Hub header, AI avatar ring, Discovery empty state). Dark hero only on dark-mode headers and the live-session background behind camera-off states. Never use gradients behind body text.

### 2.4 Locked accessibility notes (verbatim)

- Saffron `#E85D04` on white: check CTA size/weight; prefer white text on solid saffron (not saffron text on white for small labels).
- Body text always Cast Iron on Flour/White.
- Live session: subtitles white text + 70% black scrim, not colored text.
- Don't rely on red alone for expired — pair with icon + label.

### 2.5 Locked screen/feature color mapping (verbatim)

| Surface | Color treatment |
|---|---|
| Home / Recipes | Warm flour bg, saffron CTAs, cream cards, food photography full-bleed |
| Start Cooking Partner | Strong Ember Saffron primary button |
| Live Partner session | Dark mode default; teal mic/live pulse; saffron only for critical CTA "End Recipe"; high-contrast subtitles |
| AI Discovery / Agents | Teal accents, AI soft bubbles; agent icons distinct but on teal/saffron family |
| Inventory | Herb green OK / ghee warning / chili expired |
| Workspaces / Security | More charcoal + teal (trust); less playful orange |
| Calendar | Turmeric dots for planned meals; saffron for "cook today" |

### 2.6 `tokens.ts` — drop-in theme constants

Save as `packages/config/src/theme/tokens.ts`. Consumed by the NativeWind preset (§2.7) and directly by components that need raw values (gradients, shadows, animation colors).

```ts
// packages/config/src/theme/tokens.ts
// Choply Design System v1.0 — LOCKED brand tokens. Do not edit values.

export const palette = {
  // Brand — light
  saffron:      '#E85D04', // Primary – Ember Saffron
  tandoorClay:  '#BB4D00', // Primary Dark – pressed states, gradient end
  paprikaMist:  '#FFF0E6', // Primary Soft – chips, selected rows
  turmeric:     '#F4A261', // Secondary – highlights, streaks, badges
  curryTeal:    '#0F766E', // AI Accent – Curry Leaf Teal
  aiSoft:       '#E6F4F1', // AI message bubbles, partner panel
  flour:        '#FFFBF7', // Background – Warm Flour
  cream:        '#FFFFFF', // Surface – Card Cream
  muted:        '#F5EDE6', // Surface Muted – input fills
  castIron:     '#1C1917', // Text Primary
  cocoa:        '#57534E', // Text Secondary
  inverse:      '#FFFFFF', // Text Inverse (on primary)
  borderWarm:   '#E7E0D8', // Border / Divider
  herb:         '#16A34A', // Success
  ghee:         '#D97706', // Warning
  chili:        '#DC2626', // Error / destructive
  steamBlue:    '#0284C7', // Info (rare)

  // Dark mode — locked
  darkBg:        '#0C0A09',
  darkSurface:   '#1C1917',
  darkElevated:  '#292524',
  darkPrimary:   '#FB923C', // brighter ember for OLED
  darkAi:        '#2DD4BF',
  darkText:      '#FAFAF9',
  darkTextSub:   '#A8A29E',
  darkBorder:    '#44403C',
  // Dark derivatives (not locked — derived per DS rules)
  darkPrimarySoft: '#3B1E0E',
  darkAiSoft:      '#123331',
  darkPrimaryPressed: '#FDBA74',

  // Gradient stops (locked)
  gradPrimaryStart: '#E85D04',
  gradPrimaryEnd:   '#F4A261',
  gradAiStart:      '#0F766E',
  gradAiEnd:        '#14B8A6',
  gradDarkHeroStart:'#1C1917',
  gradDarkHeroEnd:  '#7C2D12',
} as const;

/** Semantic tokens — components must consume these, never raw palette values. */
export const light = {
  bg:            palette.flour,
  surface:       palette.cream,
  surfaceMuted:  palette.muted,
  border:        palette.borderWarm,
  text:          palette.castIron,
  textSecondary: palette.cocoa,
  textInverse:   palette.inverse,
  primary:       palette.saffron,
  primaryPressed:palette.tandoorClay,
  primarySoft:   palette.paprikaMist,
  onPrimary:     palette.inverse,      // white text on saffron (bold ≥14pt only — see §10)
  primaryText:   palette.tandoorClay,  // saffron-family TEXT on light bg (small labels use this, never #E85D04)
  secondary:     palette.turmeric,
  onSecondary:   palette.castIron,     // dark text on turmeric (white fails contrast)
  ai:            palette.curryTeal,
  aiSoft:        palette.aiSoft,
  onAi:          palette.inverse,
  success:       palette.herb,
  warning:       palette.ghee,
  error:         palette.chili,
  info:          palette.steamBlue,
  scrim:         'rgba(0,0,0,0.70)',   // subtitle scrim — locked at 70% black
  overlay:       'rgba(28,25,23,0.45)',// sheet backdrop
} as const;

export const dark = {
  bg:            palette.darkBg,
  surface:       palette.darkSurface,
  surfaceMuted:  palette.darkElevated,
  border:        palette.darkBorder,
  text:          palette.darkText,
  textSecondary: palette.darkTextSub,
  textInverse:   palette.castIron,
  primary:       palette.darkPrimary,
  primaryPressed:palette.darkPrimaryPressed,
  primarySoft:   palette.darkPrimarySoft,
  onPrimary:     palette.castIron,     // dark text on bright ember (8.75:1 — safe at any size)
  primaryText:   palette.darkPrimary,
  secondary:     palette.turmeric,
  onSecondary:   palette.castIron,
  ai:            palette.darkAi,
  aiSoft:        palette.darkAiSoft,
  onAi:          palette.darkBg,       // dark text on bright teal (10.6:1)
  success:       palette.herb,
  warning:       palette.ghee,
  error:         palette.chili,
  info:          palette.steamBlue,
  scrim:         'rgba(0,0,0,0.70)',
  overlay:       'rgba(0,0,0,0.60)',
} as const;

export const gradients = {
  primary:  [palette.gradPrimaryStart, palette.gradPrimaryEnd] as const,
  ai:       [palette.gradAiStart, palette.gradAiEnd] as const,
  darkHero: [palette.gradDarkHeroStart, palette.gradDarkHeroEnd] as const,
} as const;

export const spacing = { 0:0, 1:4, 2:8, 3:12, 4:16, 5:20, 6:24, 8:32, 10:40, 12:48, 16:64 } as const;
export const radius  = { sm:8, md:12, card:16, sheet:24, chip:999 } as const;

export type Theme = typeof light;
```

### 2.7 NativeWind / Tailwind preset

```ts
// packages/config/tailwind-preset.ts
import { palette } from './src/theme/tokens';

module.exports = {
  darkMode: 'class',
  theme: {
    extend: {
      colors: {
        // semantic names; map dark variants via CSS variables or `dark:` classes
        saffron: palette.saffron,
        'tandoor-clay': palette.tandoorClay,
        'paprika-mist': palette.paprikaMist,
        turmeric: palette.turmeric,
        'curry-teal': palette.curryTeal,
        'ai-soft': palette.aiSoft,
        flour: palette.flour,
        cream: palette.cream,
        muted: palette.muted,
        'cast-iron': palette.castIron,
        cocoa: palette.cocoa,
        'border-warm': palette.borderWarm,
        herb: palette.herb,
        ghee: palette.ghee,
        chili: palette.chili,
        'steam-blue': palette.steamBlue,
        // dark-only tokens
        'dark-bg': palette.darkBg,
        'dark-surface': palette.darkSurface,
        'dark-elevated': palette.darkElevated,
        'dark-primary': palette.darkPrimary,
        'dark-ai': palette.darkAi,
      },
      borderRadius: { card: '16px', sheet: '24px', chip: '999px' },
      fontFamily: {
        display: ['Fraunces_600SemiBold'],
        sans: ['Inter_400Regular'],
        'sans-md': ['Inter_500Medium'],
        'sans-sb': ['Inter_600SemiBold'],
        devanagari: ['Mukta_400Regular'],
      },
    },
  },
};
```

### 2.8 Color do / don't

**Do**
- Do use `bg-flour` for every scrollable screen background in light mode; pure white is reserved for cards and sheets.
- Do use white text on solid saffron buttons, bold, ≥14 pt (see contrast table §10).
- Do use `tandoor-clay` for saffron-family *text* on light backgrounds (e.g., "12 recipes · Saffron text links") — never `#E85D04` at small sizes.
- Do use teal exclusively for AI presence: AI avatar ring, AI message bubbles (`ai-soft` bg), agent hub, mic-live pulse.
- Do keep the live session dark even when the app is in light mode.
- Do pair every status color with icon + label (§10.4).

**Don't**
- Don't put saffron text on white for anything smaller than 17 pt bold.
- Don't put white text on turmeric (`#F4A261` ≈ 2.1:1 vs white — fails). Use Cast Iron text on turmeric.
- Don't use the primary gradient behind text, on chips, or on list rows.
- Don't introduce new hues (no purples, no pinks, no "brand v2" oranges). Info blue is for neutral system notices only — never decoration.
- Don't use chili red for anything except error/expired/destructive. It is not an accent.
- Don't render subtitles in colored text in the live session — white on 70% black scrim only (locked).

---

## 3. Typography

### 3.1 Font pairing (expo-google-fonts)

| Role | Font | Package | Why |
|---|---|---|---|
| Display / brand headings | **Fraunces** (SemiBold 600, optical size auto) | `@expo-google-fonts/fraunces` | A "soft serif" with warm, culinary character — feels editorial/recipe-book, reinforces "partner not database". Used for screen titles, recipe titles, empty-state headlines, paywall. |
| Body / UI | **Inter** (400/500/600/700) | `@expo-google-fonts/inter` | Neutral, extremely legible at small sizes, excellent tabular numerals via `fontVariant: ['tabular-nums']` for timers and quantities. |
| Indic (Hindi + Devanagari-script languages) | **Mukta** (400/500/600) | `@expo-google-fonts/mukta` | Clean humanist Devanagari + Latin coverage; pairs with Inter metrics without visual clash. Fallback: **Noto Sans Devanagari / Noto Sans Tamil / Noto Sans Telugu** etc. for scripts Mukta doesn't cover — Noto guarantees glyph coverage for all launch languages in F9. |

**Pairing logic (stated explicitly):** Fraunces is *display-only* — it carries brand warmth at large sizes (≥20 pt) where its character reads; Inter carries *all* functional text because UI legibility and numeral alignment matter more than personality at 14–16 pt; Indic scripts load a script-matched family (Mukta for Devanagari, Noto Sans for other Indic scripts) with the **same weight/scale mapping as Inter**, so switching language never changes layout geometry. When UI language is an Indic script, Fraunces display headings fall back to the Indic family's SemiBold (serif display faces for Indic scripts are not reliably available on-device; brand voice is preserved via color and layout, not the serif).

**Font loading (Expo):**

```ts
// apps/mobile/app/_layout.tsx (excerpt)
import { useFonts as useFraunces, Fraunces_600SemiBold } from '@expo-google-fonts/fraunces';
import { Inter_400Regular, Inter_500Medium, Inter_600SemiBold, Inter_700Bold } from '@expo-google-fonts/inter';
import { Mukta_400Regular, Mukta_500Medium, Mukta_600SemiBold } from '@expo-google-fonts/mukta';
```

### 3.2 Type scale

Base unit 4 pt. Line heights are multiples of 4. `LS` = letter-spacing (pt). Indic scripts multiply line-height by 1.3 (§11).

| Style | Font | Size (pt) | Weight | Line-height | LS | Usage |
|---|---|---|---|---|---|---|
| Display XL | Fraunces | 34 | 600 | 40 | 0 | Onboarding hero, paywall headline |
| Display L | Fraunces | 28 | 600 | 34 | 0 | Screen titles (Home greeting, Recipe title on detail hero) |
| Title L | Inter | 22 | 700 | 28 | 0 | Section headers, sheet titles |
| Title M | Inter | 17 | 600 | 24 | 0 | Card titles, list section headers |
| Title S | Inter | 15 | 600 | 20 | 0 | Component headers, task list header |
| Body L | Inter | 16 | 400 | 24 | 0 | Primary reading text, recipe steps, chat |
| Body | Inter | 14 | 400 | 20 | 0 | Default UI text, list subtitles |
| Body Strong | Inter | 14 | 600 | 20 | 0 | Emphasized body, selected states |
| Caption | Inter | 12 | 400 | 16 | 0 | Meta, timestamps, source attribution |
| Caption Strong | Inter | 12 | 600 | 16 | 0 | Badges, chip labels |
| Overline | Inter | 11 | 600 | 14 | +0.8 | ALL-CAPS labels ("EXPIRES IN 2 DAYS"), tab labels |
| Timer Numeral | Inter | 20 | 600 | 24 | 0 | Timers strip, quantities — **always tabular** |

**Tabular numerals (mandatory):** any numeric value that changes in place — countdown timers, quantities while scaling servings, minute meter, prices — must render with tabular figures so digits don't jitter:

```tsx
<Text style={{ fontVariant: ['tabular-nums'] }}>{remaining}</Text>
```

**Live-session subtitle style:** Inter 18 pt / 500 / line-height 26, white, on 70% black scrim. This is the largest body text in the app — arm's-length rule (§1.3).

**Dynamic Type:** all styles scale with the OS text-size setting up to 130% before layout clamps apply (§10.3).

---

## 4. Spacing, Radius, Elevation

### 4.1 4-pt grid

All margins, paddings, and gaps are multiples of 4 pt. No odd values.

| Token | Value | Usage |
|---|---|---|
| `space-1` | 4 | Icon-to-label gap inside chips, tight inline gaps |
| `space-2` | 8 | Related-item gaps, card internal tight padding |
| `space-3` | 12 | Input internal padding, chip padding-x (with 999 radius) |
| `space-4` | 16 | **Default screen horizontal padding**, card padding, list item gap |
| `space-5` | 20 | Section spacing within a card |
| `space-6` | 24 | Between major sections, sheet top padding |
| `space-8` | 32 | Between screen regions |
| `space-12` | 48 | Empty-state vertical rhythm |
| `space-16` | 64 | Hero spacing |

Standard layouts: screen padding `px-4` (16); list row vertical padding `py-3` (12); card padding `p-4`; bottom CTA sticky bar padding `p-4` + safe-area inset.

### 4.2 Corner radii

| Token | Value | Usage |
|---|---|---|
| `radius-sm` | 8 | Inputs, small badges, timer pills |
| `radius-md` | 12 | Toast, tooltip, popover, small cards (channel card) |
| `radius-card` | **16** | All content cards (RecipeCard, AgentCard, ProposalCard) |
| `radius-sheet` | **24** | Bottom sheets, modals (top corners only) |
| `radius-chip` | **999** | Chips, tags, pills, FAB, mic button |

### 4.3 Elevation / shadows

Shadows are warm-tinted (cast-iron base, not pure black). Light mode uses soft diffuse shadows; dark mode replaces most shadows with 1-pt borders on `#44403C` (shadows are invisible on OLED black).

| Token | Light mode | Dark mode | Usage |
|---|---|---|---|
| `shadow-card` | `0 2px 8px rgba(28,25,23,0.06)` | none + border `darkBorder` | Cards at rest |
| `shadow-raised` | `0 4px 16px rgba(28,25,23,0.10)` | none + border `darkBorder` | Pressed card, sticky CTA bar |
| `shadow-sheet` | `0 -4px 24px rgba(28,25,23,0.16)` | `0 -4px 24px rgba(0,0,0,0.5)` | Bottom sheets, modals |
| `shadow-fab` | `0 4px 12px rgba(232,93,4,0.35)` | `0 4px 12px rgba(251,146,60,0.30)` | Cook FAB, LiveMicButton (saffron/teal tinted glow) |

RN implementation: use `shadowColor/shadowOffset/shadowOpacity/shadowRadius` for iOS and `elevation` (2 / 4 / 8 / 6 respectively) for Android, or `react-native-shadow-2` for tinted shadows on Android.

---

## 5. Iconography

**Set:** [`lucide-react-native`](https://lucide.dev) — single icon library across the app. Stroke width 2, default size 24 (list rows), 20 (inline with Body), 16 (with Caption). Never mix icon sets.

### 5.1 Semantic icon mapping

| Concept | Lucide icon | Token color | Notes |
|---|---|---|---|
| Task complete (live tick) | `Check` (animated, §8.1) | `herb` | Inside 24-pt circle; animates scale 0.6→1.1→1 |
| Task pending | `Circle` | `borderWarm` | 24-pt outline |
| Task in progress (current step) | `CircleDot` | `saffron` / dark `darkPrimary` | |
| Timer | `Timer` | `cocoa`; active timer `saffron` | With tabular numerals |
| Expired | `OctagonAlert` | `chili` | Always + label "Expired" |
| Expiring soon | `TriangleAlert` | `ghee` | Always + label "Use in N days" |
| In stock / OK | `CircleCheck` | `herb` | |
| Missing / run out | `CircleMinus` | `cocoa` | Neutral, not error |
| Mic idle | `Mic` | `cocoa` | |
| Mic active / listening | `Mic` in pulsing teal ring | `curryTeal` / dark `darkAi` | §6 LiveMicButton |
| Mic off | `MicOff` | `cocoa` | |
| Camera on / vision active | `Video` | `curryTeal` | |
| Camera off | `VideoOff` | `cocoa` | |
| Capture / scan (share import, receipt) | `Camera` | `saffron` | |
| End Recipe (destructive-ish critical) | `Square` (stop) inside button | white on saffron | Always labeled "End Recipe", never icon-only |
| Add to library | `BookmarkPlus` | `saffron` | |
| Saved / in library | `BookmarkCheck` | `herb` | |
| Share link | `Link2` | `cocoa` | |
| Cook Together | `Users` | `curryTeal` | |
| Vault / E2E encrypted | `Lock` | `curryTeal` | Workspaces/security surfaces |
| Workspace | `Building2` (Hotel/Restaurant) · `Home` (Home WS) | `curryTeal` | Per WS type |
| Role: Owner | `Crown` | `ghee` | On RoleBadge |
| Role: Admin | `ShieldCheck` | `curryTeal` | |
| Role: Editor | `SquarePen` | `saffron` | |
| Role: Member | `User` | `cocoa` | |
| Shopping Agent | `ShoppingCart` | teal ring, saffron icon | Agent icons: icon in 40-pt rounded-square with agent-tinted soft bg |
| Nutrition Coach | `Apple` | teal ring, herb icon | |
| Budget Agent | `Wallet` | teal ring, ghee icon | |
| Learning Agent | `GraduationCap` | teal ring, teal icon | |
| Recipe Improvement | `WandSparkles` | teal ring, turmeric icon | |
| Event Planning | `PartyPopper` | teal ring, saffron icon | |
| Kitchen Management | `Refrigerator` | teal ring, cocoa icon | |
| Memory recall | `Brain` | `curryTeal` | "Why I suggested this" chips |
| Calendar planned meal | dot (6-pt circle) | `turmeric` | §6 CalendarCell |
| Cook today | ring | `saffron` | |
| Voice note | `AudioLines` | `curryTeal` | SearchBar mic, voice-note entry |
| Language | `Languages` | `cocoa` | |
| Paywall / upgrade | `Sparkles` | `saffron` | |
| Minutes meter | `Hourglass` | `curryTeal` | |

Agent icons follow one construction: **40×40 rounded-square (radius-md), soft tinted background (10% tint of the agent color), 20-pt lucide glyph**. All agents sit on the teal/saffron family per locked mapping — no outside hues.

---

## 6. Component Specs

> Conventions for every component: **States** are `default / pressed / disabled / loading` where applicable. Pressed = scale 0.97 + `primaryPressed` color shift, 100 ms. Disabled = opacity 0.4, no interaction. Loading = `ActivityIndicator` replacing the label, width locked to default-state width (no layout shift). All interactive elements ≥44×44 pt hit target (`hitSlop` 8 if the visual is smaller). NativeWind classes below assume the preset in §2.7; `dark:` variants use dark tokens.

### 6.1 Button

**Anatomy:** container (radius 999, height per size) → optional leading lucide icon (20 pt) → label (Body Strong) → optional trailing icon.

**Variants:**

| Variant | bg | Label | Border | Use |
|---|---|---|---|---|
| Primary (saffron) | `saffron` / pressed `tandoor-clay`; dark: `dark-primary` / pressed `#FDBA74` | white, 600 weight; dark: cast-iron | none | Main CTA, "Start Cooking Partner" |
| Primary Gradient | `expo-linear-gradient` `#E85D04→#F4A261` (horizontal) | white 600 | none | Hero CTA only (recipe detail, paywall) — max 1 per screen |
| Secondary (turmeric outline) | transparent / pressed `paprika-mist` | `tandoor-clay` (light) / `dark-primary` (dark) | 1.5 pt `turmeric` | Secondary actions, "Save for later" |
| AI (teal) | `curry-teal` / pressed `#0B5E58`; dark: `dark-ai` / pressed `#5EEAD4` | white; dark: `dark-bg` | none | AI actions: "Ask Choply", "Run agent" |
| Destructive (chili) | `chili` / pressed `#B91C1C` | white 600 | none | Delete, remove member (confirm sheet always follows) |
| Ghost | transparent / pressed `muted` | `cocoa` | none | Tertiary, toolbar |

**Sizes:** L (h 52, px-6, Body L Strong, full-width CTAs) · M (h 44, px-5, default) · S (h 36, px-4, Caption Strong).

```tsx
<Pressable className="h-[52px] px-6 rounded-chip bg-saffron active:bg-tandoor-clay
                     dark:bg-dark-primary items-center justify-center flex-row gap-2">
  <Text className="text-white dark:text-cast-iron text-base font-semibold">Start Cooking Partner</Text>
</Pressable>
```

### 6.2 IconButton

44×44 container, 24-pt lucide glyph, radius 999. Variants: `ghost` (transparent, cocoa glyph, pressed `muted`), `filled` (`muted` bg, cast-iron glyph), `tonal` (`paprika-mist` bg, saffron glyph). Used in headers, cards, toolbars. Always `accessibilityLabel`.

### 6.3 Card → RecipeCard

**Anatomy (list/grid variant):** full-bleed photo (16:9, `radius-card` 16, card bg `cream`, `shadow-card`) → gradient scrim bottom of photo (black 0→40%, for text legibility) → on-photo: source badge top-left, serving chip bottom-right → below photo: title (Title M, max 2 lines) → meta row (Caption, cocoa): cuisine · time · "Cooked 3×".

- **Source badge:** 12-pt lucide platform glyph + platform name, Caption Strong, white on `rgba(0,0,0,0.55)` pill, radius-chip. Values: Instagram / YouTube / TikTok / Pinterest / Blog / Manual / AI Discovery (`Brain` glyph, teal-tinted pill).
- **Serving chip:** `Users` 12-pt + "Serves 4" (F10 prediction), same pill style.
- **States:** default / pressed (scale 0.98 + shadow-raised) / processing (`queued/processing` → shimmering skeleton overlay + Caption badge "Processing…" teal) / failed (`chili` border + "Needs review" badge).
- **Grid variant:** 2-column, photo 1:1, meta reduced to one Caption line.

### 6.4 Chip / Tag

Height 32, radius 999, px-3, Caption Strong, 16-pt optional leading icon. Variants: `filter` (default `muted` bg cast-iron text; selected `saffron` bg white text — **bold ≥12 pt**, selected state also gets `Check` 14-pt icon, never color alone), `status` (soft tinted bg: herb/ghee/chili at 12% tint + matching icon + label), `ai` (`ai-soft` bg, teal text, `Brain` icon — used for "why I suggested this" memory chips), `tag` (outline, border `border-warm`, cocoa text, library tags).

### 6.5 Input

Height 48, radius 8 (`radius-sm`), bg `surfaceMuted` (light) / `dark-elevated` (dark), px-3, Body L, cast-iron text, placeholder cocoa 60%. Focus: 1.5-pt border `saffron`. Error: 1.5-pt border `chili` + Caption error line with `OctagonAlert` 12-pt. Optional leading icon (20-pt cocoa), trailing clear button. Label: Caption Strong above, gap 4. Multiline recipe editor variant: min height 96, top-aligned.

### 6.6 Sheet / Modal

Bottom sheet (`@gorhom/bottom-sheet`): top radius 24 (`radius-sheet`), bg `cream` / `dark-surface`, `shadow-sheet`, drag handle 36×4 rounded `borderWarm`, backdrop `overlay` (45% cast-iron light / 60% black dark), content padding `px-4 pt-2 pb-6` + safe-area. Snap points declared per sheet (Partner setup: 65% / 95%). Detached modal (rare, tablet): max-width 480, radius 24, centered. Dismiss: swipe-down, backdrop tap, or explicit button — never implicit navigation.

### 6.7 TabBar (in-app segmented tabs, e.g. Library filters)

Container: `muted` pill, radius 999, p-1. Tab: radius 999, px-4 h-8, Caption Strong. Active: `cream` bg, **saffron text (600, ≥12 pt)** + `shadow-card`. Inactive: cocoa text. Animated indicator via Reanimated shared-element layout transition (200 ms spring). (The app-level bottom navigation is §6.21 BottomNav.)

### 6.8 TaskListItem (Cooking Partner task engine, FR-3.7)

**Anatomy:** row h 56 min, px-4 → checkbox (28×28) → content (task title Body L, optional detail Caption — e.g. "dice 2 onions") → trailing slot (timer badge OR state icon).

- **Checkbox:** pending = `Circle` border-warm; current = `CircleDot` saffron; **complete = animated tick: circle fills `herb`, white `Check` draws in with scale 0.6→1.1→1.0 spring (180 ms) + success haptic** (§8.1). Completed title → strike-through + cocoa color.
- **Timer badge:** pill `radius-sm` `paprika-mist` bg, `Timer` 14-pt saffron + `08:00` tabular numerals saffron 600; running timer pulses the badge bg 8% opacity at 1 Hz; expired timer flips to chili + "Done" + notification.
- **Auto-complete state** (AI marked it via vision/timer without user tap): same tick animation + 400 ms `ai-soft` row highlight flash + Caption "Partner confirmed" appears for 3 s — the user always knows when the AI acted.
- Row press → expand detail/substitutions. 44-pt min row target.

### 6.9 SubtitleOverlay (live session, locked spec)

Positioned above the bottom control cluster, above safe-area inset: `bottom = safeAreaBottom + 120` (clears mic button + End Recipe bar). Full-width minus 32 px margin.

- Scrim: `rgba(0,0,0,0.70)` (locked), radius 12, padding 12×16.
- Text: white, Inter 18/500/26, **max 2 lines**, tail ellipsis; new tokens stream in (word-by-word reveal, 60 ms/word); older line scrolls up and fades.
- Speaker label: none during AI speech (subtitles = AI voice). User-typed input shows in a separate chat-style bubble above subtitles, `ai-soft` bg, 14 pt.
- Never colored text, never semi-transparent scrim other than 70% (locked §2.4).

### 6.10 LiveMicButton (flagship control)

80×80 circular button centered in the live-session bottom bar.

| State | Visual | Animation |
|---|---|---|
| Idle | `dark-elevated` bg, `Mic` 32-pt `darkTextSub` | none |
| Listening (user speaking / mic open) | teal `darkAi` bg, `Mic` dark glyph, outer ring `darkAi` 40% | **pulse: ring scale 1.0→1.25, opacity 0.5→0, 1.2 s ease-in-out, infinite** |
| Speaking (AI talking) | teal ring static, center becomes `AudioLines` glyph; waveform bars animate | 4 bars, 300 ms stagger |
| Processing (AI thinking) | teal ring becomes arc spinner | 900 ms linear rotate |
| Muted | `MicOff` cocoa, no ring | none |

Haptic: light impact on mic open/close. Dark: colors as above (live session is always dark). If rendered in light context (voice-note recording in editor), teal = `curryTeal`.

### 6.11 AgentCard (Agent Hub)

Card `radius-card`, p-4, cream bg. **Anatomy:** agent icon (40-pt rounded-square per §5.1) → name (Title M) + one-line capability (Caption, cocoa, 2 lines) → footer row: run count (Caption: "12 runs this month") + **cap meter**: 48×6 rounded track `muted`, fill `curry-teal`, fill % = runs/plan cap; >80% fill turns `ghee`; at cap turns `chili` + card CTA becomes "Upgrade" (ghost saffron). Trailing: `ChevronRight`. Pressed: shadow-raised. Team-gated agents show `Lock` 14-pt + "Team" badge.

### 6.12 ProposalCard (AI Discovery, FR-2.3)

Appears inline in chat, full chat width. **Anatomy:** photo strip (h 120, full-bleed top, radius-card top) → AI badge (`Brain` + "Composed by Choply", teal Caption Strong) → title (Title M) → key facts row (Caption chips: time · servings · diet) → **source citations**: horizontal scroll of citation pills (favicon 16 + domain, Caption, `muted` bg, opens source) — FR-2.2 requires ≥1 working citation → action row: **Add to my recipes** (Primary AI-teal button, S) + **Dismiss** (Ghost). Added state: card collapses to `BookmarkCheck` herb + "Added to your library" + Undo (10 s). Variant chip "AI-created — original recipe" (ghee soft) when no source exists (FR-2.3 edge case).

### 6.13 InventoryRow (F8)

Row h 64, px-4, divider `borderWarm` below. **Anatomy:** item name (Body Strong) + brand Caption → middle: quantity (Body, tabular numerals: "500 g") → **quality dot**: 8-pt circle (herb=fresh/good, ghee=use-soon, chili=poor) + quality Caption label → **expiry badge**: pill `radius-sm`, icon + label mandatory: `OctagonAlert` + "Expired" (chili soft bg), `TriangleAlert` + "3 days left" (ghee soft), `CircleCheck` + "Fresh" (herb soft). Missing/run-out rows show `CircleMinus` cocoa + "Run out". Swipe actions: edit (cocoa) / delete (chili). Section headers (Fridge / Pantry / Freezer) use `surfaceMuted` bg, Overline cocoa.

### 6.14 CalendarCell (F5)

44×44 min cell. Day number (Body, cast-iron; outside-month cocoa 50%). **Planned meals:** turmeric 6-pt dots under the number, max 3 (one per booked slot type, +n overflow). **Today:** 1.5-pt `saffron` ring. **Cook today** (a meal is booked today): saffron soft `paprika-mist` fill + saffron number 600. Selected: solid saffron fill, white bold number. Inventory-flagged entries (F5.3): tiny `TriangleAlert` ghee 10-pt at cell corner. Week view: cells expand to show meal title chips (turmeric soft bg, Caption, 1-line ellipsis).

### 6.15 WorkspaceAvatar

40×40 (list) / 64×64 (header), radius-md (squircle-ish — workspaces are "places", people are circles: member avatars are always radius 999). Content: 2-letter monogram on deterministic tinted bg from a fixed 6-color map (paprika-mist/ai-soft/turmeric-soft/herb-soft/ghee-soft/steam-soft — all within brand), 600-weight letters; or uploaded image. Type glyph overlay 16-pt bottom-right on header size: `Home` / `Building2`.

### 6.16 RoleBadge

Pill h 24, px-2, Caption Strong, 12-pt role icon (§5.1): Owner = ghee soft bg + `Crown` + "Owner"; Admin = ai-soft bg + `ShieldCheck` + "Admin"; Editor = paprika-mist bg + `SquarePen` + "Editor"; Member = muted bg + `User` + "Member". Custom Team roles default to Member styling + custom name.

### 6.17 EmptyState

Centered column, px-8: illustration slot (160×160, soft-tinted geometric illustration or relevant lucide glyph 64-pt in a `paprika-mist` circle) → Display L Fraunces headline → Body cocoa description (max 3 lines) → primary action (Button M) + optional ghost action. Per-screen copy defined in §7. Never show a bare list with zero items.

### 6.18 Toast

Bottom-floating, above BottomNav/FAB (bottom = safeArea + 96), radius-md, cast-iron bg (dark: `dark-elevated` + border), white Body text, leading status icon (herb check / chili alert / steam info), auto-dismiss 3 s (errors 5 s with action), swipe-to-dismiss, max 2 lines. Examples: "Recipe saved to your library" (herb), "Already in your library" (steam), "Import failed — tap to retry" (chili + action).

### 6.19 PaywallCard

Full-bleed gradient header (primary gradient, or AI gradient for AI-tier paywalls) with `Sparkles` + plan name (Display L, white) → plan comparison rows (`Check` herb included / `Minus` cocoa excluded) → price anchor (Title L: "₹349/mo · ₹2,999/yr — save 28%") → CTA (white button on gradient header OR primary gradient button below) → restore-purchase ghost + terms Caption. Triggered by cap events (FR-4.9, minute overflow); always shows the specific cap hit ("You've used your 30 Partner minutes") with add-on alternative (₹99/+60 min) before plan upsell.

### 6.20 MinuteMeter (Partner minutes)

Compact pill for recipe detail + partner setup: `Hourglass` 14-pt teal + "142 / 180 min left" Caption Strong (tabular). Expanded variant (Settings/Plan): 8-pt progress track `muted`, fill AI gradient; >80% consumed → ghee; exhausted → chili + "Get more minutes" action. Pooled Team minutes show `Users` glyph + "Workspace pool".

### 6.21 ChannelCard (Community)

radius-md (12) card: cover strip h 64 full-bleed → channel name Title M + member count Caption → description Caption 2 lines → Join/Joined button (S: Join = secondary turmeric-outline; Joined = ghost herb `Check`). Private channels: `Lock` 12-pt + "Private" caption. Moderator view adds pin/remove icon buttons.

### 6.22 Toggle

RN `Switch` themed: track off `borderWarm` / on `curry-teal`; thumb white; iOS-style 51×31. Used in settings, consent toggles (F2.5 personalization, F11.4 memory categories). Always paired with a visible text label — never a bare switch.

### 6.23 SearchBar with mic

Height 48, radius 999, `surfaceMuted` bg. Leading `Search` 20-pt cocoa → placeholder Body cocoa ("Search recipes or ask Choply…") → trailing **mic button** (`AudioLines` 20-pt teal in 36-pt `ai-soft` circle) — tapping starts **voice-note entry**: bar expands to recording state (teal ring pulse per §6.10, live transcript streaming in bar, tap to stop) → transcript either runs as search or routes to AI Discovery / recipe dictation depending on context (FR-1.6, FR-2.6). Focus state: 1.5-pt saffron border.

### 6.24 BottomNav with center "Cook" FAB

Bar h 64 + safe-area, `cream` bg (dark: `dark-surface`), top border `borderWarm`, `shadow-raised`. 4 tabs + center FAB:

| Slot | Icon | Label (Overline) |
|---|---|---|
| 1 | `House` | Home |
| 2 | `BookOpen` | Library |
| — | **FAB** | — |
| 3 | `CalendarDays` | Calendar |
| 4 | `Users` | Community |

(Inbox, Agent Hub, Discovery, Pantry live under Home/secondary navigation per §7 blueprints; Agent Hub is reachable from Home header + Discovery tab entry.)

- Active tab: **saffron glyph + saffron label** (light) / `dark-primary` (dark). Inactive: cocoa. Badge: chili 8-pt dot for unread inbox-style counts on Community.
- **Center FAB** ("Cook"): 56-pt circle, primary gradient, white `ChefHat` 26-pt, `shadow-fab`, raised 16 pt above bar. Tap → recipe picker sheet ("What are we cooking?") → Partner setup sheet. Long-press → quick voice note (FR-1.6). FAB is the brand's central ritual — it is the only gradient element on chrome.

---

## 7. Screen Blueprints

> Each blueprint lists layout (top→bottom), token usage, and key components. Standard chrome: light screens `bg-flour`, dark screens `bg-dark-bg`; screen padding `px-4`; large titles Display L Fraunces.

### 7.1 Onboarding / Language picker

Full-bleed warm food illustration + primary-gradient scrim bottom → Display XL "Your cooking partner" → 3-carousel value props (Capture / Discover / Cook) with per-slide icons (saffron) → **language picker** (first-run, FR-9.1): grid of language chips (native name Title M + English name Caption), selected = saffron fill + check → CTA "Continue" (Button L primary). Token usage: flour bg, photography-first. Component: Button, Chip, Carousel dots (turmeric active).

### 7.2 Home

Greeting row (Display L "Good evening, Asha" + WorkspaceAvatar 40) → **SearchBar with mic** ("Ask Choply…") → quick actions row: 4 tonal IconButtons (Import `Camera`, Pantry `Refrigerator`, Agents `WandSparkles` teal, Discovery `Brain` teal) → "Cook tonight" section: horizontal RecipeCards from calendar/plan with **saffron "Start Cooking Partner" S-button overlay** → "Recently saved" 2-col RecipeCard grid → streak banner (turmeric soft, `Flame` + "5-day cooking streak"). BottomNav present. Tokens: flour bg, cream cards, saffron CTAs — per locked mapping.

### 7.3 Library

Header (Display L "My recipes" + sort IconButton) → SearchBar → TabBar (All / Imports / Collections / Folders) → status strip for imports (Caption chips: `queued 2 · processing 1` teal) → RecipeCard list (full-width) or 2-col grid toggle. Imports with `failed` state show chili "Needs review" badge → tap opens manual-fix editor (FR-1.3). Bulk select: long-press → selection mode (herb checks, action bar: tag/move/delete/export).

### 7.4 Recipe detail

Collapsing hero: full-bleed photo h 320 + black gradient scrim → back/favorite/share IconButtons (white, scrim circle) → source badge + serving chip on photo → title Display L → meta row (time · cuisine · diet chips) → **serving scaler** (stepper `Minus`/`Plus` tonal + "Serves 4" tabular, live-rescales ingredient quantities F10) → ingredients (grouped list, each row: qty tabular + name; trailing `Plus` ghost → add to pantry) → steps (numbered circles saffron, Body L, per-step timer badge) → notes → cook history (Caption "Last cooked 12 May · Rated ★4"). **Sticky bottom bar** (`shadow-raised`, safe-area): MinuteMeter pill + **"Start Cooking Partner" Button L primary gradient** — the single strongest CTA in the app, always visible on scroll.

### 7.5 Partner setup sheet (FR-3.1)

Bottom sheet 65%/95% snap. Title L "Cooking Partner setup" → recipe mini-row (thumb 48 + title) → servings stepper → dietary tweaks (chip multi-select: vegan, no onion-garlic, less spicy…) → camera toggle (`Video` + label, Toggle, default on for AI Pro+, locked-off teaser for lower tiers with paywall link) → language + voice pickers → MinuteMeter expanded → **"Begin session" Button L primary** (saffron) + Caption "Uses ~35 min of your plan".

### 7.6 Live Partner session (flagship — dark, always)

**Tokens:** forced dark theme (`bg-dark-bg`) regardless of app setting; teal = live/AI presence; saffron appears **only** on End Recipe + active timers; subtitles per §6.9.

**Layout (portrait):**

```
┌──────────────────────────────────────┐
│ ● LIVE  Palak Paneer        12:42 ⏱ │  status bar: teal pulsing dot + recipe +
│                                      │  elapsed time (tabular), minimized
│┌────────────────────────────────────┐│
││                                    ││
││         CAMERA PREVIEW             ││  1 FPS vision stream (FR-3.4);
││         (16:9, rounded-12)         ││  camera off → dark hero gradient
││                                    ││  + "Voice only" AudioLines glyph
│└────────────────────────────────────┘│
│┌─ TIMERS ──────────────────────────┐│
││ ⏲ Simmer 04:32   ⏲ Rest dough 12:00││  horizontal scroll pills, saffron,
│└────────────────────────────────────┘│  tabular numerals
│┌─ TASKS ────────────────────────────┐│
││ ✓ Prep onions           Partner ✓ ││  TaskListItems (dark variants):
││ ✓ Fry paneer                      ││  ✓ herb tick, current = teal dot,
││ ● Add spices — "1 tsp garam masala"││  auto-complete flash = darkAiSoft
││ ○ Simmer 8 min          ⏲ 04:32  ││
││ ○ Finish & plate                  ││
│└────────────────────────────────────┘│  panel collapses to 1 line on drag
│                                      │
│ ┌──────────────────────────────────┐ │
│ │ Subtitles: "Now add the garam    │ │  SubtitleOverlay: white 18pt,
│ │ masala and stir for 30 seconds…" │ │  70% black scrim, max 2 lines,
│ └──────────────────────────────────┘ │  above safe area + controls
│                                      │
│  [💬 type]   ((( 🎙 )))   [ ■ End Recipe ]   bottom cluster: ghost type-btn,
│              LiveMicButton   saffron solid   80pt teal-pulse mic center,
│                                              saffron "End Recipe" right
└──────────────────────────────────────┘
```

- **End Recipe** (FR-3.9): saffron solid button, `Square` icon + label, always visible; confirm sheet ("End and get summary?") → session summary card.
- Reconnect banner (FR-3.10): top pill ghee `TriangleAlert` "Reconnecting…" → teal `Check` "Back with you" on resume.
- Background/locked: ongoing notification mirrors current task + timers (FR-3.12).
- Auto-end: final task tick → closing summary subtitles → 30 s countdown pill → auto summary screen.

### 7.7 AI Discovery chat

Header (Title L "Ask Choply" + history IconButton) → message list: user bubbles right (saffron bg, white text — bold 14+, radius-card with 4-pt tail corner), **AI bubbles left (`ai-soft` bg, cast-iron text, `Brain` avatar ring teal)** → ProposalCards inline → citation pills → refusal pattern (FR-2.1) renders as AI bubble + gentle redirect + suggestion chips ("Quick paneer dinners", "Use my expiring spinach") → input bar: Input + send (teal) + mic (voice-note entry §6.23) → daily message meter (Caption: "12 / 15 free messages today" → ghee near cap → paywall at cap).

### 7.8 Agent Hub

Header: **AI gradient band** (Title L white "Agent Hub" + Caption "Your kitchen crew") → grid of AgentCards (2-col: icon, name, capability) → "Recent runs" section: run rows (agent icon 24 + input summary Body + cost/time Caption + `ChevronRight` → run log detail with tool-call list, FR-4.9) → voice invocation hint (teal Caption: 'Say "order what I'm missing for this week's recipes"'). Confirm-before-act pattern: every mutating run opens a confirm sheet (itemized, price delta if spend) with primary AI-teal "Confirm" + ghost "Cancel".

### 7.9 Pantry

Header + status filter chips row (Chip filter × 5: **In stock** herb / **Expiring soon** ghee / **Expired** chili / **Run out** cocoa / **Missing** cocoa — each with icon, per locked mapping) → summary strip ("3 items expiring this week" ghee Caption + `TriangleAlert`) → location sections (Fridge / Pantry / Freezer) of InventoryRows → FAB-style add (Button S primary `Plus` "Add item") opening entry-mode sheet: Manual / Voice (mic teal) / Receipt photo (`Camera`) (FR-8.3). Cook-consume prompt (F5.4) appears as top banner (ai-soft, teal): "Cooked Pasta for 4 — deduct ingredients?" + Confirm/Edit.

### 7.10 Calendar

Header + view switcher TabBar (Month / Week / Day) → month grid of CalendarCells (turmeric dots, saffron today ring per locked mapping) → selected-day agenda: meal slot cards (slot Overline "DINNER", recipe title, servings, inventory flag `TriangleAlert` ghee if missing/expiring items F5.3 + "Add missing to shopping" teal text-action) → drag-to-move (long-press, haptic, shadow-raised lift) → add-slot `Plus` FAB (secondary variant). Reminder bell icon per slot (saffron when active; free tier cap 3 → lock + paywall on 4th).

### 7.11 Workspace + members

**Token shift (locked):** charcoal + teal, less orange — header `darkSurface`-charcoal band even in light mode, teal accents, `Building2`/`Home` glyph. Sections: WS header (WorkspaceAvatar 64 + name + type + plan badge) → stats row (recipes · members · minutes pool MinuteMeter) → members list (member avatar circle, name, RoleBadge, trailing role-edit IconButton per RBAC) → **Invite** Button M AI-teal (`MailPlus` + "Invite by email") → pending invites section (ghee Caption "Pending", resend/revoke ghost actions) → join requests (Owner view: Accept teal / Decline ghost) → shared surfaces links (Library / Pantry / Calendar rows) → danger zone (Caption chili: leave / transfer / delete with typed confirmation, FR-7.6).

### 7.12 Inbox

Title L "Inbox" → segmented TabBar (Invites / Requests / Activity) → invite cards: WS avatar + "{Owner} invited you to join {Workspace}" Body + **Accept (AI-teal S) / Decline (ghost S)** + timestamp Caption → activity rows (system icons + text: "Your invite to Sharma Kitchen was accepted") → empty state per tab. Unread = teal left border 3-pt + bold title.

### 7.13 Community / Channel

Community feed: header + SearchBar → "Your channels" horizontal ChannelCards → feed of post cards (author avatar + name + time, text Body, recipe posts render full RecipeCard with **"Add to my recipes" Button S primary** and cook-count chip, like `Heart`/comment `MessageCircle` ghost actions) → report via overflow `Flag` (moderation, FR-12.4). Channel detail: cover + name + join state + pinned post + feed + (owner) moderation icon buttons.

### 7.14 Settings

Grouped cream cards (radius-card, section Overline headers): Profile · **Appearance (Light / Dark / System — see §9)** · Language (`Languages`, opens picker §7.1) · Units (Metric/Imperial) · Plan & usage (plan badge, MinuteMeter expanded, message/agent caps, Manage subscription) · Memory (retention, category Toggles, "Forget everything" destructive with confirm) · Privacy & Vault (E2E status `Lock` teal, recovery phrase) · Notifications · About. Workspaces & Security rows use teal icons (locked mapping).

### 7.15 Paywall (full screen)

Triggered by cap events. Top: PaywallCard hero per §6.19 with **context line** naming the exact cap ("You've used your 30 free Partner minutes this month") → add-on escape hatch first (₹99 +60 min — secondary button) → plan comparison → yearly-default price toggle (turmeric "save 28%" badge) → primary gradient CTA "Upgrade to Pro" → restore purchase ghost + DPDP/terms Captions. Dismiss `X` top-left (delayed 2 s on first-ever show, immediate thereafter).

---

## 8. Motion & Haptics

Durations: micro 100–200 ms, standard 250–350 ms, hero ≤500 ms. Curves: Reanimated `withSpring({ damping: 15, stiffness: 150 })` default; ease-out cubic for exits. Haptics via `expo-haptics`.

| Moment | Motion | Haptic |
|---|---|---|
| **Task complete tick** (FR-3.7) | Checkbox: circle fills herb 120 ms → `Check` path draws (stroke-dash 150 ms) → whole badge scale 0.6→1.1→1.0 spring 180 ms → row title strike-through 200 ms | `notificationAsync(Success)` |
| Auto-complete (AI) | Same tick + 400 ms `ai-soft` row flash | `impactAsync(Light)` (distinct from user tap) |
| **Mic pulse** | Ring scale 1.0→1.25, opacity 0.5→0, **1.2 s ease-in-out infinite**, teal | light impact on open/close |
| Sheet present | spring up (damping 20), backdrop fade 200 ms | none |
| Toast in/out | slide-up 12 pt + fade 250 ms | none (error toast: `notificationAsync(Warning)`) |
| FAB press | scale 0.92 spring back | `impactAsync(Medium)` |
| Card press | scale 0.98, 100 ms | none |
| Calendar drag | lift shadow-raised + scale 1.03; drop snap spring | `impactAsync(Light)` on pick-up/drop |
| Timer expiry | badge flips chili + 1-time scale 1.15 bounce | `notificationAsync(Warning)` + push |
| Paywall cap trigger | meter fills to chili then card slides in | none |
| Tick (user checkbox) | as task-complete but 120 ms | `impactAsync(Light)` |

**Reduce-Motion policy (`AccessibilityInfo.isReduceMotionEnabled`):** replace all springs/pulses with 150 ms opacity fades; mic pulse becomes a static teal ring + Caption "Listening"; tick animation becomes instant state change (haptics still fire — haptics are not motion). Parallax, auto-scroll, and streaming-text reveal are disabled.

---

## 9. Dark Mode Policy

1. **Live Partner session is dark-first, always.** It renders the dark theme regardless of app setting (locked §2.5): dim kitchens, OLED power, and camera-preview legibility demand it. This is a *session-level* theme override, not a user setting — wrap the session navigator in its own theme provider forced to `dark`.
2. **Rest of app:** user setting in Settings → Appearance: **Light (default) / Dark / System**. Dark mode is a first-class theme, not an inversion — every component spec above lists dark tokens.
3. **OLED-true backgrounds:** dark `bg` is `#0C0A09` (near-black warm), surfaces are elevated with lighter fills (`#1C1917`, `#292524`) and borders instead of shadows — never pure `#000` (smearing on scroll) and never dark-gray-on-dark-gray without the elevation ramp.
4. **Dark accent shift:** saffron → `#FB923C` (brighter ember, keeps ≥4.5:1 on dark bg for large/bold), teal → `#2DD4BF`. Status colors (herb/ghee/chili) are reused unchanged — verified ≥3:1 on `#0C0A09` for icon+label use (§10).
5. **Photography in dark mode:** images get a 8% black overlay to reduce glare; scrims on photos deepen to 60%.
6. **Gradients in dark:** primary/AI gradients unchanged (already bright); headers use the locked dark-hero gradient `#1C1917 → #7C2D12`.

---

## 10. Accessibility

Target: **WCAG 2.1 AA** across core flows (PRD §10).

### 10.1 Contrast table for locked pairs (computed)

| Foreground | Background | Ratio | WCAG AA normal text (4.5) | AA large/bold ≥14pt (3.0) | Verdict & rule |
|---|---|---|---|---|---|
| `#E85D04` saffron | `#FFFFFF` white | **≈3.5:1** | ✗ | ✓ | Saffron text on white: **large (≥17 pt) or bold ≥14 pt only** — e.g. active tab labels (bold), numerals. Never small saffron labels. |
| `#FFFFFF` white | `#E85D04` saffron | **≈3.5:1** | ✗ | ✓ | Button labels on saffron must be **600 weight, ≥14 pt** (all Button specs comply). |
| `#FFFFFF` white | `#BB4D00` tandoor clay | **≈5.0:1** | ✓ | ✓ | **For small saffron-family text, darken to `#BB4D00`** — this is `primaryText` in tokens.ts. Use it for links, captions, meta in saffron tone. |
| `#BB4D00` | `#FFFBF7` flour | **≈4.9:1** | ✓ | ✓ | Safe for any size. |
| `#1C1917` cast iron | `#FFFBF7` flour | **≈17.1:1** | ✓ | ✓ | Body text rule (locked) — always safe. |
| `#1C1917` | `#FFFFFF` | **≈17.6:1** | ✓ | ✓ | |
| `#57534E` cocoa | `#FFFBF7` flour | **≈7.5:1** | ✓ | ✓ | Meta/secondary safe at all sizes. |
| `#0F766E` teal | `#FFFFFF` | **≈5.5:1** | ✓ | ✓ | Teal text safe at all sizes. |
| `#FFFFFF` | `#0F766E` teal | **≈5.5:1** | ✓ | ✓ | AI button labels safe at all sizes. |
| `#0F766E` | `#E6F4F1` ai-soft | **≈4.6:1** | ✓ | ✓ | Teal on AI bubbles safe. |
| `#FFFFFF` | `#F4A261` turmeric | **≈2.1:1** | ✗ | ✗ | **Never white text on turmeric.** Use cast iron (`#1C1917` on turmeric ≈ 8.5:1 ✓). |
| `#16A34A` herb | `#FFFFFF` | **≈3.3:1** | ✗ | ✓ | Herb for icons/dots/bold labels only; body-size status text uses bold ≥14 pt + soft-tint bg. |
| `#D97706` ghee | `#FFFFFF` | **≈3.2:1** | ✗ | ✓ | Same rule as herb. |
| `#DC2626` chili | `#FFFFFF` | **≈4.8:1** | ✓ | ✓ | Chili text safe at all sizes. |
| `#0284C7` steam | `#FFFFFF` | **≈4.1:1** | ✗ | ✓ | Info: bold ≥14 pt or icon usage. |
| `#FAFAF9` | `#0C0A09` dark bg | **≈18.9:1** | ✓ | ✓ | Dark body safe. |
| `#A8A29E` | `#0C0A09` | **≈8.6:1** | ✓ | ✓ | Dark secondary safe. |
| `#FB923C` dark primary | `#0C0A09` | **≈8.8:1** | ✓ | ✓ | Dark-mode saffron text/icons safe at all sizes. |
| `#1C1917` | `#FB923C` | **≈8.6:1** | ✓ | ✓ | Dark-mode primary button labels (dark text on ember). |
| `#2DD4BF` dark teal | `#0C0A09` | **≈10.6:1** | ✓ | ✓ | Dark AI accents safe. |
| `#FFFFFF` | `rgba(0,0,0,0.70)` scrim | **≥11:1** (over imagery, worst case) | ✓ | ✓ | Subtitle rule (locked) — always safe. |

### 10.2 Touch targets

Minimum 44×44 pt everywhere (iOS HIG / Android 48 dp). Visuals smaller than 44 pt (checkbox 28, dots, icon glyphs) get `hitSlop={{ top:8, bottom:8, left:8, right:8 }}` minimum. Live-session controls are oversized by design (mic 80, End Recipe h 52) — wet-hand rule.

### 10.3 Dynamic type

Respect OS font scaling for all text up to 130%; at >130% only Body/Caption continue scaling, chrome (tab labels, badges) clamps. Layouts must survive 200% Body: rows grow vertically, never truncate below 2 lines for titles; subtitle overlay grows to 3 lines at max scale. Test: iOS "Larger Accessibility Sizes" mid-step + Android 1.3×.

### 10.4 Icon + label rule (locked)

Status is never color-only: expired = `OctagonAlert` + "Expired" text; expiring = `TriangleAlert` + "N days left"; in-stock = `CircleCheck` + label; selected chip = check glyph + fill; active tab = color + weight change. Applies in both themes and for colorblind users (deuteranopia: herb vs chili distinguished by icon shape always).

### 10.5 Screen readers & session a11y

- Full VoiceOver/TalkBack on core flows (PRD §10): every IconButton has `accessibilityLabel`; task list items announce "task 3 of 6, Add spices, in progress"; timers announce remaining time on focus.
- Live session: subtitles always available (locked); AI speech is also surfaced as live-region announcements for screen readers; camera preview is decorative (`accessibilityElementsHidden`).
- Focus order in live session: subtitles → current task → mic → End Recipe.

---

## 11. Localization Design Rules (F9)

1. **Indic script line-heights.** Devanagari, Tamil, Telugu, Bengali, Kannada, Malayalam, Gujarati, Gurmukhi scripts need taller line boxes: multiply all §3.2 line-heights by **1.3×** (e.g., Body 14/20 → 14/26) when the active locale's script is Indic. Implement as a per-locale `lineHeightScale` in the text primitive, not per-screen overrides.
2. **Font switching.** Script-matched families per §3.1 (Mukta for Devanagari; Noto Sans family for other Indic scripts), mapped 1:1 to Inter weights so metrics stay stable. Fraunces display headings fall back to the Indic SemiBold.
3. **RTL (Arabic/Urdu).** Full layout mirroring via `I18nManager`: directional icons flip (`ChevronRight`, `ArrowLeft`, send, `SquarePen`); non-directional icons do not (timers, mic, food glyphs, checkmarks); progress bars and the cap meter fill right-to-left; BottomNav order mirrors; FAB stays centered. Test with pseudo-RTL in CI (PRD §10).
4. **Text expansion.** German/Indic strings run 30–40% longer than English: buttons wrap to 2 lines before truncating; chips ellipsis at 1 line; Title M allows 2 lines everywhere; never fix row heights below content.
5. **Ingredient-name truncation (F9.3).** Localized ingredient names (e.g., "प्याज़", "வெங்காயம்") render at full Body size; truncate with tail ellipsis only after 2 lines in recipe lists / 1 line in InventoryRow; quantity + unit always stays visible (numerals + unit are never truncated — truncate the name, not the quantity). Long names get full text on long-press tooltip.
6. **Numerals & units.** Quantities use Western Arabic numerals with tabular figures across all locales (kitchen consistency); units localize ("कटोरी"/katori, FR-9.4) and never abbreviate below 2 chars. Dates/times per locale (`Intl` formatters); the 24-h "7:40 pm" style follows device locale.
7. **Code-mixed speech.** Subtitles may mix scripts mid-sentence (Hinglish): the subtitle renderer must not break words at script boundaries and uses the dominant script's line-height.
8. **No compound truncation of proper nouns:** recipe titles never truncate mid-word with "…" shorter than 4 characters of the final word; prefer 2-line wrap.

---

## Appendix A — Build checklist for the theme

1. `packages/config/src/theme/tokens.ts` — copy §2.6 verbatim.
2. `packages/config/tailwind-preset.ts` — copy §2.7; wire into `apps/mobile/tailwind.config.js` presets.
3. Load fonts per §3.1 in root layout; block splash until loaded.
4. Create `Text` primitive applying font family, scale, tabular-nums prop, and per-locale `lineHeightScale` (§11.1) — all components use it.
5. Create `ThemeProvider` with `light`/`dark` token objects + session-level forced-dark override (§9.1).
6. Build components in §6 order: Button → IconButton → Chip → Input → Card → Sheet → rest. Each with the four standard states and both themes.
7. Register lucide-react-native; icons only from §5.1 mapping.
8. Enable `ReduceMotion` guard in the animation utilities (§8).

*Cross-references: features → `01-PRD.md`; flows → `08-User-Flows.md`; AI session behavior → `09-AI-System-Design.md`; RBAC surfaces → `10-Security-RBAC-E2E.md`.*
