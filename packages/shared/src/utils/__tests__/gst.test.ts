// GST math unit tests (M6 invoicing) — pure, deterministic, no network.
import { describe, it, expect } from 'vitest';
import {
  GST_DEFAULT_RATE,
  computeGstMinor,
  splitGst,
  isIntraStateSupply,
  isValidGstin,
  gstinStateCode,
  financialYearLabel,
  formatInvoiceNumber,
  buildInvoicePreview,
} from '../gst';

describe('computeGstMinor', () => {
  it('defaults to 18%: 10000 paise → 1800', () => {
    expect(computeGstMinor(10000)).toBe(1800);
  });

  it('rounds half paise up: 99 @18% → 18', () => {
    expect(computeGstMinor(99)).toBe(Math.round(99 * GST_DEFAULT_RATE));
  });

  it('accepts a configurable rate (5% slab)', () => {
    expect(computeGstMinor(10000, 0.05)).toBe(500);
  });

  it('zero amount → zero tax', () => {
    expect(computeGstMinor(0)).toBe(0);
  });

  it('rejects negative amounts and out-of-range rates', () => {
    expect(() => computeGstMinor(-1)).toThrow();
    expect(() => computeGstMinor(100, 1.5)).toThrow();
  });
});

describe('splitGst CGST/SGST vs IGST', () => {
  it('splits even tax 50/50 intra-state', () => {
    expect(splitGst(1800, true)).toEqual({ cgstMinor: 900, sgstMinor: 900, igstMinor: 0, type: 'CGST+SGST' });
  });

  it('gives the odd paise to CGST so parts sum exactly', () => {
    const s = splitGst(1801, true);
    expect(s.cgstMinor + s.sgstMinor + s.igstMinor).toBe(1801);
    expect(s.cgstMinor).toBe(901);
    expect(s.sgstMinor).toBe(900);
  });

  it('bills the whole tax as IGST inter-state', () => {
    expect(splitGst(1800, false)).toEqual({ cgstMinor: 0, sgstMinor: 0, igstMinor: 1800, type: 'IGST' });
  });

  it('zero tax splits to zeros', () => {
    expect(splitGst(0, true)).toEqual({ cgstMinor: 0, sgstMinor: 0, igstMinor: 0, type: 'CGST+SGST' });
  });
});

describe('GSTIN handling', () => {
  it('extracts the Karnataka state code', () => {
    expect(gstinStateCode('29AAACC1234E1Z5')).toBe('29');
  });

  it('validates GSTIN format', () => {
    expect(isValidGstin('29AAACC1234E1Z5')).toBe(true);
    expect(isValidGstin('not-a-gstin')).toBe(false);
  });

  it('same-state GSTIN is intra-state (CGST+SGST)', () => {
    expect(isIntraStateSupply('29', '29AAACC1234E1Z5')).toBe(true);
  });

  it('other-state GSTIN is inter-state (IGST)', () => {
    expect(isIntraStateSupply('29', '27AAACC1234E1Z5')).toBe(false);
  });

  it('missing GSTIN is intra-state B2C', () => {
    expect(isIntraStateSupply('29', null)).toBe(true);
    expect(isIntraStateSupply('29')).toBe(true);
  });
});

describe('invoice number format', () => {
  it('uses the FY label: Sep 2026 → 26-27', () => {
    expect(financialYearLabel(new Date('2026-09-07T00:00:00Z'))).toBe('26-27');
  });

  it('March belongs to the previous FY', () => {
    expect(financialYearLabel(new Date('2026-03-31T00:00:00Z'))).toBe('25-26');
  });

  it('formats CHOPLY/<FY>/<zero-padded seq>', () => {
    expect(formatInvoiceNumber(123, new Date('2026-09-07T00:00:00Z'))).toBe('CHOPLY/26-27/000123');
  });
});

describe('buildInvoicePreview', () => {
  it('builds an intra-state preview with CGST+SGST', () => {
    const inv = buildInvoicePreview({
      amountMinor: 10000,
      description: 'Choply Pro monthly',
      sellerStateCode: '29',
      customerGstin: '29AAACC1234E1Z5',
      invoiceSeq: 7,
      issueDate: new Date('2026-09-07T00:00:00Z'),
    });
    expect(inv.invoiceNumber).toBe('CHOPLY/26-27/000007');
    expect(inv.taxMinor).toBe(1800);
    expect(inv.totalMinor).toBe(11800);
    expect(inv.breakup.type).toBe('CGST+SGST');
    expect(inv.breakup.cgstMinor + inv.breakup.sgstMinor).toBe(1800);
  });

  it('builds an inter-state preview with IGST', () => {
    const inv = buildInvoicePreview({
      amountMinor: 10000,
      description: 'Choply Pro monthly',
      sellerStateCode: '29',
      customerGstin: '27AAACC1234E1Z5',
      invoiceSeq: 8,
      issueDate: new Date('2026-09-07T00:00:00Z'),
    });
    expect(inv.intraState).toBe(false);
    expect(inv.breakup).toEqual({ cgstMinor: 0, sgstMinor: 0, igstMinor: 1800, type: 'IGST' });
  });

  it('honours quantity and rate overrides', () => {
    const inv = buildInvoicePreview({
      amountMinor: 5000,
      quantity: 2,
      rate: 0.05,
      description: 'Add-on x2',
      sellerStateCode: '29',
      invoiceSeq: 9,
      issueDate: new Date('2026-09-07T00:00:00Z'),
    });
    expect(inv.taxableValueMinor).toBe(10000);
    expect(inv.taxMinor).toBe(500);
    expect(inv.totalMinor).toBe(10500);
  });

  it('rejects unknown seller states', () => {
    expect(() =>
      buildInvoicePreview({ amountMinor: 100, description: 'x', sellerStateCode: '99', invoiceSeq: 1 }),
    ).toThrow(/unknown sellerStateCode/);
  });
});
