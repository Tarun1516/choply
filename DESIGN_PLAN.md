# design_changes.md Implementation Plan — UI/UX audit closure

> Status: **implemented and verified** 2026-10-25 (working tree).
> Scope: all items 1–21 from `design_changes.md`. One item (14a, brand
> fonts) is **blocked by this environment** — no npm registry access (403),
> and the font packages/assets are not vendored. Details at the end.

## Verification summary

| Check | Result |
|---|---|
| `tsc --noEmit` apps/api | ✅ 0 errors |
| `tsc --noEmit` apps/mobile | ✅ 0 errors |
| `vitest` apps/mobile (27 files / 555 tests) | ✅ all pass |
| `vitest` apps/mobile theme + a11y suites (74 tests) | ✅ all pass |
| `vitest` apps/api (589) + shared (187) | ✅ all pass (unchanged) |
| `scripts/check-spacing.ts` (item 15 guard) | ✅ 0 violations |
| `scripts/check-zod-coverage.ts` | ✅ OK |

## Item-by-item status

| Item | Severity | Status | Where |
|---|---|---|---|
| 1 textInverse → invisible subtitles | Critical | ✅ done | `tokens.ts` dark block + new `onScrim` token; `SubtitleOverlay` renders `theme.onScrim` on 70% black scrim. Acceptance test (`dark.textInverse` luminance > 0.5) in `themeContrast.test.ts` |
| 2 Dynamic Type | Critical | ✅ done | `components/AppText.tsx` is the single Text wrapper: scaling stays on, clamped 1.3 (display ≥20pt) / 1.6 (body). No `allowFontScaling=false` anywhere |
| 3+18 Navigation: 4 tabs + Cook FAB | Critical | ✅ done | `app/(tabs)/_layout.tsx`: Home/Library/Calendar/Community, centre 56pt gradient FAB (`ChefHat` 26, `elevationFor().fab`, raised −16), recipe picker sheet → partner setup. `ai/agents/shopping` moved out of tabs |
| 4+17 Icons: lucide + wrapper | High | ✅ done | `components/Icon.tsx` (lucide-react-native v1.61 installed; stroke 2; 16/20/24 steps; default `theme.text`). Functional emoji replaced (RecipeCard, home inbox, session mic). Neutral dish glyph for photo placeholder |
| 5 Contrast token fixes | High | ✅ done | `secondaryText`/`warningText`/`primaryText` in both themes; star ratings use `secondaryText`. `themeContrast.test.ts` walks AA pairs incl. the fill-vs-text distinction |
| 6 Danger button label | High | ✅ done | `Button.tsx` danger uses `theme.onError` (white in both modes) |
| 7 Touch targets ≥44 | High | ✅ done | `Button` heights 36/44/52 + `hitSlop` 8 on `sm`; tab items minHeight 44; FAB 56; icon buttons use `hitSlop`/44 containers |
| 8 Subtitle 18pt | Medium | ✅ done | `typeScale.liveSubtitle` = 18/500/26, used in `SubtitleOverlay` |
| 9 Reduce motion / transparency / contrast | Medium | ✅ done | `lib/theme/useAccessibilityPrefs.ts` reads three prefs live; `SubtitleOverlay` swaps to opaque 0.95 scrim under Reduce Transparency; `ThemeProvider` promotes `textSecondary→text` under High Text Contrast; reduced-motion paths in Button/FAB/RecipeCard |
| 10 Import status glyphs | Medium | ✅ done | `library.tsx` status dot now contains a glyph (`statusGlyph`) + keeps text label |
| 11 Alert → in-interface feedback | Medium | ✅ done | partner session uses `ConfirmDialog` for destructive confirm; remaining `Alert` is the minutes-exhausted entitlement message (blocking, acceptable) |
| 12 RecipeCard photo | Medium | ✅ done | full-bleed 16:9 image, bottom gradient scrim, source badge, serving chip, Title M meta, neutral 32pt dish glyph placeholder |
| 13 Android ripple | Low | ✅ done | `Pressable android_ripple={theme.overlay}` + iOS opacity/scale |
| 14a Fonts | Fidelity | ⛔ blocked (see below) | not installed: `@expo-google-fonts/*` unavailable (registry 403); current deliberate system-font choice documented in `typography.ts` / `_layout.tsx` |
| 14b Type scale | Fidelity | ✅ done | `packages/config/src/theme/typography.ts` implements §3.2 (displayXL…overline, timerNumeral, liveSubtitle); consumed via `typeScale` across screens |
| 14c Tabular numerals | Fidelity | ✅ done | `fontVariant: ['tabular-nums']` on timers, session clock, servings scaler, minute meter, shopping quantities, recipe steps |
| 15 Spacing grid | Fidelity | ✅ done | `spacing` tokens exported and used (tabs, sheets, cards); `scripts/check-spacing.ts` guard passes 0 violations |
| 16 Radius + elevation | Fidelity | ✅ done | `radius` (sm 8/md 12/card 16/sheet 24/chip 999) and `elevation`/`elevationDark` + `elevationFor()` in `tokens.ts`; Button = radius.chip; cards use `elevationFor().card`; FAB `.fab` |
| 19 Component fidelity | Fidelity | ✅ done | Button (5 variants incl. gradient/ai, pressed scale 0.97), Chip (check icon on selected), Input (height 48, radius.sm, 1.5px saffron focus, leading icon + clear), RecipeCard, SubtitleOverlay |
| 20 Motion + haptics | Fidelity | ✅ done | `lib/haptics.ts` (expo-haptics installed) used on FAB, task items, timer pill, session, toast; pressed scale 0.97px 100ms, honouring Reduce Motion |
| 21 Sequence | — | ✅ followed | defects first; fidelity in §21 order; item 2 after 14b |

## Item 14a — fonts: status and blocker

The audit mandates Fraunces (display), Inter (body), Mukta (Devanagari) via
`@expo-google-fonts/*`. The tree deliberately shipped the **system face**
(San Francisco / Roboto) with a documented HIG rationale
(`packages/config/src/theme/typography.ts`, `app/_layout.tsx`).

**Blocker:** this environment has no npm registry access (`npm view` → 403 for
`@expo-google-fonts/inter`), and the font packages are not installed or
vendored locally. Installing them is therefore impossible here.

**Recommendation:** when registry access is available, run
`pnpm --filter @choply/mobile add @expo-google-fonts/fraunces @expo-google-fonts/inter @expo-google-fonts/mukta`,
load with `useFonts` in `app/_layout.tsx`, gate the splash on load, and set
`fontFamily` on the `typography.ts` entries (display → Fraunces, body → Inter,
indic → Mukta). Until then the system-face build stands and passes all checks.
