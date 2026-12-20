// Standalone review of exported input + candidate calculations + supplied PDF.
// Does not call the tax producer or regenerate the PDF under review.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { returnSchema, type Calculation } from '../shared/schema';
import { referenceReturn } from '../shared/audit/reference';
import { auditReturn } from '../shared/audit';
import { auditPdf } from '../shared/audit/pdf-read';
import { reportHtml } from '../shared/audit/export';

const [input, pdfFile, output = '/tmp/opencode/opentax-independent-audit'] = process.argv.slice(2);
if (!input || !pdfFile) throw new Error('Usage: npm run audit -- workspace.json draft.pdf [output-directory]');
const exported = JSON.parse(readFileSync(input, 'utf8'));
const t = returnSchema.parse(exported.taxReturn);
const candidate = z.object({ forms: z.array(z.object({ id: z.string(), title: z.string(), subtitle: z.string(), lines: z.array(z.object({ line: z.string(), label: z.string(), amount: z.number(), source: z.string().optional() })) })) }).passthrough().parse(exported.calculation);
for (const key of Object.keys(referenceReturn(t).summary)) if (typeof candidate[key] !== 'number' || !Number.isFinite(candidate[key])) throw new Error(`Missing finite candidate calculation: ${key}. Use the full workspace export or reviewer-bundle workspace.json.`);
t.auditPacket = await auditPdf(t, new Uint8Array(readFileSync(pdfFile)));
const report = auditReturn(t, candidate as unknown as Calculation);
if (t.approval?.auditHash !== report.hash || t.approval.pdfHash !== report.pdfHash) t.approval = null;
mkdirSync(output, { recursive: true, mode: 0o700 });
writeFileSync(path.join(output, 'audit-report.json'), JSON.stringify(report, null, 2), { mode: 0o600 });
writeFileSync(path.join(output, 'audit-report.html'), reportHtml(t, report), { mode: 0o600 });
console.log(JSON.stringify({ status: report.status, filingStatus: report.filingStatus, counts: report.counts, pdfHash: report.pdfHash, output }, null, 2));
process.exitCode = report.status === 'ready-for-human-approval' ? 0 : 2;
