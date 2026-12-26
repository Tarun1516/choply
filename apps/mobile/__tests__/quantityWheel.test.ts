// The quantity dialog: wheels and typed text stay in step.
import { describe, it, expect } from 'vitest';
import { digitsFromText, textFromDigits } from '../lib/quantityWheel';

describe('quantity wheels', () => {
  it('splits a whole number into hundreds, tens and ones', () => {
    expect(digitsFromText('250')).toEqual([2, 5, 0]);
    expect(digitsFromText('7')).toEqual([0, 0, 7]);
    expect(textFromDigits([2, 5, 0])).toBe('250');
  });

  it('follows the whole part of a typed amount', () => {
    expect(digitsFromText('2.5')).toEqual([0, 0, 2]);
    expect(digitsFromText('1 1/2')).toEqual([0, 0, 1]);
    expect(digitsFromText('1/2')).toEqual([0, 0, 0]);
    expect(digitsFromText('a pinch')).toEqual([0, 0, 0]);
    expect(digitsFromText('5000')).toEqual([9, 9, 9]);
  });

  it('reads all zeros as no amount', () => {
    expect(textFromDigits([0, 0, 0])).toBe('');
  });
});
