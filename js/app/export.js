import { downloadCsv } from './util.js';
import { banner } from './ui.js';
import { state } from './state.js';
import { axisDates } from './series.js';
import { U } from './units.js';

// One spreadsheet column per value, in the same order as the Trends cards.
// Units live in the header so every cell stays a plain number; weight and
// distance follow the units toggle, like the cards. A column is
// [header, field, convert?].
// `optional` metrics aren't recorded by many accounts (their cards only appear
// once data lands), so a failure to load one isn't worth a warning.
const exportDefs = () => [
  { key: 'steps', title: 'Steps', cols: [['Steps', 'value']] },
  {
    key: 'sleep', title: 'Sleep stages', rows: (v) => v.days,
    cols: [
      ['Deep sleep (min)', 'deep'], ['Light sleep (min)', 'light'], ['REM sleep (min)', 'rem'],
      ['Awake (min)', 'awake'], ['Asleep total (min)', 'asleep'], ['Sleep period (min)', 'inPeriod'],
    ],
  },
  { key: 'rhr', title: 'Resting heart rate', cols: [['Resting heart rate (bpm)', 'value']] },
  { key: 'weight', title: 'Weight', cols: [[`Weight (${U.weightUnit()})`, 'value', U.weight]] },
  { key: 'azm', title: 'Active zone minutes', cols: [['Active zone minutes', 'value']] },
  { key: 'energy', title: 'Active energy', cols: [['Active energy (kcal)', 'value']] },
  { key: 'hrv', title: 'Heart rate variability', cols: [['Heart rate variability (ms)', 'value']] },
  { key: 'spo2', title: 'Oxygen saturation', cols: [['Oxygen saturation (%)', 'value']] },
  { key: 'rr', title: 'Respiratory rate', cols: [['Respiratory rate (br/min)', 'value']] },
  {
    key: 'hrzones', title: 'Heart rate zones', optional: true,
    cols: [
      ['Light zone (min)', 'light'], ['Moderate zone (min)', 'moderate'],
      ['Vigorous zone (min)', 'vigorous'], ['Peak zone (min)', 'peak'],
    ],
  },
  { key: 'distance', title: 'Distance', optional: true, cols: [[`Distance (${U.distUnit()})`, 'value', U.dist]] },
  { key: 'floors', title: 'Floors climbed', optional: true, cols: [['Floors climbed', 'value']] },
  { key: 'vo2max', title: 'VO₂ max', optional: true, cols: [['VO₂ max', 'value']] },
  { key: 'bodyfat', title: 'Body fat', optional: true, cols: [['Body fat (%)', 'value']] },
];

// No thousands separators or unit suffixes; a missing value is an empty cell, not a zero.
const cell = (v) => (v == null || Number.isNaN(Number(v)) ? '' : String(+Number(v).toFixed(2)));

// Every trend metric in one table: a row per day, a column per value.
export function buildTrendsTable(data) {
  const head = ['Date'];
  const columns = []; // [Map(date -> row), field, convert]
  const failed = [];
  for (const { key, title, cols, rows, optional } of exportDefs()) {
    const entry = data[key];
    if (!entry || !entry.ok) {
      if (!optional) failed.push(title);
      continue;
    }
    const list = rows ? rows(entry.v) : entry.v;
    if (!list.length) continue;
    const byDate = new Map(list.map((r) => [r.date, r]));
    for (const [name, field, convert = (v) => v] of cols) {
      head.push(name);
      columns.push([byDate, field, convert]);
    }
  }
  const rows = axisDates(data.startIso, data.todayIso)
    .map((d) => [d, ...columns.map(([byDate, field, convert]) => cell(convert(byDate.get(d)?.[field])))]);
  return { head, rows, failed };
}

// Always exports everything loaded (the last 90 days, or the custom range),
// whichever of the 7/30/90/All views is on screen.
export function exportTrends() {
  if (!state.data) return;
  const { head, rows, failed } = buildTrendsTable(state.data);
  if (head.length === 1) {
    banner('There is no trend data to export yet.', true);
    return;
  }
  downloadCsv(`health-trends-${state.data.startIso}-to-${state.data.todayIso}.csv`, head, rows);
  if (failed.length) banner(`Exported without ${failed.join(', ')}, which couldn't be loaded. Refresh and export again to include them.`, true);
}
