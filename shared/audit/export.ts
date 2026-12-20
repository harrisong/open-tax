import { zipSync, strToU8 } from 'fflate';
import type { TaxReturn, Calculation } from '../schema';
import type { AuditReport } from './types';

const escape = (value: unknown) => String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
export function reportHtml(t: TaxReturn, report: AuditReport) {
  const rows = report.checks.map((c) => {
    const reviewed = report.resolutions.find((r) => r.checkId === c.id);
    return `<tr><td>${escape(c.status)}${reviewed ? ' · human reviewed' : ''}</td><td><strong>${escape(c.title)}</strong><p>${escape(c.detail)}</p><p>Next step: ${escape(c.action)}</p>${reviewed ? `<p>Reviewer: ${escape(reviewed.reviewer)} · ${escape(reviewed.at)}<br>Evidence: ${escape(reviewed.note)}</p>` : ''}<a href="${escape(c.source)}" rel="noreferrer">IRS reference</a></td><td>${escape(c.expected)}</td><td>${escape(c.actual)}</td></tr>`;
  }).join('');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="referrer" content="no-referrer"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'"><title>OpenTax independent audit — 2025 draft</title><style>body{font:14px system-ui,sans-serif;color:#223b30;max-width:1100px;margin:36px auto;padding:20px}h1{font-size:28px}p{line-height:1.6}table{border-collapse:collapse;width:100%;font-size:12px}td,th{padding:12px;text-align:left;border:1px solid #cfdacf;vertical-align:top}th{background:#edf3e8}code{overflow-wrap:anywhere;font-size:11px}.scope{padding:16px;background:#fff3dd;border:1px solid #dec69a}a{color:#285a43}@media print{body{margin:0}tr{break-inside:avoid}a{color:inherit}}</style></head><body><h1>Independent return audit · 2025</h1><p>${escape(t.profile.name)} · Revision ${t.revision} · ${escape(report.version)}</p><div class="scope"><strong>NOT FILING-READY — review draft only</strong><p>This report checks the implemented W-2/stock-sale federal subset. It is not a CPA opinion, IRS acceptance or a substitute for a complete return. Identity/signatures and unimplemented tax situations remain outside coverage.</p></div><h2>${escape(report.status)}</h2><p>${report.counts.passed} automated checks passed · ${report.counts.errors} errors · ${report.counts.review - report.counts.resolved} human reviews remaining · ${report.counts.limitations} disclosed limitations</p><p>Input fingerprint: <code>${escape(report.inputHash)}</code><br>Audit report fingerprint: <code>${escape(report.hash)}</code><br>Exact PDF fingerprint: <code>${escape(report.pdfHash || 'not audited')}</code></p>${t.approval ? `<p>Draft approved by ${escape(t.approval.reviewer)} on ${escape(t.approval.approvedAt)}. Approval binds the report and PDF fingerprints above.</p>` : '<p>No current human approval is recorded.</p>'}<h2>Evidence and findings</h2><p>Monetary expected/actual values are whole USD. Counts, checkbox labels and text checks are identified by their titles. Original normalized source snapshots are included in workspace.json.</p><table><thead><tr><th>Status</th><th>Check / evidence / next action</th><th>Expected</th><th>Actual</th></tr></thead><tbody>${rows}</tbody></table></body></html>`;
}
export function reviewBundle(t: TaxReturn, report: AuditReport, pdf: Uint8Array, calculation: Calculation) {
  const options = { mtime: new Date('2025-12-31T00:00:00Z') };
  return zipSync({
    '2025-federal-DRAFT.pdf': [pdf, options],
    'audit-report.html': [strToU8(reportHtml(t, report)), options],
    'audit-report.json': [strToU8(JSON.stringify(report, null, 2)), options],
    'workspace.json': [strToU8(JSON.stringify({ taxReturn: t, calculation }, null, 2)), options],
    'README.txt': [strToU8('OpenTax review bundle. NOT FILING-READY. Contains unencrypted taxpayer information. Review audit-report.html and the exact draft PDF together, then compare with original source documents. Hashes identify this version; they do not certify tax-law completeness or document authenticity.'), options],
  });
}
