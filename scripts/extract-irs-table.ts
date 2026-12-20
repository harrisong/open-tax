// Reproducible extraction of published values, NOT a calculation of tax rates.
// Usage: npx tsx scripts/extract-irs-table.ts /path/to/i1040gi--2025.pdf
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';

const bytes = readFileSync(process.argv[2]);
const task = getDocument({ data: new Uint8Array(bytes), useSystemFonts: true });
const pdf = await task.promise;
const rows: number[][] = [];
for (let number = 68; number <= 79; number++) {
  const content = await (await pdf.getPage(number)).getTextContent();
  for (const [left, right] of [[35, 222], [222, 400], [400, 580]]) {
    const lines = new Map<string, { x: number; text: string }[]>();
    for (const item of content.items) {
      if (!('str' in item) || !/^[\d,]+$/.test(item.str.trim())) continue;
      const [x, y] = [item.transform[4], item.transform[5]];
      if (x < left || x >= right || y < 40 || (number === 68 && y > 540) || (number > 68 && y > 720)) continue;
      const key = y.toFixed(1);
      lines.set(key, [...(lines.get(key) || []), { x, text: item.str }]);
    }
    for (const line of lines.values()) {
      if (line.length !== 6) continue;
      const values = line.sort((a, b) => a.x - b.x).map((v) => Number(v.text.replaceAll(',', '')));
      const [from, until, single, joint] = values;
      if (from >= until || ![5, 10, 25, 50].includes(until - from) || until > 100000) continue;
      rows.push([from, until, single, joint]);
    }
  }
}
rows.sort((a, b) => a[0] - b[0]);
if (rows[0]?.[0] !== 0 || rows.at(-1)?.[1] !== 100000) throw new Error('Incomplete endpoints');
for (let i = 1; i < rows.length; i++) if (rows[i - 1][1] !== rows[i][0]) throw new Error(`Gap or overlap at ${rows[i][0]}`);
const output = { source: 'https://www.irs.gov/pub/irs-prior/i1040gi--2025.pdf', pages: '68–79', sha256: createHash('sha256').update(bytes).digest('hex'), rows };
if (process.argv.includes('--check')) {
  const stored = JSON.parse(readFileSync('shared/audit/irs-tax-table-2025.json', 'utf8'));
  if (JSON.stringify(stored) !== JSON.stringify(output)) throw new Error('Committed reference data differs from the pinned IRS PDF.');
} else writeFileSync('shared/audit/irs-tax-table-2025.json', JSON.stringify(output));
await task.destroy();
console.log(`Extracted ${rows.length} contiguous IRS tax-table rows covering $0–$99,999.`);
