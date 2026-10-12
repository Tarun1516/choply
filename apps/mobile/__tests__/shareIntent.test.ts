// Share-intent mapping tests — pure helpers only, no native modules.
import { describe, it, expect } from 'vitest';
import type { ShareIntent } from 'expo-share-intent';
import { toScreenParams, isIngestible, firstSharedFile, isImageMime, isVideoMime } from '../lib/shareIntent';

function intent(overrides: Record<string, unknown>): ShareIntent {
  return {
    files: null,
    type: null,
    webUrl: null,
    text: null,
    ...overrides,
  } as unknown as ShareIntent;
}

function file(path: string, mimeType = 'image/jpeg', fileName = 'photo.jpg') {
  return { fileName, mimeType, path, size: null, width: null, height: null, duration: null };
}

describe('toScreenParams', () => {
  it('returns empty for null', () => {
    expect(toScreenParams(null)).toBe('');
  });

  it('maps https webUrl to url', () => {
    const p = new URLSearchParams(toScreenParams(intent({ webUrl: 'https://x.com/r/1', type: 'weburl' })));
    expect(p.get('url')).toBe('https://x.com/r/1');
  });

  it('maps plain text to text', () => {
    const p = new URLSearchParams(toScreenParams(intent({ text: 'paneer tikka', type: 'text' })));
    expect(p.get('text')).toBe('paneer tikka');
  });

  it('forwards the first attachment as media params', () => {
    const p = new URLSearchParams(
      toScreenParams(intent({ text: 'look', type: 'media', files: [file('file:///a.jpg')] })),
    );
    expect(p.get('text')).toBe('look');
    expect(p.get('mediaUri')).toBe('file:///a.jpg');
    expect(p.get('mediaType')).toBe('image/jpeg');
    expect(p.get('mediaName')).toBe('photo.jpg');
  });

  it('routes pure-media shares (no url/text) instead of dropping them', () => {
    const params = toScreenParams(intent({ type: 'media', files: [file('content://img/1', 'image/png', 's.png')] }));
    expect(params).not.toBe('');
    const p = new URLSearchParams(params);
    expect(p.get('mediaUri')).toBe('content://img/1');
    expect(p.get('mediaType')).toBe('image/png');
  });
});

describe('firstSharedFile', () => {
  it('returns null without files', () => {
    expect(firstSharedFile(intent({}))).toBeNull();
    expect(firstSharedFile(null)).toBeNull();
  });

  it('picks the first file only', () => {
    const f = firstSharedFile(intent({ files: [file('file:///a.jpg'), file('file:///b.jpg')] }));
    expect(f?.uri).toBe('file:///a.jpg');
  });
});

describe('mime helpers', () => {
  it('accepts common image mimes', () => {
    for (const m of ['image/jpeg', 'image/png', 'image/webp', 'image/heic']) expect(isImageMime(m)).toBe(true);
  });

  it('rejects video/octet-stream as images', () => {
    expect(isImageMime('video/mp4')).toBe(false);
    expect(isImageMime('application/octet-stream')).toBe(false);
  });

  it('detects video', () => {
    expect(isVideoMime('video/mp4')).toBe(true);
    expect(isVideoMime('image/jpeg')).toBe(false);
  });
});

describe('isIngestible', () => {
  it('is true for media-only intents', () => {
    expect(isIngestible(intent({ files: [file('file:///a.jpg')] }))).toBe(true);
  });
});
