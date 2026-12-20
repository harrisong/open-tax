import { z } from 'zod';
import { returnSchema, type TaxReturn } from './schema';

const ITERATIONS = 600_000;
const MAX_SIZE = 30_000_000;
const AAD = new TextEncoder().encode('OpenTax encrypted backup v1');
const encoded = z.string().regex(/^[A-Za-z0-9+/]*={0,2}$/);
const envelopeSchema = z.object({
  format: z.literal('opentax-encrypted-backup'), version: z.literal(1),
  cipher: z.literal('AES-256-GCM'), kdf: z.literal('PBKDF2-SHA256'), iterations: z.literal(ITERATIONS),
  salt: encoded.length(24), iv: encoded.length(16), ciphertext: encoded.min(24).max(MAX_SIZE),
}).strict();

function encode(bytes: Uint8Array) {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(binary);
}
function decode(text: string) { return Uint8Array.from(atob(text), (c) => c.charCodeAt(0)); }
async function key(password: string, salt: Uint8Array<ArrayBuffer>) {
  const material = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: ITERATIONS, hash: 'SHA-256' }, material, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
export async function encryptBackup(t: TaxReturn, password: string) {
  if (password.length < 12 || password.length > 1024) throw new Error('Use a backup password between 12 and 1,024 characters.');
  const payload = returnSchema.parse(t);
  // PDF read-back is a regenerable cache (potentially thousands of checks).
  // Restores always invalidate it; keep source records and review history,
  // without letting this cache prevent otherwise valid returns being backed up.
  delete payload.auditPacket;
  const bytes = new TextEncoder().encode(JSON.stringify(payload));
  if (bytes.length > 20_000_000) throw new Error('This backup exceeds the 20 MB plaintext limit.');
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  try {
    const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: AAD, tagLength: 128 }, await key(password, salt), bytes);
    return JSON.stringify({ format: 'opentax-encrypted-backup', version: 1, cipher: 'AES-256-GCM', kdf: 'PBKDF2-SHA256', iterations: ITERATIONS, salt: encode(salt), iv: encode(iv), ciphertext: encode(new Uint8Array(ciphertext)) });
  } finally { bytes.fill(0); }
}
export async function decryptBackup(text: string, password: string): Promise<TaxReturn> {
  if (text.length > MAX_SIZE || password.length > 1024) throw new Error('Backup or password exceeds the supported size.');
  let bytes: Uint8Array<ArrayBuffer> | undefined;
  try {
    const envelope = envelopeSchema.parse(JSON.parse(text));
    const salt = decode(envelope.salt), iv = decode(envelope.iv);
    if (salt.length !== 16 || iv.length !== 12) throw new Error('Invalid parameters');
    bytes = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv, additionalData: AAD, tagLength: 128 }, await key(password, salt), decode(envelope.ciphertext)));
    if (bytes.length > 20_000_000) throw new Error('Too large');
    return returnSchema.parse(JSON.parse(new TextDecoder().decode(bytes)));
  } catch {
    throw new Error('Could not unlock this backup. Check the password and make sure the file is an intact OpenTax encrypted backup.');
  } finally { bytes?.fill(0); }
}
