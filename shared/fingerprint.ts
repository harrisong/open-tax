import type { TaxReturn } from './schema';
import { ENGINE_VERSION } from './tax';
import { AUDITOR_VERSION } from './audit/types';
import { TEMPLATES_HASH } from './templates';
import { digest, stableJson } from './hash';
import { REFERENCE_PROVENANCE } from './audit/provenance';

export function returnHash(t: TaxReturn) {
  return digest(stableJson({ engine: ENGINE_VERSION, auditor: AUDITOR_VERSION, reference: REFERENCE_PROVENANCE.tableSha256, templates: TEMPLATES_HASH, id: t.id, revision: t.revision, mode: t.mode, profile: t.profile, w2s: t.w2s, sales: t.sales, documents: t.documents }));
}
