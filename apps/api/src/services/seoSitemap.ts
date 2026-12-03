// SEO sitemap generator (G7). Public recipes only (owner_id null + flaggedContent
// false) — never expose private or community-flagged content via the
// sitemap. The /sitemaps/recipes.xml route serves this; the broader
// /sitemap.xml is composed by the marketing site.

import { and, eq, isNull, sql } from 'drizzle-orm';
import type { DbClient } from '@choply/db';
import * as s from '@choply/db';

const SITE_BASE = process.env.WEB_BASE_URL ?? 'http://localhost:8081';

function escapeXml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

interface RecipeRow {
  id: string;
  updatedAt: Date;
  title: string | null;
}

/** Build the recipes sitemap XML. Caller streams the response. */
export async function generateSitemap(db: DbClient): Promise<string> {
  const rows = await db
    .select({
      id: s.recipes.id,
      updatedAt: s.recipes.updatedAt,
      title: s.recipes.title,
    })
    .from(s.recipes)
    .where(
      and(
        isNull(s.recipes.deletedAt),
        isNull(s.recipes.ownerId),
        eq(s.recipes.flaggedContent, false),
        sql`${s.recipes.title} is not null`,
      ),
    )
    .orderBy(sql`${s.recipes.updatedAt} desc`)
    .limit(50_000);

  const urls = rows.map((r) => entry(r)).join('\n');
  return wrap(urls);
}

function wrap(body: string): string {
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    body,
    '</urlset>',
  ].join('\n');
}

function entry(r: RecipeRow): string {
  const loc = `${SITE_BASE}/r/${r.id}`;
  const lastmod = r.updatedAt.toISOString().slice(0, 10);
  return [
    '  <url>',
    `    <loc>${escapeXml(loc)}</loc>`,
    `    <lastmod>${lastmod}</lastmod>`,
    '    <changefreq>weekly</changefreq>',
    '    <priority>0.7</priority>',
    '  </url>',
  ].join('\n');
}
