import type { Calculation, TaxReturn } from '../schema';
import { digest, stableJson } from '../hash';
import { returnHash } from '../fingerprint';
import { AUDITOR_VERSION, type AuditCheck, type AuditReport } from './types';
import { IRS, referenceReturn, whole } from './reference';
import { REFERENCE_PROVENANCE } from './provenance';

// Checks deliberately inspect the supplied candidate. This module never calls
// calculate() or assumes the producer's own issue list proves correctness.
export function auditReturn(t: TaxReturn, candidate: Calculation): AuditReport {
  const inputHash = returnHash(t), expected = referenceReturn(t);
  const checks: AuditCheck[] = [];
  const add = (check: AuditCheck) => checks.push(check);
  const check = (id: string, ok: boolean, title: string, detail: string, action: string, target: AuditCheck['target'], status: 'error' | 'review' = 'error', records?: string[]) => add({ id, category: 'input', status: ok ? 'pass' : status, title, detail, action, target, source: IRS.checklist, records });
  const compare = (id: string, wanted: number, actual: number | undefined, title: string, source = IRS.instructions, category: AuditCheck['category'] = 'calculation') => add({
    id, category, status: actual === wanted ? 'pass' : 'error', title,
    detail: actual === wanted ? 'Matches the independent IRS-based calculation.' : 'The output differs from the independently computed value. Do not approve this draft until the discrepancy is fixed.',
    action: 'Check the linked source records and calculation. Correct the input or report an engine/form-mapping defect; a review note cannot waive a numerical error.',
    target: 'forms', expected: wanted, actual: actual ?? 'missing', source,
  });
  for (const [name, value] of Object.entries(expected.summary)) compare(`math.${name}`, value, candidate[name as keyof typeof expected.summary], name.replace(/([A-Z])/g, ' $1'));
  const explanations: Record<string, string> = {
    wages: `Sum W-2 box 1 in cents, then round once: ${t.w2s.map((w) => `${w.employer}: $${(w.wages / 100).toFixed(2)}`).join('; ') || 'no W-2s'}.`,
    agi: `Wages ${expected.summary.wages} + deductible net capital result ${expected.summary.capitalIncome}.`,
    deduction: '2025 standard deduction: $15,750 single / $31,500 joint after P.L. 119-21.',
    taxableIncome: `AGI ${expected.summary.agi} minus deduction ${expected.summary.deduction}, floored at zero.`,
    incomeTax: 'Independently follows the IRS 2025 Qualified Dividends and Capital Gain Tax Worksheet (p.38), published Tax Table (pp.68–79) or Tax Computation Worksheet (p.80). No qualified dividends are supported.',
    totalTax: `Income tax ${expected.summary.incomeTax} + NIIT ${expected.summary.niit} + Additional Medicare Tax ${expected.summary.additionalMedicare}.`,
    payments: `Federal withholding ${expected.summary.withholding} + estimated payments ${whole(t.profile.estimatedPayments)} + excess Social Security credit ${expected.summary.excessSocialSecurity}.`,
    refund: `Payments ${expected.summary.payments} minus total tax ${expected.summary.totalTax}, floored at zero.`,
    amountDue: `Total tax ${expected.summary.totalTax} minus payments ${expected.summary.payments}, floored at zero.`,
  };
  for (const c of checks) if (c.id.startsWith('math.')) { c.detail += ` ${explanations[c.id.slice(5)] || 'Uses the separately implemented IRS equations in shared/audit/reference.ts.'}`; c.records = [...t.w2s, ...t.sales].map((r) => r.id); }
  const ids = candidate.forms.map((f) => f.id);
  for (const id of new Set([...Object.keys(expected.forms), ...ids])) {
    add({ id: `forms.presence.${id}`, category: 'form', status: Object.hasOwn(expected.forms, id) && ids.filter((v) => v === id).length === 1 ? 'pass' : 'error', title: `Required form: ${id}`, detail: 'Each required form must appear exactly once in the structured output; Form 8949 is then paginated in the PDF.', action: 'Regenerate the draft or correct the form-selection logic.', expected: Object.hasOwn(expected.forms, id) ? 1 : 0, actual: ids.filter((v) => v === id).length, source: IRS.instructions, target: 'forms' });
    const actual = candidate.forms.find((f) => f.id === id);
    if (!actual || !expected.forms[id]) continue;
    for (const [line, value] of Object.entries(expected.forms[id])) {
      const entries = actual.lines.filter((l) => l.line === line);
      compare(`form.${id}.${line}`, value, entries.length === 1 ? entries[0].amount : undefined, `${id} · line ${line}`, id === '8949' ? IRS.sales : IRS.instructions, 'form');
    }
    for (const line of actual.lines) if (!Object.hasOwn(expected.forms[id], line.line)) add({ id: `form.extra.${id}.${line.line}`, category: 'form', status: 'error', title: `Unverified output: ${id}, line ${line.line}`, detail: 'The auditor has no rule for this generated line.', action: 'Add an independently verified audit rule before approval.', target: 'forms', actual: line.amount, source: IRS.instructions });
  }
  const records = [...t.w2s, ...t.sales];
  check('records.present', records.length > 0, 'At least one income document is present', 'An empty return cannot be approved.', 'Import all applicable wage and brokerage statements.', 'imports');
  check('records.ids', new Set(records.map((r) => r.id)).size === records.length, 'Record identities are unique', 'Duplicate record IDs make source tracing ambiguous.', 'Remove duplicate records and re-import the original document.', 'imports');
  for (const record of records) {
    const owners = t.documents.filter((d) => d.recordIds.includes(record.id));
    check(`source.${record.id}`, owners.length === 1 && owners[0].kind === ('employer' in record ? 'w2' : 'sales') && owners[0].provider === record.provider, `Source provenance: ${'employer' in record ? record.employer : record.description}`, 'Every normalized record must belong to exactly one source document with matching record type and provider.', 'Re-import the original document to restore its provenance.', 'imports', 'error', [record.id]);
  }
  for (const d of t.documents) {
    check(`document.count.${d.id}`, d.rowCount === d.recordIds.length && new Set(d.recordIds).size === d.rowCount && d.recordIds.every((id) => records.some((r) => r.id === id)) && (!d.originalRecords || (d.originalRecords.length === d.rowCount && new Set(d.originalRecords.map((r) => r.id)).size === d.rowCount && d.originalRecords.every((r) => d.recordIds.includes(r.id)))), `Document record count: ${d.name}`, 'Source row count, snapshot identities, record references, and current records must reconcile.', 'Re-import the document; do not approve missing or orphaned rows.', 'imports');
    check(`document.snapshot.${d.id}`, Boolean(d.originalRecords?.length), `Original import snapshot: ${d.name}`, 'Normalized snapshots preserve the original imported values. They do not authenticate the source statement.', 'Re-import this legacy document or document a manual comparison with its original.', 'imports', 'review');
    check(`document.coverage.${d.id}`, Boolean(d.importCoverage) || t.mode === 'demo', `Column coverage: ${d.name}`, 'Older imports did not record discarded columns; completeness cannot be inferred.', 'Re-import with the current parser, or record which columns were checked against the full original statement.', 'imports', 'review');
    for (const column of d.importCoverage?.ignoredColumns || []) {
      if (!column.populatedRows) continue;
      add({ id: `ignored.${d.id}.${column.name}`, category: 'input', status: column.taxRelevant ? 'error' : 'review', title: `Not imported: ${column.name}`, detail: `${d.name} has ${column.populatedRows} populated row(s) in this column. It was not directly imported; values may or may not already be reflected in mapped amounts.`, action: column.taxRelevant ? 'This column indicates unsupported tax amounts. Add support or use a preparer; removing the column does not make the income disappear.' : 'Compare this column to the original statement. Explain whether mapped wages/basis already include it, correct those mapped fields if necessary, and identify any additional required tax treatment in the profile.', target: 'imports', source: IRS.checklist });
    }
    for (const original of d.originalRecords || []) {
      const current = records.find((r) => r.id === original.id);
      if (!current) continue;
      const changed = Object.keys(original).filter((key) => !['reviewed', 'basisNote'].includes(key) && JSON.stringify((original as Record<string, unknown>)[key]) !== JSON.stringify((current as Record<string, unknown>)[key]));
      const describe = (v: unknown) => typeof v === 'number' ? `$${(v / 100).toFixed(2)}` : String(v);
      check(`source.edit.${original.id}`, !changed.length, `Changes from imported source: ${'employer' in original ? original.employer : original.description}`, changed.length ? `Changes: ${changed.map((key) => `${key}: ${describe((original as Record<string, unknown>)[key])} → ${describe((current as Record<string, unknown>)[key])}`).join('; ')}. Original values remain in the export.` : 'Current amounts match the original normalized snapshot.', 'Record the corrected or supplemental statement supporting these edits, including why the original value was wrong.', 'employer' in original ? 'imports' : 'equity', 'review', [original.id]);
    }
  }
  const duplicates = new Map<string, string[]>();
  for (const r of records) {
    const values = Object.fromEntries(Object.entries(r).filter(([key]) => !['id', 'provider', 'reviewed', 'basisNote'].includes(key)));
    const key = stableJson(values);
    duplicates.set(key, [...(duplicates.get(key) || []), r.id]);
  }
  for (const group of duplicates.values()) if (group.length > 1) check(`duplicates.${group.join('.')}`, false, 'Possible duplicate tax records', `${group.length} records have identical tax facts, including across source providers. Separate identical stock lots can be legitimate.`, 'Match these records to distinct original statements or tax lots. Remove actual duplicates; otherwise explain why each is separate.', 'imports', 'review', group);
  for (const w of t.w2s) {
    check(`w2.review.${w.id}`, w.reviewed, `W-2 review: ${w.employer}`, 'Compare boxes 1–6 with the original W-2.', 'Open Documents and mark this W-2 reviewed only after comparing the amounts.', 'imports', 'error', [w.id]);
    check(`w2.ss-cap.${w.id}`, w.socialSecurityWages <= 17610000 && w.socialSecurityWithholding <= 1091820, `Social Security cap: ${w.employer}`, '2025 box 3 maximum is $176,100; employee Social Security tax maximum is $10,918.20 per employer.', 'Verify boxes 3 and 4 and obtain an employer correction if necessary.', 'imports', 'error', [w.id]);
    check(`w2.ss-rate.${w.id}`, Math.abs(w.socialSecurityWithholding - Math.round(w.socialSecurityWages * 62 / 1000)) <= 100, `Social Security withholding: ${w.employer}`, 'Box 4 is compared with 6.2% of box 3, allowing $1 for payroll rounding.', 'Reconcile the original W-2 or document special payroll treatment; special wage/tip categories may require another form.', 'imports', 'review', [w.id]);
    check(`w2.med.${w.id}`, w.medicareWithholding + 100 >= Math.round(w.medicareWages * 145 / 10000), `Medicare withholding: ${w.employer}`, 'Box 6 should include regular Medicare withholding of 1.45% of box 5 in this supported scope.', 'Correct the imported box values or obtain review of special payroll treatment.', 'imports', 'error', [w.id]);
    check(`w2.wage-order.${w.id}`, w.medicareWages >= w.wages, `Wage-box reconciliation: ${w.employer}`, 'Box 5 below box 1 can indicate swapped fields or special wage treatment.', 'Check boxes 1 and 5 against the original W-2 and explain any legitimate difference.', 'imports', 'review', [w.id]);
    check(`w2.federal.${w.id}`, w.federalWithholding <= w.wages, `Federal withholding plausibility: ${w.employer}`, 'Federal withholding exceeds box 1 wages.', 'Verify dollars versus cents and check whether the W-2 was entered correctly.', 'imports', 'review', [w.id]);
  }
  const employerTotals = new Map<string, number>();
  for (const w of t.w2s) {
    const key = `${w.owner}:${w.employer.toLowerCase().replace(/[^a-z0-9]/g, '')}`;
    employerTotals.set(key, (employerTotals.get(key) || 0) + w.socialSecurityWithholding);
  }
  for (const [key, value] of employerTotals) check(`w2.employer-total.${key}`, value <= 1091820, 'Same-employer Social Security withholding', `${key}: combined withholding is $${(value / 100).toFixed(2)}. Same-employer excess is not a multiple-employer return credit.`, 'Check for a duplicated/corrected W-2 and obtain employer correction before proceeding.', 'imports');
  if (['taxpayer', 'spouse'].some((owner) => t.w2s.filter((w) => w.owner === owner).length > 1)) add({ id: 'human.employer-identities', category: 'coverage', status: 'review', title: 'Verify employer identities and original/corrected W-2 versions', detail: 'More than one W-2 is assigned to the same person. The model has employer names but no EINs or W-2c replacement relationship. A corrected statement can differ in amounts and escape exact-duplicate checks.', action: 'Compare employer EINs and W-2/W-2c versions. Do not add an original and its replacement as separate income. Confirm genuine separate wage statements and any multiple-employer excess Social Security credit for each person.', source: IRS.instructions, target: 'imports' });
  for (const s of t.sales) {
    check(`sale.review.${s.id}`, s.reviewed, `Stock-sale review: ${s.description}`, 'Dates, proceeds, basis and wash-sale adjustments need original-statement verification.', 'Review this sale in Equity workspace.', 'equity', 'error', [s.id]);
    check(`sale.basis-note.${s.id}`, (s.equityType === 'stock' && !s.compensationBasis) || s.basisNote.length >= 20, `Equity basis evidence: ${s.description}`, 'A supplemental statement or payroll record must support compensation basis already taxed as wages.', 'Record the supporting statement, compensation amount, tax year, and why it is absent from broker basis.', 'equity', 'error', [s.id]);
    check(`sale.zero-basis.${s.id}`, s.reportedBasis + s.compensationBasis > 0, `Zero cost basis: ${s.description}`, 'Zero can be correct, but can also represent missing RSU/ESPP or transferred-account basis.', 'Confirm zero is real using acquisition/vesting records; otherwise correct it.', 'equity', 'review', [s.id]);
    if (s.equityType === 'rsu' && s.reportedBasis > 0 && s.compensationBasis > 0) add({ id: `sale.double-basis.${s.id}`, category: 'input', status: 'review', title: `Possible double-counted RSU basis: ${s.description}`, detail: `The broker already reports $${(s.reportedBasis / 100).toFixed(2)} of basis and you added another $${(s.compensationBasis / 100).toFixed(2)}. The vest value may already be included in the first amount.`, action: 'Compare total adjusted basis on the supplemental statement with reported basis. Add only missing compensation, not the entire vest value again. Explain any legitimate partial-basis correction.', source: IRS.compensation, target: 'equity', records: [s.id] });
    check(`sale.wash.${s.id}`, s.washSale <= Math.max(0, s.reportedBasis + s.compensationBasis - s.proceeds), `Wash-sale adjustment: ${s.description}`, 'Disallowed loss must not exceed the economic loss for this supported transaction type.', 'Reconcile proceeds, corrected basis and disallowed loss.', 'equity', 'error', [s.id]);
  }
  if (t.sales.some((s) => s.washSale > 0 || s.proceeds < s.reportedBasis + s.compensationBasis)) add({ id: 'human.wash-sales', category: 'coverage', status: 'review', title: 'Cross-account wash sales need human review', detail: 'Sales alone cannot establish all replacement purchases in the 30 days before/after a loss, including spouse and IRA accounts.', action: 'Compare acquisition activity across all accounts and document replacement-share basis adjustments. A broker-specific 1099-B is not sufficient for every cross-account case.', source: IRS.stock, target: 'equity' });
  if (t.sales.some((s) => s.equityType === 'espp')) add({ id: 'human.espp-compensation', category: 'coverage', status: 'review', title: 'Verify ESPP disposition and compensation treatment', detail: 'The engine does not determine qualifying/disqualifying-disposition compensation from grant dates, purchase fair market value and plan discounts. It uses the compensation basis you supplied.', action: 'Use Form 3922/plan records and payroll statements to verify the grant/purchase/sale holding tests, ordinary compensation, W-2 inclusion and additional basis for each ESPP sale. Identify unreported compensation or other unsupported treatment in Tax profile.', source: IRS.compensation, target: 'equity', records: t.sales.filter((s) => s.equityType === 'espp').map((s) => s.id) });
  check('profile.scope', t.profile.scopeConfirmed, 'Supported-scope interview completed', 'Only single/joint resident filers, ages 25–64, ordinary W-2 wages and stock sales, and the standard deduction are modeled.', 'Review the Tax profile interview.', 'profile');
  check('profile.name', t.profile.name !== 'Your name', 'Taxpayer name is entered for the review draft', 'The initial placeholder is not a reviewed taxpayer identity. Full identity and SSN validation remain outside this MVP.', 'Enter the taxpayer name in Tax profile and compare it with the original documents.', 'profile');
  check('equity.wage-basis', t.sales.filter((s) => s.acquired.startsWith('2025-') || s.equityType === 'espp').reduce((n, s) => n + s.compensationBasis, 0) <= t.w2s.reduce((n, w) => n + w.wages, 0), 'Current-year equity compensation is supported by wages', 'Additional current-year compensation basis cannot exceed all reported W-2 wages.', 'Import the W-2 supporting compensation and reconcile its basis evidence.', 'equity');
  check('profile.unsupported', t.profile.unsupportedSituations.length === 0, 'Unsupported situations identified', `Selected: ${t.profile.unsupportedSituations.join(', ') || 'none'}. Uncomputed income, deductions or credits cannot be waived with a note.`, 'Use an expanded engine or qualified preparer for these situations.', 'profile');
  check('profile.owner', t.profile.filingStatus !== 'single' || t.w2s.every((w) => w.owner === 'taxpayer'), 'W-2 ownership matches filing status', 'A single return cannot contain spouse income.', 'Correct filing status or W-2 ownership.', 'profile');
  check('scope.amt', expected.summary.agi <= 500000, 'High-income AMT coverage', 'AMT is not calculated. The supported AGI ceiling is $500,000 and any ISO/AMT adjustment is outside scope.', 'Obtain an AMT calculation from a qualified preparer or expanded tax engine.', 'profile');
  check('scope.eic', expected.summary.wages === 0 || expected.summary.wages >= (t.profile.filingStatus === 'single' ? 19104 : 26214), 'Earned income credit coverage', 'Low earned income may qualify for EIC, which this engine does not calculate.', 'Review EIC eligibility using a complete tax interview.', 'profile');
  if (expected.summary.taxableIncome === 0 && expected.summary.capitalIncome < 0) add({ id: 'scope.carryforward', category: 'coverage', status: 'review', title: 'Capital-loss carryforward is only provisional', detail: 'Zero taxable income can preserve losses beyond the simple $3,000 annual limitation.', action: 'Complete the IRS Capital Loss Carryover Worksheet before carrying this amount to next year.', source: IRS.capital, target: 'equity' });
  add({ id: 'human.completeness', category: 'coverage', status: 'review', title: 'Reconcile the complete document inventory', detail: 'The software cannot detect a W-2, 1099-INT/DIV, corrected statement, prior-year carryover, deduction or credit that you never provide.', action: 'Compare all employers, brokerages, banks and prior-year records with this workspace. Record which statements and tax situations were checked; identify unsupported items in Tax profile.', source: IRS.checklist, target: 'imports' });
  if (t.profile.estimatedPayments > 0) add({ id: 'human.estimated-payments', category: 'coverage', status: 'review', title: 'Verify estimated tax payments were credited to 2025', detail: 'The calculation uses the entered amount but cannot confirm payment settlement, attribution to the correct taxpayer/year, or amounts carried forward from a prior refund.', action: 'Compare IRS account/payment receipts with Form 1040 line 26 and document the payments included. Do not count W-2 withholding twice.', source: IRS.instructions, target: 'profile' });
  if (t.comparison) {
    check('comparison.status', t.comparison.filingStatus === t.profile.filingStatus, 'Independent comparison filing status', 'Comparison values must be for the same tax year, taxpayer, filing status and source records.', 'Correct the comparison or the filing profile.', 'audit');
    for (const [line, value] of Object.entries(t.comparison.lines)) {
      compare(`comparison.${line}`, value, candidate.forms.find((f) => f.id === '1040')?.lines.find((l) => l.line === line)?.amount, `Independent preparer comparison · 1040 line ${line}`, IRS.checklist);
      const comparison = checks.at(-1)!;
      comparison.detail = `${comparison.status === 'pass' ? 'Matches' : 'Differs from'} the reference manually transcribed by ${t.comparison.reviewer} from ${t.comparison.source}. The external reference is not machine-authenticated; a disagreement alone does not prove which return is correct.`;
      comparison.action = 'Verify both returns use the same taxpayer, year, filing status, inputs and scope. Reconcile rounding and other differences with IRS instructions or a qualified preparer, then enter the verified reference figures and document their source.';
    }
  } else add({ id: 'coverage.external', category: 'coverage', status: 'limitation', title: 'No independent preparer comparison supplied', detail: 'This auditor is separately implemented but belongs to the same open-source project. It is not a CPA opinion or TurboTax certification.', action: 'Have a qualified reviewer compare the draft with source documents. Optionally enter same-return figures from a preparer or another tax package below.', source: IRS.checklist, target: 'audit' });
  add({ id: 'coverage.filing', category: 'coverage', status: 'limitation', title: 'These are not filing-ready returns', detail: 'SSNs, full taxpayer/spouse identity, addresses and signatures are incomplete. State taxes, full credits/deductions/AMT and IRS MeF validation are not covered. Live transmission is unavailable.', action: 'Complete preparation and filing with a qualified preparer or supported filing software. Draft approval does not authorize IRS filing.', source: IRS.checklist, target: 'profile' });
  add({ id: 'coverage.originals', category: 'coverage', status: 'limitation', title: 'Original document authenticity is not machine-verified', detail: 'Checks use normalized records and their snapshots. The app does not verify employers, broker statements or amounts against IRS transcripts.', action: 'Keep original source documents and compare them during human review.', source: IRS.checklist, target: 'imports' });

  const packet = t.auditPacket?.version === AUDITOR_VERSION && t.auditPacket.inputHash === inputHash && t.auditPacket.checks.length > 0 ? t.auditPacket : undefined;
  if (packet) checks.push(...packet.checks);
  else add({ id: 'pdf.not-checked', category: 'pdf', status: 'error', title: 'Final PDF packet has not been audited for this revision', detail: 'Structured calculations are not proof that the rendered numbers are on the right lines.', action: 'Run the final PDF audit. The auditor reads the generated bytes and checks page/line positions before approval.', target: 'audit', source: IRS.checklist });
  for (const c of checks) c.fingerprint = digest(stableJson({ inputHash, version: AUDITOR_VERSION, check: { ...c, fingerprint: undefined } }));
  const resolutions = (t.auditResolutions || []).filter((r) => checks.some((c) => c.id === r.checkId && c.status === 'review' && c.fingerprint === r.fingerprint));
  const counts = { passed: checks.filter((c) => c.status === 'pass').length, errors: checks.filter((c) => c.status === 'error').length, review: checks.filter((c) => c.status === 'review').length, resolved: resolutions.length, limitations: checks.filter((c) => c.status === 'limitation').length };
  const report = { version: AUDITOR_VERSION, inputHash, reference: REFERENCE_PROVENANCE, filingStatus: 'not-filing-ready' as const, checks, resolutions, counts,
    pdfStatus: packet ? packet.checks.some((c) => c.status === 'error') ? 'failed' as const : 'passed' as const : 'not-checked' as const,
    pdfHash: packet?.pdfHash,
    status: counts.errors ? 'blocked' as const : counts.review > counts.resolved ? 'needs-human-review' as const : 'ready-for-human-approval' as const };
  return { ...report, hash: digest(stableJson({ ...report, comparison: t.comparison })) };
}
