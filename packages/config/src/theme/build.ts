import { writeFileSync, mkdirSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { palette, light, dark, gradients, spacing, radius } from './tokens';

// Generates apps/mobile/lib/theme/tokens.ts from the locked design tokens.
// This is the single source of truth — do not hand-edit the generated file.
const generated = `// AUTO-GENERATED from @choply/config — do not hand-edit.
// Run \`pnpm gen:theme\` at the repo root to regenerate.

export const palette = ${JSON.stringify(palette, null, 2)} as const;
export const light = ${JSON.stringify(light, null, 2)} as const;
export const dark = ${JSON.stringify(dark, null, 2)} as const;
export const gradients = ${JSON.stringify(gradients, null, 2)} as const;
export const spacing = ${JSON.stringify(spacing, null, 2)} as const;
export const radius = ${JSON.stringify(radius, null, 2)} as const;

export type Theme = typeof light;
`;

const outPath = resolve(process.cwd(), '../../apps/mobile/lib/theme/tokens.ts');
mkdirSync(dirname(outPath), { recursive: true });
writeFileSync(outPath, generated, 'utf8');
console.log(`Theme tokens generated → ${outPath}`);