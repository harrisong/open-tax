import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { TEMPLATE_FILES, TEMPLATES_HASH } from '../shared/templates';

const fingerprint = createHash('sha256');
for (const file of TEMPLATE_FILES) {
  fingerprint.update(readFileSync(new URL(`../assets/irs/2025/${file}.pdf`, import.meta.url)));
}
if (fingerprint.digest('hex') !== TEMPLATES_HASH) throw new Error('IRS templates changed; update the reviewed template fingerprint before starting.');
export * from '../shared/workflow';
