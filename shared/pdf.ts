import { PDFDocument, PDFDict, PDFName, PDFTextField, StandardFonts, rgb, degrees } from 'pdf-lib';
import type { DraftForm, TaxReturn } from './schema';
import { calculate, isLongTerm, saleNumbers } from './tax';
import { HttpError, returnHash } from './workflow';

const templates: Record<string, string> = { '1040': 'f1040', 'schedule-d': 'f1040sd', '8949': 'f8949', '8959': 'f8959', '8960': 'f8960', 'schedule-2': 'f1040s2', 'schedule-3': 'f1040s3' };
export type TemplateLoader = (name: string) => Promise<Uint8Array>;
const ascii = (text: string) => text.normalize('NFKD').replace(/[^\x20-\x7e]/g, ' ');
const fieldMaps: Record<string, Record<string, string>> = {
  '1040': {
    '1a': 'f1_47', '1z': 'f1_57', '7a': 'f1_70', '9': 'f1_73', '10': 'f1_74', '11a': 'f1_75',
    '11b': 'f2_01', '12e': 'f2_02', '14': 'f2_05', '15': 'f2_06', '16': 'f2_08', '17': 'f2_09',
    '18': 'f2_10', '21': 'f2_13', '22': 'f2_14', '23': 'f2_15', '24': 'f2_16', '25a': 'f2_17',
    '25c': 'f2_19', '25d': 'f2_20', '26': 'f2_21', '31': 'f2_27', '32': 'f2_28',
    '33': 'f2_29', '34': 'f2_30', '35a': 'f2_31', '37': 'f2_35',
  },
  'schedule-d': { '1bd': 'f1_7', '1be': 'f1_8', '1bg': 'f1_9', '1bh': 'f1_10', '2d': 'f1_11', '2e': 'f1_12', '2g': 'f1_13', '2h': 'f1_14', '7': 'f1_22', '8bd': 'f1_27', '8be': 'f1_28', '8bg': 'f1_29', '8bh': 'f1_30', '9d': 'f1_31', '9e': 'f1_32', '9g': 'f1_33', '9h': 'f1_34', '15': 'f1_43', '16': 'f2_1', '21': 'f2_4' },
  '8959': Object.fromEntries(Array.from({ length: 24 }, (_, i) => [String(i + 1), `f1_${i + 3}`])),
  '8960': { '5a': 'f1_9', '5d': 'f1_12', '8': 'f1_15', '11': 'f1_21', '12': 'f1_22', '13': 'f1_23', '14': 'f1_24', '15': 'f1_25', '16': 'f1_26', '17': 'f1_27' },
  'schedule-2': { '11': 'f1_22', '12': 'f1_23', '21': 'f2_24' },
  'schedule-3': { '11': 'f1_28', '15': 'f1_37' },
};
async function load(id: string, readTemplate: TemplateLoader) {
  const pdf = await PDFDocument.load(await readTemplate(templates[id]));
  // Avoid XFA (Acrobat-specific); the official AcroForm fields are retained.
  pdf.catalog.lookupMaybe(PDFName.of('AcroForm'), PDFDict)?.delete(PDFName.of('XFA'));
  const form = pdf.getForm();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  function set(shortName: string, value: number | string) {
    const field = form.getFields().find((f) => f.getName().endsWith(`.${shortName}[0]`));
    if (!(field instanceof PDFTextField)) throw new Error(`IRS template field missing: ${id}/${shortName}`);
    field.setText(ascii(String(value)));
    field.setFontSize(typeof value === 'number' ? 9 : 8);
  }
  function check(suffix: string) {
    const field = form.getFields().find((f) => f.getName().endsWith(suffix));
    if (!field) throw new Error(`IRS checkbox missing: ${id}/${suffix}`);
    form.getCheckBox(field.getName()).check();
  }
  return { pdf, form, font, set, check };
}
function watermark(pdf: PDFDocument, t: TaxReturn) {
  for (const page of pdf.getPages()) {
    page.drawText('DRAFT - NOT FOR FILING', { x: 85, y: 200, size: 32, rotate: degrees(35), opacity: .12, color: rgb(.1, .35, .27) });
    page.drawText(`OpenTax | 2025 | Revision ${t.revision} | ${returnHash(t).slice(0, 16)} | Identity / signature fields incomplete`, { x: 36, y: 12, size: 7, color: rgb(.35, .35, .35) });
  }
}
async function basicForm(t: TaxReturn, spec: DraftForm, readTemplate: TemplateLoader) {
  const { pdf, form, font, set, check } = await load(spec.id, readTemplate);
  if (spec.id === '1040') {
    const parts = t.profile.name.trim().split(/\s+/);
    set('f1_14', parts.slice(0, -1).join(' ') || parts[0]); set('f1_15', parts.length > 1 ? parts.at(-1)! : '');
    check(`Checkbox_ReadOrder[0].c1_8[${t.profile.filingStatus === 'single' ? 0 : 1}]`);
  } else set(['schedule-2', 'schedule-3'].includes(spec.id) ? 'f1_01' : 'f1_1', t.profile.name);
  for (const line of spec.lines) {
    const key = fieldMaps[spec.id][line.line];
    if (!key) throw new Error(`Unmapped IRS form line: ${spec.id}/${line.line}`);
    set(key, line.amount);
  }
  if (spec.id === 'schedule-d') {
    check('.Page1[0].c1_1[1]'); // No qualified opportunity fund disposal in supported scope.
    const calc = calculate(t);
    if (calc.shortTerm + calc.longTerm > 0) {
      const bothPositive = calc.longTerm > 0;
      check(`.Page2[0].c2_1[${bothPositive ? 0 : 1}]`);
      if (bothPositive) { set('f2_2', 0); set('f2_3', 0); check('.Page2[0].c2_2[0]'); }
    } else check('.Page2[0].c2_3[1]');
  }
  form.updateFieldAppearances(font); form.flatten(); watermark(pdf, t);
  return pdf;
}
async function salesForm(t: TaxReturn, readTemplate: TemplateLoader) {
  const output = await PDFDocument.create();
  for (const long of [false, true]) for (const covered of [true, false]) {
    const sales = t.sales.filter((s) => isLongTerm(s) === long && s.basisReported === covered);
    for (let offset = 0; offset < sales.length; offset += 11) {
      const batch = sales.slice(offset, offset + 11);
      const { pdf, form, font, set, check } = await load('8949', readTemplate);
      const p = long ? 2 : 1;
      set(`f${p}_01`, t.profile.name);
      check(`.Page${p}[0].c${p}_1[${covered ? 0 : 1}]`);
      const totals = [0, 0, 0, 0];
      batch.forEach((sale, row) => {
        const n = saleNumbers(sale);
        const date = (v: string) => `${v.slice(5, 7)}/${v.slice(8)}/${v.slice(0, 4)}`;
        const values = [sale.description, date(sale.acquired), date(sale.sold), n.proceeds, n.basis, n.codes, n.adjustment, n.gain];
        values.forEach((value, i) => set(`f${p}_${String(3 + row * 8 + i).padStart(2, '0')}`, value));
        [n.proceeds, n.basis, n.adjustment, n.gain].forEach((n, i) => { totals[i] += n; });
      });
      [91, 92, 94, 95].forEach((n, i) => set(`f${p}_${n}`, totals[i]));
      form.updateFieldAppearances(font); form.flatten();
      const [page] = await output.copyPages(pdf, [p - 1]); output.addPage(page);
    }
  }
  watermark(output, t);
  return output;
}

export async function generatePdf(t: TaxReturn, formId: string | undefined, readTemplate: TemplateLoader) {
  const forms = calculate(t).forms.filter((f) => !formId || f.id === formId);
  if (!forms.length) throw new HttpError(404, 'This form is not required by the current draft.');
  const output = await PDFDocument.create();
  output.setTitle(`OpenTax 2025 - ${formId ?? 'federal return'} - DRAFT`);
  // Identical return revisions produce identical bytes, including after restart.
  output.setCreationDate(new Date('2025-12-31T00:00:00.000Z'));
  output.setModificationDate(new Date('2025-12-31T00:00:00.000Z'));
  output.setSubject(`Revision ${t.revision}; SHA-256 ${returnHash(t)}; not a filing-ready return`);
  for (const spec of forms) {
    const pdf = spec.id === '8949' ? await salesForm(t, readTemplate) : await basicForm(t, spec, readTemplate);
    for (const page of await output.copyPages(pdf, pdf.getPageIndices())) output.addPage(page);
  }
  return output.save();
}
