import type { TaxReturn } from '../schema';
import { workspace, HttpError } from '../workflow';
import { generatePdf, type TemplateLoader } from '../pdf';
import { digest } from '../hash';
import { reportHtml, reviewBundle } from './export';

export async function auditFile(t: TaxReturn, pathname: string, hash: string | null, loader: TemplateLoader) {
  const w = workspace(t), report = w.auditReport;
  if (hash !== report.hash) throw new HttpError(409, 'This audit report changed. Download the current report and packet.');
  if (pathname === '/audit/report.json') return { bytes: new TextEncoder().encode(JSON.stringify(report, null, 2)), type: 'application/json', name: 'opentax-audit-report.json' };
  if (pathname === '/audit/report.html') return { bytes: new TextEncoder().encode(reportHtml(w.taxReturn, report)), type: 'text/html', name: 'opentax-audit-report.html' };
  if (!['/audit/packet.pdf', '/audit/review.zip'].includes(pathname)) throw new HttpError(404, 'Unknown audit export.');
  if (!report.pdfHash) throw new HttpError(409, 'Run the final PDF audit before downloading the review packet.');
  const pdf = await generatePdf(t, undefined, loader);
  if (digest(pdf) !== report.pdfHash) throw new HttpError(409, 'Generated PDF bytes differ from the audited packet. Rerun the audit before review or approval.');
  return pathname.endsWith('.zip') ? { bytes: reviewBundle(w.taxReturn, report, pdf, w.calculation), type: 'application/zip', name: 'opentax-2025-review.zip' } : { bytes: pdf, type: 'application/pdf', name: 'opentax-2025-audited-DRAFT.pdf' };
}
