import { mkdtempSync, rmSync, readFileSync, writeFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createReturn } from '../server/demo';
import { approve, assertRevision, returnHash, revise, simulateSubmission } from '../server/workflow';
import { Store } from '../server/store';

function ready() { const t = createReturn(true); t.profile.scopeConfirmed = true; t.sales.forEach((s) => { s.reviewed = true; }); return t; }
describe('revision-bound human approval', () => {
  it('prevents submission before human approval', () => {
    const t = ready(); expect(() => simulateSubmission(t, returnHash(t), 'sandbox')).toThrow('Human approval');
  });
  it('rejects approval when required review is incomplete', () => {
    const t = createReturn(true); expect(() => approve(t, returnHash(t), 'Reviewer')).toThrow('Resolve every review item');
  });
  it('invalidates approval and receipt on any revision', () => {
    const t = ready(); const hash = returnHash(t); approve(t, hash, 'Reviewer'); simulateSubmission(t, hash, 'sandbox');
    t.profile.estimatedPayments = 10000; revise(t, 'Payment changed', 'Updated estimate');
    expect(t.approval).toBeNull(); expect(t.receipt).toBeNull(); expect(returnHash(t)).not.toBe(hash);
    expect(() => approve(t, hash, 'Reviewer')).toThrow('changed after preview');
    expect(() => simulateSubmission(t, hash, 'sandbox')).toThrow('Human approval');
    expect(t.events.some((e) => e.action === 'Approval invalidated')).toBe(true);
  });
  it('detects tampering even without a revision increment', () => {
    const t = ready(); const hash = returnHash(t); approve(t, hash, 'Reviewer'); t.sales[0].proceeds += 100;
    expect(() => simulateSubmission(t, hash, 'sandbox')).toThrow('Human approval');
  });
  it('is idempotent and never claims IRS acceptance', () => {
    const t = ready(); const hash = returnHash(t); approve(t, hash, 'Reviewer');
    simulateSubmission(t, hash, 'sandbox'); const first = structuredClone(t.receipt);
    simulateSubmission(t, hash, 'sandbox'); expect(t.receipt).toEqual(first);
    expect(t.receipt?.status).toBe('simulated'); expect(t.receipt?.message).toContain('Nothing was transmitted');
    expect(() => simulateSubmission(t, hash, 'live')).toThrow('Live e-filing is not configured');
  });
  it('rejects concurrent edits from stale clients', () => {
    expect(() => assertRevision(ready(), 0)).toThrow('another tab');
  });
});
describe('atomic local storage', () => {
  const folders: string[] = [];
  afterEach(() => { folders.splice(0).forEach((p) => rmSync(p, { recursive: true, force: true })); });
  const directory = () => { const p = mkdtempSync(path.join(process.env.OPENTAX_TEST_TMP || tmpdir(), 'opentax-test-')); folders.push(p); return p; };
  it('persists across process restarts with owner-only file permissions', () => {
    const dir = directory(); const store = new Store(dir); store.save(ready());
    expect(new Store(dir).get()).toEqual(store.get()); expect(statSync(path.join(dir, 'return.json')).mode & 0o777).toBe(0o600);
  });
  it('rolls back a failed transaction without altering the saved return', () => {
    const dir = directory(); const store = new Store(dir); const before = readFileSync(path.join(dir, 'return.json'), 'utf8');
    expect(() => store.update((t) => { t.profile.name = 'Changed'; throw new Error('failed'); })).toThrow('failed');
    expect(readFileSync(path.join(dir, 'return.json'), 'utf8')).toBe(before); expect(store.get().profile.name).toBe('Your name');
  });
  it('fails visibly on corrupt storage rather than overwriting user data', () => {
    const dir = directory(); writeFileSync(path.join(dir, 'return.json'), 'corrupt');
    expect(() => new Store(dir)).toThrow(); expect(readFileSync(path.join(dir, 'return.json'), 'utf8')).toBe('corrupt');
  });
});
