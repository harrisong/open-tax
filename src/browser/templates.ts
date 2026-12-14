import f1040 from '../../assets/irs/2025/f1040.pdf?inline';
import f1040sd from '../../assets/irs/2025/f1040sd.pdf?inline';
import f8949 from '../../assets/irs/2025/f8949.pdf?inline';
import f8959 from '../../assets/irs/2025/f8959.pdf?inline';
import f8960 from '../../assets/irs/2025/f8960.pdf?inline';
import f1040s2 from '../../assets/irs/2025/f1040s2.pdf?inline';
import f1040s3 from '../../assets/irs/2025/f1040s3.pdf?inline';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import { TEMPLATE_FILES, TEMPLATES_HASH } from '../../shared/templates';

const embedded: Record<string, string> = { f1040, f1040sd, f8949, f8959, f8960, f1040s2, f1040s3 };
const decoded: Record<string, Uint8Array> = {};
const hash = sha256.create();
for (const name of TEMPLATE_FILES) {
  const url = embedded[name];
  if (!url.startsWith('data:application/pdf;base64,')) throw new Error('IRS templates must be embedded, not downloaded at runtime.');
  decoded[name] = Uint8Array.from(atob(url.slice(url.indexOf(',') + 1)), (c) => c.charCodeAt(0));
  hash.update(decoded[name]);
}
if (bytesToHex(hash.digest()) !== TEMPLATES_HASH) throw new Error('Embedded IRS template verification failed.');
export async function readTemplate(name: string) {
  if (!decoded[name]) throw new Error('Unknown IRS form.');
  return decoded[name];
}
