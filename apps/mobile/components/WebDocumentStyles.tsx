// Web document surfaces (no-op on iOS/Android).
//
// On the web, the parts of the page the app does not draw still carry the
// design: text selection, the caret, the focus ring and the scrollbar all ship
// with browser defaults that belong to no design system (a blue selection, a
// black caret, a white scrollbar). This injects one stylesheet that themes
// them from the same palette the app renders with.
//
// Values mirror lib/theme/tokens.ts (light). They are repeated rather than
// imported because the sheet is plain CSS for the document, not RN styles.
import { useEffect } from 'react';
import { Platform } from 'react-native';

const CSS = `
  ::selection { background: #FBE8E8; color: #14100F; }
  input, textarea { caret-color: #DB1A1A; }
  ::-webkit-scrollbar { width: 8px; height: 8px; }
  ::-webkit-scrollbar-thumb { background: #E9D8D2; border-radius: 8px; }
  ::-webkit-scrollbar-track { background: transparent; }
`;

export default function WebDocumentStyles() {
  useEffect(() => {
    if (Platform.OS !== 'web') return;
    const id = 'choply-document-styles';
    if (document.getElementById(id)) return;
    const style = document.createElement('style');
    style.id = id;
    style.textContent = CSS;
    document.head.appendChild(style);
  }, []);
  return null;
}
