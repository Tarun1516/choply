// Web document surfaces (no-op on iOS/Android).
//
// On the web, the parts of the page the app does not draw still carry the
// design: text selection, the caret, the focus ring and the scrollbar all ship
// with browser defaults that belong to no design system (a blue selection, a
// black caret, a white scrollbar). This injects one stylesheet that themes
// them from the same palette the app renders with.
//
import { useEffect } from 'react';
import { Platform } from 'react-native';
import { useTheme } from '@/lib/theme/ThemeProvider';

export default function WebDocumentStyles() {
  const { mode, bg, text, primary, onPrimary, surfaceMuted, ring } = useTheme();
  useEffect(() => {
    if (Platform.OS !== 'web') return;
    const id = 'uneats-document-styles';
    const style = document.getElementById(id) ?? document.head.appendChild(Object.assign(document.createElement('style'), { id }));
    style.textContent = `
      :root { color-scheme: ${mode}; }
      html, body { background: ${bg}; color: ${text}; }
      ::selection { background: ${primary}; color: ${onPrimary}; }
      input, textarea { caret-color: ${ring}; }
      ::-webkit-scrollbar { width: 8px; height: 8px; }
      ::-webkit-scrollbar-thumb { background: ${surfaceMuted}; }
      ::-webkit-scrollbar-track { background: transparent; }
    `;
  }, [mode, bg, text, primary, onPrimary, surfaceMuted, ring]);
  return null;
}
