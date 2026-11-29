// Share-target helpers (FR-1.1): pure mapping logic only — no native imports.
import { describe, it, expect } from 'vitest';
import {
  firstSharedFile, isImageMime, isVideoMime,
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

  it('the native intent entry still exists and routes to /share-intent', () => {
    const src = readFileSync(resolve(__dirname, '../app/+native-intent.tsx'), 'utf8');
    expect(src).toContain('/share-intent');
    expect(src).toContain('parseShareIntent');
  });
});
