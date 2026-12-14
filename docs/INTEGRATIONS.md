# From local MVP to production integrations

## Current boundary

The app imports user-supplied mapped CSV/JSON exports. Provider labels help organize provenance; they do not represent OAuth connections or guaranteed support for every native export format. The application never asks for payroll or brokerage passwords.

The public one-click edition runs this workflow entirely inside a browser worker, uses password-encrypted file backups, and works offline. It has no backend or tax-data connections. See [the browser privacy model](PRIVACY.md). The optional loopback Node edition persists JSON on the user's machine.

The real workflow is:

```text
file → parse/validate → preview → immutable source snapshot
     → editable normalized records → deterministic engine
     → official IRS draft PDF → human approval of return fingerprint
     → local submission receipt
```

## 1. Automatic payroll and brokerage imports

Evaluate a tax-document aggregator or authorized direct provider integrations with explicit 2025 coverage for the institutions the product will support. Coverage must include **tax documents**, not merely balances, transactions, or payroll deposits.

### Required adapter contract

```ts
interface TaxDocumentConnector {
  // Hosted authorization; credentials remain with the source provider.
  beginAuthorization(input: {
    institution: string;
    returnId: string;
    redirectUri: string;
  }): Promise<{ authorizationUrl: string; state: string }>;

  completeAuthorization(input: {
    authorizationCode: string;
    state: string;
  }): Promise<{ connectionId: string }>;

  listDocuments(input: {
    connectionId: string;
    taxYear: 2025;
  }): Promise<Array<{
    externalId: string;
    documentType: 'W2' | '1099B' | '1099DIV' | '1099INT' | 'equitySupplement';
    version: string;
    corrected: boolean;
  }>>;

  fetchDocument(input: {
    connectionId: string;
    externalId: string;
  }): Promise<{ bytes: Uint8Array; mediaType: string }>;
}
```

Adapters should return source documents, not directly mutate an approved return. Feed extraction results through the existing preview/normalization/review boundary. Maintain original documents, immutable source hashes, extracted values and field-level provenance.

### Coverage acceptance criteria

- W-2 boxes, owner identity, employer identity and corrected W-2c handling.
- Consolidated 1099-B tax lots, basis-coverage flags, wash losses, proceeds net of fees, and supplemental equity basis.
- Fidelity Stock Plan Services and other stock-plan supplements are distinct from ordinary brokerage transactions.
- Robinhood trade history alone is insufficient for tax-ready cost basis or consolidated 1099 data.
- Explicit handling of missing basis, `VARIOUS` dates, corrected statements, unsupported asset types and partial availability.
- OAuth state/PKCE where applicable, encrypted server-side token storage, revocation, scoped permissions and verified webhooks.
- Idempotency across document versions and imports from different channels. Current same-source semantic duplicate checks are not sufficient for cross-provider deduplication.

**Do not advertise a connection as supported until tested with that provider's actual tax-document exports/API responses and approved access method.**

## 2. PDF extraction

Add native PDF text extraction first, then local OCR for scanned documents. Extraction and tax calculation should remain separate: an extracted amount must carry a source page/bounding box and confidence. Show the original next to each proposed field, require review for ambiguity, and never invent a missing cost basis.

## 3. Expand the federal engine

For typical tech-worker returns, prioritize:

1. 1099-INT and 1099-DIV, qualified-dividend treatment and capital-gain distributions.
2. Capital loss carryover worksheet and prior-year return import.
3. HSA/IRA/401(k) interview and reconciliation, including excess contributions and backdoor Roth forms.
4. ESPP disposition calculation from Form 3922/plan data and unreported compensation handling.
5. ISO exercise/Form 3921, AMT Form 6251, AMT basis and credit carryovers.
6. Itemized deductions, Schedule 1-A, dependents and credits.
7. Full identity/address/filing-status interview, e-file signatures, bank/payment choices and penalties.
8. State modules (California is a likely first target), including multi-state work and equity sourcing.

Each rule change needs independent published or preparer-reviewed fixtures and an engine version bump. Use a complete form dependency graph before claiming production filing coverage.

## 4. Authorized electronic filing

Choose an authorized e-file provider/transmitter, or pursue the applicable IRS e-file provider application, software testing and Modernized e-File integration. The exact route depends on whether the product acts as software developer, transmitter, ERO, or a combination.

Primary starting points:

- [Become an authorized e-file provider](https://www.irs.gov/e-file-providers/become-an-authorized-e-file-provider)
- [Modernized e-File](https://www.irs.gov/e-file-providers/modernized-e-file-mef-program-information)
- [Publication 1345](https://www.irs.gov/pub/irs-pdf/p1345.pdf)

### Submission state machine

```text
draft → validated → human-approved → queued → transmitted
                                              ├→ accepted
                                              └→ rejected → corrected draft → new approval
```

The current simulator covers only the human-approved → local-receipt handoff. It intentionally returns neither `accepted` nor `transmitted`.

For production:

- Generate the correct tax-year MeF XML and attachments; PDFs alone are not an e-file payload.
- Complete taxpayer identity verification and the applicable signature/authorization process.
- Bind approval to the final XML/PDF/source/calculation package hash, not only the editable model.
- Save an immutable submission snapshot and durable outbox row in the same database transaction as enqueueing.
- Use the approved package hash as an idempotency key and disallow duplicate submissions while an acknowledgement is pending.
- Verify provider callbacks; distinguish transport success from IRS acceptance; preserve acknowledgements and rejection codes.
- Any correction invalidates approval and generates a new package/revision.
- Separate return transmission from authorizing tax payments.

## Deployment milestone

The browser-only edition is deployed as public static assets; taxpayer data remains on the user's device. A future **server-hosted account or e-filing service** would need a transactional database, encrypted documents/tokens, authentication, per-user authorization, backup/restore, retention controls and a durable job queue. Keep that service explicitly separate from the no-upload browser edition.
