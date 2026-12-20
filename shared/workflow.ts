import type { TaxReturn, Workspace } from './schema';
import { calculate } from './tax';
import { returnHash } from './fingerprint';
import { auditReturn } from './audit';
import { AUDITOR_VERSION } from './audit/types';

export class HttpError extends Error {
  constructor(public status: number, message: string) { super(message); }
}
export { returnHash } from './fingerprint';
export function workspace(t: TaxReturn): Workspace {
  const calculation = calculate(t), auditReport = auditReturn(t, calculation);
  const valid = t.approval?.hash === auditReport.inputHash && t.approval.auditHash === auditReport.hash && t.approval.pdfHash === auditReport.pdfHash && auditReport.status === 'ready-for-human-approval';
  return { taxReturn: valid || !t.approval ? t : { ...t, approval: null, receipt: null }, calculation, hash: auditReport.inputHash, auditReport };
}
export function audit(t: TaxReturn, action: string, detail: string) {
  t.events.push({ id: crypto.randomUUID(), at: new Date().toISOString(), action, detail });
}
export function assertRevision(t: TaxReturn, revision: unknown) {
  if (revision !== t.revision) throw new HttpError(409, 'This return changed in another tab. Reload and review the latest revision.');
}
export function revise(t: TaxReturn, action: string, detail: string) {
  if (t.approval) audit(t, 'Approval invalidated', 'Return data changed; a new human approval is required.');
  t.approval = null; t.receipt = null; t.revision += 1;
  delete t.auditPacket; delete t.auditResolutions; delete t.comparison;
  audit(t, action, detail);
}
export function approve(t: TaxReturn, hash: string, reviewer: string, auditHash?: string) {
  if (hash !== returnHash(t)) throw new HttpError(409, 'The return changed after preview. Review the latest draft.');
  if (calculate(t).issues.some((i) => i.severity === 'blocker')) throw new HttpError(422, 'Resolve every review item before approving this draft.');
  const report = auditReturn(t, calculate(t));
  if (report.status !== 'ready-for-human-approval' || report.pdfStatus !== 'passed') throw new HttpError(422, 'Complete the independent audit, final PDF checks, and documented human reviews before approval.');
  if (auditHash !== report.hash) throw new HttpError(409, 'The audit report changed. Review the current findings and PDF packet before approving.');
  if (t.approval?.hash === hash && t.approval.auditHash === auditHash) return;
  t.approval = { id: crypto.randomUUID(), hash, revision: t.revision, approvedAt: new Date().toISOString(), reviewer, auditHash, pdfHash: report.pdfHash, auditorVersion: AUDITOR_VERSION };
  audit(t, 'Draft approved by human', `${reviewer} approved revision ${t.revision}. SHA-256: ${hash}`);
}

// Replace this adapter with an authorized IRS MeF transmitter integration.
// A real adapter needs schema validation, signatures, an outbox/idempotency key,
// and acknowledgement reconciliation. The local adapter never contacts the IRS.
export function simulateSubmission(t: TaxReturn, hash: string, mode: 'sandbox' | 'live') {
  if (mode === 'live') throw new HttpError(501, 'Live e-filing is not configured. Connect an authorized e-file provider first.');
  if (hash !== returnHash(t) || !t.approval || t.approval.hash !== hash || t.approval.revision !== t.revision) throw new HttpError(409, 'Human approval for this exact return revision is required.');
  if (calculate(t).issues.some((i) => i.severity === 'blocker')) throw new HttpError(422, 'The return has unresolved review items.');
  const report = auditReturn(t, calculate(t));
  if (report.status !== 'ready-for-human-approval' || t.approval.auditHash !== report.hash || t.approval.pdfHash !== report.pdfHash) throw new HttpError(409, 'Human approval of the current audit report and exact PDF packet is required.');
  if (t.receipt?.hash === hash) return; // Idempotent local submission.
  t.receipt = { id: `LOCAL-${crypto.randomUUID()}`, hash, submittedAt: new Date().toISOString(), status: 'simulated', message: 'Local simulation completed. Nothing was transmitted to the IRS; this is not an acceptance acknowledgement.' };
  audit(t, 'Submission simulated locally', t.receipt.message);
}
