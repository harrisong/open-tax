import { test, expect } from '@playwright/test';
import { reviewAudit } from '../helpers/browser-audit';
import type { Workspace } from '../../shared/schema';

const headers = { 'X-OpenTax-Request': '1' };
test('human sees actionable findings, cannot waive errors, and gets exact audit artifacts', async ({ page, request }) => {
  let w: Workspace = await (await request.get('/api/return')).json();
  w = await (await request.post('/api/reset', { headers, data: { revision: w.taxReturn.revision, mode: 'demo', confirmation: 'REPLACE' } })).json();
  for (const sale of w.taxReturn.sales.filter((s) => !s.reviewed)) {
    w = await (await request.put(`/api/sales/${sale.id}`, { headers, data: { revision: w.taxReturn.revision, sale: { ...sale, reviewed: true } } })).json();
  }
  w = await (await request.put('/api/profile', { headers, data: { revision: w.taxReturn.revision, profile: { ...w.taxReturn.profile, scopeConfirmed: true } } })).json();
  const bypass = await request.post('/api/approve', { headers, data: { revision: w.taxReturn.revision, hash: w.hash, auditHash: w.auditReport.hash, reviewer: 'Test Reviewer', confirmed: true } });
  expect(bypass.status()).toBe(422);
  await page.goto('/'); await reviewAudit(page);
  await page.getByLabel('Comparison source / document reference').fill('Independent preparer test draft');
  await page.getByLabel('Transcribed by').fill('Test reviewer');
  for (const [line, label, value] of [['11a', 'Adjusted gross income', 221250], ['15', 'Taxable income', 205500], ['24', 'Total tax', 42639], ['33', 'Total payments', 47137], ['35a', 'Refund', 4498], ['37', 'Amount owed', 0]]) {
    await page.getByLabel(`1040 ${line} · ${label} (whole USD)`).fill(String(value));
  }
  await page.getByRole('button', { name: 'Compare reference values' }).click();
  const mismatch = page.locator('.audit-finding').filter({ has: page.getByRole('heading', { name: 'Independent preparer comparison · 1040 line 24', exact: true }) });
  await expect(mismatch).toContainText('42,639'); await expect(mismatch).toContainText('42,638');
  await expect(mismatch.getByText('Must correct')).toBeVisible();
  await expect(mismatch.getByRole('button', { name: 'Record review' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Final human approval' })).toBeDisabled();
  w = await (await request.get('/api/return')).json();
  const finding = w.auditReport.checks.find((c) => c.id === 'comparison.24')!;
  const waiver = await request.post('/api/audit/resolve', { headers, data: { revision: w.taxReturn.revision, hash: w.hash, resolution: { checkId: finding.id, fingerprint: finding.fingerprint, reviewer: 'Reviewer', note: 'Attempt to waive an actual monetary discrepancy.' } } });
  expect(waiver.status()).toBe(409);
  await page.getByLabel('1040 24 · Total tax (whole USD)').fill('42638');
  await page.getByLabel('1040 35a · Refund (whole USD)').fill('4499');
  await page.getByRole('button', { name: 'Compare reference values' }).click();
  await expect(page.getByRole('heading', { name: 'Ready for your final draft approval' })).toBeVisible();
  await page.screenshot({ path: 'test-results/independent-audit.png', fullPage: true });
  const download = page.waitForEvent('download');
  await page.getByRole('link', { name: 'Download reviewer bundle' }).click();
  expect((await download).suggestedFilename()).toBe('opentax-2025-review.zip');
  w = await (await request.get('/api/return')).json();
  const staleHash = w.auditReport.hash;
  await request.put('/api/profile', { headers, data: { revision: w.taxReturn.revision, profile: { ...w.taxReturn.profile, estimatedPayments: 50000 } } });
  expect((await request.get(`/api/audit/packet.pdf?hash=${staleHash}`)).status()).toBe(409);
});
