import table from './irs-tax-table-2025.json';
import { digest } from '../hash';

export const REFERENCE_PROVENANCE = {
  source: table.source, sourceSha256: table.sha256,
  pages: table.pages, rowCount: table.rows.length,
  tableSha256: digest(JSON.stringify(table.rows)),
};
