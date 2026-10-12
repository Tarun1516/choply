// Tailwind preset = Choply design tokens (docs/11 §2.6), sourced from
// @choply/config so token changes propagate to the app on the next gen.
// nativewind/preset is required first — withNativeWind refuses to start
// without it (nativewind 4.x).
module.exports = {
  content: ['./app/**/*.{ts,tsx}', './components/**/*.{ts,tsx}', './src/**/*.{ts,tsx}'],
  presets: [require('nativewind/preset'), require('@choply/config').tailwindPreset],
};