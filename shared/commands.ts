import { z } from 'zod';
import { comparisonSchema, profileSchema, saleSchema, w2Schema, returnSchema, type TaxReturn } from './schema';
import { createReturn } from './demo';
import { importRequestSchema, parseImport } from './imports';
import { approve, assertRevision, audit, HttpError, revise, simulateSubmission, workspace } from './workflow';
import { reviewResolutionSchema } from './audit/types';

const revisionSchema = z.number().int().positive();

// One mutation implementation for the browser worker and the loopback server.
// A failed command never changes the input. Persistence is the caller's job.
export function command(current: TaxReturn, path: string, method: string, input: unknown): TaxReturn {
  const t = structuredClone(current);
  if (path === '/reset' && method === 'POST') {
    const body = z.object({ revision: revisionSchema, mode: z.enum(['demo', 'personal']), confirmation: z.literal('REPLACE') }).parse(input);
    assertRevision(t, body.revision);
    const next = createReturn(body.mode === 'demo');
    next.revision = t.revision + 1;
    return next;
  }
  if (path === '/profile' && method === 'PUT') {
    const body = z.object({ revision: revisionSchema, profile: profileSchema }).parse(input);
    assertRevision(t, body.revision); t.profile = body.profile;
    revise(t, 'Tax profile updated', 'Filing details and supported scope reviewed.');
  } else if (path === '/import' && method === 'POST') {
    const body = importRequestSchema.extend({ revision: revisionSchema }).parse(input);
    assertRevision(t, body.revision);
    let imported: ReturnType<typeof parseImport>;
    try { imported = parseImport(body); } catch (e) { throw new HttpError(422, (e as Error).message); }
    if (t.mode === 'demo') throw new HttpError(409, 'Start a personal return before importing your own files.');
    if (t.documents.some((d) => d.digest === imported.digest)) throw new HttpError(409, 'This document was already imported.');
    const records = [...imported.w2s, ...imported.sales];
    const existing = new Set([...t.w2s, ...t.sales].map((r) => r.id));
    if (records.some((r) => existing.has(r.id))) throw new HttpError(409, 'This file overlaps records already imported. Remove the earlier document before replacing it.');
    if (t.w2s.length + imported.w2s.length > 100 || t.sales.length + imported.sales.length > 5000) throw new HttpError(422, 'Workspace limit: 100 W-2s and 5,000 sales.');
    t.w2s.push(...imported.w2s); t.sales.push(...imported.sales);
    t.documents.push({ id: crypto.randomUUID(), name: body.name, provider: body.provider, kind: imported.kind, digest: imported.digest, rowCount: imported.rowCount, recordIds: records.map((r) => r.id), originalRecords: structuredClone(records), importCoverage: imported.importCoverage, importedAt: new Date().toISOString() });
    revise(t, 'Document imported', `${body.name}: ${imported.rowCount} validated record(s).`);
  } else if (/^\/documents\/[^/]+$/.test(path) && method === 'DELETE') {
    const { revision } = z.object({ revision: revisionSchema }).parse(input);
    assertRevision(t, revision);
    const document = t.documents.find((d) => d.id === path.slice('/documents/'.length));
    if (!document) throw new HttpError(404, 'Document not found.');
    t.w2s = t.w2s.filter((w) => !document.recordIds.includes(w.id));
    t.sales = t.sales.filter((s) => !document.recordIds.includes(s.id));
    t.documents = t.documents.filter((d) => d.id !== document.id);
    revise(t, 'Document removed', document.name);
  } else if (/^\/w2s\/[^/]+$/.test(path) && method === 'PUT') {
    const { revision, w2 } = z.object({ revision: revisionSchema, w2: w2Schema }).parse(input);
    assertRevision(t, revision);
    const i = t.w2s.findIndex((w) => w.id === path.slice('/w2s/'.length));
    if (i < 0 || w2.id !== t.w2s[i].id || w2.provider !== t.w2s[i].provider) throw new HttpError(404, 'W-2 not found or source identity changed.');
    t.w2s[i] = w2; revise(t, 'W-2 reviewed', w2.employer);
  } else if (/^\/sales\/[^/]+$/.test(path) && method === 'PUT') {
    const { revision, sale } = z.object({ revision: revisionSchema, sale: saleSchema }).parse(input);
    assertRevision(t, revision);
    const i = t.sales.findIndex((s) => s.id === path.slice('/sales/'.length));
    if (i < 0 || sale.id !== t.sales[i].id || sale.provider !== t.sales[i].provider) throw new HttpError(404, 'Sale not found or source identity changed.');
    t.sales[i] = sale; revise(t, 'Stock sale reviewed', `${sale.description}; additional compensation basis $${(sale.compensationBasis / 100).toFixed(2)}.`);
  } else if (path === '/audit/resolve' && method === 'POST') {
    const body = z.object({ revision: revisionSchema, hash: z.string(), resolution: reviewResolutionSchema.omit({ at: true }) }).parse(input);
    assertRevision(t, body.revision);
    const report = workspace(t).auditReport;
    const finding = report.checks.find((c) => c.id === body.resolution.checkId);
    if (report.inputHash !== body.hash || !finding || finding.status !== 'review' || finding.fingerprint !== body.resolution.fingerprint) throw new HttpError(409, 'This review item changed, or cannot be waived. Reopen the current audit.');
    t.auditResolutions = [...(t.auditResolutions || []).filter((r) => r.checkId !== finding.id), { ...body.resolution, at: new Date().toISOString() }];
    t.approval = null; t.receipt = null;
    audit(t, 'Audit finding reviewed', `${body.resolution.reviewer}: ${finding.title}. ${body.resolution.note}`);
  } else if (path === '/audit/comparison' && method === 'POST') {
    const body = z.object({ revision: revisionSchema, comparison: comparisonSchema.nullable() }).parse(input);
    assertRevision(t, body.revision);
    t.comparison = body.comparison || undefined; t.approval = null; t.receipt = null;
    audit(t, 'Independent comparison updated', body.comparison?.source || 'Comparison removed.');
  } else if (path === '/approve' && method === 'POST') {
    const body = z.object({ revision: revisionSchema, hash: z.string().length(64), auditHash: z.string().length(64), reviewer: z.string().trim().min(2).max(100), confirmed: z.literal(true) }).parse(input);
    assertRevision(t, body.revision); approve(t, body.hash, body.reviewer, body.auditHash);
  } else if (path === '/submit' && method === 'POST') {
    const body = z.object({ revision: revisionSchema, hash: z.string().length(64), mode: z.enum(['sandbox', 'live']) }).parse(input);
    assertRevision(t, body.revision); simulateSubmission(t, body.hash, body.mode);
  } else throw new HttpError(404, 'Operation not found.');
  return returnSchema.parse(t);
}
