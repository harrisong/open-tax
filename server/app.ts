import express from 'express';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { profileSchema, saleSchema, w2Schema } from '../shared/schema';
import { createReturn } from './demo';
import { importRequestSchema, parseImport } from './imports';
import { approve, assertRevision, HttpError, revise, simulateSubmission, workspace } from './workflow';
import { generatePdf } from './pdf';
import { Store } from './store';

const revisionSchema = z.number().int().positive();
export function createApp(store: Store) {
  const app = express();
  app.disable('x-powered-by');
  app.use((req, res, next) => {
    const host = req.hostname;
    if (!['127.0.0.1', 'localhost', '[::1]'].includes(host)) return res.status(403).json({ error: 'Local access only.' });
    const origin = req.get('origin');
    if (origin) {
      try { if (new URL(origin).host !== req.get('host')) throw new Error(); }
      catch { return res.status(403).json({ error: 'Cross-origin access is not allowed.' }); }
    }
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    if (req.path.startsWith('/api/')) res.setHeader('Cache-Control', 'no-store');
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method) && req.get('x-opentax-request') !== '1') return res.status(403).json({ error: 'Expected an OpenTax same-origin request.' });
    next();
  });
  app.use(express.json({ limit: '3mb' }));
  app.get('/api/health', (_req, res) => res.json({ status: 'ok', liveFiling: false, taxYear: 2025 }));
  app.get('/api/return', (_req, res) => res.json(workspace(store.get())));
  app.post('/api/reset', (req, res) => {
    const body = z.object({ revision: revisionSchema, mode: z.enum(['demo', 'personal']), confirmation: z.literal('REPLACE') }).parse(req.body);
    assertRevision(store.get(), body.revision);
    const next = createReturn(body.mode === 'demo');
    next.revision = body.revision + 1; // Avoid stale-client ABA after a reset.
    store.save(next); res.json(workspace(store.get()));
  });
  app.put('/api/profile', (req, res) => {
    const body = z.object({ revision: revisionSchema, profile: profileSchema }).parse(req.body);
    const t = store.update((t) => { assertRevision(t, body.revision); t.profile = body.profile; revise(t, 'Tax profile updated', 'Filing details and supported scope reviewed.'); });
    res.json(workspace(t));
  });
  app.post('/api/import/preview', (req, res) => {
    try { res.json(parseImport(importRequestSchema.parse(req.body))); }
    catch (error) { if (error instanceof z.ZodError) throw error; throw new HttpError(422, (error as Error).message); }
  });
  app.post('/api/import', (req, res) => {
    const body = importRequestSchema.extend({ revision: revisionSchema }).parse(req.body);
    let imported: ReturnType<typeof parseImport>;
    try { imported = parseImport(body); } catch (error) { throw new HttpError(422, (error as Error).message); }
    const t = store.update((t) => {
      assertRevision(t, body.revision);
      if (t.mode === 'demo') throw new HttpError(409, 'Start a personal return before importing your own files.');
      if (t.documents.some((d) => d.digest === imported.digest)) throw new HttpError(409, 'This document was already imported.');
      const existing = new Set([...t.w2s, ...t.sales].map((r) => r.id));
      if ([...imported.w2s, ...imported.sales].some((r) => existing.has(r.id))) throw new HttpError(409, 'This file overlaps records already imported. Remove the earlier document before replacing it.');
      if (t.w2s.length + imported.w2s.length > 100 || t.sales.length + imported.sales.length > 5000) throw new HttpError(422, 'Workspace limit: 100 W-2s and 5,000 sales.');
      t.w2s.push(...imported.w2s); t.sales.push(...imported.sales);
      t.documents.push({ id: randomUUID(), name: body.name, provider: body.provider, kind: imported.kind, digest: imported.digest, rowCount: imported.rowCount, recordIds: [...imported.w2s, ...imported.sales].map((r) => r.id), originalRecords: structuredClone([...imported.w2s, ...imported.sales]), importedAt: new Date().toISOString() });
      revise(t, 'Document imported', `${body.name}: ${imported.rowCount} validated record(s).`);
    });
    res.json(workspace(t));
  });
  app.delete('/api/documents/:id', (req, res) => {
    const { revision } = z.object({ revision: revisionSchema }).parse(req.body);
    const t = store.update((t) => {
      assertRevision(t, revision);
      const doc = t.documents.find((d) => d.id === req.params.id);
      if (!doc) throw new HttpError(404, 'Document not found.');
      t.w2s = t.w2s.filter((w) => !doc.recordIds.includes(w.id)); t.sales = t.sales.filter((s) => !doc.recordIds.includes(s.id));
      t.documents = t.documents.filter((d) => d.id !== doc.id); revise(t, 'Document removed', doc.name);
    });
    res.json(workspace(t));
  });
  app.put('/api/w2s/:id', (req, res) => {
    const { revision, w2 } = z.object({ revision: revisionSchema, w2: w2Schema }).parse(req.body);
    const t = store.update((t) => {
      assertRevision(t, revision); const i = t.w2s.findIndex((w) => w.id === req.params.id);
      if (i < 0 || w2.id !== t.w2s[i].id || w2.provider !== t.w2s[i].provider) throw new HttpError(404, 'W-2 not found or source identity changed.');
      t.w2s[i] = w2; revise(t, 'W-2 reviewed', w2.employer);
    }); res.json(workspace(t));
  });
  app.put('/api/sales/:id', (req, res) => {
    const { revision, sale } = z.object({ revision: revisionSchema, sale: saleSchema }).parse(req.body);
    const t = store.update((t) => {
      assertRevision(t, revision); const i = t.sales.findIndex((s) => s.id === req.params.id);
      if (i < 0 || sale.id !== t.sales[i].id || sale.provider !== t.sales[i].provider) throw new HttpError(404, 'Sale not found or source identity changed.');
      t.sales[i] = sale; revise(t, 'Stock sale reviewed', `${sale.description}; additional compensation basis $${(sale.compensationBasis / 100).toFixed(2)}.`);
    }); res.json(workspace(t));
  });
  app.post('/api/approve', (req, res) => {
    const body = z.object({ revision: revisionSchema, hash: z.string().length(64), reviewer: z.string().trim().min(2).max(100), confirmed: z.literal(true) }).parse(req.body);
    const t = store.update((t) => { assertRevision(t, body.revision); approve(t, body.hash, body.reviewer); }); res.json(workspace(t));
  });
  app.post('/api/submit', (req, res) => {
    const body = z.object({ revision: revisionSchema, hash: z.string().length(64), mode: z.enum(['sandbox', 'live']) }).parse(req.body);
    const t = store.update((t) => { assertRevision(t, body.revision); simulateSubmission(t, body.hash, body.mode); }); res.json(workspace(t));
  });
  app.get('/api/export', (_req, res) => res.attachment('opentax-2025-draft.json').json(workspace(store.get())));
  app.get('/api/forms/:id/pdf', async (req, res) => {
    const t = store.get();
    if (req.query.hash && req.query.hash !== workspace(t).hash) throw new HttpError(409, 'This preview is stale. Reload the current draft.');
    const id = req.params.id;
    const bytes = await generatePdf(t, id === 'all' ? undefined : id);
    res.type('application/pdf').setHeader('Content-Disposition', `${req.query.download ? 'attachment' : 'inline'}; filename="opentax-2025-${id}-draft.pdf"`);
    res.send(Buffer.from(bytes));
  });
  app.use('/api', (_req, res) => res.status(404).json({ error: 'API route not found.' }));
  app.use(express.static(path.resolve('public')));
  app.use(express.static(path.resolve('dist')));
  app.get('/{*path}', (_req, res) => res.sendFile(path.resolve('dist/index.html')));
  app.use((error: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    if (error instanceof z.ZodError) return res.status(422).json({ error: error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ') });
    if (error instanceof HttpError) return res.status(error.status).json({ error: error.message });
    if (error instanceof SyntaxError) return res.status(400).json({ error: 'Invalid JSON request.' });
    if (typeof error === 'object' && error !== null && 'status' in error && error.status === 413) return res.status(413).json({ error: 'Import exceeds the 3 MB request limit.' });
    console.error('OpenTax request failed:', error instanceof Error ? error.message : 'Unknown error');
    return res.status(500).json({ error: 'The request could not be completed. Your last saved return is intact.' });
  });
  return app;
}
