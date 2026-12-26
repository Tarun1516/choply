// The long-press menu stays beside the message and on the screen.
import { describe, it, expect } from 'vitest';
import { placeMenu } from '../lib/menuPlacement';

const screen = { width: 390, height: 844 };
const insets = { top: 47, bottom: 34 };
const menu = { width: 224, height: 300 };

describe('message menu placement', () => {
  it('opens just under the finger', () => {
    expect(placeMenu({ x: 195, y: 200 }, menu, screen, insets)).toEqual({ left: 83, top: 208 });
  });

  it('turns upward near the bottom', () => {
    expect(placeMenu({ x: 195, y: 750 }, menu, screen, insets).top).toBe(442);
  });

  it('never leaves the screen', () => {
    expect(placeMenu({ x: 0, y: 0 }, menu, screen, insets)).toEqual({ left: 8, top: 55 });
    expect(placeMenu({ x: 390, y: 844 }, menu, screen, insets)).toEqual({ left: 158, top: 502 });
  });
});
