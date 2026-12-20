import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { PDFDocument } from 'pdf-lib';
import { unzipSync, strFromU8 } from 'fflate';
import * as engine from '../shared/tax';
import { createReturn } from '../shared/demo';
import { command } from '../shared/commands';
import { auditReturn } from '../shared/audit';
import { auditPdf } from '../shared/audit/pdf-read';
import { auditFile } from '../shared/audit/files';
import { generatePdf } from '../shared/pdf';
import { referenceOrdinaryTax } from '../shared/audit/reference';
import { approve, returnHash, revise, simulateSubmission, workspace } from '../shared/workflow';
import { digest } from '../shared/hash';
import table from '../shared/audit/irs-tax-table-2025.json';
import { auditedReturn, loader } from './helpers/audited';

describe('independent numerical audit', () => {
  it('checks every published IRS tax-table interval, for both supported statuses', () => {
    expect(table.rows).toHaveLength(2062);
    expect(table.rows[0][0]).toBe(0); expect(table.rows.at(-1)![1]).toBe(100000);
    for (const [from, until, single, joint] of table.rows) {
      for (const amount of [from, until - 1]) {
        expect(referenceOrdinaryTax(amount, false)).toBe(single);
        expect(referenceOrdinaryTax(amount, true)).toBe(joint);
        expect(engine.ordinaryTax(amount, 'single')).toBe(single);
        expect(engine.ordinaryTax(amount, 'married_joint')).toBe(joint);
      }
    }
  });
  it('keeps independent arithmetic and PDF geometry separate from the producer', () => {
    for (const name of ['reference.ts', 'pdf-layout.ts']) {
      const text = readFileSync(new URL(`../shared/audit/${name}`, import.meta.url), 'utf8');
      expect(text).not.toMatch(/from ['"].*(?:\/tax|\/pdf)['"]/);
    }
  });
  it('detects a self-consistent but wrong tax result instead of trusting engine checks', () => {
    const t = createReturn(true), c = engine.calculate(t);
    c.incomeTax += 1000; c.totalTax += 1000; c.refund -= 1000;
    for (const line of c.forms[0].lines) {
      if (['16', '18', '22', '24'].includes(line.line)) line.amount += 1000;
      if (['34', '35a'].includes(line.line)) line.amount -= 1000;
    }
    c.issues = [];
    const report = auditReturn(t, c);
    expect(report.checks.find((c) => c.id === 'math.incomeTax')).toMatchObject({ status: 'error', expected: 42024, actual: 43024 });
    expect(report.checks.find((c) => c.id === 'form.1040.24')?.status).toBe('error');
  });
  it('catches missing/duplicate schedules, unverified lines and stale deductions', () => {
    const t = createReturn(true), c = engine.calculate(t);
    c.deduction = 15000; c.forms = c.forms.filter((f) => f.id !== '8959');
    c.forms.push(structuredClone(c.forms[0])); c.forms[0].lines.push({ line: '99', label: 'Unverified', amount: 42 });
    const findings = auditReturn(t, c).checks.filter((f) => f.status === 'error').map((f) => f.id);
    expect(findings).toEqual(expect.arrayContaining(['math.deduction', 'forms.presence.8959', 'forms.presence.1040', 'form.extra.1040.99']));
  });
  it('requires the IRS surtax forms even when no surtax is owed', () => {
    const t = createReturn(true); t.sales = [];
    const highWages = engine.calculate(t);
    expect(highWages.niit).toBe(0); expect(highWages.forms.some((f) => f.id === '8960')).toBe(true);
    highWages.forms = highWages.forms.filter((f) => f.id !== '8960');
    expect(auditReturn(t, highWages).checks.find((c) => c.id === 'forms.presence.8960')?.status).toBe('error');
    t.profile.filingStatus = 'married_joint';
    t.w2s[0].medicareWithholding = 344375; // Regular tax only; box 5 = $237,500.
    const joint = engine.calculate(t);
    expect(joint.additionalMedicare).toBe(0); expect(joint.additionalMedicareWithheld).toBe(0);
    expect(joint.forms.some((f) => f.id === '8959')).toBe(true); // Single W-2 > $200k, total < $250k.
    t.profile.filingStatus = 'single'; t.w2s[0].wages = 18000000;
    t.w2s[0].medicareWages = 20000001; t.w2s[0].medicareWithholding = 290000;
    const centsOver = engine.calculate(t);
    expect(centsOver.additionalMedicare).toBe(0); expect(centsOver.forms.some((f) => f.id === '8959')).toBe(true);
  });
  it('does not lose unrecognized tax columns during import', () => {
    const text = readFileSync('public/samples/robinhood-sales.csv', 'utf8').trim().split('\n').map((line, i) => `${line},${i ? '500.00' : 'Federal income tax withheld'}`).join('\n');
    const t = command(createReturn(), '/import', 'POST', { revision: 1, provider: 'robinhood', name: 'broker.csv', text });
    const report = auditReturn(t, engine.calculate(t));
    expect(t.documents[0].importCoverage?.ignoredColumns[0]).toMatchObject({ taxRelevant: true, populatedRows: 2 });
    expect(report.checks.find((c) => c.id.startsWith('ignored.'))).toMatchObject({ status: 'error', title: 'Not imported: Federal income tax withheld' });
  });
  it('finds same-employer excess across multiple individually valid W-2 rows', () => {
    const rows = readFileSync('public/samples/w2.csv', 'utf8').trim().split('\n');
    const t = command(createReturn(), '/import', 'POST', { revision: 1, provider: 'adp', name: 'wages.csv', text: [...rows, rows[1]].join('\n') });
    const report = auditReturn(t, engine.calculate(t));
    expect(report.checks.some((c) => c.id.startsWith('w2.employer-total.') && c.status === 'error')).toBe(true);
    expect(report.checks.some((c) => c.id.startsWith('duplicates.') && c.status === 'review')).toBe(true);
  });
  it('does not let different notes hide duplicate sales or changed amounts hide a possible W-2 replacement', () => {
    const t = createReturn(true);
    t.sales.push({ ...t.sales[2], id: 'second-copy', basisNote: 'Different reviewer note for the same tax facts.' });
    t.w2s.push({ ...t.w2s[0], id: 'possible-w2c', federalWithholding: t.w2s[0].federalWithholding + 100 });
    const report = auditReturn(t, engine.calculate(t));
    expect(report.checks.some((c) => c.id.startsWith('duplicates.') && c.records?.includes('second-copy'))).toBe(true);
    expect(report.checks.find((c) => c.id === 'human.employer-identities')?.status).toBe('review');
  });
  it('explains edits from immutable source values and flags cross-account wash-sale limits', () => {
    const t = createReturn(true); t.w2s[0].wages += 10000;
    t.sales[2].proceeds = 100;
    const report = auditReturn(t, engine.calculate(t));
    expect(report.checks.find((c) => c.id === 'source.edit.demo-w2')?.detail).toContain('$214000.00 → $214100.00');
    expect(report.checks.find((c) => c.id === 'human.wash-sales')?.status).toBe('review');
  });
  it('flags a conflicting independent preparer result', () => {
    const t = createReturn(true);
    t.comparison = { source: 'CPA reference', reviewer: 'Reviewer', taxYear: 2025, filingStatus: 'single', lines: { '11a': 221250, '15': 205500, '24': 42639, '33': 47137, '35a': 4498, '37': 0 } };
    const report = auditReturn(t, engine.calculate(t));
    expect(report.checks.find((c) => c.id === 'comparison.24')).toMatchObject({ status: 'error', expected: 42639, actual: 42638 });
  });
  it('highlights RSU double-basis risk and unautomated ESPP compensation instead of assuming supplied basis is correct', () => {
    const t = createReturn(true); t.sales[0].reportedBasis = 1800000;
    const report = auditReturn(t, engine.calculate(t));
    expect(report.checks.find((c) => c.id === 'sale.double-basis.demo-rsu')).toMatchObject({ status: 'review', records: ['demo-rsu'] });
    expect(report.checks.find((c) => c.id === 'human.espp-compensation')?.status).toBe('review');
  });
});

describe('actual PDF output read-back', () => {
  it('passes the reviewed official draft but never calls it filing-ready', async () => {
    const t = await auditedReturn(), report = workspace(t).auditReport;
    expect(report.status).toBe('ready-for-human-approval'); expect(report.pdfStatus).toBe('passed');
    expect(report.filingStatus).toBe('not-filing-ready'); expect(report.counts.passed).toBeGreaterThan(500);
  });
  it('catches correct numbers placed on the wrong lines of the same page', async () => {
    const t = createReturn(true), candidate = engine.calculate(t);
    const line16 = candidate.forms[0].lines.find((l) => l.line === '16')!, line24 = candidate.forms[0].lines.find((l) => l.line === '24')!;
    [line16.amount, line24.amount] = [line24.amount, line16.amount];
    const spy = vi.spyOn(engine, 'calculate').mockReturnValue(candidate);
    let bytes: Uint8Array;
    try { bytes = await generatePdf(t, undefined, loader); } finally { spy.mockRestore(); }
    const audit = await auditPdf(t, bytes!);
    expect(audit.checks.find((c) => c.id === 'pdf.field.1.line-16')).toMatchObject({ status: 'error', expected: 42024, actual: 42638 });
    expect(audit.checks.find((c) => c.id === 'pdf.field.1.line-24')).toMatchObject({ status: 'error', expected: 42638, actual: 42024 });
  });
  it('flags source text the current PDF font cannot represent instead of passing blank names', async () => {
    const t = createReturn(true); t.profile.name = '王 小明';
    const audit = await auditPdf(t, await generatePdf(t, undefined, loader));
    expect(audit.checks.find((c) => c.id === 'pdf.field.0.first-name')).toMatchObject({ status: 'error', expected: '王', actual: '' });
  });
  it('reads mandatory zero-tax surtax forms correctly', async () => {
    const t = createReturn(true); t.sales = [];
    const audit = await auditPdf(t, await generatePdf(t, undefined, loader));
    expect(audit.checks.filter((c) => c.status === 'error')).toEqual([]);
    expect(audit.checks.some((c) => c.title.includes('8960') && c.title.includes('line-17') && c.actual === 0)).toBe(true);
  });
  it('detects a wrong filing-status checkbox and missing final pages', async () => {
    const t = createReturn(true), wrong = structuredClone(t); wrong.profile.filingStatus = 'married_joint';
    const audit = await auditPdf(t, await generatePdf(wrong, undefined, loader));
    expect(audit.checks.find((c) => c.id === 'pdf.field.0.filing-status-0')).toMatchObject({ status: 'error', expected: 'checked', actual: 'unchecked' });
    const pdf = await PDFDocument.load(await generatePdf(t, undefined, loader)); pdf.removePage(pdf.getPageCount() - 1);
    expect((await auditPdf(t, await pdf.save())).checks.find((c) => c.id === 'pdf.pages')?.status).toBe('error');
  });
  it('produces byte-identical packets across dates and binds exported bundles to those bytes', async () => {
    const t = await auditedReturn();
    vi.useFakeTimers({ toFake: ['Date'] });
    let first: Uint8Array, second: Uint8Array;
    try {
      vi.setSystemTime(new Date('2026-12-20T01:00:00Z')); first = await generatePdf(t, undefined, loader);
      vi.setSystemTime(new Date('2027-01-30T20:10:00Z')); second = await generatePdf(t, undefined, loader);
    } finally { vi.useRealTimers(); }
    expect(digest(first!)).toBe(digest(second!)); expect(digest(first!)).toBe(t.auditPacket!.pdfHash);
    const report = workspace(t).auditReport;
    const bundle = unzipSync((await auditFile(t, '/audit/review.zip', report.hash, loader)).bytes);
    expect(digest(bundle['2025-federal-DRAFT.pdf'])).toBe(report.pdfHash);
    expect(JSON.parse(strFromU8(bundle['audit-report.json'])).hash).toBe(report.hash);
  });
});

describe('human review and exact-packet approval', () => {
  it('cannot approve a checksum alone, incomplete PDF evidence, or unreviewed findings', async () => {
    const t = await auditedReturn(); delete t.auditPacket;
    expect(() => approve(t, returnHash(t), 'Reviewer')).toThrow('independent audit');
    const ready = await auditedReturn(); ready.auditResolutions = [];
    expect(() => approve(ready, returnHash(ready), 'Reviewer', workspace(ready).auditReport.hash)).toThrow('documented human reviews');
  });
  it('allows only review findings to receive evidence notes and rejects stale or short notes', async () => {
    const t = await auditedReturn(); const report = workspace(t).auditReport;
    const pass = report.checks.find((c) => c.status === 'pass')!;
    expect(() => command(t, '/audit/resolve', 'POST', { revision: t.revision, hash: returnHash(t), resolution: { checkId: pass.id, fingerprint: pass.fingerprint, reviewer: 'Reviewer', note: 'Trying to bypass an automatic check.' } })).toThrow('cannot be waived');
    const review = report.checks.find((c) => c.status === 'review')!;
    expect(() => command(t, '/audit/resolve', 'POST', { revision: t.revision, hash: returnHash(t), resolution: { checkId: review.id, fingerprint: 'stale', reviewer: 'Reviewer', note: 'A stale review note must not survive input edits.' } })).toThrow('changed');
  });
  it('invalidates a previous approval when review evidence changes without altering tax data', async () => {
    const t = await auditedReturn(), report = workspace(t).auditReport;
    approve(t, returnHash(t), 'Reviewer', report.hash);
    t.auditResolutions![0].note = 'Changed evidence and reviewer conclusion after the prior approval.';
    expect(workspace(t).taxReturn.approval).toBeNull();
    expect(() => simulateSubmission(t, returnHash(t), 'sandbox')).toThrow('current audit report');
  });
  it('clears audit evidence and previous comparisons whenever return data changes', async () => {
    const t = await auditedReturn(), hash = returnHash(t);
    revise(t, 'Changed data', 'Updated source');
    expect(t.auditPacket).toBeUndefined(); expect(t.auditResolutions).toBeUndefined(); expect(returnHash(t)).not.toBe(hash);
    expect(workspace(t).auditReport.pdfStatus).toBe('not-checked');
  });
  it('keeps artifact identity stable when a reviewer reorders JSON object keys', async () => {
    const t = await auditedReturn();
    const reordered = JSON.parse(JSON.stringify(t));
    reordered.profile = Object.fromEntries(Object.entries(reordered.profile).reverse());
    reordered.w2s = reordered.w2s.map((w: Record<string, unknown>) => Object.fromEntries(Object.entries(w).reverse()));
    expect(returnHash(reordered)).toBe(returnHash(t));
    expect(workspace(reordered).auditReport.hash).toBe(workspace(t).auditReport.hash);
  });
});
