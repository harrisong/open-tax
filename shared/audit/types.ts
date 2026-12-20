import { z } from 'zod';

export const AUDITOR_VERSION = '2025.audit.1';
export const auditCheckSchema = z.object({
  id: z.string(), category: z.enum(['input', 'calculation', 'form', 'pdf', 'coverage']),
  status: z.enum(['pass', 'error', 'review', 'limitation']),
  title: z.string(), detail: z.string(), action: z.string(),
  expected: z.union([z.number(), z.string()]).optional(), actual: z.union([z.number(), z.string()]).optional(),
  source: z.string(), target: z.enum(['profile', 'imports', 'equity', 'forms', 'audit']),
  records: z.array(z.string()).optional(), fingerprint: z.string().optional(),
});
export type AuditCheck = z.infer<typeof auditCheckSchema>;
export const reviewResolutionSchema = z.object({
  checkId: z.string(), fingerprint: z.string(), reviewer: z.string().trim().min(2).max(100),
  note: z.string().trim().min(20).max(2000), at: z.string(),
});
export type ReviewResolution = z.infer<typeof reviewResolutionSchema>;
export const auditPacketSchema = z.object({
  version: z.string(), inputHash: z.string(), pdfHash: z.string(), generatedAt: z.string(),
  checks: z.array(auditCheckSchema), pageCount: z.number().int(),
});
export type AuditPacket = z.infer<typeof auditPacketSchema>;
export type AuditReport = {
  version: string; inputHash: string; hash: string;
  status: 'blocked' | 'needs-human-review' | 'ready-for-human-approval';
  filingStatus: 'not-filing-ready'; pdfStatus: 'not-checked' | 'passed' | 'failed'; pdfHash?: string;
  checks: AuditCheck[]; resolutions: ReviewResolution[];
  counts: { passed: number; errors: number; review: number; resolved: number; limitations: number };
  reference: { source: string; sourceSha256: string; pages: string; rowCount: number; tableSha256: string };
};
