import { test, expect, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { reviewAudit } from '../helpers/browser-audit';

const sentinel = 'PRIVATE-TAX-EMPLOYER-93f69a';
const password = 'my private browser backup passphrase';
async function importCsv(page: Page, provider: string, name: string, text: string, count: number) {
  await page.getByRole('button', { name: 'Documents', exact: true }).click();
  await page.getByRole('button', { name: 'Import document', exact: true }).click();
  await page.getByLabel('Document source').selectOption(provider);
  await page.getByLabel('Choose import file').setInputFiles({ name, mimeType: 'text/csv', buffer: Buffer.from(text) });
  await page.getByRole('button', { name: 'Validate & preview' }).click();
  await expect(page.getByText('File validated')).toBeVisible();
  await page.getByRole('button', { name: `Import ${count} records` }).click();
  await expect(page.getByRole('dialog')).not.toBeVisible();
}
async function saveBackup(page: Page) {
  await page.getByRole('button', { name: 'Save encrypted backup', exact: true }).click();
  await page.getByLabel('Backup password', { exact: true }).fill(password);
  await page.getByLabel('Confirm backup password').fill(password);
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download encrypted backup' }).click();
  const file = await download;
  await expect(page.getByRole('dialog')).not.toBeVisible();
  return readFile((await file.path())!, 'utf8');
}

test('private files, approvals, PDFs and backups work without transmitting tax data, including offline restore', async ({ page, context }) => {
  const errors: string[] = []; page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('./');
  await expect(page.getByText('Offline ready', { exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'A clearer picture of your taxes.' })).toBeVisible();
  const requests: string[] = [];
  context.on('request', (request) => { if (/^https?:/.test(request.url())) requests.push(`${request.method()} ${request.url()} ${request.postData() || ''}`); });

  const w2 = (await readFile('public/samples/w2.csv', 'utf8')).replace('Example Technology Inc.', sentinel);
  await importCsv(page, 'adp', 'private-w2.csv', w2, 1);
  await page.getByRole('button', { name: 'Review W-2', exact: true }).click();
  await page.getByRole('checkbox').check();
  await page.getByRole('button', { name: 'Save reviewed W-2' }).click();
  await expect(page.getByRole('dialog')).not.toBeVisible();
  await importCsv(page, 'fidelity', 'private-stocks.csv', await readFile('public/samples/fidelity-sales.csv', 'utf8'), 2);
  await page.getByRole('button', { name: 'Equity workspace', exact: false }).first().click();
  for (const name of ['EXAMPLE 120 RSU shares', 'EXAMPLE 50 ESPP shares']) {
    await page.getByRole('button', { name, exact: true }).click();
    await page.getByRole('checkbox', { name: /I compared this sale/ }).check();
    await page.getByRole('button', { name: 'Save reviewed sale' }).click();
    await expect(page.getByRole('dialog')).not.toBeVisible();
  }
  await page.getByRole('button', { name: 'Tax profile', exact: true }).click();
  await page.getByLabel('Your full name').fill('Private Test Taxpayer');
  await page.getByRole('checkbox', { name: /I have reviewed the scope/ }).check();
  await page.getByRole('button', { name: 'Save tax profile' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Tax profile saved.' })).toBeVisible();
  await page.getByRole('button', { name: 'Your tax forms', exact: true }).click();
  await page.getByRole('button', { name: 'IRS PDF preview', exact: true }).click();
  await expect(page.locator('iframe')).toHaveAttribute('src', /^blob:/);
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download draft PDFs' }).click();
  expect((await readFile((await (await download).path())!)).subarray(0, 4).toString()).toBe('%PDF');
  await reviewAudit(page);
  await page.getByRole('button', { name: 'Review & file', exact: true }).click();
  await page.getByLabel('Reviewer’s full name').fill('Private Test Taxpayer');
  await page.getByRole('checkbox', { name: /I have previewed/ }).check();
  await page.getByRole('button', { name: 'Approve this draft' }).click();
  await expect(page.getByRole('heading', { name: 'Approved by Private Test Taxpayer' })).toBeVisible();
  await page.getByRole('button', { name: 'Run local submission' }).click();
  await expect(page.getByRole('heading', { name: 'Local simulation completed' })).toBeVisible();
  const encrypted = await saveBackup(page);
  expect(encrypted).not.toContain(sentinel); expect(encrypted).not.toContain('Private Test Taxpayer');
  expect(encrypted).not.toContain(password);
  // Even filenames, hashes and request bodies must stay off the network.
  expect(requests).toEqual([]);
  expect(await page.evaluate(() => localStorage.length + sessionStorage.length)).toBe(0);
  expect(await page.evaluate(() => indexedDB.databases())).toEqual([]);
  const cached = await page.evaluate(async () => {
    const result: { url: string; text: string }[] = [];
    for (const key of await caches.keys()) {
      const cache = await caches.open(key);
      for (const request of await cache.keys()) result.push({ url: request.url, text: await (await cache.match(request))!.text() });
    }
    return result;
  });
  expect(cached.length).toBeGreaterThan(5);
  expect(cached.some((entry) => entry.url.includes('/api/') || entry.text.includes(sentinel))).toBe(false);

  await context.setOffline(true);
  await page.reload();
  await expect(page.getByRole('heading', { name: 'A clearer picture of your taxes.' })).toBeVisible();
  await page.getByRole('button', { name: 'Open backup', exact: true }).click();
  await page.getByLabel('Encrypted backup file').setInputFiles({ name: 'return.opentax', mimeType: 'application/octet-stream', buffer: Buffer.from(encrypted) });
  await page.getByLabel('Backup password', { exact: true }).fill('incorrect password');
  await page.getByRole('button', { name: 'Unlock and open' }).click();
  await expect(page.getByRole('alert')).toContainText('Could not unlock');
  await page.getByLabel('Backup password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Unlock and open' }).click();
  await expect(page.getByRole('heading', { name: 'Looking good, Private.' })).toBeVisible();
  await page.getByRole('button', { name: 'Documents', exact: true }).click();
  await expect(page.getByRole('heading', { name: sentinel })).toBeVisible();
  await page.getByRole('button', { name: 'Review & file', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Run local submission' })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Approve this draft' })).toBeVisible();
  await page.getByRole('button', { name: 'Your tax forms', exact: true }).click();
  await page.getByRole('button', { name: 'IRS PDF preview', exact: true }).click();
  await expect(page.locator('iframe')).toHaveAttribute('src', /^blob:/);
  expect(errors).toEqual([]);
});

test('CSP blocks connections from the document and inherited blob workers', async ({ page }) => {
  await page.goto('./');
  await expect(page.getByRole('heading', { name: 'A clearer picture of your taxes.' })).toBeVisible();
  await expect(page.locator('meta[http-equiv="Content-Security-Policy"]')).toHaveAttribute('content', /connect-src 'none'/);
  const mainBlocked = await page.evaluate(async () => {
    try { await fetch('/should-never-be-requested'); return false; } catch { return true; }
  });
  expect(mainBlocked).toBe(true);
  const workerBlocked = await page.evaluate(() => new Promise<boolean>((resolve) => {
    const script = new Blob([`fetch(${JSON.stringify(location.origin + '/worker-should-never-connect')}).then(() => postMessage(false), () => postMessage(true));`], { type: 'text/javascript' });
    const url = URL.createObjectURL(script); const worker = new Worker(url);
    worker.onmessage = ({ data }) => { worker.terminate(); URL.revokeObjectURL(url); resolve(data); };
    worker.onerror = () => { worker.terminate(); URL.revokeObjectURL(url); resolve(false); };
  }));
  expect(workerBlocked).toBe(true);
});

test('one-click launch is responsive and each tab has an independent private session', async ({ page, context }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('./');
  await expect(page.getByRole('button', { name: 'Save encrypted backup', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Open backup', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Explore demo', exact: true }).click();
  await page.getByRole('button', { name: 'Load demo', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Looking good, Alex.' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: 'browser-test-results/mobile.png', fullPage: true });
  const other = await context.newPage();
  await other.goto('./');
  await expect(other.getByRole('heading', { name: 'A clearer picture of your taxes.' })).toBeVisible();
  await other.close();
});
