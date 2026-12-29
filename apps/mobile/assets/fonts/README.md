# Vendored fonts

**JetBrains Mono** (Regular, SemiBold, Bold) is the app face. SIL Open Font
License 1.1; see `JetBrainsMono-LICENSE.txt`.

**Noto Sans Tamil** covers the Tamil block, which JetBrains Mono does not. SIL
Open Font License 1.1.

The files are vendored so the app never blocks its first paint on a network
fetch. Map any new weight in `lib/theme/type.ts`.
