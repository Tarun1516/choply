// Sharing a video into Uneats: the parts that each broke it once.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { extractionOutputSchema } from '@uneats/shared';
import { tidyModelJson } from '../gemini';
import { socialHost } from '../fetchers';

describe('video import', () => {
  it('lets yt-dlp actually write the video it is asked to download', () => {
    const src = readFileSync(resolve(__dirname, '../fetchers.ts'), 'utf8');
    const body = src.slice(src.indexOf('export async function downloadVideo'), src.indexOf('async function fetchVttText'));
    expect(body).not.toContain("'--no-download',");
  });

  it('knows the social hosts by whole label', () => {
    expect(socialHost('https://www.instagram.com/reel/abc/')).toBe('instagram.com');
    expect(socialHost('https://x.com/chef/status/1')).toBe('x.com');
    expect(socialHost('https://netflix.com/title/1')).toBeNull();
    expect(socialHost('not a url')).toBeNull();
  });

  it('keeps a recipe whose unknown fields came back as null or loose', () => {
    const tidy = tidyModelJson({
      title: 'Lemon rice', description: null, servings: 0, cookTimeMin: 9.6, course: 'Main', cuisine: null,
      dietTags: [], isRecipe: true, confidence: 0.9, sourceAttribution: { author: null },
      ingredients: [{ name: 'rice', qty: '1 1/2', unit: null, prep: null }, { name: 'salt' }],
      steps: [{ text: 'Toss', timerSec: 30.4, expectedState: null }],
    });
    const parsed = extractionOutputSchema.parse(tidy);
    expect(parsed.cookTimeMin).toBe(10);
    expect(parsed.course).toBe('other');
    expect(parsed.servings).toBeUndefined();
    expect(parsed.ingredients).toEqual([{ name: 'rice', qty: 1.5, unit: null }, { name: 'salt', qty: null, unit: null }]);
    expect(parsed.steps[0]).toEqual({ index: 1, text: 'Toss', timerSec: 30 });
  });
});
