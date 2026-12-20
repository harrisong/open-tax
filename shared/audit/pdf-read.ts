import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import * as pdfWorker from 'pdfjs-dist/legacy/build/pdf.worker.mjs';
import type { TaxReturn } from '../schema';
import { digest } from '../hash';
import { returnHash } from '../fingerprint';
import { AUDITOR_VERSION, type AuditCheck, type AuditPacket } from './types';
import { IRS, referenceReturn } from './reference';
import { BOXES, BLANK_1040, FORM_ORDER, PAGE_COUNTS, type Box } from './pdf-layout';

// Run the PDF.js parser in-process (inside our private Blob worker in browsers).
// This embeds its worker implementation and never loads a script from a CDN.
(globalThis as typeof globalThis & { pdfjsWorker: unknown }).pdfjsWorker = pdfWorker;
type Text = { value: string; x: number; y: number; width: number; height: number; upright: boolean };
const normalize = (v: string) => v.normalize('NFKD').replace(/[^\x20-\x7e]/g, ' ').replace(/\s+/g, ' ').trim();

export async function auditPdf(t: TaxReturn, bytes: Uint8Array): Promise<AuditPacket> {
  const checks: AuditCheck[] = [];
  const packet: AuditPacket = { version: AUDITOR_VERSION, inputHash: returnHash(t), pdfHash: digest(bytes), generatedAt: new Date().toISOString(), checks, pageCount: 0 };
  const ref = referenceReturn(t);
  const expectedPages: { form: string; part: number; lots?: typeof ref.lots; covered?: boolean; long?: boolean }[] = [];
  for (const form of FORM_ORDER.filter((id) => ref.forms[id])) {
    if (form !== '8949') {
      for (let part = 0; part < PAGE_COUNTS[form]; part++) expectedPages.push({ form, part });
    } else for (const long of [false, true]) for (const covered of [true, false]) {
      const lots = ref.lots.filter((l) => l.long === long && l.covered === covered);
      for (let start = 0; start < lots.length; start += 11) expectedPages.push({ form, part: long ? 1 : 0, lots: lots.slice(start, start + 11), covered, long });
    }
  }
  const add = (id: string, ok: boolean, title: string, expected: string | number, actual: string | number, detail: string) => checks.push({ id: `pdf.${id}`, category: 'pdf', status: ok ? 'pass' : 'error', title, expected, actual, detail, action: 'Inspect this exact page and field. Correct the PDF mapping or source data and rerun the audit. This error cannot be waived by a review note.', source: IRS.checklist, target: 'forms' });
  const task = getDocument({ data: new Uint8Array(bytes), useSystemFonts: true, useWorkerFetch: false, verbosity: 0 });
  try {
    const pdf = await task.promise;
    packet.pageCount = pdf.numPages;
    const metadata = await pdf.getMetadata();
    const subject = String((metadata.info as Record<string, unknown>).Subject || '');
    add('snapshot', subject.includes(`SHA-256 ${packet.inputHash}`) && subject.includes(`Revision ${t.revision};`), 'PDF snapshot identity', packet.inputHash, subject, 'The PDF metadata must identify this exact input revision; numerical and geometric checks are performed separately.');
    add('pages', pdf.numPages === expectedPages.length, 'Final packet page count', expectedPages.length, pdf.numPages, 'Required forms and 11-lot Form 8949 pagination are counted independently.');
    if (pdf.numPages > 1000) throw new Error('Packet exceeds 1,000 pages.');
    for (let p = 0; p < Math.min(pdf.numPages, expectedPages.length); p++) {
      const descriptor = expectedPages[p], page = await pdf.getPage(p + 1);
      const content = await page.getTextContent();
      const items: Text[] = content.items.filter((i) => 'str' in i).map((i) => {
        if (!('str' in i)) throw new Error('Unexpected PDF item');
        return { value: i.str, x: i.transform[4], y: i.transform[5], width: i.width, height: i.height, upright: Math.abs(i.transform[1]) < .001 && Math.abs(i.transform[2]) < .001 };
      });
      const header = items.filter((i) => i.y > 680).map((i) => i.value).join('').replace(/[^a-z0-9]/gi, '').toLowerCase();
      const formWord = descriptor.form.startsWith('schedule-') ? descriptor.form.replace('-', '') : descriptor.form;
      add(`header.${p}`, header.includes(formWord) && header.includes('2025'), `Page ${p + 1} · ${descriptor.form} template/year`, `${descriptor.form}, 2025`, header.includes(formWord) && header.includes('2025') ? `${descriptor.form}, 2025` : 'Unexpected header', 'The expected official form and tax year must occur in the page header.');
      add(`watermark.${p}`, items.some((i) => i.value.includes('DRAFT - NOT FOR FILING')), `Page ${p + 1} · draft marking`, 'DRAFT - NOT FOR FILING', items.some((i) => i.value.includes('DRAFT - NOT FOR FILING')) ? 'DRAFT - NOT FOR FILING' : 'missing', 'Incomplete identity/signature fields must not be presented as a filing-ready return.');
      const inspect = (key: string, expected: number | string | boolean, box: Box) => {
        const [, x, y, width, height] = box;
        const found = items.filter((i) => i.upright && i.value.trim() && i.x >= x - .3 && i.x < x + width - .3 && i.y >= y + .3 && i.y < y + height + .3).sort((a, b) => b.y - a.y || a.x - b.x);
        const text = found.map((i) => i.value).join(' ').trim();
        let actual: string | number = text;
        if (typeof expected === 'number') {
          const numeric = text.replaceAll(',', '').replace(/^\((\d+)\)$/, '-$1');
          actual = /^-?\d+$/.test(numeric) ? Number(numeric) : text || 'blank';
        } else if (typeof expected === 'boolean') actual = text === '' ? 'unchecked' : /^[4xX✓✔]$/.test(text) ? 'checked' : `unknown mark ${text}`;
        else actual = normalize(text);
        const lossy = typeof expected === 'string' && /[^\x00-\x7f]/.test(expected.normalize('NFKD').replace(/[^\p{L}\p{N}]/gu, ''));
        const wanted = typeof expected === 'boolean' ? expected ? 'checked' : 'unchecked' : typeof expected === 'string' && !lossy ? normalize(expected) : expected;
        const clipped = found.some((i) => i.x + i.width > x + width + 1.5);
        add(`field.${p}.${key}`, actual === wanted && !clipped && !lossy, `Page ${p + 1} · ${descriptor.form} · ${key}`, wanted, actual, `Read from the finished PDF at x=${x}, y=${y}, width=${width}, height=${height}.${clipped ? ' Text extends outside the field and may be clipped.' : ''}${lossy ? ' The current PDF font cannot preserve these non-Latin letters/digits. Unicode font support is required; do not change a legal name just to bypass this finding.' : ''}`);
      };
      if (descriptor.form === '8949') {
        const long = descriptor.long!, lots = descriptor.lots!;
        inspect('name', t.profile.name, [0, 36, long ? 720 : 684, 330.45, 14]);
        for (let box = 0; box < 6; box++) inspect(`reporting-box-${box}`, box === (descriptor.covered ? 0 : 1), [0, 50.4, (long ? 566.22 : 530.22) - 12 * box, 8, 8]);
        for (let row = 0; row < 11; row++) {
          const lot = lots[row], sale = lot && t.sales.find((s) => s.id === lot.id)!;
          const y = (long ? 407.968 : 371.971) - 24.001 * row;
          const date = (v: string) => `${v.slice(5, 7)}/${v.slice(8)}/${v.slice(0, 4)}`;
          const values: (string | number)[] = sale ? [sale.description, date(sale.acquired), date(sale.sold), lot.proceeds, lot.basis, lot.codes, lot.adjustment, lot.gain] : ['', '', '', '', '', '', '', ''];
          const xs = [36, 172.8, 223.2, 273.6, 338.4, 403.2, 446.4, 511.2], widths = [136.05, 50.4, 50.4, 64.05, 64.05, 43.2, 64.05, 64.8];
          values.forEach((v, col) => inspect(`row-${row + 1}-${'abcdefgh'[col]}`, v, [0, xs[col], y, widths[col], col === 0 ? 24 : 12]));
        }
        for (const [column, x, property] of [['d', 273.6, 'proceeds'], ['e', 338.4, 'basis'], ['g', 446.4, 'adjustment'], ['h', 511.2, 'gain']] as const) inspect(`totals-${column}`, lots.reduce((n, l) => n + l[property], 0), [0, x, long ? 107.97 : 71.97, 64.8, 12]);
      } else {
        for (const [line, amount] of Object.entries(ref.forms[descriptor.form])) {
          const box = BOXES[descriptor.form]?.[line];
          if (!box) throw new Error(`No independent PDF geometry for ${descriptor.form}/${line}`);
          if (box[0] === descriptor.part) inspect(`line-${line}`, amount, box);
        }
        if (descriptor.form === '1040') {
          for (const [i, box] of BLANK_1040.entries()) if (box[0] === descriptor.part) inspect(`unsupported-field-${i}`, '', box);
          if (descriptor.part === 0) {
            const parts = t.profile.name.trim().split(/\s+/);
            inspect('first-name', parts.slice(0, -1).join(' ') || parts[0], [0, 36, 684, 215.25, 14]);
            inspect('last-name', parts.length > 1 ? parts.at(-1)! : '', [0, 253, 684, 214.25, 14]);
            for (const [i, x, y] of [[0, 97.599, 578], [1, 97.599, 566], [2, 97.599, 554], [3, 349.599, 578], [4, 349.599, 566]]) inspect(`filing-status-${i}`, i === (t.profile.filingStatus === 'single' ? 0 : 1), [0, x, y, 8, 8]);
          }
        }
      }
      page.cleanup();
    }
  } catch (error) {
    add('read-failure', false, 'PDF audit did not complete', 'Readable, completely checked packet', 'incomplete', error instanceof Error ? error.message : 'PDF parser failed.');
  } finally { await task.destroy(); }
  return packet;
}
