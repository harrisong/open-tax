import { readFile } from 'node:fs/promises';
import { createReturn } from '../../shared/demo';
import { buildAuditPacket } from '../../shared/audit/packet';
import { workspace } from '../../shared/workflow';
import type { TaxReturn } from '../../shared/schema';

export const loader = (name: string) => readFile(new URL(`../../assets/irs/2025/${name}.pdf`, import.meta.url));
let cached: Promise<TaxReturn> | undefined;
export async function auditedReturn() {
  cached ??= (async () => {
    const t = createReturn(true); t.profile.scopeConfirmed = true; t.sales.forEach((s) => { s.reviewed = true; });
    t.auditPacket = (await buildAuditPacket(t, loader)).audit;
    t.auditResolutions = workspace(t).auditReport.checks.filter((c) => c.status === 'review').map((c) => ({ checkId: c.id, fingerprint: c.fingerprint!, reviewer: 'Test reviewer', note: 'Compared all fictional source statements and verified the complete document inventory.', at: '2026-12-20T12:00:00Z' }));
    return t;
  })();
  return structuredClone(await cached);
}
