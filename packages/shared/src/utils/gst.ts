// GST math for Indian invoicing (M6) — pure, no network, paise-exact.
// Rules encoded:
//   - Default GST rate 18% (configurable per call), SAC 998315 ("Online
//     Information & Database Access") for Choply subscriptions/add-ons.
//   - Intra-state supply (seller state == customer GSTIN state) splits the
//     tax 50/50 into CGST + SGST; inter-state bills it wholly as IGST.
//   - All money is integer minor units (paise); splits use largest-remainder
//     so cgst + sgst + igst === taxMinor exactly.
//   - Invoice numbers follow `CHOPLY/<FY>/<SEQ>` with the Indian financial
//     year (April–March), e.g. `CHOPLY/26-27/000123`.

/** Default GST rate for SaaS (18%). Overridable per invoice. */
export const GST_DEFAULT_RATE = 0.18;

/** SAC code for OIDAR-style online services billed by Choply. */
export const GST_SAC_OIDAR = '998315';

/** GSTIN state codes (first two digits) — CBIC jurisdiction list. */
export const GST_STATE_CODES: Record<string, string> = {
  '01': 'Jammu and Kashmir',
  '02': 'Himachal Pradesh',
  '03': 'Punjab',
  '04': 'Chandigarh',
  '05': 'Uttarakhand',
  '06': 'Haryana',
  '07': 'Delhi',
  '08': 'Rajasthan',
  '09': 'Uttar Pradesh',
  '10': 'Bihar',
  '11': 'Sikkim',
  '12': 'Arunachal Pradesh',
  '13': 'Nagaland',
  '14': 'Manipur',
  '15': 'Mizoram',
  '16': 'Tripura',
  '17': 'Meghalaya',
  '18': 'Assam',
  '19': 'West Bengal',
  '20': 'Jharkhand',
  '21': 'Odisha',
  '22': 'Chhattisgarh',
  '23': 'Madhya Pradesh',
  '24': 'Gujarat',
  '25': 'Daman and Diu',
  '26': 'Dadra and Nagar Haveli',
  '27': 'Maharashtra',
  '28': 'Andhra Pradesh (old)',
  '29': 'Karnataka',
  '30': 'Goa',
  '31': 'Lakshadweep',
  '32': 'Kerala',
  '33': 'Tamil Nadu',
  '34': 'Puducherry',
  '35': 'Andaman and Nicobar Islands',
  '36': 'Telangana',
  '37': 'Andhra Pradesh',
  '38': 'Ladakh',
};

const GSTIN_RE = /^(\d{2})[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/i;

export function gstinStateCode(gstin: string): string | null {
  const m = GSTIN_RE.exec(gstin.trim());
  if (!m) return null;
  const code = m[1]!;
  return GST_STATE_CODES[code] ? code : null;
}

export function isValidGstin(gstin: string): boolean {
  return gstinStateCode(gstin) !== null;
}

/**
 * True when the supply is intra-state (seller state == customer state).
 * A missing/invalid customer GSTIN is treated as intra-state (B2C counter
 * sale in the seller's state) — the caller decides B2B vs B2C display.
 */
export function isIntraStateSupply(sellerStateCode: string, customerGstin?: string | null): boolean {
  if (!customerGstin) return true;
  const code = gstinStateCode(customerGstin);
  if (!code) return true;
  return code === sellerStateCode;
}

export interface GstSplit {
  cgstMinor: number;
  sgstMinor: number;
  igstMinor: number;
  type: 'CGST+SGST' | 'IGST';
}

/** Whole-tax computation: Math.round(amount * rate), paise-exact. */
export function computeGstMinor(amountMinor: number, rate: number = GST_DEFAULT_RATE): number {
  if (!Number.isFinite(amountMinor) || amountMinor < 0) throw new Error('amountMinor must be a non-negative number');
  if (!Number.isFinite(rate) || rate < 0 || rate > 1) throw new Error('rate must be between 0 and 1');
  return Math.round(amountMinor * rate);
}

/**
 * Split a tax amount into CGST/SGST (intra-state, 50/50 with the odd paise
 * going to CGST) or IGST (inter-state, whole amount).
 */
export function splitGst(taxMinor: number, intraState: boolean): GstSplit {
  if (!Number.isInteger(taxMinor) || taxMinor < 0) throw new Error('taxMinor must be a non-negative integer');
  if (!intraState) return { cgstMinor: 0, sgstMinor: 0, igstMinor: taxMinor, type: 'IGST' };
  const cgstMinor = Math.ceil(taxMinor / 2);
  const sgstMinor = taxMinor - cgstMinor;
  return { cgstMinor, sgstMinor, igstMinor: 0, type: 'CGST+SGST' };
}

/** Indian financial-year label for a date, e.g. 2026-09-07 → `26-27`. */
export function financialYearLabel(d: Date = new Date()): string {
  const y = d.getUTCFullYear();
  const m = d.getUTCMonth(); // 0-based; FY starts in April (3)
  const start = m >= 3 ? y : y - 1;
  const end = (start + 1) % 100;
  return `${String(start % 100).padStart(2, '0')}-${String(end).padStart(2, '0')}`;
}

/** `CHOPLY/<FY>/<zero-padded seq>` — deterministic given inputs. */
export function formatInvoiceNumber(seq: number | string, d: Date = new Date()): string {
  const n = typeof seq === 'string' ? Number.parseInt(seq.replace(/\D/g, '').slice(-6) || '0', 10) : seq;
  if (!Number.isInteger(n) || n < 0) throw new Error('seq must be a non-negative integer');
  return `CHOPLY/${financialYearLabel(d)}/${String(n).padStart(6, '0')}`;
}

export interface InvoicePreviewInput {
  /** Taxable value in paise (exclusive of tax). */
  amountMinor: number;
  quantity?: number;
  description: string;
  /** GST rate override (default 18%). */
  rate?: number;
  /** Seller (Choply-registered) state code, e.g. `29` for Karnataka. */
  sellerStateCode: string;
  /** Customer GSTIN — when absent/invalid the supply is intra-state B2C. */
  customerGstin?: string | null;
  invoiceSeq: number;
  issueDate?: Date;
  currency?: string;
}

export interface InvoicePreview {
  invoiceNumber: string;
  issueDate: string;
  description: string;
  quantity: number;
  taxableValueMinor: number;
  taxRate: number;
  taxMinor: number;
  totalMinor: number;
  currency: string;
  intraState: boolean;
  breakup: GstSplit;
  sac: string;
}

/** Pure invoice preview — the same math the API endpoint returns. */
export function buildInvoicePreview(input: InvoicePreviewInput): InvoicePreview {
  const {
    amountMinor,
    quantity = 1,
    description,
    rate = GST_DEFAULT_RATE,
    sellerStateCode,
    customerGstin = null,
    invoiceSeq,
    issueDate = new Date(),
    currency = 'INR',
  } = input;
  if (!GST_STATE_CODES[sellerStateCode]) throw new Error(`unknown sellerStateCode: ${sellerStateCode}`);
  if (!description) throw new Error('description is required');
  const taxableValueMinor = Math.round(amountMinor * quantity);
  const taxMinor = computeGstMinor(taxableValueMinor, rate);
  const intraState = isIntraStateSupply(sellerStateCode, customerGstin);
  return {
    invoiceNumber: formatInvoiceNumber(invoiceSeq, issueDate),
    issueDate: issueDate.toISOString().slice(0, 10),
    description,
    quantity,
    taxableValueMinor,
    taxRate: rate,
    taxMinor,
    totalMinor: taxableValueMinor + taxMinor,
    currency,
    intraState,
    breakup: splitGst(taxMinor, intraState),
    sac: GST_SAC_OIDAR,
  };
}
