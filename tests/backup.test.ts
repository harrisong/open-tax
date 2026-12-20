import { describe, expect, it } from 'vitest';
import { encryptBackup, decryptBackup } from '../shared/backup';
import { createReturn } from '../shared/demo';
import { command } from '../shared/commands';
import { returnHash, workspace } from '../shared/workflow';
import { auditedReturn } from './helpers/audited';
import { digest } from '../shared/hash';

const password = 'a long private test passphrase';
describe('client-side encrypted backups', () => {
  it('round-trips the complete return without exposing records, names, or passwords', async () => {
    const t = createReturn(true); t.profile.name = 'Secret Taxpayer Sentinel';
    const before = structuredClone(t);
    const text = await encryptBackup(t, password);
    expect(text).not.toContain(t.profile.name); expect(text).not.toContain(t.w2s[0].employer);
    expect(text).not.toContain(password); expect(text).not.toContain('21400000');
    expect(await decryptBackup(text, password)).toEqual(t); expect(t).toEqual(before);
    expect(Object.keys(JSON.parse(text))).toEqual(['format', 'version', 'cipher', 'kdf', 'iterations', 'salt', 'iv', 'ciphertext']);
  });
  it('uses fresh random salt and IV for each save', async () => {
    const t = createReturn(true);
    const a = JSON.parse(await encryptBackup(t, password)), b = JSON.parse(await encryptBackup(t, password));
    expect(a.salt).not.toBe(b.salt); expect(a.iv).not.toBe(b.iv); expect(a.ciphertext).not.toBe(b.ciphertext);
  });
  it('rejects a wrong password, modified ciphertext, and hostile KDF parameters', async () => {
    const text = await encryptBackup(createReturn(true), password);
    await expect(decryptBackup(text, 'the wrong password')).rejects.toThrow('Could not unlock');
    const changed = JSON.parse(text); changed.ciphertext = `${changed.ciphertext[0] === 'A' ? 'B' : 'A'}${changed.ciphertext.slice(1)}`;
    await expect(decryptBackup(JSON.stringify(changed), password)).rejects.toThrow('Could not unlock');
    changed.iterations = 999_999_999;
    await expect(decryptBackup(JSON.stringify(changed), password)).rejects.toThrow('Could not unlock');
  });
  it('rejects unencrypted JSON and short backup passwords', async () => {
    const t = createReturn();
    await expect(encryptBackup(t, 'short')).rejects.toThrow('12');
    await expect(decryptBackup(JSON.stringify(t), password)).rejects.toThrow('Could not unlock');
  });
  it('backs up all source/review data while omitting the regenerable PDF audit cache', async () => {
    const t = await auditedReturn();
    const restored = await decryptBackup(await encryptBackup(t, password), password);
    const expected = structuredClone(t); delete expected.auditPacket;
    expect(restored).toEqual(expected);
    expect(t.auditPacket).toBeDefined(); expect(restored.auditResolutions).toEqual(t.auditResolutions);
  });
});

describe('shared browser/server boundaries', () => {
  it('matches the standard SHA-256 test vector', () => {
    expect(digest('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });
  it('applies commands without mutating the previous snapshot and invalidates old approval', async () => {
    let t = await auditedReturn();
    t = command(t, '/approve', 'POST', { revision: t.revision, hash: returnHash(t), auditHash: workspace(t).auditReport.hash, reviewer: 'Reviewer', confirmed: true });
    const original = structuredClone(t);
    const edited = command(t, '/profile', 'PUT', { revision: t.revision, profile: { ...t.profile, name: 'Updated Taxpayer' } });
    expect(t).toEqual(original); expect(edited.approval).toBeNull();
    expect(() => command(edited, '/submit', 'POST', { revision: edited.revision, hash: returnHash(t), mode: 'sandbox' })).toThrow('Human approval');
  });
});
