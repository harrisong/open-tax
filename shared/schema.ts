import { z } from 'zod';
import { auditPacketSchema, reviewResolutionSchema, type AuditReport } from './audit/types';

// All monetary inputs are integer cents. IRS form lines are rounded to dollars.
export const moneySchema = z.number().int().min(0).max(100_000_000_000);
export const providerSchema = z.enum(['adp', 'workday', 'gusto', 'fidelity', 'robinhood', 'schwab', 'other']);
export type Provider = z.infer<typeof providerSchema>;
export const profileSchema = z.object({
  name: z.string().trim().min(2).max(100),
  filingStatus: z.enum(['single', 'married_joint']),
  taxYear: z.literal(2025),
  estimatedPayments: moneySchema,
  scopeConfirmed: z.boolean(),
  unsupportedSituations: z.array(z.enum([
    'iso', 'dependents', 'itemized', 'other_income', 'carryovers', 'credits',
    'foreign', 'senior', 'adjustments', 'special_stock',
  ])).max(10),
}).strict();
export type Profile = z.infer<typeof profileSchema>;

export const w2Schema = z.object({
  id: z.string().min(1).max(100),
  provider: providerSchema,
  employer: z.string().trim().min(1).max(150),
  owner: z.enum(['taxpayer', 'spouse']),
  wages: moneySchema,
  federalWithholding: moneySchema,
  socialSecurityWages: moneySchema,
  socialSecurityWithholding: moneySchema,
  medicareWages: moneySchema,
  medicareWithholding: moneySchema,
  reviewed: z.boolean(),
}).strict();
export type W2 = z.infer<typeof w2Schema>;

const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((v) => {
  const date = new Date(`${v}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === v;
}, 'Use a real calendar date in YYYY-MM-DD format');
export const saleSchema = z.object({
  id: z.string().min(1).max(100),
  provider: providerSchema,
  description: z.string().trim().min(1).max(150),
  acquired: dateSchema,
  sold: dateSchema.refine((v) => v.startsWith('2025-'), 'Sale must be in tax year 2025'),
  proceeds: moneySchema,
  reportedBasis: moneySchema,
  compensationBasis: moneySchema,
  washSale: moneySchema,
  basisReported: z.boolean(),
  equityType: z.enum(['stock', 'rsu', 'espp']),
  basisNote: z.string().trim().max(500),
  reviewed: z.boolean(),
}).strict().refine((sale) => sale.acquired <= sale.sold, 'Acquisition must be on or before the sale');
export type Sale = z.infer<typeof saleSchema>;

export const documentSchema = z.object({
  id: z.string(), name: z.string(), provider: providerSchema,
  kind: z.enum(['w2', 'sales']), importedAt: z.string(), digest: z.string(),
  rowCount: z.number().int(), recordIds: z.array(z.string()),
  originalRecords: z.array(z.union([w2Schema, saleSchema])).optional(),
  importCoverage: z.object({
    parserVersion: z.literal(2),
    ignoredColumns: z.array(z.object({ name: z.string(), populatedRows: z.number().int(), taxRelevant: z.boolean() })),
  }).optional(),
});
export type SourceDocument = z.infer<typeof documentSchema>;
export const eventSchema = z.object({ id: z.string(), at: z.string(), action: z.string(), detail: z.string() });
export const approvalSchema = z.object({
  id: z.string(), hash: z.string(), revision: z.number().int(), approvedAt: z.string(), reviewer: z.string(),
  auditHash: z.string().optional(), pdfHash: z.string().optional(), auditorVersion: z.string().optional(),
});
export const receiptSchema = z.object({
  id: z.string(), hash: z.string(), submittedAt: z.string(), status: z.literal('simulated'),
  message: z.string(),
});
export const comparisonSchema = z.object({
  source: z.string().trim().min(3).max(200), reviewer: z.string().trim().min(2).max(100),
  taxYear: z.literal(2025), filingStatus: z.enum(['single', 'married_joint']),
  lines: z.object({ '11a': z.number().int(), '15': z.number().int().nonnegative(), '24': z.number().int().nonnegative(), '33': z.number().int().nonnegative(), '35a': z.number().int().nonnegative(), '37': z.number().int().nonnegative() }).strict(),
}).strict();
export type ExternalComparison = z.infer<typeof comparisonSchema>;
export const returnSchema = z.object({
  schemaVersion: z.literal(1), id: z.string(), revision: z.number().int().positive(),
  mode: z.enum(['demo', 'personal']), profile: profileSchema,
  w2s: z.array(w2Schema).max(100), sales: z.array(saleSchema).max(5000),
  documents: z.array(documentSchema), approval: approvalSchema.nullable(),
  receipt: receiptSchema.nullable(), events: z.array(eventSchema),
  auditPacket: auditPacketSchema.optional(), auditResolutions: z.array(reviewResolutionSchema).optional(),
  comparison: comparisonSchema.optional(),
});
export type TaxReturn = z.infer<typeof returnSchema>;
export type Issue = { id: string; severity: 'blocker' | 'info'; title: string; detail: string; target: 'profile' | 'imports' | 'equity' };
export type FormLine = { line: string; label: string; amount: number; source?: string };
export type DraftForm = { id: string; title: string; subtitle: string; lines: FormLine[] };
export type Calculation = {
  wages: number; shortTerm: number; longTerm: number; capitalIncome: number;
  agi: number; deduction: number; taxableIncome: number; ordinaryIncome: number;
  preferentialIncome: number; incomeTax: number; niit: number; additionalMedicare: number;
  additionalMedicareWithheld: number; excessSocialSecurity: number; totalTax: number;
  withholding: number; payments: number; refund: number; amountDue: number;
  marginalRate: number; effectiveRate: number; basisAdjustments: number;
  capitalLossCarryforward: number; issues: Issue[]; forms: DraftForm[];
};
export type Workspace = { taxReturn: TaxReturn; calculation: Calculation; hash: string; auditReport: AuditReport };

export const PROVIDERS: { id: Provider; name: string; category: 'Payroll' | 'Brokerage' | 'Other'; letter: string; color: string }[] = [
  { id: 'adp', name: 'ADP', category: 'Payroll', letter: 'adp', color: '#ce3036' },
  { id: 'workday', name: 'Workday', category: 'Payroll', letter: 'w', color: '#e49226' },
  { id: 'gusto', name: 'Gusto', category: 'Payroll', letter: 'g', color: '#ef6b59' },
  { id: 'fidelity', name: 'Fidelity', category: 'Brokerage', letter: 'F', color: '#40742b' },
  { id: 'robinhood', name: 'Robinhood', category: 'Brokerage', letter: '↗', color: '#3d773f' },
  { id: 'schwab', name: 'Charles Schwab', category: 'Brokerage', letter: 'cs', color: '#1684b8' },
  { id: 'other', name: 'Other source', category: 'Other', letter: '+', color: '#777b85' },
];

export const SCOPE_ITEMS: { id: Profile['unsupportedSituations'][number]; label: string }[] = [
  { id: 'iso', label: 'ISO exercise, AMT adjustments, or a prior-year AMT credit' },
  { id: 'dependents', label: 'Dependents, or someone can claim me as a dependent' },
  { id: 'itemized', label: 'Itemized deductions or Schedule 1-A deductions (tips, overtime, car loan interest)' },
  { id: 'other_income', label: 'Interest, dividends, crypto, self-employment, rental, retirement, or other income' },
  { id: 'carryovers', label: 'Prior-year capital losses or other carryovers' },
  { id: 'credits', label: 'Tax credits, marketplace insurance (1095-A), or estimated-tax penalties' },
  { id: 'foreign', label: 'Foreign income/accounts, nonresident status, or community-property adjustments' },
  { id: 'senior', label: 'Either filer is 65 or older, blind, or under 25' },
  { id: 'adjustments', label: 'HSA/IRA deductions, student-loan interest, or other income adjustments' },
  { id: 'special_stock', label: 'Options, QSBS, collectibles, straddles, short sales, or unreported equity compensation' },
];
