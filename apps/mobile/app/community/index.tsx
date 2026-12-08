// /community is served by the tab screen at app/(tabs)/community.tsx.
//
// This file used to be a second, older channel-directory screen. Both files
// defined the same route, so the directory version shadowed the tab screen for
// deep links (the dock tap showed one UI, `/community` another). A re-export
// keeps one implementation: the Discord/Slack-shaped hub with inline creation.
export { default } from '../(tabs)/community';
