// Recipe title sourcing (changes.md §8) — the imported recipe's NAME is the
// source video's own title, with only platform noise stripped.
import { describe, it, expect } from 'vitest';
import { stripTitleNoise, chooseTitle, mayOverwriteTitle, MIN_SOURCE_TITLE_LENGTH } from '../recipeTitle';

describe('stripTitleNoise — platform noise only (changes.md §8)', () => {
  it('strips trailing hashtags', () => {
    expect(stripTitleNoise('Amma\u2019s 5-Minute Rasam #rasam #southindian #quickrecipes')).toBe(
      'Amma\u2019s 5-Minute Rasam',
    );
  });

  it('strips "| Recipe by X" attribution suffixes', () => {
    expect(stripTitleNoise('Paneer Butter Masala | Recipe by Chef Vikram')).toBe('Paneer Butter Masala');
    expect(stripTitleNoise('Dal Tadka - Recipe by @homecook')).toBe('Dal Tadka');
  });

  it('strips "FULL RECIPE IN COMMENTS" shouted anywhere', () => {
    expect(stripTitleNoise('Crispy Dosa FULL RECIPE IN COMMENTS')).toBe('Crispy Dosa');
    expect(stripTitleNoise('Crispy Dosa (recipe in bio!)')).toBe('Crispy Dosa');
  });

  it('strips a leading "How to make"', () => {
    expect(stripTitleNoise('How to make perfect idli')).toBe('perfect idli');
  });

  it('strips trailing emoji runs', () => {
    expect(stripTitleNoise('Butter Chicken 🍛🔥✨')).toBe('Butter Chicken');
  });

  it('applies rules twice: a hashtag exposed by an earlier strip also goes', () => {
    expect(stripTitleNoise('Kheer FULL RECIPE IN COMMENTS #dessert')).toBe('Kheer');
  });

  it('NEVER rewrites the creator\u2019s words — the kept middle is untouched', () => {
    expect(stripTitleNoise("Maa's Dal | Recipe by Nani")).toBe("Maa's Dal");
    expect(stripTitleNoise("Maa's Dal")).toBe("Maa's Dal");
  });

  it('collapses dangling separators left behind', () => {
    expect(stripTitleNoise('Biryani | #shorts')).toBe('Biryani');
  });

  it('empty input yields empty string (caller falls back to generated)', () => {
    expect(stripTitleNoise(null)).toBe('');
    expect(stripTitleNoise('')).toBe('');
    expect(stripTitleNoise('#shorts')).toBe('');
  });
});

describe('chooseTitle — source wins, model falls back (changes.md §8)', () => {
  it('a usable source title is kept and marked video', () => {
    expect(chooseTitle('Street-Style Chowmein', 'Model Guess')).toEqual({
      title: 'Street-Style Chowmein',
      source: 'video',
    });
  });

  it('a source title shorter than 3 chars falls back to the model name', () => {
    expect(chooseTitle('ok', 'Real Recipe Name')).toEqual({ title: 'Real Recipe Name', source: 'generated' });
    expect(MIN_SOURCE_TITLE_LENGTH).toBe(3);
  });

  it('nothing usable anywhere still produces a stable placeholder, never a failure', () => {
    expect(chooseTitle(null, null)).toEqual({ title: 'Imported recipe', source: 'generated' });
    expect(chooseTitle('#reels', '')).toEqual({ title: 'Imported recipe', source: 'generated' });
  });
});

describe('mayOverwriteTitle — a user edit is final (changes.md §8 acceptance)', () => {
  it("'user' is protected from re-import overwrites", () => {
    expect(mayOverwriteTitle('user')).toBe(false);
  });

  it('video/generated/unknown titles may be replaced', () => {
    expect(mayOverwriteTitle('video')).toBe(true);
    expect(mayOverwriteTitle('generated')).toBe(true);
    expect(mayOverwriteTitle(null)).toBe(true);
  });
});
