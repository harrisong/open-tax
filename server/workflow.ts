import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { TaxReturn, Workspace } from '../shared/schema';
import { calculate, ENGINE_VERSION } from '../shared/tax';
import { digest } from './imports';

export class HttpError extends Error {
  constructor(public status: number, message: string) { super(message); }
}
const templateFingerprint = createHash('sha256');
for (const file of ['f1040', 'f1040sd', 'f8949', 'f8959', 'f8960', 'f1040s2', 'f1040s3']) {
  templateFingerprint.update(readFileSync(new URL(`../assets/irs/2025/${file}.pdf`, import.meta.url)));
}
const templatesHash = templateFingerprint.digest('hex');
export function returnHash(t: TaxReturn) {
  return digest(JSON.stringify({ engine: ENGINE_VERSION, templates: templatesHash, id: t.id, revision: t.revision, mode: t.mode, profile: t.profile, w2s: t.w2s, sales: t.sales, documents: t.documents }));
}
export function workspace(t: TaxReturn): Workspace { return { taxReturn: t, calculation: calculate(t), hash: returnHash(t) }; }
export function audit(t: TaxReturn, action: string, detail: string) {
  t.events.push({ id: randomUUID(), at: new Date().toISOString(), action, detail });
}
export function assertRevision(t: TaxReturn, revision: unknown) {
  if (revision !== t.revision) throw new HttpError(409, 'This return changed in another tab. Reload and review the latest revision.');
}
export function revise(t: TaxReturn, action: string, detail: string) {
  if (t.approval) audit(t, 'Approval invalidated', 'Return data changed; a new human approval is required.');
  t.approval = null; t.receipt = null; t.revision += 1;
  audit(t, action, detail);
}
export function approve(t: TaxReturn, hash: string, reviewer: string) {
  if (hash !== returnHash(t)) throw new HttpError(409, 'The return changed after preview. Review the latest draft.');
  if (calculate(t).issues.some((i) => i.severity === 'blocker')) throw new HttpError(422, 'Resolve every review item before approving this draft.');
  if (t.approval?.hash === hash) return;
  t.approval = { id: randomUUID(), hash, revision: t.revision, approvedAt: new Date().toISOString(), reviewer };
  audit(t, 'Draft approved by human', `${reviewer} approved revision ${t.revision}. SHA-256: ${hash}`);
}

// Replace this adapter with an authorized IRS MeF transmitter integration.
// A real adapter needs schema validation, signatures, an outbox/idempotency key,
// and acknowledgement reconciliation. The local adapter never contacts the IRS.
export function simulateSubmission(t: TaxReturn, hash: string, mode: 'sandbox' | 'live') {
  if (mode === 'live') throw new HttpError(501, 'Live e-filing is not configured. Connect an authorized e-file provider first.');
  if (hash !== returnHash(t) || !t.approval || t.approval.hash !== hash || t.approval.revision !== t.revision) throw new HttpError(409, 'Human approval for this exact return revision is required.');
  if (calculate(t).issues.some((i) => i.severity === 'blocker')) throw new HttpError(422, 'The return has unresolved review items.');
  if (t.receipt?.hash === hash) return; // Idempotent local submission.
  t.receipt = { id: `LOCAL-${randomUUID()}`, hash, submittedAt: new Date().toISOString(), status: 'simulated', message: 'Local simulation completed. Nothing was transmitted to the IRS; this is not an acceptance acknowledgement.' };
  audit(t, 'Submission simulated locally', t.receipt.message);
}
