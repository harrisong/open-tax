import type { TaxReturn } from '../schema';
import { generatePdf, type TemplateLoader } from '../pdf';
import { auditPdf } from './pdf-read';

export async function buildAuditPacket(t: TaxReturn, loader: TemplateLoader) {
  const pdf = await generatePdf(t, undefined, loader);
  return { pdf, audit: await auditPdf(t, pdf) };
}
