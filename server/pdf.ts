import { readFile } from 'node:fs/promises';
import type { TaxReturn } from '../shared/schema';
import { generatePdf as render } from '../shared/pdf';
import './workflow';

export function generatePdf(t: TaxReturn, formId?: string) {
  return render(t, formId, (name) => readFile(new URL(`../assets/irs/2025/${name}.pdf`, import.meta.url)));
}
