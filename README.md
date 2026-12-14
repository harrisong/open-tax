# OpenTax

**An open-source, local-first federal tax workspace for tech workers.**

W-2s, stock sales, RSUs, ESPPs, transparent calculations, actual IRS PDF previews, and human approval tied to a specific return revision. Licensed under **AGPL-3.0-only**.

This is a working **2025 U.S. federal MVP**. File import and calculation workflows are implemented. Live payroll/brokerage account connections and IRS e-filing are not connected. The submission adapter is explicitly a **local simulator**, not an IRS test environment or acceptance service.

## Run it

Requires Node.js **22.22+** and npm.

```bash
npm ci
npm run dev
```

Open **http://127.0.0.1:5173**. Vite proxies `/api` to the local Express server on port 4310.

Or run the built application on one port:

```bash
npm run build
npm start
```

Open **http://127.0.0.1:4310**. Both servers bind to loopback only.

The first launch creates an empty personal workspace. Click **Explore demo** to load fictional Workday, Fidelity, and Robinhood records. Importing personal files requires a personal workspace, so demo data cannot accidentally mix with your documents.

### Try the complete workflow

1. Load the demo, or create a personal return and import the CSV examples in `public/samples/`.
2. **Documents:** verify W-2 boxes 1–6 and mark each W-2 reviewed.
3. **Equity workspace:** inspect every sale, its holding period, cost basis, and wash-sale adjustment. For RSUs/ESPPs, document the compensation basis already included in W-2 income and missing from the brokerage basis.
4. **Tax profile:** select single/joint filing and confirm the supported tax scope.
5. **Your tax forms:** inspect the line-by-line explanation and the **IRS PDF preview**. Download one PDF or the complete draft packet.
6. **Review & file:** enter a reviewer name, explicitly approve the displayed revision, and run the **local submission simulator**.
7. Change any return data. Approval and the current simulated receipt are invalidated; the activity trail records the change.

## Implemented

| Area | Capability |
| --- | --- |
| Documents | CSV and JSON import, automatic header normalization, strict dates/year/money validation, preview before import |
| Sources | Labeled ADP, Workday, Gusto, Fidelity, Robinhood, Schwab, and generic sources; mapped export examples |
| Import integrity | Whole-file rejection on invalid rows; duplicate and overlapping-record checks; immutable original normalized records |
| W-2s | Multiple employers, taxpayer/spouse ownership, wages, federal withholding, Social Security and Medicare boxes |
| Equity | Stocks, RSUs, ESPPs; covered/noncovered basis; documented additional compensation basis; supplied wash-sale adjustments |
| Federal engine | 2025 ordinary brackets/tax-table rounding, amended standard deduction, gain/loss netting, preferential gains rates |
| Additional taxes | Additional Medicare Tax, NIIT, multiple-employer excess Social Security credit |
| Forms | Official 2025 Form 1040, Schedule D, Form 8949, Form 8959, Form 8960, Schedules 2 and 3, as applicable |
| Review | Explicit per-record review, scope checks, typed human approval, revision/hash enforcement on the server |
| Submission | Idempotent local simulator; live endpoint returns HTTP 501 |
| Storage | Atomic local JSON persistence, owner-only file permissions, source fingerprints, activity trail, JSON export |
| UI | Responsive dashboard, searchable stock sales, readable form lines, embedded PDF viewer |

## Tax scope

Supported draft calculations assume U.S. resident taxpayers ages 25–64, **single or married filing jointly**, no dependents, the standard deduction, **W-2 wages and ordinary equity sales**, no prior-year carryovers, and AGI up to $500,000.

The profile identifies out-of-scope situations and prevents draft approval when selected. These include:

- State returns and other filing statuses.
- ISO exercise/AMT calculations, QSBS, options, collectibles, straddles, short sales, and specialized equity rules.
- Dependents, itemized deductions, Schedule 1-A deductions, or additional age/blindness deductions.
- Interest, dividends, crypto, business/rental/retirement/foreign income, income adjustments, and tax credits.
- Prior-year loss/AMT carryovers, marketplace insurance reconciliation, and underpayment penalties.
- Automatic determination of ESPP qualifying/disqualifying-disposition compensation or cross-account wash sales.

Amounts outside the supported scope are **not** included in the estimate. Stock basis and W-2 compensation must be reconciled against the original and supplemental statements. ESPP compensation is supplied by the reviewer, not inferred by the app. The displayed capital-loss carryforward is provisional when taxable income is zero.

PDFs are **watermarked review drafts**. They omit identity/address/signature fields and are not filing-ready returns. Human approval in this app is not an IRS e-file signature or Form 8879 authorization.

See [tax rules and sources](docs/TAX_RULES.md) for exact thresholds and rounding choices.

## Import formats

The importer accepts **mapped exports**, not every raw file ever produced by a named provider. Account activity CSVs lacking tax-lot basis are insufficient. PDF statements and payroll/brokerage authentication are not supported yet.

- Files: CSV with a header row, or JSON arrays of records.
- Maximum: 2 MB text; 100 W-2s and 5,000 sales per workspace.
- Include `taxYear: 2025` on every row.
- Monetary file values are **dollars**, with at most two decimal places. JSON numbers or strings are accepted. The internal API/storage uses **integer cents**.
- Acquisition/sale dates: `YYYY-MM-DD` or `MM/DD/YYYY`; actual acquisition dates are required. `VARIOUS` is not accepted.
- Required money fields must be present, including explicit `0` when basis is zero. Blank basis is never treated as zero.
- Every imported record starts unreviewed. Names and source records are local; raw files are not retained.

### W-2 columns

```csv
taxYear,employer,owner,box1,box2,box3,box4,box5,box6
2025,Example Technology Inc.,taxpayer,214000.00,46800.00,176100.00,10918.20,237500.00,3781.25
```

`owner` is `taxpayer` (default) or `spouse`. Descriptive equivalents such as `wages`, `federalWithholding`, `medicareWages`, and `medicareWithholding` also work. See `server/imports.ts` for the complete alias table.

### Stock-sale columns

```csv
taxYear,description,acquired,sold,proceeds,reportedBasis,basisReported,equityType,compensationBasis,washSale,basisNote
2025,EXAMPLE 120 RSU shares,2025-03-15,2025-06-20,19800.00,0.00,true,rsu,18000.00,0.00,"Supplemental statement: vest income in W-2; missing from broker basis."
```

- `equityType`: `stock` (default), `rsu`, or `espp`.
- `basisReported`: explicit true/false, yes/no, covered/noncovered, or 1/0.
- `compensationBasis`: **additional** wage compensation missing from reported basis; optional, defaults to zero. Do not supply the entire corrected basis in this column.
- `washSale`: supplied disallowed loss, optional, defaults to zero.
- `basisNote`: required before approval for RSUs, ESPPs, or any additional compensation basis.

For covered securities, basis correction is represented as a negative Form 8949 column (g) adjustment with code B. For noncovered securities, the corrected basis is placed directly in column (e). Supplied wash losses use code W. Form 8949 is grouped by holding period and basis coverage and paginated at 11 transactions per page.

## Data and operation

- Default storage: `data/return.json`, excluded from Git. Directory mode `0700`; file mode `0600` on creation. **Data is not encrypted at rest.** Use an encrypted disk if storing real tax records.
- Override with `OPENTAX_DATA_DIR=/path/to/private/directory`; API port can be set with `PORT=4310`.
- Run **one API process per data directory**. This is a single-user local application, not a multi-tenant service.
- No analytics, external fonts, brokerage credentials, or runtime tax-data network requests.
- Cross-origin mutations and non-loopback Host headers are rejected; mutations require a custom request header. These controls do not replace user authentication for remote deployments.
- The JSON export includes current records, original normalized import records, source fingerprints, events, and calculated lines. To restore a backup, stop the API and replace `data/return.json` with the export's `taxReturn` object, then restart. The server validates storage and fails visibly on corruption.
- Approval hashes bind return identity, revision, profile, source documents, records, engine version, and official template fingerprints. Events/approval/receipt metadata are excluded from the hash. All data-edit APIs invalidate approval.
- A submitted local receipt means only that the simulator ran. Nothing is transmitted or paid.

## Checks

```bash
npm test
npm run build
npx playwright install chromium
npm run test:e2e
```

Tests include independently transcribed IRS tax-table fixtures, capital-gain netting, RSU basis, Medicare/NIIT/SS calculations, date/rounding boundaries, malformed imports, atomic persistence, stale revisions, approval invalidation, PDF text/field population and pagination, and desktop/mobile browser workflows. Browser tests use their own directory at `/tmp/opencode/opentax-e2e` and port 4399.

## Project layout

```text
src/                 React UI and responsive styles
shared/schema.ts     Validated data contracts; cents-based monetary inputs
shared/tax.ts        Pure 2025 federal calculation engine and form lines
server/imports.ts    CSV/JSON normalization, validation and fingerprints
server/workflow.ts   Approval, revision and submission boundaries
server/pdf.ts        Official template mappings and draft PDF generation
server/store.ts      Atomic single-user JSON transactions
server/app.ts        Local HTTP API
assets/irs/2025/     Vendored official IRS PDF templates
public/samples/     Fictional mapped import examples
tests/              Financial, import, PDF, persistence and browser checks
docs/               Tax sources and integration roadmap
```

## Toward a full replacement

The next production milestone is source-provider authorization and an authorized e-file transmitter, followed by expanded tax-engine coverage. [The integration roadmap](docs/INTEGRATIONS.md) details those boundaries and acceptance criteria. Neither account connectivity nor tax-form availability should be inferred from the provider labels in this MVP.

Contributions should include independent numerical fixtures for tax-rule changes. Increment `ENGINE_VERSION` whenever calculation semantics change so previous approvals cannot authorize a newly calculated return. Keep real taxpayer records out of fixtures, logs, and issues.

## License

Application code: **GNU Affero General Public License v3.0 only**. See [LICENSE](LICENSE).

Bundled IRS forms are U.S. government publications and are identified separately in [the template manifest](assets/irs/2025/README.md). Provider names identify document sources; this project is not affiliated with them or with the IRS.
