# Choply — Design System & UI Specifications

**Version:** 1.0  
**Date:** July 24, 2026  

---

## 1. Design Philosophy

Choply's design philosophy centers on **warmth, appetite, and trust**. The interface should feel like a kitchen companion — inviting, functional, and reliable. Every design decision considers the context: users may have flour on their hands, be in dim lighting, or need quick glances while cooking.

### 1.1 Core Principles

1. **Appetite-First**: Colors and imagery should stimulate appetite and cooking desire
2. **Kitchen-Ready**: Large touch targets, high contrast, voice-first options
3. **Cultural Warmth**: Reflect Indian culinary heritage while being globally accessible
4. **AI Transparency**: Clear indicators when AI is thinking, listening, or responding
5. **Progressive Disclosure**: Simple by default, powerful when needed

---

## 2. Color System

### 2.1 Light Mode Colors

| Token | Hex | RGB | Usage |
|-------|-----|-----|-------|
| **Primary** | `#E85D04` | 232, 93, 4 | Main CTAs, active tabs, brand accent |
| **Primary Dark** | `#BB4D00` | 187, 77, 0 | Pressed states, gradients |
| **Primary Soft** | `#FFF0E6` | 255, 240, 230 | Light backgrounds, chips, selected rows |
| **Secondary** | `#F4A261` | 244, 162, 97 | Secondary buttons, highlights, badges |
| **AI Accent** | `#0F766E` | 15, 118, 110 | AI chat, agent hub, live session indicator |
| **AI Soft** | `#E6F4F1` | 230, 244, 241 | AI message bubbles, partner panel |
| **Background** | `#FFFBF7` | 255, 251, 247 | App background (warm white) |
| **Surface** | `#FFFFFF` | 255, 255, 255 | Cards, sheets, dialogs |
| **Surface Muted** | `#F5EDE6` | 245, 237, 230 | Input fills, inventory sections |
| **Text Primary** | `#1C1917` | 28, 25, 23 | Headings, body text |
| **Text Secondary** | `#57534E` | 87, 83, 78 | Meta text, timestamps, subtitles |
| **Text Inverse** | `#FFFFFF` | 255, 255, 255 | Text on primary buttons |
| **Border** | `#E7E0D8` | 231, 224, 216 | Dividers, card borders |
| **Success** | `#16A34A` | 22, 163, 74 | Task complete, in stock |
| **Warning** | `#D97706` | 217, 119, 6 | Low stock, expiring soon |
| **Error** | `#DC2626` | 220, 38, 38 | Expired, safety warning |
| **Info** | `#0284C7` | 2, 132, 199 | Neutral info |

### 2.2 Dark Mode Colors (Kitchen/Night Cook)

| Token | Hex | Usage |
|-------|-----|-------|
| **Background** | `#0C0A09` | App background |
| **Surface** | `#1C1917` | Cards, sheets |
| **Surface Elevated** | `#292524` | Elevated cards, dialogs |
| **Primary** | `#FB923C` | CTAs (brighter for OLED) |
| **AI Accent** | `#2DD4BF` | AI elements |
| **Text Primary** | `#FAFAF9` | Headings, body |
| **Text Secondary** | `#A8A29E` | Meta text |
| **Border** | `#44403C` | Dividers |

### 2.3 Gradients

```css
/* Brand gradient - hero sections, splash */
--gradient-primary: linear-gradient(135deg, #E85D04 0%, #F4A261 100%);

/* AI gradient - agent hub, AI features */
--gradient-ai: linear-gradient(135deg, #0F766E 0%, #14B8A6 100%);

/* Dark hero - onboarding, premium features */
--gradient-dark: linear-gradient(135deg, #1C1917 0%, #7C2D12 100%);

/* Subtle background */
--gradient-subtle: linear-gradient(180deg, #FFFBF7 0%, #FFF0E6 100%);
```

### 2.4 Semantic Color Usage

| Screen/Feature | Primary Color | Accent | Notes |
|----------------|--------------|--------|-------|
| Home / Recipes | Saffron `#E85D04` | Turmeric `#F4A261` | Food photography full-bleed |
| Start Cooking Partner | Saffron `#E85D04` | — | Strong primary CTA |
| Live Partner Session | Dark mode default | Teal `#0F766E` | Mic pulse, high-contrast subtitles |
| AI Discovery / Agents | Teal `#0F766E` | Saffron `#E85D04` | AI soft bubbles |
| Inventory | — | Herb `#16A34A` / Ghee `#D97706` / Chili `#DC2626` | Status colors |
| Workspaces / Security | Charcoal + Teal | — | Trust, less playful |
| Calendar | Turmeric `#F4A261` | Saffron `#E85D04` | Dots for planned meals |

---

## 3. Typography

### 3.1 Font Family

**Primary**: Inter (Google Fonts)
- Weights: Regular (400), Medium (500), SemiBold (600), Bold (700)
- Fallback: system-ui, -apple-system, sans-serif

**Indian Language Support**: Noto Sans (for Indic scripts)
- Loaded dynamically based on selected language

### 3.2 Type Scale

| Token | Size | Line Height | Weight | Letter Spacing | Usage |
|-------|------|-------------|--------|----------------|-------|
| Display | 36px | 44px | 700 | -0.5px | Splash screen, onboarding |
| H1 | 28px | 36px | 700 | -0.3px | Screen titles |
| H2 | 24px | 32px | 600 | -0.2px | Section headers |
| H3 | 20px | 28px | 600 | -0.1px | Card titles |
| H4 | 18px | 26px | 600 | 0px | Subsection titles |
| Body Large | 16px | 24px | 400 | 0px | Primary body text |
| Body | 14px | 22px | 400 | 0px | Secondary body |
| Caption | 12px | 18px | 500 | 0.2px | Labels, timestamps |
| Overline | 11px | 16px | 600 | 0.5px | Tags, badges |
| Button | 16px | 24px | 600 | 0.3px | Button labels |

### 3.3 Typography Rules

- Body text always **Cast Iron `#1C1917`** on **Flour `#FFFBF7`**
- CTA text always **White `#FFFFFF`** on **Saffron `#E85D04`**
- Live session subtitles: **White text + 70% black scrim** (not colored text)
- Don't rely on red alone for expired — pair with icon + label
- Minimum touch target: 44x44dp

---

## 4. Spacing System

### 4.1 Base Unit: 4px

| Token | Value | Usage |
|-------|-------|-------|
| xs | 4px | Tight padding, icon gaps |
| sm | 8px | Small gaps, inline spacing |
| md | 16px | Standard padding, card gaps |
| lg | 24px | Section padding, large gaps |
| xl | 32px | Screen padding, major sections |
| 2xl | 48px | Hero sections, large spacing |
| 3xl | 64px | Page breaks, major divisions |

### 4.2 Layout Grid

- **Mobile**: 4-column grid, 16px margins, 12px gutters
- **Tablet**: 8-column grid, 24px margins, 16px gutters
- **Max width**: 600px for content (readable line length)

---

## 5. Component Specifications

### 5.1 Buttons

**Primary Button**
```
Background: #E85D04
Text: #FFFFFF
Border Radius: 12px
Padding: 16px 24px
Font: Button (16px, 600)
Shadow: 0 2px 8px rgba(232, 93, 4, 0.3)
Pressed: #BB4D00
Disabled: #E7E0D8 (bg), #A8A29E (text)
```

**Secondary Button**
```
Background: transparent
Border: 2px solid #E85D04
Text: #E85D04
Border Radius: 12px
Padding: 14px 24px
Font: Button (16px, 600)
Pressed: #FFF0E6 fill
```

**AI Button**
```
Background: #0F766E
Text: #FFFFFF
Border Radius: 12px
Padding: 16px 24px
Font: Button (16px, 600)
Icon: Sparkle/AI icon (left)
Shadow: 0 2px 8px rgba(15, 118, 110, 0.3)
```

### 5.2 Cards

**Recipe Card**
```
Background: #FFFFFF
Border Radius: 16px
Padding: 0 (image) + 16px (content)
Shadow: 0 2px 12px rgba(0, 0, 0, 0.08)
Image Border Radius: 16px 16px 0 0
Image Height: 180px
```

**AI Chat Bubble**
```
User Bubble:
  Background: #E85D04
  Text: #FFFFFF
  Border Radius: 16px 16px 4px 16px
  Padding: 12px 16px
  Max Width: 80%

AI Bubble:
  Background: #E6F4F1
  Text: #1C1917
  Border Radius: 16px 16px 16px 4px
  Padding: 12px 16px
  Max Width: 80%
  Border Left: 3px solid #0F766E
```

### 5.3 Input Fields

**Text Input**
```
Background: #F5EDE6
Border: 1px solid #E7E0D8
Border Radius: 12px
Padding: 14px 16px
Font: Body Large (16px)
Placeholder: #A8A29E
Focus Border: #E85D04
Error Border: #DC2626
```

**Voice Input Button**
```
Size: 64px x 64px
Background: #E85D04
Icon: Microphone
Border Radius: 32px (circle)
Shadow: 0 4px 16px rgba(232, 93, 4, 0.4)
Active State: Pulsing animation, #BB4D00
```

### 5.4 Cooking Partner UI

**Camera View**
```
Full Screen
Aspect Ratio: 16:9 (landscape) or 9:16 (portrait)
Border Radius: 0 (full bleed)
Overlay: Subtle gradient from bottom (for controls)
Recording Indicator: Red dot + timer, top-left
```

**Subtitle Display**
```
Position: Bottom 20%
Background: rgba(0, 0, 0, 0.7) (scrim)
Text: #FFFFFF
Font: Body Large (16px), centered
Padding: 12px 24px
Max Width: 90%
Border Radius: 8px
```

**Task List**
```
Position: Right side overlay (or bottom sheet)
Background: rgba(28, 25, 23, 0.85)
Border Radius: 12px
Padding: 16px
Width: 280px

Task Item:
  Completed: ✅ + strikethrough text
  Current: ⏳ + bold text + accent border
  Pending: ⬜ + muted text
```

### 5.5 Status Indicators

**Inventory Status**
```
In Stock: 🟢 #16A34A
Low Stock: 🟡 #D97706
Out of Stock: 🔴 #DC2626
Expired: 🔴 #DC2626 + strikethrough
Expiring Soon: 🟡 #D97706 + clock icon
```

**AI Status**
```
Listening: Pulsing teal circle + "Listening..."
Thinking: Spinning sparkle + "Thinking..."
Speaking: Sound wave animation + subtitle text
Idle: Microphone icon, ready state
```

---

## 6. Animation & Motion

### 6.1 Principles

- **Purposeful**: Every animation guides attention or provides feedback
- **Performant**: 60 FPS minimum, use Reanimated for complex animations
- **Consistent**: Same easing curves throughout
- **Accessible**: Respect `prefers-reduced-motion`

### 6.2 Easing Curves

```
Standard: cubic-bezier(0.4, 0.0, 0.2, 1) - 300ms
Enter: cubic-bezier(0.0, 0.0, 0.2, 1) - 200ms
Exit: cubic-bezier(0.4, 0.0, 1, 1) - 150ms
Bounce: cubic-bezier(0.34, 1.56, 0.64, 1) - 400ms (for celebrations)
```

### 6.3 Key Animations

| Animation | Duration | Easing | Description |
|-----------|----------|--------|-------------|
| Screen Transition | 300ms | Standard | Slide from right |
| Modal Open | 250ms | Enter | Slide up + fade |
| Modal Close | 200ms | Exit | Slide down + fade |
| Button Press | 100ms | Standard | Scale to 0.96 |
| Card Hover | 200ms | Standard | Elevate shadow |
| AI Pulse | 1500ms | Ease-in-out | Infinite pulse when listening |
| Task Complete | 400ms | Bounce | Checkmark + strikethrough |
| Loading Skeleton | 1200ms | Ease-in-out | Shimmer effect |
| Success Celebration | 600ms | Bounce | Confetti or scale bounce |

### 6.4 Cooking Partner Animations

```
Mic Active:
  - Pulsing rings (3 rings, staggered)
  - Color: Teal #0F766E
  - Duration: 1.5s loop

AI Speaking:
  - Sound wave bars (5 bars)
  - Animate height randomly
  - Color: Teal #0F766E

Step Complete:
  - Task item slides left
  - Checkmark scales in with bounce
  - Next item highlights
  - Duration: 400ms

Substitution Applied:
  - Flash highlight on changed ingredient
  - Smooth transition to updated steps
  - Toast: "Recipe updated!"
```

---

## 7. Iconography

### 7.1 Icon Set

**Primary**: Phosphor Icons (react-native-phosphor)
- Weight: Regular (default), Bold (active states)
- Size: 24px (default), 20px (compact), 32px (hero)

### 7.2 Icon Mapping

| Feature | Icon | Weight |
|---------|------|--------|
| Home | House | Regular |
| Recipes | BookBookmark | Regular |
| Cooking Partner | ChefHat | Bold (active) |
| Calendar | CalendarBlank | Regular |
| Inventory | Package | Regular |
| Community | Users | Regular |
| AI Chat | Sparkle | Bold |
| Profile | User | Regular |
| Settings | Gear | Regular |
| Add | Plus | Bold |
| Save | Bookmark | Bold (saved) |
| Share | ShareNetwork | Regular |
| Voice | Microphone | Bold (active) |
| Camera | Camera | Regular |
| Timer | Timer | Regular |
| Delete | Trash | Regular |
| Edit | Pencil | Regular |
| Close | X | Bold |
| Check | Check | Bold |
| Search | MagnifyingGlass | Regular |
| Filter | Faders | Regular |
| Sort | ArrowsDownUp | Regular |
| Notification | Bell | Regular |
| Inbox | Tray | Regular |
| Lock | LockKey | Regular |
| Unlock | LockKeyOpen | Regular |
| Star | Star | Fill (rated) |
| Heart | Heart | Fill (liked) |
| Shopping Cart | ShoppingCart | Regular |
| Barcode | Barcode | Regular |
| Scan | Scan | Regular |
| AI Agent | Robot | Bold |
| Nutrition | Apple | Regular |
| Budget | CurrencyDollar | Regular |
| Learning | GraduationCap | Regular |
| Event | Confetti | Regular |
| Kitchen | Oven | Regular |

---

## 8. Responsive Design

### 8.1 Breakpoints

| Name | Width | Target |
|------|-------|--------|
| Mobile | < 480px | Phones |
| Tablet | 480-768px | Large phones, small tablets |
| Desktop | > 768px | iPad, web |

### 8.2 Adaptations

**Mobile (Default)**
- Bottom tab navigation
- Full-width cards
- Single column layout
- Bottom sheets for modals

**Tablet**
- Side navigation (optional)
- 2-column recipe grid
- Split view for cooking partner
- Larger touch targets

**Desktop (Web)**
- Left sidebar navigation
- 3-column layout
- Hover states enabled
- Keyboard shortcuts

---

## 9. Accessibility Specifications

### 9.1 Color Contrast

| Combination | Ratio | Pass |
|-------------|-------|------|
| White on Saffron | 4.6:1 | AA |
| Cast Iron on Flour | 15.8:1 | AAA |
| Cast Iron on White | 16.1:1 | AAA |
| Text Secondary on Flour | 5.9:1 | AA |
| AI Accent on White | 5.2:1 | AA |

### 9.2 Touch Targets

| Element | Minimum Size | Ideal Size |
|---------|-------------|-----------|
| Buttons | 44x44dp | 48x48dp |
| Icons | 44x44dp | 48x48dp |
| List Items | 48dp height | 56dp height |
| Input Fields | 48dp height | 56dp height |
| Cooking Controls | 56x56dp | 64x64dp |

### 9.3 Screen Reader

- All images have descriptive alt text
- Decorative images marked as `accessibilityRole="none"`
- Dynamic content announces changes
- Form errors linked to inputs
- Navigation landmarks properly labeled

---

## 10. Asset Specifications

### 10.1 App Icon

| Size | Purpose |
|------|---------|
| 1024x1024 | App Store |
| 512x512 | Play Store |
| 180x180 | iOS Home Screen |
| 192x192 | Android Launcher |
| 120x120 | iOS Spotlight |
| 80x80 | iOS Settings |

**Design**: Simplified chef hat or chopsticks in Saffron `#E85D04` on warm white background

### 10.2 Splash Screen

| Size | Purpose |
|------|---------|
| 1284x2778 | iPhone 14 Pro Max |
| 1179x2556 | iPhone 14 Pro |
| 1080x2400 | Android (various) |

**Design**: Brand logo centered, gradient background (Primary gradient), minimal

### 10.3 Onboarding Illustrations

| Screen | Description |
|--------|-------------|
| 1 | Person browsing recipes on phone, social media icons floating |
| 2 | Person cooking with AI assistant, voice waves, camera view |
| 3 | Family enjoying meal together, calendar, shopping list |

Style: Flat illustration, warm colors, diverse representation

---

## 11. Dark Mode Specifications

### 11.1 Automatic Switching

- Follow system preference by default
- Manual toggle in settings
- Cooking Partner always starts in dark mode

### 11.2 Dark Mode Rules

| Element | Light | Dark |
|---------|-------|------|
| Background | `#FFFBF7` | `#0C0A09` |
| Card | `#FFFFFF` | `#1C1917` |
| Text | `#1C1917` | `#FAFAF9` |
| Primary Button | `#E85D04` | `#FB923C` |
| AI Elements | `#0F766E` | `#2DD4BF` |
| Borders | `#E7E0D8` | `#44403C` |
| Input Background | `#F5EDE6` | `#292524` |

### 11.3 Image Handling

- Recipe images: Add subtle dark overlay (20% black) in dark mode
- UI icons: Invert colors or use adaptive tints
- User avatars: No change

---

## 12. Micro-interactions

### 12.1 Feedback Patterns

| Action | Feedback |
|--------|----------|
| Tap button | Scale 0.96, haptic light |
| Long press | Haptic medium, context menu |
| Swipe right | Reveal actions, haptic light |
| Pull to refresh | Spinner + haptic light |
| Save recipe | Heart fill animation + haptic medium |
| Complete step | Check bounce + haptic medium |
| Error | Shake + haptic heavy + toast |
| Success | Scale bounce + haptic medium + toast |
| AI listening | Pulse animation + subtle haptic |
| Timer complete | Alarm sound + haptic heavy + notification |

### 12.2 Haptic Patterns

| Pattern | Usage |
|---------|-------|
| Light | Button taps, navigation |
| Medium | Save, complete, important actions |
| Heavy | Errors, timer complete, warnings |
| Success | Achievement, recipe complete |
| Warning | Low stock, expiry alerts |
