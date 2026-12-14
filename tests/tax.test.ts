import { describe, expect, it } from 'vitest';
import { createReturn } from '../server/demo';
import { bracketTax, calculate, capitalTax, dollars, isLongTerm, ordinaryTax, saleNumbers } from '../shared/tax';
import type { Sale, W2 } from '../shared/schema';

function w2(wages: number, overrides: Partial<W2> = {}): W2 {
  return { id: 'w2', employer: 'Example Inc.', provider: 'adp', owner: 'taxpayer', wages: wages * 100, federalWithholding: 20_000_00, socialSecurityWages: Math.min(wages, 176100) * 100, socialSecurityWithholding: Math.round(Math.min(wages, 176100) * 6.2), medicareWages: wages * 100, medicareWithholding: Math.round(wages * 145 / 100), reviewed: true, ...overrides };
}
function sale(gain: number, long = false, overrides: Partial<Sale> = {}): Sale {
  return { id: 'sale', provider: 'fidelity', description: 'EXAMPLE', acquired: long ? '2023-01-01' : '2025-01-01', sold: '2025-08-01', proceeds: Math.max(0, gain) * 100, reportedBasis: Math.max(0, -gain) * 100, compensationBasis: 0, washSale: 0, basisReported: true, equityType: 'stock', basisNote: '', reviewed: true, ...overrides };
}
describe('2025 federal rules against IRS-published fixtures', () => {
  // IRS 2025 i1040gi, Tax Table pp. 68–79; transcribed independently.
  const rows = [
    [0, 5, 0, 0], [5, 15, 1, 1], [15, 25, 2, 2], [25, 50, 4, 4],
    [2975, 3000, 299, 299], [3000, 3050, 303, 303],
    [11900, 11950, 1193, 1193], [11950, 12000, 1199, 1198],
    [23800, 23850, 2621, 2383], [23850, 23900, 2627, 2388],
    [25300, 25350, 2801, 2562], [48300, 48350, 5561, 5322],
    [48350, 48400, 5567, 5328], [48450, 48500, 5579, 5340],
    [48500, 48550, 5590, 5346], [96650, 96700, 16183, 11124],
    [96700, 96750, 16194, 11130], [96900, 96950, 16238, 11154],
    [96950, 97000, 16249, 11163], [99950, 100000, 16909, 11823],
  ];
  it.each(rows)('matches the published tax-table row [%i, %i)', (start, end, single, joint) => {
    expect(ordinaryTax(start, 'single')).toBe(single);
    expect(ordinaryTax(end - 1, 'single')).toBe(single);
    expect(ordinaryTax(start, 'married_joint')).toBe(joint);
    expect(ordinaryTax(end - 1, 'married_joint')).toBe(joint);
  });
  it('uses amended standard deductions and the high-income computation worksheet', () => {
    const t = createReturn(); t.w2s = [w2(125000)];
    const c = calculate(t);
    expect(c.deduction).toBe(15750); expect(c.taxableIncome).toBe(109250);
    expect(c.incomeTax).toBe(19067); expect(c.refund).toBe(933);
    t.profile.filingStatus = 'married_joint'; expect(calculate(t).deduction).toBe(31500);
    expect(bracketTax(103350, 'single')).toBe(17651);
    expect(bracketTax(206700, 'married_joint')).toBe(35302);
  });
  it('stacks long-term gains above ordinary income at 0%, 15%, and 20%', () => {
    expect(capitalTax(48350, 48350, 'single')).toBe(0);
    expect(capitalTax(58350, 58350, 'single')).toBe(1500);
    expect(capitalTax(633400, 633400, 'single')).toBe(92758); // 485,050 * 15% + 100,000 * 20%
    expect(capitalTax(96700, 96700, 'married_joint')).toBe(0);
    expect(capitalTax(110000, 10000, 'single')).toBe(ordinaryTax(100000, 'single') + 1500);
  });
  it('uses the cheaper all-ordinary computation when table rounding matters', () => {
    expect(capitalTax(30, 1, 'single')).toBeLessThanOrEqual(ordinaryTax(30, 'single'));
  });
});

describe('tech compensation and capital loss handling', () => {
  it('does not add RSU vest income to W-2 wages a second time', () => {
    const t = createReturn(true); const c = calculate(t);
    expect(c.wages).toBe(214000); expect(c.basisAdjustments).toBe(19200);
    expect(c.shortTerm).toBe(2550); expect(c.longTerm).toBe(4700); expect(c.agi).toBe(221250);
    expect(c.incomeTax).toBe(42024); expect(c.niit).toBe(276);
    expect(c.additionalMedicare).toBe(338); // .009 floating arithmetic must not round $337.50 down.
    expect(c.additionalMedicareWithheld).toBe(337); // Whole-dollar Form 8959: 3781 - 3444.
    expect(c.totalTax).toBe(42638); expect(c.refund).toBe(4499);
  });
  it('nets short-term losses against preferential long-term gains', () => {
    const t = createReturn(); t.w2s = [w2(125000)]; t.sales = [sale(-5000), sale(10000, true, { id: 'long' })];
    const c = calculate(t); expect(c.capitalIncome).toBe(5000); expect(c.preferentialIncome).toBe(5000);
    expect(c.incomeTax).toBe(19067 + 750);
  });
  it('nets long-term losses against short-term gains at ordinary rates', () => {
    const t = createReturn(); t.w2s = [w2(125000)]; t.sales = [sale(10000), sale(-4000, true, { id: 'long' })];
    const c = calculate(t); expect(c.capitalIncome).toBe(6000); expect(c.preferentialIncome).toBe(0);
    expect(c.incomeTax).toBe(20507);
  });
  it('limits net capital losses to $3,000 and exposes provisional carryforward', () => {
    const t = createReturn(); t.w2s = [w2(125000)]; t.sales = [sale(-10000)];
    const c = calculate(t); expect(c.capitalIncome).toBe(-3000); expect(c.capitalLossCarryforward).toBe(7000);
    expect(c.agi).toBe(122000); expect(c.niit).toBe(0);
  });
  it('applies disallowed wash losses and maps basis correction by coverage', () => {
    const covered = sale(0, false, { proceeds: 90000, reportedBasis: 100000, compensationBasis: 20000, washSale: 10000 });
    expect(saleNumbers(covered)).toEqual({ proceeds: 900, basis: 1000, adjustment: -100, codes: 'BW', gain: -200 });
    expect(saleNumbers({ ...covered, basisReported: false })).toEqual({ proceeds: 900, basis: 1200, adjustment: 100, codes: 'W', gain: -200 });
  });
  it('requires more than one calendar year, including leap-year boundaries', () => {
    expect(isLongTerm({ acquired: '2024-06-20', sold: '2025-06-20' })).toBe(false);
    expect(isLongTerm({ acquired: '2024-06-20', sold: '2025-06-21' })).toBe(true);
    expect(isLongTerm({ acquired: '2024-02-29', sold: '2025-02-28' })).toBe(false);
    expect(isLongTerm({ acquired: '2024-02-29', sold: '2025-03-01' })).toBe(true);
  });
  it('rounds signed form lines away from zero at 50 cents and keeps 8949 arithmetic balanced', () => {
    expect(dollars(-150)).toBe(-2); expect(dollars(150)).toBe(2);
    const n = saleNumbers(sale(0, false, { proceeds: 10049, reportedBasis: 6050, compensationBasis: 1050, washSale: 0 }));
    expect(n.gain).toBe(n.proceeds - n.basis + n.adjustment);
  });
});

describe('high-income payroll and review boundaries', () => {
  it('NIIT uses the smaller of net investment income or MAGI excess', () => {
    const t = createReturn(); t.w2s = [w2(195000)]; t.sales = [sale(10000, true)];
    expect(calculate(t).niit).toBe(190); t.profile.filingStatus = 'married_joint'; expect(calculate(t).niit).toBe(0);
  });
  it('uses the joint $250,000 Medicare threshold with spouse-level payroll withholding', () => {
    const t = createReturn(); t.profile.filingStatus = 'married_joint';
    t.w2s = [w2(150000), w2(150000, { id: 'spouse', owner: 'spouse' })];
    const c = calculate(t); expect(c.additionalMedicare).toBe(450); expect(c.additionalMedicareWithheld).toBe(0); expect(c.excessSocialSecurity).toBe(0);
  });
  it('credits excess Social Security for multiple employers, not across spouses', () => {
    const t = createReturn(); t.w2s = [w2(150000), w2(150000, { id: 'job2', employer: 'Other Company' })];
    expect(calculate(t).excessSocialSecurity).toBe(7682);
    t.w2s[1].employer = 'Example Inc.'; expect(calculate(t).excessSocialSecurity).toBe(0);
  });
  it('blocks unsupported situations, unresolved basis, and out-of-scope high AGI', () => {
    const t = createReturn(true); t.profile.unsupportedSituations = ['iso']; t.w2s[0].wages = 60000000;
    const ids = calculate(t).issues.map((i) => i.id);
    expect(ids).toEqual(expect.arrayContaining(['scope', 'unsupported', 'sale-review', 'amt']));
    t.sales[0].basisNote = ''; expect(calculate(t).issues.some((i) => i.id === 'basis-evidence')).toBe(true);
  });
});
