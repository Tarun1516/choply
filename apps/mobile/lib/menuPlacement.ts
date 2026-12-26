// Where a small popover goes: below and around the finger, turned upward when it
// would run off the bottom, and always inside the safe area.
export interface Point { x: number; y: number }

export function placeMenu(
  anchor: Point,
  menu: { width: number; height: number },
  window: { width: number; height: number },
  insets: { top: number; bottom: number },
  margin = 8,
): { left: number; top: number } {
  const left = Math.min(Math.max(margin, anchor.x - menu.width / 2), Math.max(margin, window.width - menu.width - margin));
  const floor = window.height - insets.bottom - margin;
  const below = anchor.y + margin;
  const wanted = below + menu.height <= floor ? below : anchor.y - menu.height - margin;
  const top = Math.min(Math.max(insets.top + margin, wanted), Math.max(insets.top + margin, floor - menu.height));
  return { left, top };
}
