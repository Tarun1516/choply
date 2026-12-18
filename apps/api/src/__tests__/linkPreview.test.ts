// Link previews (Phase 7): the metadata parser and the route's guards.
//
// The route fetches arbitrary user-pasted URLs, so the properties that
// matter are safety ones: private/loopback/metadata hosts are refused before
// any fetch, and a failed fetch yields no preview rather than an error.
import { describe, it, expect } from 'vitest';
import { Hono } from 'hono';
import type { Env } from '../env';
import { linkPreviewRoutes, parsePreviewMetadata } from '../routes/linkPreview';
import { sendError, ApiError, err } from '../middleware/errors';
import { requestId } from '../middleware/requestId';

function buildApp() {
  const app = new Hono<{ Bindings: Env }>();
  app.use('*', requestId);
  app.route('/', linkPreviewRoutes);
  app.onError((e, c) => (e instanceof ApiError ? sendError(c, e) : sendError(c, err.internal())));
  return app;
}

describe('parsePreviewMetadata', () => {
  it('reads Open Graph tags, resolving a relative image', () => {
    const html = `<html><head>
      <meta property="og:title" content="Dal tutorial &amp; notes">
      <meta property="og:description" content="How to temper dal">
      <meta property="og:image" content="/img/dal.png">
      <meta property="og:site_name" content="Kitchen">
    </head></html>`;
    expect(parsePreviewMetadata(html, 'https://cook.test/a')).toEqual({
      url: 'https://cook.test/a',
      title: 'Dal tutorial & notes',
      description: 'How to temper dal',
      imageUrl: 'https://cook.test/img/dal.png',
      siteName: 'Kitchen',
    });
  });

  it('falls back to <title> and twitter tags, and handles content-before-name', () => {
    const html = `<head><meta content="Twitter t" name="twitter:title"><title>Page title</title></head>`;
    expect(parsePreviewMetadata(html, 'https://x.test/').title).toBe('Twitter t');
    const onlyTitle = parsePreviewMetadata('<title> Just a title </title>', 'https://x.test/');
    expect(onlyTitle.title).toBe('Just a title');
    expect(onlyTitle.siteName).toBe('x.test');
  });
});

describe('GET /gifs', () => {
  it('says it is unavailable when no provider key is configured', async () => {
    const res = await buildApp().request('/gifs?q=dal', {}, {} as Env);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ available: false, data: [] });
  });

  it('proxies the provider and shapes its results, without leaking the key', async () => {
    const realFetch = globalThis.fetch;
    let seen = '';
    globalThis.fetch = (async (input: string | URL | Request) => {
      seen = String(input);
      return new Response(JSON.stringify({
        data: [{ id: 'g1', title: 'dal dance', images: { fixed_height: { url: 'https://g.test/1.gif' }, fixed_height_small: { url: 'https://g.test/1s.gif' } } }],
      }), { status: 200 });
    }) as typeof fetch;
    try {
      const e = { GIPHY_API_KEY: 'k_test', GIPHY_API_BASE: 'https://stand-in.test' } as unknown as Env;
      const res = await buildApp().request('/gifs?q=dal', {}, e);
      const body = (await res.json()) as Record<string, any>;
      expect(body.available).toBe(true);
      expect(body.data).toEqual([{ id: 'g1', title: 'dal dance', url: 'https://g.test/1.gif', previewUrl: 'https://g.test/1s.gif' }]);
      expect(seen.startsWith('https://stand-in.test/v1/gifs/search')).toBe(true);
      expect(seen).toContain('q=dal');
      // The key goes to the provider, never into the API's response.
      expect(JSON.stringify(body)).not.toContain('k_test');
    } finally {
      globalThis.fetch = realFetch;
    }
  });
});

describe('GET /link-preview guards', () => {
  it('rejects a missing or malformed url (400)', async () => {
    const app = buildApp();
    expect((await app.request('/link-preview', {}, {} as Env)).status).toBe(400);
    expect((await app.request('/link-preview?url=not-a-url', {}, {} as Env)).status).toBe(400);
  });

  it('refuses a private or metadata host before fetching (400)', async () => {
    const app = buildApp();
    for (const url of ['http://169.254.169.254/latest/meta-data', 'http://127.0.0.1:8080/', 'http://10.0.0.5/']) {
      const res = await app.request(`/link-preview?url=${encodeURIComponent(url)}`, {}, {} as Env);
      expect(res.status, url).toBe(400);
    }
  });

  it('refuses a non-http scheme (400)', async () => {
    const app = buildApp();
    const res = await app.request(`/link-preview?url=${encodeURIComponent('file:///etc/passwd')}`, {}, {} as Env);
    expect(res.status).toBe(400);
  });
});
