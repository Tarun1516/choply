// Share-target helpers (FR-1.1): pure mapping logic only — no native imports.
import { describe, it, expect } from 'vitest';
import {
  firstSharedFile, isImageMime, isVideoMime, sharedUrl, toScreenParams,
} from '../lib/shareIntent';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

describe('shareIntent helpers', () => {
  it('extracts the first file attachment', () => {
    const f = firstSharedFile({
      files: [{ path: 'file:///tmp/x.jpg', mimeType: 'image/jpeg', fileName: 'x.jpg' }],
    } as never);
    expect(f).toEqual({ uri: 'file:///tmp/x.jpg', mimeType: 'image/jpeg', fileName: 'x.jpg' });
  });

  it('returns null without attachments', () => {
    expect(firstSharedFile(null)).toBeNull();
    expect(firstSharedFile({} as never)).toBeNull();
  });

  it('classifies image mimes the OCR path understands', () => {
    expect(isImageMime('image/jpeg')).toBe(true);
    expect(isImageMime('image/heic')).toBe(true);
    expect(isImageMime('application/pdf')).toBe(false);
  });

  it('classifies video mimes for the degrade path', () => {
    expect(isVideoMime('video/mp4')).toBe(true);
    expect(isVideoMime('image/jpeg')).toBe(false);
  });

  it('opens the share screen from the OS link and from the share listener', () => {
    const read = (p: string) => readFileSync(resolve(__dirname, p), 'utf8');
    expect(read('../app/+native-intent.ts')).toContain('redirectSystemPath');
    expect(read('../components/ShareIntentRouter.tsx')).toContain('/share-intent?');
    const layout = read('../app/_layout.tsx');
    expect(layout).toContain('<ShareIntentProvider');
    expect(layout).toContain('<ShareIntentRouter');
  });

  it('declares the share targets through the plugin, not as raw intent filters', () => {
    const { expo } = JSON.parse(readFileSync(resolve(__dirname, '../app.json'), 'utf8'));
    expect(expo.android.intentFilters).toBeUndefined();
    const plugin = expo.plugins.find((p: unknown) => Array.isArray(p) && p[0] === 'expo-share-intent');
    expect(plugin[1].androidIntentFilters).toEqual(['text/*', 'image/*', 'video/*']);
    expect(plugin[1].iosActivationRules.NSExtensionActivationSupportsMovieWithMaxCount).toBe(1);
  });

  it('takes the link out of a social share with a caption', () => {
    expect(sharedUrl('Best dal ever https://www.instagram.com/reel/abc/?igsh=1')).toBe(
      'https://www.instagram.com/reel/abc/?igsh=1',
    );
    expect(sharedUrl('Watch this: https://x.com/chef/status/1.')).toBe('https://x.com/chef/status/1');
    expect(toScreenParams({ text: 'yum https://youtu.be/abc' } as never)).toBe('url=https%3A%2F%2Fyoutu.be%2Fabc');
  });

  it('keeps a pasted recipe that only cites a web page as text', () => {
    const recipe = `${'Soak the dal, then simmer it slowly. '.repeat(10)}From https://example.com/dal`;
    expect(sharedUrl(recipe)).toBeNull();
    expect(sharedUrl('2 cups rice')).toBeNull();
    expect(sharedUrl('https://netflix.com/title/1')).toBe('https://netflix.com/title/1');
  });
});
