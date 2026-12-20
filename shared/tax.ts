import type { Calculation, DraftForm, FormLine, Issue, Profile, Sale, TaxReturn } from './schema';

export const ENGINE_VERSION = '2025.2';
export const RATES = [0.10, 0.12, 0.22, 0.24, 0.32, 0.35, 0.37];
export const BRACKETS = {
  single: [11_925, 48_475, 103_350, 197_300, 250_525, 626_350, Infinity],
  married_joint: [23_850, 96_950, 206_700, 394_600, 501_050, 751_600, Infinity],
};
export const dollars = (cents: number) => Math.sign(cents) * Math.round(Math.abs(cents) / 100);
const sum = <T,>(items: T[], fn: (item: T) => number) => items.reduce((total, item) => total + fn(item), 0);

export function isLongTerm(sale: Pick<Sale, 'acquired' | 'sold'>) {
  const anniversary = new Date(`${sale.acquired}T00:00:00Z`);
  // Feb 29 anniversaries fall on Feb 28 in a non-leap year.
  const month = anniversary.getUTCMonth();
  anniversary.setUTCFullYear(anniversary.getUTCFullYear() + 1);
  if (anniversary.getUTCMonth() !== month) anniversary.setUTCDate(0);
  return sale.sold > anniversary.toISOString().slice(0, 10);
}

export function saleNumbers(s: Sale) {
  const proceeds = dollars(s.proceeds);
  // Noncovered shares use corrected basis directly; covered shares use code B.
  const basis = dollars(s.reportedBasis + (s.basisReported ? 0 : s.compensationBasis));
  const adjustment = dollars(s.washSale - (s.basisReported ? s.compensationBasis : 0));
  const codes = [s.basisReported && s.compensationBasis > 0 ? 'B' : '', s.washSale > 0 ? 'W' : ''].join('');
  return { proceeds, basis, adjustment, codes, gain: proceeds - basis + adjustment };
}

export function bracketTax(income: number, status: Profile['filingStatus']) {
  let previous = 0;
  return BRACKETS[status].reduce((tax, ceiling, i) => {
    const chunk = Math.max(0, Math.min(income, ceiling) - previous);
    previous = ceiling;
    return tax + chunk * Math.round(RATES[i] * 100);
  }, 0) / 100;
}

// 2025 Form 1040 Tax Table: special bands under $25, $25 bands under $3,000,
// then $50 bands. Line 16 uses the table below $100,000, not exact brackets.
export function ordinaryTax(income: number, status: Profile['filingStatus']) {
  if (income <= 0) return 0;
  if (income >= 100_000) return Math.round(bracketTax(income, status));
  if (income < 25) return income < 5 ? 0 : income < 15 ? 1 : 2;
  const width = income < 3000 ? 25 : 50;
  const midpoint = Math.floor(income / width) * width + width / 2;
  return Math.round(bracketTax(midpoint, status));
}

export function capitalTax(taxable: number, preferential: number, status: Profile['filingStatus']) {
  const ordinary = Math.max(0, taxable - preferential);
  const [zeroCeiling, fifteenCeiling] = status === 'single' ? [48_350, 533_400] : [96_700, 600_050];
  const zeroAmount = Math.min(preferential, Math.max(0, zeroCeiling - ordinary));
  const fifteenAmount = Math.min(preferential - zeroAmount, Math.max(0, fifteenCeiling - ordinary - zeroAmount));
  const twentyAmount = Math.max(0, preferential - zeroAmount - fifteenAmount);
  return Math.min(ordinaryTax(taxable, status), Math.round((ordinaryTax(ordinary, status) * 100 + fifteenAmount * 15 + twentyAmount * 20) / 100));
}

export function calculate(t: TaxReturn): Calculation {
  const status = t.profile.filingStatus;
  const wages = dollars(sum(t.w2s, (w) => w.wages));
  const shortTerm = sum(t.sales.filter((s) => !isLongTerm(s)), (s) => saleNumbers(s).gain);
  const longTerm = sum(t.sales.filter(isLongTerm), (s) => saleNumbers(s).gain);
  const netCapital = shortTerm + longTerm;
  const capitalIncome = Math.max(-3000, netCapital);
  const agi = wages + capitalIncome;
  const deduction = status === 'single' ? 15_750 : 31_500;
  const taxableIncome = Math.max(0, agi - deduction);
  const preferentialIncome = Math.min(taxableIncome, Math.max(0, Math.min(longTerm, netCapital)));
  const ordinaryIncome = taxableIncome - preferentialIncome;
  const incomeTax = preferentialIncome > 0 ? capitalTax(taxableIncome, preferentialIncome, status) : ordinaryTax(taxableIncome, status);
  const threshold = status === 'single' ? 200_000 : 250_000;
  const medicareWages = dollars(sum(t.w2s, (w) => w.medicareWages));
  const medicareWithholding = dollars(sum(t.w2s, (w) => w.medicareWithholding));
  const additionalMedicare = Math.round(Math.max(0, medicareWages - threshold) * 9 / 1000);
  const additionalMedicareWithheld = Math.max(0, medicareWithholding - Math.round(medicareWages * 145 / 10_000));
  const niit = Math.round(Math.min(Math.max(0, netCapital), Math.max(0, agi - threshold)) * 38 / 1000);
  // Each spouse has a separate Social Security wage base. Same-employer excess
  // must be recovered from that employer rather than claimed as a return credit.
  const excessSocialSecurity = sum(['taxpayer', 'spouse'], (owner) => {
    const employers = new Map<string, number>();
    for (const w of t.w2s.filter((w) => w.owner === owner)) {
      const key = w.employer.toLowerCase().replace(/[^a-z0-9]/g, '');
      employers.set(key, (employers.get(key) ?? 0) + w.socialSecurityWithholding);
    }
    return employers.size > 1 ? dollars(Math.max(0, sum([...employers.values()], (v) => Math.min(v, 1_091_820)) - 1_091_820)) : 0;
  });
  const totalTax = incomeTax + niit + additionalMedicare;
  const w2Withholding = dollars(sum(t.w2s, (w) => w.federalWithholding));
  const withholding = w2Withholding + additionalMedicareWithheld;
  const estimated = dollars(t.profile.estimatedPayments);
  const payments = withholding + excessSocialSecurity + estimated;
  const refund = Math.max(0, payments - totalTax);
  const amountDue = Math.max(0, totalTax - payments);
  const capitalLossCarryforward = Math.max(0, -netCapital - 3000);
  const issues: Issue[] = [];
  const issue = (id: string, title: string, detail: string, target: Issue['target'], severity: Issue['severity'] = 'blocker') => issues.push({ id, title, detail, target, severity });
  if (!t.profile.scopeConfirmed) issue('scope', 'Confirm your tax situation', 'Review the supported federal scope before approving this draft.', 'profile');
  if (t.profile.unsupportedSituations.length) issue('unsupported', 'Your return needs additional tax support', 'Selected tax situations are not calculated by this MVP. Approval is unavailable for this draft.', 'profile');
  if (!t.w2s.length && !t.sales.length) issue('empty', 'Add your tax documents', 'Import a W-2 or brokerage sales file to begin.', 'imports');
  if (t.w2s.some((w) => !w.reviewed)) issue('w2-review', 'Check your W-2 details', 'Compare imported amounts with your original W-2, including Medicare and Social Security boxes.', 'imports');
  const pending = t.sales.filter((s) => !s.reviewed);
  if (pending.length) issue('sale-review', `${pending.length} stock ${pending.length === 1 ? 'sale needs' : 'sales need'} review`, 'Verify cost basis, equity compensation already included in W-2 wages, and wash-sale adjustments across accounts.', 'equity');
  if (t.sales.some((s) => (s.compensationBasis > 0 || s.equityType !== 'stock') && !s.basisNote)) issue('basis-evidence', 'Document your equity basis', 'For each RSU/ESPP sale or basis increase, record the supplemental statement or payroll evidence. The increase must not duplicate basis already reported.', 'equity');
  if (sum(t.sales.filter((s) => s.acquired.startsWith('2025-') || s.equityType === 'espp'), (s) => s.compensationBasis) > sum(t.w2s, (w) => w.wages)) issue('basis-wages', 'Import the W-2 supporting your equity basis', 'Current-year additional compensation basis exceeds total 2025 W-2 wages. Add the corresponding wage statement and reconcile the amounts.', 'equity');
  if (status === 'single' && t.w2s.some((w) => w.owner === 'spouse')) issue('spouse', 'Check W-2 ownership', 'A single return cannot include a spouse’s W-2.', 'profile');
  if (agi > 500_000) issue('amt', 'High-income AMT review needed', 'This engine does not calculate alternative minimum tax. Drafts above $500,000 AGI require an expanded tax engine before approval.', 'profile');
  if (wages > 0 && wages < (status === 'single' ? 19_104 : 26_214)) issue('eic', 'Check earned income credit eligibility', 'This income range may qualify for EIC, which this MVP does not calculate.', 'profile');
  if (t.w2s.some((w) => w.medicareWithholding + 100 < Math.round(w.medicareWages * 145 / 10_000))) issue('medicare', 'Medicare withholding needs review', 'Box 6 is lower than 1.45% of box 5. Verify the import and any special payroll treatment.', 'imports');
  if (t.w2s.some((w) => w.socialSecurityWithholding > 1_091_820)) issue('ss', 'Employer Social Security correction needed', 'A single W-2 exceeds the 2025 $10,918.20 Social Security withholding maximum. Obtain an employer correction.', 'imports');
  if (t.sales.some((s) => s.washSale > Math.max(0, s.reportedBasis + s.compensationBasis - s.proceeds))) issue('wash', 'Check wash-sale adjustments', 'A disallowed loss exceeds the loss for its sale. Reconcile the broker statement.', 'equity');
  if (capitalLossCarryforward) issue('loss', 'Capital losses carry into 2026', 'The draft limits the current-year loss deduction to $3,000. Carryforward shown is provisional if taxable income is zero.', 'equity', 'info');

  const line = (line: string, label: string, amount: number, source?: string): FormLine => ({ line, label, amount, source });
  const forms: DraftForm[] = [{
    id: '1040', title: 'Form 1040', subtitle: 'U.S. Individual Income Tax Return', lines: [
      line('1a', 'Wages, salaries, and tips', wages, `${t.w2s.length} W-2 document(s), box 1`),
      line('1z', 'Total earned income', wages), line('7a', 'Capital gain or loss', capitalIncome, 'Schedule D, lines 16 / 21'),
      line('9', 'Total income', agi), line('10', 'Adjustments to income', 0),
      line('11a', 'Adjusted gross income', agi), line('11b', 'Adjusted gross income', agi),
      line('12e', 'Standard deduction', deduction, '2025 deduction, as amended by P.L. 119-21'),
      line('14', 'Total deductions', deduction), line('15', 'Taxable income', taxableIncome),
      line('16', 'Income tax', incomeTax, preferentialIncome ? 'Qualified Dividends and Capital Gain Tax Worksheet' : '2025 tax table / computation worksheet'),
      line('17', 'Schedule 2, line 3', 0), line('18', 'Tax before credits', incomeTax), line('21', 'Total credits', 0),
      line('22', 'Tax after credits', incomeTax), line('23', 'Other taxes', niit + additionalMedicare, 'Schedule 2'),
      line('24', 'Total tax', totalTax), line('25a', 'Federal income tax withheld — W-2s', w2Withholding),
      line('25c', 'Additional Medicare Tax withheld', additionalMedicareWithheld, 'Form 8959, line 24'),
      line('25d', 'Total federal tax withheld', withholding), line('26', 'Estimated tax payments', estimated),
      line('31', 'Other payments and refundable credits', excessSocialSecurity, 'Schedule 3'),
      line('32', 'Total other payments and refundable credits', excessSocialSecurity),
      line('33', 'Total payments', payments), line('34', 'Amount overpaid', refund),
      line('35a', 'Refund', refund), line('37', 'Amount you owe', amountDue),
    ],
  }];
  if (t.sales.length) {
    const dLines: FormLine[] = [];
    for (const [long, covered, row] of [[false, true, '1b'], [false, false, '2'], [true, true, '8b'], [true, false, '9']] as const) {
      const sales = t.sales.filter((s) => isLongTerm(s) === long && s.basisReported === covered);
      for (const [column, key, label] of [['d', 'proceeds', 'Proceeds'], ['e', 'basis', 'Cost basis'], ['g', 'adjustment', 'Adjustments'], ['h', 'gain', 'Gain or loss']] as const) {
        dLines.push(line(`${row}${column}`, `${long ? 'Long' : 'Short'}-term ${covered ? 'covered' : 'noncovered'}: ${label}`, sum(sales, (s) => saleNumbers(s)[key]), 'Form 8949'));
      }
    }
    dLines.push(line('7', 'Net short-term gain or loss', shortTerm), line('15', 'Net long-term gain or loss', longTerm), line('16', 'Combined net gain or loss', netCapital));
    if (netCapital < 0) dLines.push(line('21', 'Deductible capital loss', -capitalIncome));
    forms.push({ id: 'schedule-d', title: 'Schedule D', subtitle: 'Capital Gains and Losses', lines: dLines });
    forms.push({ id: '8949', title: 'Form 8949', subtitle: 'Sales and Other Dispositions of Capital Assets', lines: t.sales.map((s, i) => line(String(i + 1), `${s.description} · ${isLongTerm(s) ? 'long-term' : 'short-term'}`, saleNumbers(s).gain, `Proceeds ${saleNumbers(s).proceeds}; basis ${saleNumbers(s).basis}; adjustment ${saleNumbers(s).adjustment} ${saleNumbers(s).codes}`)) });
  }
  // i8959 "Who Must File": a single W-2 over $200k OR combined wages over
  // the status threshold requires the form even when the tax rounds to zero.
  const needs8959 = additionalMedicare > 0 || additionalMedicareWithheld > 0 || t.w2s.some((w) => w.medicareWages > 20_000_000) || sum(t.w2s, (w) => w.medicareWages) > threshold * 100;
  if (needs8959) forms.push({ id: '8959', title: 'Form 8959', subtitle: 'Additional Medicare Tax', lines: [
    line('1', 'Medicare wages and tips', medicareWages), line('4', 'Total Medicare wages', medicareWages),
    line('5', 'Filing-status threshold', threshold), line('6', 'Wages above threshold', Math.max(0, medicareWages - threshold)),
    line('7', 'Additional Medicare Tax on wages', additionalMedicare), line('18', 'Total Additional Medicare Tax', additionalMedicare),
    line('19', 'Medicare tax withheld', medicareWithholding), line('20', 'Medicare wages', medicareWages),
    line('21', 'Regular Medicare tax at 1.45%', Math.round(medicareWages * 145 / 10_000)),
    line('22', 'Additional Medicare Tax withheld', additionalMedicareWithheld), line('24', 'Total Additional Medicare Tax withholding', additionalMedicareWithheld),
  ] });
  // i8960 "Who Must File" uses MAGI, not whether the final NIIT is positive.
  if (agi > threshold) forms.push({ id: '8960', title: 'Form 8960', subtitle: 'Net Investment Income Tax', lines: [
    line('5a', 'Net gain from disposition of property', capitalIncome), line('5d', 'Net gain', capitalIncome),
    line('8', 'Total investment income', capitalIncome), line('11', 'Total deductions and modifications', 0), line('12', 'Net investment income', Math.max(0, netCapital)),
    line('13', 'Modified adjusted gross income', agi), line('14', 'Filing-status threshold', threshold),
    line('15', 'Income above threshold', Math.max(0, agi - threshold)),
    line('16', 'Investment income subject to tax', Math.min(Math.max(0, netCapital), Math.max(0, agi - threshold))),
    line('17', 'Net investment income tax at 3.8%', niit),
  ] });
  if (niit + additionalMedicare) forms.push({ id: 'schedule-2', title: 'Schedule 2', subtitle: 'Additional Taxes', lines: [
    line('11', 'Additional Medicare Tax', additionalMedicare, 'Form 8959'), line('12', 'Net Investment Income Tax', niit, 'Form 8960'),
    line('21', 'Total other taxes', niit + additionalMedicare),
  ] });
  if (excessSocialSecurity) forms.push({ id: 'schedule-3', title: 'Schedule 3', subtitle: 'Additional Credits and Payments', lines: [
    line('11', 'Excess Social Security tax withheld', excessSocialSecurity), line('15', 'Total other payments', excessSocialSecurity),
  ] });
  return {
    wages, shortTerm, longTerm, capitalIncome, agi, deduction, taxableIncome, ordinaryIncome, preferentialIncome,
    incomeTax, niit, additionalMedicare, additionalMedicareWithheld, excessSocialSecurity, totalTax, withholding,
    payments, refund, amountDue, capitalLossCarryforward,
    marginalRate: taxableIncome > 0 ? RATES[BRACKETS[status].findIndex((ceiling) => ordinaryIncome <= ceiling)] : 0,
    effectiveRate: agi > 0 ? totalTax / agi : 0,
    basisAdjustments: dollars(sum(t.sales, (s) => s.compensationBasis)), issues, forms,
  };
}
