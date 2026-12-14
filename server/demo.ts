import { randomUUID } from 'node:crypto';
import type { TaxReturn } from '../shared/schema';

export function createReturn(demo = false): TaxReturn {
  const at = new Date().toISOString();
  const taxReturn: TaxReturn = {
    schemaVersion: 1, id: randomUUID(), revision: 1, mode: demo ? 'demo' : 'personal',
    profile: { name: demo ? 'Alex Morgan' : 'Your name', taxYear: 2025, filingStatus: 'single', estimatedPayments: 0, scopeConfirmed: false, unsupportedSituations: [] },
    w2s: demo ? [{ id: 'demo-w2', provider: 'workday', employer: 'Acme Technologies, Inc.', owner: 'taxpayer', wages: 214_000_00, federalWithholding: 46_800_00, socialSecurityWages: 176_100_00, socialSecurityWithholding: 10_918_20, medicareWages: 237_500_00, medicareWithholding: 3_781_25, reviewed: true }] : [],
    sales: demo ? [
      { id: 'demo-rsu', provider: 'fidelity', description: 'ACME · 120 RSU shares', acquired: '2025-03-15', sold: '2025-06-20', proceeds: 19_800_00, reportedBasis: 0, compensationBasis: 18_000_00, washSale: 0, basisReported: true, equityType: 'rsu', basisNote: 'Demo supplemental statement: $18,000 vest income included in W-2 box 1. Broker reported zero basis.', reviewed: false },
      { id: 'demo-espp', provider: 'fidelity', description: 'ACME · 50 ESPP shares', acquired: '2025-02-03', sold: '2025-09-18', proceeds: 8_750_00, reportedBasis: 6_800_00, compensationBasis: 1_200_00, washSale: 0, basisReported: false, equityType: 'espp', basisNote: 'Demo disqualifying disposition: $1,200 compensation included in W-2 box 1, added to $6,800 purchase cost.', reviewed: false },
      { id: 'demo-nvda', provider: 'robinhood', description: 'NVDA · 40 shares', acquired: '2023-08-21', sold: '2025-08-25', proceeds: 7_200_00, reportedBasis: 3_400_00, compensationBasis: 0, washSale: 0, basisReported: true, equityType: 'stock', basisNote: '', reviewed: true },
      { id: 'demo-vti', provider: 'robinhood', description: 'VTI · 15 shares', acquired: '2024-01-10', sold: '2025-11-07', proceeds: 4_500_00, reportedBasis: 3_600_00, compensationBasis: 0, washSale: 0, basisReported: true, equityType: 'stock', basisNote: '', reviewed: true },
    ] : [],
    documents: demo ? [
      { id: 'doc-w2', name: '2025_Acme_W2.csv', provider: 'workday', kind: 'w2', importedAt: at, digest: 'demo-workday', rowCount: 1, recordIds: ['demo-w2'] },
      { id: 'doc-fidelity', name: '2025_Fidelity_sales.csv', provider: 'fidelity', kind: 'sales', importedAt: at, digest: 'demo-fidelity', rowCount: 2, recordIds: ['demo-rsu', 'demo-espp'] },
      { id: 'doc-robinhood', name: '2025_Robinhood_sales.csv', provider: 'robinhood', kind: 'sales', importedAt: at, digest: 'demo-robinhood', rowCount: 2, recordIds: ['demo-nvda', 'demo-vti'] },
    ] : [],
    approval: null, receipt: null,
    events: [{ id: randomUUID(), at, action: demo ? 'Demo workspace created' : 'Personal workspace created', detail: demo ? 'Fictional W-2 and brokerage data loaded.' : 'Empty 2025 federal return.' }],
  };
  for (const document of taxReturn.documents) {
    document.originalRecords = structuredClone([...taxReturn.w2s, ...taxReturn.sales].filter((r) => document.recordIds.includes(r.id)));
  }
  return taxReturn;
}
