// Minimal PDF generator for recipe export (FR §9.1 "Export recipe (PDF)").
// Pure TypeScript — no deps — safe for Cloudflare Workers CPU limits on
// recipe-sized documents. Emits a single-page-per-section A4 document with
// Helvetica base-14 fonts only.
import type { DbClient } from '@choply/db';

interface PdfLine {
  text: string;
  size: number;
  bold: boolean;
}

const PAGE_W = 595; // A4 @72dpi
const PAGE_H = 842;
const MARGIN = 56;
const LEADING = 1.35;

function escapePdfText(text: string): string {
  return text
    // WinAnsi-safe: strip anything outside Latin-1 to keep the font simple.
    .replace(/[^\x20-\x7E\xA0-\xFF\n]/g, '')
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)');
}

/** Word-wrap into lines that fit the page width at the given font size. */
function wrap(text: string, size: number, bold: boolean): string[] {
  const maxChars = Math.floor((PAGE_W - MARGIN * 2) / (size * 0.52));
  const out: string[] = [];
  for (const paragraph of text.split('\n')) {
    if (!paragraph.trim()) {
      out.push('');
      continue;
    }
    let line = '';
    for (const word of paragraph.split(/\s+/)) {
      const candidate = line ? `${line} ${word}` : word;
      if (candidate.length > maxChars && line) {
        out.push(line);
        line = word.slice(0, maxChars);
      } else {
        line = candidate;
      }
    }
    if (line) out.push(line);
  }
  void bold;
  return out;
}

class PdfDoc {
  private pages: string[][] = [];
  private current: string[] = [];
  private y = PAGE_H - MARGIN;

  private newPage() {
    if (this.current.length > 0) this.pages.push(this.current);
    this.current = [];
    this.y = PAGE_H - MARGIN;
  }

  ensureSpace(size: number) {
    if (this.y - size * LEADING < MARGIN) this.newPage();
  }

  line(l: PdfLine) {
    const lines = wrap(l.text, l.size, l.bold);
    for (let i = 0; i < lines.length; i++) {
      this.ensureSpace(l.size);
      this.y -= l.size * LEADING;
      const font = l.bold ? '/F2' : '/F1';
      this.current.push(`BT ${font} ${l.size} Tf ${MARGIN} ${this.y.toFixed(1)} Td (${escapePdfText(lines[i]!)}) Tj ET`);
    }
  }

  build(): Uint8Array {
    this.newPage();
    if (this.pages.length === 0) this.pages.push([]);

    const objects: string[] = [];
    const pageObjStart = 4; // 1 catalog, 2 pages, then per-page + content streams
    const kids = this.pages.map((_, i) => `${pageObjStart + i * 2} 0 R`).join(' ');

    objects[1] = `<< /Type /Catalog /Pages 2 0 R >>`;
    objects[2] = `<< /Type /Pages /Kids [${kids}] /Count ${this.pages.length} >>`;
    objects[3] = `<< /Font << /F1 ${pageObjStart + this.pages.length * 2} 0 R /F2 ${pageObjStart + this.pages.length * 2 + 1} 0 R >> >>`;

    let next = pageObjStart + this.pages.length * 2 + 2;
    const fontRegular = next++;
    const fontBold = next++;
    objects[fontRegular] = `<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>`;
    objects[fontBold] = `<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>`;

    this.pages.forEach((ops, i) => {
      const contentIdx = pageObjStart + i * 2 + 1;
      const stream = ops.join('\n');
      objects[pageObjStart + i * 2] =
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_W} ${PAGE_H}] /Resources 3 0 R /Contents ${contentIdx} 0 R >>`;
      objects[contentIdx] = `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`;
    });

    // Serialize with xref.
    let pdf = '%PDF-1.4\n';
    const offsets: number[] = [];
    for (let i = 1; i < objects.length; i++) {
      offsets[i] = pdf.length;
      pdf += `${i} 0 obj\n${objects[i]}\nendobj\n`;
    }
    const xrefPos = pdf.length;
    pdf += `xref\n0 ${objects.length}\n0000000000 65535 f \n`;
    for (let i = 1; i < objects.length; i++) {
      pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
    }
    pdf += `trailer\n<< /Size ${objects.length} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF`;
    return new TextEncoder().encode(pdf);
  }
}

export interface InvoicePdfData {
  invoiceNumber: string;
  issueDate: string;
  supplierName: string;
  supplierGstin: string;
  customerName: string;
  customerGstin?: string | null;
  description: string;
  quantity: number;
  taxableValueMinor: number;
  taxRate: number;
  taxMinor: number;
  totalMinor: number;
  taxBreakup: { cgstMinor: number; sgstMinor: number; igstMinor: number; type: string };
}

function inr(minor: number): string {
  return `INR ${(minor / 100).toFixed(2)}`;
}

export function renderInvoicePdf(data: InvoicePdfData): Uint8Array {
  const doc = new PdfDoc();
  doc.line({ text: 'Tax Invoice', size: 22, bold: true });
  doc.line({ text: `Invoice No: ${data.invoiceNumber}  ·  Issued: ${data.issueDate}`, size: 10, bold: false });
  doc.line({ text: `Supplier: ${data.supplierName}  ·  GSTIN: ${data.supplierGstin}`, size: 10, bold: false });
  if (data.customerGstin) doc.line({ text: `Customer GSTIN: ${data.customerGstin}`, size: 10, bold: false });
  doc.line({ text: `Billed to: ${data.customerName}`, size: 11, bold: false });
  doc.line({ text: 'Items', size: 15, bold: true });
  doc.line({ text: `${data.description}  ×  ${data.quantity}`, size: 11, bold: false });
  doc.line({ text: `Taxable value: ${inr(data.taxableValueMinor)}`, size: 11, bold: false });
  doc.line({ text: `GST ${(data.taxRate * 100).toFixed(0)}%: ${inr(data.taxMinor)}`, size: 11, bold: false });
  if (data.taxBreakup.type === 'IGST') {
    doc.line({ text: `  IGST: ${inr(data.taxBreakup.igstMinor)}`, size: 10, bold: false });
  } else {
    doc.line({ text: `  CGST: ${inr(data.taxBreakup.cgstMinor)}`, size: 10, bold: false });
    doc.line({ text: `  SGST: ${inr(data.taxBreakup.sgstMinor)}`, size: 10, bold: false });
  }
  doc.line({ text: `Total: ${inr(data.totalMinor)}`, size: 14, bold: true });
  doc.line({ text: 'Choply India Pvt Ltd — SAC 998315 (OIDAR)', size: 9, bold: false });
  return doc.build();
}

export interface RecipePdfData {
  title: string;
  description?: string | null;
  servings?: string | null;
  cuisine?: string | null;
  dietTags?: string[];
  ingredients: Array<{ name: string | null; quantity: string | null; unit: string | null }>;
  steps: Array<{ stepOrder: number; text: string }>;
  attributionUrl?: string | null;
}

export function renderRecipePdf(data: RecipePdfData): Uint8Array {
  const doc = new PdfDoc();
  doc.line({ text: data.title || 'Recipe', size: 22, bold: true });
  const metaBits = [
    data.servings ? `Servings: ${data.servings}` : null,
    data.cuisine ? `Cuisine: ${data.cuisine}` : null,
    ...(data.dietTags?.length ? [`Diet: ${data.dietTags.join(', ')}`] : []),
  ].filter(Boolean);
  if (metaBits.length) doc.line({ text: metaBits.join('  ·  '), size: 10, bold: false });
  if (data.description) doc.line({ text: data.description, size: 11, bold: false });

  doc.line({ text: 'Ingredients', size: 15, bold: true });
  for (const ing of data.ingredients) {
    const qty = [ing.quantity, ing.unit].filter(Boolean).join(' ');
    doc.line({ text: `• ${qty ? qty + ' ' : ''}${ing.name ?? ''}`.trim(), size: 11, bold: false });
  }
  doc.line({ text: 'Steps', size: 15, bold: true });
  for (const step of data.steps) {
    doc.line({ text: `${step.stepOrder}. ${step.text}`, size: 11, bold: false });
  }
  if (data.attributionUrl) {
    doc.line({ text: `Source: ${data.attributionUrl}`, size: 9, bold: false });
  }
  doc.line({ text: 'Made with Choply — Cooking Partner', size: 9, bold: false });
  return doc.build();
}

/** Load a recipe (+children) and render its PDF. Throws NOT_FOUND when absent. */
export async function exportRecipePdf(db: DbClient, recipeId: string, userId: string): Promise<Uint8Array | null> {
  const recipe = await db.query.recipes.findFirst({
    where: (r, { and, eq }) => and(eq(r.id, recipeId), eq(r.ownerId, userId)),
  });
  if (!recipe) return null;
  const [ingredients, steps] = await Promise.all([
    db.query.recipeIngredients.findMany({ where: (i, { eq }) => eq(i.recipeId, recipe.id), orderBy: (i, { asc }) => [asc(i.lineOrder)] }),
    db.query.recipeSteps.findMany({ where: (st, { eq }) => eq(st.recipeId, recipe.id), orderBy: (st, { asc }) => [asc(st.stepOrder)] }),
  ]);
  return renderRecipePdf({
    title: recipe.title ?? 'Untitled recipe',
    description: (recipe.body as { description?: string } | null)?.description ?? null,
    servings: recipe.servings,
    cuisine: recipe.cuisine,
    dietTags: recipe.dietTags ?? [],
    ingredients: ingredients.map((i) => ({ name: i.name, quantity: i.quantity, unit: i.unit })),
    steps: steps.map((st) => ({ stepOrder: st.stepOrder, text: st.text })),
    attributionUrl: recipe.sourceUrl,
  });
}

export interface SavingsPdfRow {
  periodStart: string | Date;
  foodSavedMinor: number;
  wasteLostMinor: number;
  mealsCooked: number;
  orderingBaselineMinor: number;
}

/** NF3 savings receipt — one page per month row the sweep produced. */
export function renderSavingsPdf(rows: SavingsPdfRow[]): Uint8Array {
  const doc = new PdfDoc();
  doc.line({ text: 'Your savings with Choply', size: 22, bold: true });
  doc.line({ text: 'Pantry savings + waste avoided vs ordering in', size: 10, bold: false });
  doc.line({ text: 'Month        Cooked   vs ordering-in   Food saved   Waste lost', size: 10, bold: true });
  let totalSaved = 0;
  for (const r of rows) {
    const month = new Date(r.periodStart).toISOString().slice(0, 7);
    totalSaved += r.foodSavedMinor;
    doc.line({
      text: `${month}   ${r.mealsCooked}        ${inr(r.orderingBaselineMinor)}          ${inr(r.foodSavedMinor)}       ${inr(r.wasteLostMinor)}`,
      size: 10, bold: false,
    });
  }
  doc.line({ text: `Total food saved: ${inr(totalSaved)}`, size: 14, bold: true });
  doc.line({ text: 'Choply — Cooking Partner', size: 9, bold: false });
  return doc.build();
}

export interface OpsPdfRow {
  periodStart: string | Date;
  recipeId: string;
  costMinor: number;
  servings: number;
  wasteMinor: number;
  unpricedCount: number;
}

/** B2 dish-cost report — monthly per-recipe cost rollups for Team/Enterprise. */
export function renderOpsPdf(rows: OpsPdfRow[]): Uint8Array {
  const doc = new PdfDoc();
  doc.line({ text: 'Dish cost report', size: 22, bold: true });
  doc.line({ text: 'Cost per plate from actual pantry consumption (Team/Enterprise)', size: 10, bold: false });
  doc.line({ text: 'Month      Recipe                                  Cost       /serving   Waste', size: 10, bold: true });
  for (const r of rows) {
    const month = new Date(r.periodStart).toISOString().slice(0, 7);
    const perServing = r.servings > 0 ? inr(Math.round(r.costMinor / r.servings)) : '—';
    doc.line({
      text: `${month}   ${r.recipeId.slice(0, 36).padEnd(38)}  ${inr(r.costMinor).padEnd(10)}  ${perServing.padEnd(10)}  ${inr(r.wasteMinor)}${r.unpricedCount > 0 ? ` (${r.unpricedCount} unpriced items excluded)` : ''}`,
      size: 10, bold: false,
    });
  }
  doc.line({ text: 'Choply — Cooking Partner', size: 9, bold: false });
  return doc.build();
}
