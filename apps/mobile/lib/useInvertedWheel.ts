// react-native-web draws an inverted list by flipping it, which flips the mouse
// wheel too: scrolling up moved toward the newest message. Undo that on web.
import { useEffect, type RefObject } from 'react';
import { Platform, type FlatList } from 'react-native';

export function useInvertedWheel(ref: RefObject<FlatList<any> | null>, active: boolean, ready: unknown) {
  useEffect(() => {
    if (Platform.OS !== 'web' || !active) return;
    const node = ref.current?.getScrollableNode?.() as unknown as HTMLElement | undefined;
    if (!node?.addEventListener) return;
    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey) return; // pinch zoom
      node.scrollTop -= e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
      e.preventDefault();
    };
    node.addEventListener('wheel', onWheel, { passive: false });
    return () => node.removeEventListener('wheel', onWheel);
  }, [ref, active, ready]);
}
