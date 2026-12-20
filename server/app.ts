import express from 'express';
import path from 'node:path';
import { readFile } from 'node:fs/promises';
import { z } from 'zod';
import { command } from '../shared/commands';
import { importRequestSchema, parseImport } from './imports';
import { HttpError, workspace, assertRevision, returnHash } from './workflow';
import { generatePdf } from './pdf';
import { Store } from './store';

export function createApp(store: Store) {
  const app = express();
  app.disable('x-powered-by');
  app.use((req, res, next) => {
    if (!['127.0.0.1', 'localhost', '[::1]'].includes(req.hostname)) return res.status(403).json({ error: 'Local access only.' });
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
  app.post('/api/audit/packet', async (req, res) => {
    const body = z.object({ revision: z.number().int(), hash: z.string() }).parse(req.body);
    const t = store.get(); assertRevision(t, body.revision);
    if (returnHash(t) !== body.hash) throw new HttpError(409, 'The return changed. Reopen the current audit.');
    const { buildAuditPacket } = await import('../shared/audit/packet');
    const packet = await buildAuditPacket(t, (name) => readFile(new URL(`../assets/irs/2025/${name}.pdf`, import.meta.url)));
    const updated = store.update((current) => {
      assertRevision(current, body.revision);
      if (returnHash(current) !== body.hash) throw new HttpError(409, 'The return changed during the audit. Run it again.');
      current.auditPacket = packet.audit;
    });
    res.json(workspace(updated));
  });
  app.get('/api/audit/:file', async (req, res) => {
    const { auditFile } = await import('../shared/audit/files');
    const file = await auditFile(store.get(), `/audit/${req.params.file}`, String(req.query.hash || ''), (name) => readFile(new URL(`../assets/irs/2025/${name}.pdf`, import.meta.url)));
    res.type(file.type).setHeader('Content-Disposition', `${req.query.inline ? 'inline' : 'attachment'}; filename="${file.name}"`);
    res.send(Buffer.from(file.bytes));
  });
  app.post('/api/import/preview', (req, res) => {
    try { res.json(parseImport(importRequestSchema.parse(req.body))); }
    catch (error) { if (error instanceof z.ZodError) throw error; throw new HttpError(422, (error as Error).message); }
  });
  app.get('/api/export', (_req, res) => res.attachment('opentax-2025-draft.json').json(workspace(store.get())));
  app.get('/api/forms/:id/pdf', async (req, res) => {
    const t = store.get();
    if (req.query.hash && req.query.hash !== workspace(t).hash) throw new HttpError(409, 'This preview is stale. Reload the current draft.');
    const bytes = await generatePdf(t, req.params.id === 'all' ? undefined : req.params.id);
    res.type('application/pdf').setHeader('Content-Disposition', `${req.query.download ? 'attachment' : 'inline'}; filename="opentax-2025-${req.params.id}-draft.pdf"`);
    res.send(Buffer.from(bytes));
  });
  app.use('/api', (req, res) => {
    const t = store.update((current) => command(current, req.path, req.method, req.body));
    res.json(workspace(t));
  });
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
