import { describe, expect, it } from 'vitest';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { fileURLToPath } from 'node:url';
import { createReturn } from '../server/demo';
import { generatePdf } from '../server/pdf';
import { calculate } from '../shared/tax';

async function extract(bytes: Uint8Array) {
  const task = getDocument({ data: bytes, useSystemFonts: true, standardFontDataUrl: fileURLToPath(new URL('../node_modules/pdfjs-dist/standard_fonts/', import.meta.url)) });
  const pdf = await task.promise;
  const pages: string[][] = [];
  for (let i = 1; i <= pdf.numPages; i++) {
    const page = await pdf.getPage(i);
    const content = await page.getTextContent();
    pages.push(content.items.filter((i) => 'str' in i).map((i) => 'str' in i ? i.str : ''));
  }
  await task.destroy(); return pages;
}
describe('official IRS template generation', () => {
  it('fills 1040 values on the correct pages and watermarks every page', async () => {
    const t = createReturn(true); const pages = await extract(await generatePdf(t, '1040'));
    expect(pages).toHaveLength(2);
    expect(pages[0]).toEqual(expect.arrayContaining(['Alex', 'Morgan', '214000', '7250', '221250']));
    expect(pages[1]).toEqual(expect.arrayContaining(['15750', '205500', '42024', '42638', '47137', '4499']));
    for (const page of pages) expect(page).toContain('DRAFT - NOT FOR FILING');
  });
  it('generates 8949 groups separately by holding period and basis reporting', async () => {
    const t = createReturn(true); const pages = await extract(await generatePdf(t, '8949'));
    expect(pages).toHaveLength(3); // Short/covered, short/noncovered, long/covered.
    const joined = pages.map((p) => p.join(' '));
    expect(joined[0]).toContain('120 RSU shares'); expect(joined[0]).toContain('-18000');
    expect(joined[1]).toContain('50 ESPP shares'); expect(joined[1]).toContain('8000');
    expect(joined[2]).toContain('40 shares'); expect(joined[2]).toContain('15 shares');
  });
  it('paginates every sale instead of silently truncating beyond 11 rows', async () => {
    const t = createReturn(true); t.sales = Array.from({ length: 24 }, (_, i) => ({ ...t.sales[0], id: String(i), description: `LOT-${i + 1}` }));
    const pages = await extract(await generatePdf(t, '8949'));
    expect(pages).toHaveLength(3); expect(pages[2].join(' ')).toContain('LOT-24');
  });
  it('renders all required schedules without missing field mappings', async () => {
    const t = createReturn(true); const pages = await extract(await generatePdf(t));
    expect(pages).toHaveLength(11);
    expect(pages.flat()).toContain(String(calculate(t).additionalMedicare));
    expect(pages.flat()).toContain(String(calculate(t).niit));
  });
});
