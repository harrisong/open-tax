# 2025 federal rules and verification

Engine version: `2025.2`. Calculations are pure functions in `shared/tax.ts`. This document describes the implemented subset, not all federal tax law.

## Primary sources

- [2025 Form 1040 instructions (archived PDF)](https://www.irs.gov/pub/irs-prior/i1040gi--2025.pdf): amended standard deduction, tax tables, computation worksheet, Qualified Dividends and Capital Gain Tax Worksheet, withholding and schedules.
- [2025 Schedule D instructions](https://www.irs.gov/pub/irs-prior/i1040sd--2025.pdf): short-/long-term netting and capital loss limitation.
- [2025 Form 8949 instructions](https://www.irs.gov/pub/irs-prior/i8949--2025.pdf): covered/noncovered basis treatment and adjustment codes B/W.
- [2025 Form 8959 instructions](https://www.irs.gov/pub/irs-prior/i8959--2025.pdf): Additional Medicare Tax and withholding reconciliation.
- [2025 Form 8960 instructions](https://www.irs.gov/pub/irs-prior/i8960--2025.pdf): investment income and MAGI thresholds.
- [Social Security contribution and benefit base](https://www.ssa.gov/oact/cola/cbb.html): 2025 wage base $176,100.

The 2025 standard deductions here are **$15,750 single / $31,500 joint**, reflecting P.L. 119-21. The older pre-enactment $15,000/$30,000 figures are not used.

## Ordinary income

| Rate | Single bracket upper bound | Joint bracket upper bound |
| --- | ---: | ---: |
| 10% | 11,925 | 23,850 |
| 12% | 48,475 | 96,950 |
| 22% | 103,350 | 206,700 |
| 24% | 197,300 | 394,600 |
| 32% | 250,525 | 501,050 |
| 35% | 626,350 | 751,600 |
| 37% | No upper bound | No upper bound |

Below $100,000 of ordinary taxable income, the engine uses the IRS tax-table bands, including the special under-$25 rows. At $100,000 and above it uses the bracket computation. Preferential-gain calculations use the smaller of the preferential computation and the all-ordinary computation, as required by the worksheet.

## Capital gains and compensation

- Holding period is long-term only when sale date is **after the acquisition anniversary one calendar year later**. Same-anniversary sales remain short-term.
- Wage compensation already included on a W-2 is not added to wages again when stock is sold.
- Additional compensation basis reduces capital gain; it is not a credit or a refund estimate.
- Short- and long-term results are netted. Preferential income is `max(0, min(net long-term gain, combined net gain))`, capped at taxable income.
- Net capital loss deduction is limited to $3,000 for both supported filing statuses.
- Loss carryforward shown is a simplified estimate of loss exceeding $3,000. When taxable income is zero, the full IRS carryover worksheet can preserve additional losses and the number is explicitly provisional.
- Qualified dividends are not implemented; returns with dividends must identify that out-of-scope income in the profile.

| Preferential rate ceiling | Single | Joint |
| --- | ---: | ---: |
| 0% ceiling | 48,350 | 96,700 |
| 15% ceiling | 533,400 | 600,050 |
| Above that | 20% | 20% |

Capital gains stack above ordinary taxable income. Special 25%/28% assets, AMT, ISO adjustments, and other specialized gains are out of scope.

## Payroll and investment surtaxes

- Additional Medicare Tax: **0.9%** of Medicare wages above **$200,000 single / $250,000 joint**.
- Medicare withholding reconciliation follows Form 8959: combined W-2 box 6 less 1.45% of combined box 5, floored at zero. The result is credited on Form 1040 line 25c rather than counted as W-2 box 2 withholding.
- NIIT: **3.8%** of the smaller of positive net investment gain or MAGI exceeding **$200,000 single / $250,000 joint**. Within this subset MAGI equals AGI, and no additional investment-expense deductions apply.
- Excess Social Security withholding: the 2025 employee maximum is **$10,918.20 per person**. Taxpayer and spouse are computed separately. Credit applies to excess across different employers. A single W-2 above the maximum blocks approval for employer correction. Employer names are used for grouping; this MVP does not collect EINs.
- Form selection is independent of positive tax: the Form 8959 instructions require filing when any single W-2 box 5 exceeds $200,000 or combined Medicare wages exceed the filing-status threshold, even if tax is zero after rounding. Form 8960 instructions require attaching the form when MAGI exceeds the applicable threshold, even with zero NIIT. Version `2025.2` corrects the earlier positive-tax-only selection logic.

## Rounding and provenance

- Input/storage: integer cents, validated before calculation. File amounts are converted from decimal strings without floating-point parsing of the fractional part.
- IRS form output: whole dollars; fifty cents rounds away from zero, including negative values.
- W-2 amounts are summed in cents before rounding the corresponding aggregate form line.
- Form 8949 rounds each reported monetary column. Gain is calculated from the rounded displayed columns so each transaction and its Schedule D aggregate reconcile.
- Percentage arithmetic uses integer numerators and denominators before final rounding. This avoids cases such as JavaScript `37500 * .009` falling just below $337.50.
- Forms 8959 and 8960 use whole-dollar line arithmetic. For example, the demo's Medicare withholding credit is `$3,781 - $3,444 = $337`, while Additional Medicare Tax is `$37,500 × 0.9% = $338` after rounding.
- Source-document snapshots retain the original normalized values even after an editable record changes. File hashes identify the source; raw file contents are not retained.

## Boundaries

The app is a federal estimation/draft engine. It does not calculate AMT, EIC, tax credits, Schedule 1/1-A adjustments, itemization, prior-year carryovers, state tax, or penalties. Low earned-income ranges that may qualify for EIC, and AGI above $500,000, block draft approval. Self-reported unsupported situations also block it. These checks do not substitute for a complete federal interview.

Official PDFs are incomplete review drafts, not accepted substitute filing forms. Original source documents should be kept independently.
