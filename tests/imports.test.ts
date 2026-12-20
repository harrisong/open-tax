import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseImport, parseMoney } from '../server/imports';

const fixture = (name: string) => readFileSync(new URL(`../public/samples/${name}`, import.meta.url), 'utf8');
describe('strict, automatic file normalization', () => {
  it('maps payroll W-2 boxes and dollar strings to integer cents', () => {
    const result = parseImport({ provider: 'adp', name: 'w2.csv', text: fixture('w2.csv') });
    expect(result.kind).toBe('w2'); expect(result.w2s[0].wages).toBe(21400000);
    expect(result.w2s[0].medicareWithholding).toBe(378125); expect(result.w2s[0].reviewed).toBe(false);
  });
  it('recognizes Fidelity-style headers and preserves supplemental basis', () => {
    const result = parseImport({ provider: 'fidelity', name: 'sales.csv', text: fixture('fidelity-sales.csv') });
    expect(result.sales).toHaveLength(2); expect(result.sales[0].acquired).toBe('2025-03-15');
    expect(result.sales[0].reportedBasis).toBe(0); expect(result.sales[0].compensationBasis).toBe(1800000);
    expect(result.sales[1].basisReported).toBe(false);
  });
  it('recognizes Robinhood-style headers and dates', () => {
    const result = parseImport({ provider: 'robinhood', name: 'sales.csv', text: fixture('robinhood-sales.csv') });
    expect(result.sales).toHaveLength(2); expect(result.sales[0].reportedBasis).toBe(340000);
  });
  it('supports JSON arrays with dollar amounts and resets imported review claims', () => {
    const row = { taxYear: 2025, employer: 'JSON Inc.', box1: 100000, box2: 10000, box3: 100000, box4: 6200, box5: 100000, box6: 1450, reviewed: true };
    const result = parseImport({ provider: 'workday', name: 'w2.json', text: JSON.stringify([row]) });
    expect(result.w2s[0].wages).toBe(10000000); expect(result.w2s[0].reviewed).toBe(false);
  });
  it.each(['', 'NaN', 'Infinity', '-100.00', '12.345', '1e4', '(100)', '—', '1,23', '1,,000', '$12,34.50'])('rejects ambiguous monetary input %j', (value) => {
    expect(() => parseMoney(value, 'basis')).toThrow();
  });
  it('parses quoted thousands and currency symbols without floating-point loss', () => {
    expect(parseMoney('$12,345.67', 'basis')).toBe(1234567); expect(parseMoney('0.29', 'basis')).toBe(29);
  });
  it.each([
    ['wrong year', (s: string) => s.replaceAll('2025', '2024'), '2025'],
    ['missing basis', (s: string) => s.replace('3400.00', ''), 'reportedBasis'],
    ['invalid date', (s: string) => s.replace('08/25/2025', '02/30/2025'), 'calendar'],
    ['reversed dates', (s: string) => s.replace('08/21/2023', '12/31/2025'), 'Acquisition'],
    ['unknown coverage', (s: string) => s.replaceAll('true', ''), 'basisReported'],
  ])('rejects the entire import for %s', (_label, change, message) => {
    expect(() => parseImport({ provider: 'robinhood', name: 'bad.csv', text: change(fixture('robinhood-sales.csv')) })).toThrow(message);
  });
  it('gives stable record identities across file formatting changes', () => {
    const text = fixture('robinhood-sales.csv');
    const first = parseImport({ provider: 'robinhood', name: 'a.csv', text });
    const second = parseImport({ provider: 'robinhood', name: 'b.csv', text: `\uFEFF${text.replaceAll('\n', '\r\n')}` });
    expect(first.sales.map((s) => s.id)).toEqual(second.sales.map((s) => s.id));
  });
  it('rejects header aliases that would overwrite one another', () => {
    const text = 'taxYear,employer,wages,box1\n2025,Example,100,200';
    expect(() => parseImport({ provider: 'adp', name: 'bad.csv', text })).toThrow('more than one column');
  });
  it('does not pretend to extract PDFs', () => {
    expect(() => parseImport({ provider: 'adp', name: 'w2.pdf', text: '%PDF' })).toThrow('PDF/OCR');
  });
});
