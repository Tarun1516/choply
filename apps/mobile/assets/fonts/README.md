# Vendored fonts

**Inter** — Copyright (c) 2016 The Inter Project Authors, licensed under the
SIL Open Font License 1.1. Full licence text: https://openfontlicense.org

Two weights are vendored (`Inter-Regular.otf`, `Inter-SemiBold.otf`) so the app
never blocks its first paint on a network fetch. If you add a weight, add it
here and map it in `lib/theme/type.ts`; do not let a screen reference a family
name that is not in `fontFamily`.
