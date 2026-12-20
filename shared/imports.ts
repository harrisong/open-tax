import Papa from 'papaparse';
import { digest } from './hash';
import { z } from 'zod';
import { providerSchema, saleSchema, w2Schema, type Sale, type W2 } from './schema';

export const importRequestSchema = z.object({
  provider: providerSchema, name: z.string().min(1).max(200), text: z.string().min(1).max(2_000_000),
});
export type ImportRequest = z.infer<typeof importRequestSchema>;
export { digest } from './hash';
const normalize = (key: string) => key.toLowerCase().replace(/[^a-z0-9]/g, '');
const aliases: Record<string, string[]> = {
  taxYear: ['taxyear', 'year'], employer: ['employer', 'employername', 'company'],
  wages: ['wages', 'box1', 'wages tips other compensation', 'box1wages'],
  federalWithholding: ['federalwithholding', 'federalincometaxwithheld', 'box2'],
  socialSecurityWages: ['socialsecuritywages', 'box3'],
  socialSecurityWithholding: ['socialsecuritywithholding', 'socialsecuritytaxwithheld', 'box4'],
  medicareWages: ['medicarewages', 'medicarewagesandtips', 'box5'],
  medicareWithholding: ['medicarewithholding', 'medicaretaxwithheld', 'box6'],
  owner: ['owner'], description: ['description', 'securitydescription', 'symbol', 'security'],
  acquired: ['acquired', 'dateacquired', 'acquisitiondate', 'dateacquiredopen'],
  sold: ['sold', 'datesold', 'saledate', 'date sold or disposed', 'date sold close'],
  proceeds: ['proceeds', 'salesproceeds', 'grossproceeds'],
  reportedBasis: ['reportedbasis', 'costbasis', 'cost or other basis', 'costbasisamount'],
  compensationBasis: ['compensationbasis', 'w2basisadjustment', 'additionalcompensationbasis'],
  washSale: ['washsale', 'washsalelossdisallowed', 'washsaledisallowed'],
  basisReported: ['basisreported', 'basisreportedtoirs', 'covered'],
  equityType: ['equitytype', 'stocktype'], basisNote: ['basisnote', 'notes'],
};
const aliasLookup = new Map(Object.entries(aliases).flatMap(([key, values]) => values.map((v) => [normalize(v), key] as const)));

export function parseMoney(value: unknown, field: string, optional = false) {
  const text = String(value ?? '').trim();
  if (optional && !text) return 0;
  if (!/^\$?(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{1,2})?$/.test(text)) throw new Error(`${field}: enter a nonnegative USD amount with a decimal point and at most two decimal places. Commas must be three-digit thousands separators; use 0 for zero.`);
  const clean = text.replace(/^\$/, '').replace(/,/g, '');
  const [whole, fractional = ''] = clean.split('.');
  return Number(whole) * 100 + Number(fractional.padEnd(2, '0'));
}
function date(value: unknown) {
  const text = String(value ?? '').trim();
  const match = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(text);
  return match ? `${match[3]}-${match[1].padStart(2, '0')}-${match[2].padStart(2, '0')}` : text;
}
function boolean(value: unknown) {
  const text = String(value ?? '').trim().toLowerCase();
  if (['true', 'yes', 'covered', '1'].includes(text)) return true;
  if (['false', 'no', 'noncovered', '0'].includes(text)) return false;
  throw new Error('basisReported: specify true/false (or covered/noncovered).');
}

export function parseImport(input: ImportRequest) {
  if (!/\.(csv|json)$/i.test(input.name)) throw new Error('Use CSV or JSON. PDF/OCR extraction and live account connections are not included in this MVP.');
  let rows: Record<string, unknown>[];
  if (/\.json$/i.test(input.name)) {
    const parsed: unknown = JSON.parse(input.text);
    if (!Array.isArray(parsed) || parsed.some((row) => row === null || typeof row !== 'object' || Array.isArray(row))) throw new Error('JSON must be an array of records with dollar amounts (not cents).');
    rows = parsed;
  } else {
    const parsed = Papa.parse<Record<string, unknown>>(input.text.replace(/^\uFEFF/, ''), { header: true, skipEmptyLines: 'greedy' });
    if (parsed.errors.length) throw new Error(`CSV: ${parsed.errors[0].message}`);
    if (parsed.meta.renamedHeaders && Object.keys(parsed.meta.renamedHeaders).length) throw new Error('CSV contains duplicate column headers.');
    rows = parsed.data;
  }
  if (!rows.length || rows.length > 5000) throw new Error('Import between 1 and 5,000 rows.');
  const mapped = rows.map((row, index) => {
    const result: Record<string, unknown> = {};
    for (const [name, value] of Object.entries(row)) {
      const key = aliasLookup.get(normalize(name));
      if (!key) continue;
      if (key in result) throw new Error(`Row ${index + 1}: more than one column maps to ${key}.`);
      result[key] = value;
    }
    return result;
  });
  const kind = 'employer' in mapped[0] ? 'w2' as const : 'sales' as const;
  const used = new Set(kind === 'w2' ? ['taxYear', 'employer', 'owner', 'wages', 'federalWithholding', 'socialSecurityWages', 'socialSecurityWithholding', 'medicareWages', 'medicareWithholding'] : ['taxYear', 'description', 'acquired', 'sold', 'proceeds', 'reportedBasis', 'compensationBasis', 'washSale', 'basisReported', 'equityType', 'basisNote']);
  const ignored = new Map<string, { name: string; populatedRows: number; taxRelevant: boolean }>();
  for (const row of rows) for (const [name, value] of Object.entries(row)) {
    const normalized = normalize(name), key = aliasLookup.get(normalized);
    if (key && used.has(key)) continue;
    const text = String(value ?? '').trim();
    const item = ignored.get(name) || { name, populatedRows: 0, taxRelevant: false };
    if (text) {
      item.populatedRows++;
      // Positive unsupported income/withholding is an error. Ambiguous fields
      // (including W-2 box 12 codes and supplemental basis) require human review;
      // their values may already be reflected in mapped wage/basis amounts.
      const taxColumn = /interest|dividend|withhold|federaltax|taxwithheld|capitalgaindistribution|foreign|hsa|box12w|3921/.test(normalized);
      if (taxColumn && !/^\$?0(?:\.0+)?$/.test(text)) item.taxRelevant = true;
    }
    ignored.set(name, item);
  }
  const w2s: W2[] = [], sales: Sale[] = [];
  const occurrences = new Map<string, number>();
  mapped.forEach((row, i) => {
    try {
      if (String(row.taxYear) !== '2025') throw new Error('taxYear must be 2025. Add a taxYear column to confirm the source year.');
      const base = { provider: input.provider, reviewed: false };
      const money = (key: string, optional = false) => parseMoney(row[key], key, optional);
      const record = kind === 'w2' ? w2Schema.omit({ id: true }).parse({
        ...base, employer: row.employer, owner: row.owner || 'taxpayer', wages: money('wages'),
        federalWithholding: money('federalWithholding'), socialSecurityWages: money('socialSecurityWages'),
        socialSecurityWithholding: money('socialSecurityWithholding'), medicareWages: money('medicareWages'), medicareWithholding: money('medicareWithholding'),
      }) : saleSchema.parse({
        ...base, id: 'pending', description: row.description, acquired: date(row.acquired), sold: date(row.sold),
        proceeds: money('proceeds'), reportedBasis: money('reportedBasis'), compensationBasis: money('compensationBasis', true),
        washSale: money('washSale', true), basisReported: boolean(row.basisReported),
        equityType: String(row.equityType || 'stock').toLowerCase(), basisNote: String(row.basisNote || ''),
      });
      // Stable identity also detects reformatted or overlapping file imports.
      const signature = digest(JSON.stringify(record));
      const count = occurrences.get(signature) ?? 0;
      occurrences.set(signature, count + 1);
      const id = `${signature.slice(0, 32)}-${count}`;
      if (kind === 'w2') w2s.push({ ...record, id } as W2);
      else sales.push({ ...record, id } as Sale);
    } catch (error) {
      const message = error instanceof z.ZodError ? error.issues.map((e) => `${e.path.join('.')}: ${e.message}`).join('; ') : (error as Error).message;
      throw new Error(`Row ${i + 1}: ${message}`);
    }
  });
  if (w2s.length > 100) throw new Error('Import at most 100 W-2 records.');
  return { kind, w2s, sales, rowCount: rows.length, digest: digest(`${input.provider}\n${input.text.replace(/\r\n/g, '\n').trim()}`), importCoverage: { parserVersion: 2 as const, ignoredColumns: [...ignored.values()] } };
}
