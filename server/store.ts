import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { returnSchema, type TaxReturn } from '../shared/schema';
import { createReturn } from './demo';

export class Store {
  private file: string;
  private value: TaxReturn;
  constructor(directory: string) {
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    this.file = path.join(directory, 'return.json');
    this.value = existsSync(this.file) ? returnSchema.parse(JSON.parse(readFileSync(this.file, 'utf8'))) : createReturn();
    if (!existsSync(this.file)) this.save(this.value);
  }
  get() { return structuredClone(this.value); }
  save(next: TaxReturn) {
    const valid = returnSchema.parse(next);
    const temp = `${this.file}.tmp`;
    writeFileSync(temp, JSON.stringify(valid, null, 2), { mode: 0o600 });
    renameSync(temp, this.file);
    this.value = valid;
  }
  // Synchronous transactions cannot interleave within this single-user process.
  update(fn: (next: TaxReturn) => TaxReturn | void) {
    const next = this.get(); const replacement = fn(next); this.save(replacement ?? next); return this.get();
  }
}
