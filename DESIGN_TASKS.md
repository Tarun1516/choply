# design_changes.md Implementation Tasks

All items from the design audit's §21 work order, in sequence. Completed
items are verified by source + the guard/tests listed.

## Defects

- [x] **Item 1** textInverse bug — `dark.textInverse`/`onScrim` = white in both themes; `SubtitleOverlay` uses `theme.onScrim`; luminance test asserts > 0.5
- [x] **Item 6** danger button label — `Button` danger → `theme.onError`
- [x] **Item 5** contrast tokens — `secondaryText`, `warningText`; star ratings/warnings use them; `themeContrast.test.ts` walks AA pairs
- [x] **Item 8** subtitle 16 → 18pt — `typeScale.liveSubtitle` (18/500/26) in `SubtitleOverlay`
- [x] **Item 7** touch targets — Button heights 36/44/52 + `hitSlop`; minHeight 44 on tab items/icon buttons
- [x] **Item 9** reduced motion / transparency / contrast — `useAccessibilityPrefs` + usage in Button/FAB/RecipeCard/SubtitleOverlay/ThemeProvider
- [x] **Items 10–13** status glyphs (library), Alert → ConfirmDialog (session), RecipeCard photo treatment, Android ripple

## Fidelity

- [ ] **Item 14a** load Fraunces/Inter/Mukta — **blocked**: no registry access (403); fonts not vendored; system-face build stands. See `DESIGN_PLAN.md`
- [x] **Item 14b** type scale — `packages/config/src/theme/typography.ts` (§3.2) + `typeScale` usage across screens
- [x] **Item 14c** tabular numerals — `fontVariant: ['tabular-nums']` on timers/quantities/session minute meter
- [x] **Item 18** four tabs + centre Cook FAB — `app/(tabs)/_layout.tsx` (incl. recipe picker sheet)
- [x] **Item 17** lucide-react-native + `Icon` wrapper — installed and used
- [x] **Item 19** Button gradient/AI variants; RecipeCard photo treatment; Chip/Input/SubtitleOverlay anatomy — done
- [x] **Item 15** spacing 4-pt grid — `spacing` tokens + `scripts/check-spacing.ts` guard (0 violations)
- [x] **Item 16** radius + elevation tokens — `radius`/`elevation`/`elevationFor` + applied to cards/FAB/Button
- [x] **Item 20** motion + haptics — `lib/haptics.ts`, pressed scale 0.97, Reduce Motion honoured
- [x] **Item 2** Dynamic Type — `AppText` (clamp 1.3/1.6, scaling on) — after 14b

## Verification

- [x] typecheck api + mobile
- [x] tests: mobile 555, api 589, shared 187, theme/a11y 74
- [x] check-spacing + check-zod-coverage pass
- [ ] item 14a fonts pending registry access
