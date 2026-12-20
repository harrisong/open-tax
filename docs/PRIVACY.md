# One-click OpenTax: privacy model

**Open a link. Prepare your draft on your own device. Keep the backup yourself.**

The public app at <https://harrisong.github.io/open-tax/> is a static browser application. GitHub Pages delivers software, icons and sample files. There is no tax-data API, cloud database, account system, analytics SDK, remote OCR service or external font service in this build.

## Where the work happens

```text
GitHub Pages ── public app code / icons ──▶ browser

Inside the browser:
  chosen local file → parse / validate → private in-memory return
                   → shared tax engine → draft PDF → local download
                   → password encryption → encrypted .opentax download
```

The application never sends imported file bytes, filenames, taxpayer names, calculated amounts, return fingerprints or backup passwords to the host. It uses `File.text()` to read a file the user selects and `postMessage` to talk to an inlined worker in the same browser.

Calculations, import validation, record edits, PDF creation, approval checks and simulated submission use the same shared modules as the local Node version. The IRS templates are embedded in the worker, byte-checked against the reviewed template fingerprint, and require no runtime download.

The independent auditor also runs locally: its IRS tax-table data, separate calculation and PDF.js read-back parser are embedded in the worker. Review notes and optional comparison figures are part of the private workspace. Exported reviewer ZIPs/HTML/JSON/PDFs contain unencrypted tax information; use encrypted backups for private persistence. Auditing never invokes a cloud AI model or sends the return to another tax-software provider.

## Enforced connection boundary

The built HTML declares a Content Security Policy containing `connect-src 'none'`. The calculation worker is a Blob worker so it inherits that policy. Fetch, XMLHttpRequest, WebSocket, EventSource and beacon-style connections are blocked from both contexts. The app has no upload form; `form-action 'none'` also blocks ordinary form submissions.

Only same-origin application scripts/styles/images, local PDF Blob frames and the service worker are allowed by the other CSP directives. No `unsafe-eval` or remote scripts are enabled. Inline styles are allowed for the app's visual components.

The service worker is deliberately separate: it downloads and caches an explicit build-time list of **public assets only**. It has no message API for tax records and no runtime response caching. It does not send or cache private return data. The browser can check for application updates, which requests public code only.

This is a statement about this application's data flow, not a claim that a browser or hosting provider sees no metadata. The host receives ordinary static-site requests, including IP address and browser request metadata. Your browser extensions, operating system and any explicit file sharing remain under your control. Like any hosted open-source app, the code delivered by the host must be trusted; the repository and local/offline edition make that code inspectable.

## Saving and reopening

Each tab owns an independent in-memory return. The app writes no tax records or passwords to localStorage, sessionStorage, IndexedDB, cookies or the Cache API. **Closing or reloading the tab loses an unsaved return.** A visible banner explains this, and personal sessions with unbacked-up records request the browser's standard leave-page confirmation.

To retain work:

1. Select **Save encrypted backup**.
2. Choose and confirm a password of at least 12 characters.
3. Keep the downloaded `.opentax` file and remember the password.
4. Select **Open backup** to decrypt the file locally on a later visit, including offline.

The app cannot recover a lost password. A weak or reused password weakens the protection of a copied backup file. The app does not retain the password after the dialog closes.

PDFs and explicitly labeled **Export JSON (unencrypted)** files are ordinary readable local downloads. They are not encrypted backups. The browser's download manager determines where files are saved; keep sensitive downloads in a location you control.

### Encrypted file format v1

- Encryption: Web Crypto **AES-256-GCM**, 128-bit authentication tag.
- Key derivation: **PBKDF2-SHA256**, **600,000 iterations**, non-extractable derived key.
- Fresh cryptographically random **16-byte salt** and **12-byte IV** for each save.
- Authenticated additional data: `OpenTax encrypted backup v1`.
- Payload: validated return model, including original normalized records and activity history. Calculated lines and the potentially large PDF read-back cache are regenerated when reopened; that cache is not included in encrypted backups.
- Cleartext envelope: only format/version/algorithm/KDF parameters and Base64 salt, IV and authenticated ciphertext. No taxpayer names or return metadata appear outside the ciphertext.
- Envelope version, algorithms, iteration count and parameter lengths are validated. Wrong passwords and modified ciphertext fail without replacing the current return.
- Import limit: 30 MB encrypted file, 20 MB decrypted payload.
- Restores always increment the revision and invalidate old PDF audits, review resolutions, comparison values, approval and the current simulated receipt. Prior approval cannot authorize changed calculation rules.

JavaScript strings and the currently displayed return necessarily exist in process memory while the app is running. The application is not a secure-memory vault; backup encryption protects the downloaded file.

## Offline and installation

Wait for **Offline ready** once. The code, icons and blank templates have then been cached. You can disconnect and reopen the same link, import files, restore a backup, review your return, and create PDFs and encrypted backups offline.

Install using the offered **Install app** button, your browser's install menu, or Add to Home Screen where supported. Installation is optional. It caches the application, not your return. Updates wait for existing tabs to close rather than reloading a working return automatically.

Browsers can evict site caches, and private-browsing sessions may restrict service workers. In that case, reconnect to load the app again; the separately downloaded encrypted backup is still yours. A static app download or a source checkout can also be self-hosted.

## Verification

`npm run test:browser` runs against the built static website with **no backend server**. It:

- Imports files containing a distinctive private-data sentinel and completes review, approvals, PDFs and encrypted backup export with **zero HTTP requests after initial loading**.
- Inspects browser storage and all cache bodies to verify that the sentinel and return records were not persisted.
- Checks that document and Blob-worker fetch attempts are blocked by CSP.
- Confirms that each tab starts with its own empty return.
- Turns the browser offline, reloads, rejects a wrong password, restores the encrypted backup and generates PDFs again.
- Checks mobile layout and launch controls.

Unit tests additionally cover AES-GCM tamper detection, unique salts/IVs, KDF parameter rejection, complete backup round trips and unchanged tax/approval semantics.

## Live integrations remain explicit future work

This browser build does not connect to payroll/brokerage accounts or transmit a return to the IRS. The current submission action is a local simulator. Genuine account import or filing would necessarily communicate with the selected provider and would need a separately designed, explicit user-authorized boundary. See [the integration roadmap](INTEGRATIONS.md).
