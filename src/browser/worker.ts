import { z } from 'zod';
import { createReturn } from '../../shared/demo';
import { command } from '../../shared/commands';
import { importRequestSchema, parseImport } from '../../shared/imports';
import { assertRevision, HttpError, returnHash, revise, workspace } from '../../shared/workflow';
import { generatePdf } from '../../shared/pdf';
import { encryptBackup, decryptBackup } from '../../shared/backup';
import { readTemplate } from './templates';
import { buildAuditPacket } from '../../shared/audit/packet';
import { auditFile } from '../../shared/audit/files';

// This worker owns the current return in memory. No fetch, storage, or backend.
let current = createReturn();
let queue: Promise<void> = Promise.resolve();
async function dispatch(path: string, method: string, body: unknown) {
  if (path === '/return' && method === 'GET') return workspace(current);
  if (path === '/import/preview' && method === 'POST') return parseImport(importRequestSchema.parse(body));
  if (path === '/audit/packet' && method === 'POST') {
    const input = z.object({ revision: z.number().int(), hash: z.string() }).parse(body);
    assertRevision(current, input.revision);
    if (returnHash(current) !== input.hash) throw new HttpError(409, 'The return changed. Reopen the current audit.');
    const packet = await buildAuditPacket(current, readTemplate);
    current.auditPacket = packet.audit;
    return workspace(current);
  }
  if (path === '/backup' && method === 'POST') {
    const input = z.object({ revision: z.number().int(), password: z.string() }).parse(body);
    assertRevision(current, input.revision);
    return { text: await encryptBackup(current, input.password), hash: returnHash(current) };
  }
  if (path === '/restore' && method === 'POST') {
    const input = z.object({ revision: z.number().int(), password: z.string(), text: z.string().max(30_000_000) }).parse(body);
    assertRevision(current, input.revision);
    const restored = await decryptBackup(input.text, input.password);
    restored.revision = Math.max(current.revision, restored.revision);
    revise(restored, 'Encrypted backup restored', 'Decrypted on this device. A fresh approval is required before local submission.');
    current = restored;
    return workspace(current);
  }
  if (path.startsWith('/files/') && method === 'GET') {
    const url = new URL(path.slice('/files'.length), 'https://local.invalid');
    if (url.pathname.startsWith('/audit/')) return auditFile(current, url.pathname, url.searchParams.get('hash'), readTemplate);
    if (url.pathname === '/export') return { bytes: new TextEncoder().encode(JSON.stringify(workspace(current), null, 2)), type: 'application/json', name: 'opentax-2025-draft.json' };
    const form = /^\/forms\/([a-z0-9-]+)\/pdf$/.exec(url.pathname)?.[1];
    if (!form) throw new HttpError(404, 'Unknown local file.');
    if (url.searchParams.get('hash') !== returnHash(current)) throw new HttpError(409, 'This preview is stale. Reload the current draft.');
    return { bytes: await generatePdf(current, form === 'all' ? undefined : form, readTemplate), type: 'application/pdf', name: `opentax-2025-${form}-draft.pdf` };
  }
  current = command(current, path, method, body);
  return workspace(current);
}
self.addEventListener('message', (event: MessageEvent) => {
  // Serialize commands, including async crypto/PDF work, to avoid state races.
  const { id, path, method, body } = event.data;
  queue = queue.then(async () => {
    try {
      const result = await dispatch(path, method, body);
      self.postMessage({ id, result });
    } catch (error) {
      const message = error instanceof z.ZodError ? error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ') : error instanceof Error ? error.message : 'Local operation failed.';
      self.postMessage({ id, error: message });
    }
  });
});
