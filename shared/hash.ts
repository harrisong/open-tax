import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';

export const digest = (value: string | Uint8Array) => bytesToHex(sha256(typeof value === 'string' ? new TextEncoder().encode(value) : value));

// Stable JSON: object insertion order must not change a return's identity when
// an independent reviewer parses/reformats its exported JSON. Array order stays
// significant because it controls transaction and document ordering.
export function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
  if (value && typeof value === 'object') {
    const object = value as Record<string, unknown>;
    return `{${Object.keys(object).filter((key) => object[key] !== undefined).sort().map((key) => `${JSON.stringify(key)}:${stableJson(object[key])}`).join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}
