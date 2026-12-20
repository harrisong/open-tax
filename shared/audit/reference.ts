// Independent implementation of IRS worksheet equations. Do not import tax.ts,
// calculate(), the writer's field maps, or their constants into this module.
import type { Sale, TaxReturn } from '../schema';
import table from './irs-tax-table-2025.json';

export const IRS = {
  instructions: 'https://www.irs.gov/pub/irs-prior/i1040gi--2025.pdf',
  capital: 'https://www.irs.gov/pub/irs-prior/i1040sd--2025.pdf',
  sales: 'https://www.irs.gov/pub/irs-prior/i8949--2025.pdf',
  medicare: 'https://www.irs.gov/pub/irs-prior/i8959--2025.pdf',
  niit: 'https://www.irs.gov/pub/irs-prior/i8960--2025.pdf',
  checklist: 'https://www.irs.gov/taxtopics/tc303',
  stock: 'https://www.irs.gov/publications/p550',
  compensation: 'https://www.irs.gov/publications/p525',
};
export const whole = (cents: number) => cents < 0 ? -Math.floor((-cents + 50) / 100) : Math.floor((cents + 50) / 100);
const total = <T>(items: T[], value: (v: T) => number) => items.reduce((sum, v) => sum + value(v), 0);

export function referenceOrdinaryTax(income: number, joint: boolean) {
  if (income <= 0) return 0;
  if (income < 100000) {
    const row = table.rows.find(([lower, upper]) => lower <= income && income < upper);
    if (!row) throw new Error(`No published IRS tax-table row for ${income}`);
    return row[joint ? 3 : 2];
  }
  // IRS i1040gi 2025, p.80, Tax Computation Worksheet columns (b) and (d).
  const rows = joint ? [[206700, 22, 1017200], [394600, 24, 1430600], [501050, 32, 4587400], [751600, 35, 6090550], [Infinity, 37, 7593750]]
    : [[103350, 22, 508600], [197300, 24, 715300], [250525, 32, 2293700], [626350, 35, 3045275], [Infinity, 37, 4297975]];
  const [, percent, subtractCents] = rows.find(([upper]) => income <= upper)!;
  return whole(income * percent - subtractCents);
}

export function referenceSale(s: Sale) {
  const [ay, am, ad] = s.acquired.split('-').map(Number);
  const [sy, sm, sd] = s.sold.split('-').map(Number);
  // Calendar comparison independent of the engine's Date mutation method.
  const anniversaryDay = am === 2 && ad === 29 ? 28 : ad;
  const long = sy > ay + 1 || (sy === ay + 1 && (sm > am || (sm === am && sd > anniversaryDay)));
  const basis = whole(s.basisReported ? s.reportedBasis : s.reportedBasis + s.compensationBasis);
  const adjustment = whole(s.basisReported ? s.washSale - s.compensationBasis : s.washSale);
  const proceeds = whole(s.proceeds);
  return { id: s.id, long, covered: s.basisReported, proceeds, basis, adjustment,
    codes: `${s.basisReported && s.compensationBasis ? 'B' : ''}${s.washSale ? 'W' : ''}`,
    gain: proceeds + adjustment - basis };
}

export function referenceReturn(t: TaxReturn) {
  const joint = t.profile.filingStatus === 'married_joint';
  const lots = t.sales.map(referenceSale);
  const wages = whole(total(t.w2s, (w) => w.wages));
  const shortTerm = total(lots.filter((s) => !s.long), (s) => s.gain);
  const longTerm = total(lots.filter((s) => s.long), (s) => s.gain);
  const net = shortTerm + longTerm, capitalIncome = net < -3000 ? -3000 : net;
  const agi = wages + capitalIncome, deduction = joint ? 31500 : 15750;
  const taxableIncome = agi > deduction ? agi - deduction : 0;
  // Qualified Dividends and Capital Gain Tax Worksheet, numbered IRS lines.
  const q: number[] = [];
  q[1] = taxableIncome; q[2] = 0; q[3] = Math.max(0, Math.min(longTerm, net));
  q[4] = q[2] + q[3]; q[5] = Math.max(0, q[1] - q[4]); q[6] = joint ? 96700 : 48350;
  q[7] = Math.min(q[1], q[6]); q[8] = Math.min(q[5], q[7]); q[9] = q[7] - q[8];
  q[10] = Math.min(q[1], q[4]); q[11] = q[9]; q[12] = q[10] - q[11]; q[13] = joint ? 600050 : 533400;
  q[14] = Math.min(q[1], q[13]); q[15] = q[5] + q[9]; q[16] = Math.max(0, q[14] - q[15]);
  q[17] = Math.min(q[12], q[16]); q[18] = q[17] * 15 / 100;
  q[19] = q[9] + q[17]; q[20] = q[10] - q[19]; q[21] = q[20] * 20 / 100;
  q[22] = referenceOrdinaryTax(q[5], joint);
  q[23] = whole(q[17] * 15 + q[20] * 20 + q[22] * 100); q[24] = referenceOrdinaryTax(q[1], joint);
  q[25] = Math.min(q[23], q[24]);
  const preferentialIncome = q[10], ordinaryIncome = taxableIncome - preferentialIncome;
  const incomeTax = q[3] > 0 ? q[25] : q[24];
  const threshold = joint ? 250000 : 200000;
  const medWages = whole(total(t.w2s, (w) => w.medicareWages));
  const medWithheld = whole(total(t.w2s, (w) => w.medicareWithholding));
  const regularMedicare = Math.floor((medWages * 145 + 5000) / 10000);
  const additionalMedicare = Math.floor((Math.max(0, medWages - threshold) * 9 + 500) / 1000);
  const additionalMedicareWithheld = Math.max(0, medWithheld - regularMedicare);
  const nii = Math.max(0, net), niitBase = Math.min(nii, Math.max(0, agi - threshold));
  const niit = Math.floor((niitBase * 38 + 500) / 1000);
  let excessSocialSecurity = 0;
  for (const owner of ['taxpayer', 'spouse']) {
    const byEmployer: Record<string, number> = Object.create(null);
    for (const w of t.w2s.filter((w) => w.owner === owner)) {
      const employer = w.employer.toLowerCase().replace(/[^a-z0-9]/g, '');
      byEmployer[employer] = (byEmployer[employer] || 0) + w.socialSecurityWithholding;
    }
    const amounts = Object.values(byEmployer);
    if (amounts.length > 1) excessSocialSecurity += whole(Math.max(0, total(amounts, (n) => Math.min(n, 1091820)) - 1091820));
  }
  const totalTax = incomeTax + additionalMedicare + niit;
  const w2Withheld = whole(total(t.w2s, (w) => w.federalWithholding));
  const withholding = w2Withheld + additionalMedicareWithheld;
  const estimated = whole(t.profile.estimatedPayments), payments = withholding + estimated + excessSocialSecurity;
  const refund = Math.max(0, payments - totalTax), amountDue = Math.max(0, totalTax - payments);
  const forms: Record<string, Record<string, number>> = { '1040': {
    '1a': wages, '1z': wages, '7a': capitalIncome, '9': agi, '10': 0, '11a': agi, '11b': agi,
    '12e': deduction, '14': deduction, '15': taxableIncome, '16': incomeTax, '17': 0, '18': incomeTax,
    '21': 0, '22': incomeTax, '23': additionalMedicare + niit, '24': totalTax,
    '25a': w2Withheld, '25c': additionalMedicareWithheld, '25d': withholding, '26': estimated,
    '31': excessSocialSecurity, '32': excessSocialSecurity, '33': payments, '34': refund, '35a': refund, '37': amountDue,
  } };
  if (lots.length) {
    forms['schedule-d'] = { '7': shortTerm, '15': longTerm, '16': net, ...(net < 0 ? { '21': -capitalIncome } : {}) };
    for (const [long, covered, row] of [[false, true, '1b'], [false, false, '2'], [true, true, '8b'], [true, false, '9']] as const) {
      const subset = lots.filter((s) => s.long === long && s.covered === covered);
      for (const [column, value] of [['d', 'proceeds'], ['e', 'basis'], ['g', 'adjustment'], ['h', 'gain']] as const) forms['schedule-d'][row + column] = total(subset, (s) => s[value]);
    }
    forms['8949'] = Object.fromEntries(lots.map((s, i) => [String(i + 1), s.gain]));
  }
  // Form-selection criteria are distinct from liability. i8959 p.1 also
  // requires this form for any individual W-2 box 5 > $200,000 (even joint).
  const singleW2Trigger = t.w2s.filter((w) => w.medicareWages > 20000000).length > 0;
  const combinedWageTrigger = total(t.w2s, (w) => w.medicareWages) > (joint ? 25000000 : 20000000);
  if (singleW2Trigger || combinedWageTrigger || additionalMedicare || additionalMedicareWithheld) forms['8959'] = {
    '1': medWages, '4': medWages, '5': threshold, '6': Math.max(0, medWages - threshold), '7': additionalMedicare, '18': additionalMedicare,
    '19': medWithheld, '20': medWages, '21': regularMedicare, '22': additionalMedicareWithheld, '24': additionalMedicareWithheld,
  };
  // i8960 p.1: attach when MAGI exceeds the status threshold, including $0 tax.
  if (agi > (joint ? 250000 : 200000)) forms['8960'] = { '5a': capitalIncome, '5d': capitalIncome, '8': capitalIncome, '11': 0, '12': nii, '13': agi, '14': threshold, '15': Math.max(0, agi - threshold), '16': niitBase, '17': niit };
  if (niit || additionalMedicare) forms['schedule-2'] = { '11': additionalMedicare, '12': niit, '21': additionalMedicare + niit };
  if (excessSocialSecurity) forms['schedule-3'] = { '11': excessSocialSecurity, '15': excessSocialSecurity };
  return { lots, forms, worksheet: q, summary: { wages, shortTerm, longTerm, capitalIncome, agi, deduction, taxableIncome, preferentialIncome, ordinaryIncome, incomeTax, additionalMedicare, additionalMedicareWithheld, niit, excessSocialSecurity, withholding, payments, refund, amountDue, totalTax } };
}
