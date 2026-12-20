// Independent read-back geometry measured on the official 2025 IRS templates.
// PDF coordinates: origin at bottom-left; [page, x, y, width, height].
// Do not derive these from shared/pdf.ts or its AcroForm field-name mappings.
export type Box = [number, number, number, number, number];
const right = (page: number, y: number, x = 504, width = 72): Box => [page, x, y, width, 12];
export const BOXES: Record<string, Record<string, Box>> = {
  '1040': {
    '1a': right(0, 330), '1z': right(0, 222), '7a': right(0, 90), '9': right(0, 54), '10': right(0, 42), '11a': right(0, 30),
    '11b': right(1, 744), '12e': right(1, 684), '14': right(1, 648), '15': right(1, 636), '16': right(1, 624), '17': right(1, 612),
    '18': right(1, 600), '21': right(1, 564), '22': right(1, 552), '23': right(1, 540), '24': right(1, 528),
    '25a': right(1, 504, 410.4, 71.25), '25c': right(1, 480, 410.4, 71.25), '25d': right(1, 468), '26': right(1, 456),
    '31': right(1, 336, 410.4, 71.25), '32': right(1, 324), '33': right(1, 312), '34': right(1, 300), '35a': right(1, 288), '37': right(1, 228),
  },
  'schedule-d': { '7': right(0, 360), '15': right(0, 48), '16': right(1, 696, 489.6, 86.4), '21': right(1, 360, 492.6, 80.4) },
  '8959': { '1': right(0, 648, 410.4, 71.25), '4': right(0, 612, 410.4, 71.25), '5': right(0, 564, 410.4, 71.25), '6': right(0, 552), '7': right(0, 528), '18': right(0, 228), '19': right(0, 192, 410.4, 71.25), '20': right(0, 180, 410.4, 71.25), '21': right(0, 156, 410.4, 71.25), '22': right(0, 132), '24': right(0, 72) },
  '8960': { '5a': right(0, 540, 410.4, 71.25), '5d': right(0, 480), '8': right(0, 444), '11': right(0, 360), '12': right(0, 324), '13': right(0, 300, 410.4, 71.25), '14': right(0, 288, 410.4, 71.25), '15': right(0, 276, 410.4, 71.25), '16': right(0, 264), '17': right(0, 240) },
  'schedule-2': { '11': right(0, 174), '12': right(0, 156), '21': right(1, 198) },
  'schedule-3': { '11': right(0, 324), '15': right(0, 180) },
};
for (const [row, y] of [['1b', 480], ['2', 456], ['8b', 192], ['9', 168]] as const) {
  for (const [column, x] of [['d', 288], ['e', 360], ['g', 432], ['h', 504]] as const) BOXES['schedule-d'][row + column] = right(0, y, x, 72);
}
export const BLANK_1040 = [318, 306, 294, 282, 270, 258, 246, 210, 198, 174, 150, 126, 66].map((y) => right(0, y)).concat([672, 660, 588, 576, 420, 372, 360, 348].map((y) => right(1, y, y < 500 ? 410.4 : 504, 71.25)));
export const FORM_ORDER = ['1040', 'schedule-d', '8949', '8959', '8960', 'schedule-2', 'schedule-3'];
export const PAGE_COUNTS: Record<string, number> = { '1040': 2, 'schedule-d': 2, '8959': 1, '8960': 1, 'schedule-2': 2, 'schedule-3': 1 };
