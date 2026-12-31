import { $, isoDate, parseIso, hm } from '../app/util.js';
import { isUS, KG_PER_LB } from '../app/units.js';
import { THEME_KEY } from '../app/constants.js';
import { scoreboard, onTarget, doFirst, labReadings, checkReading, checkProfile, ageOf } from './model.js';
import { SOURCES, EMERGENCY_URL } from './targets.js';
import { nextMove, HOW_TO } from './advice.js';
import { FIELDS, scans, scaleCompare, boneBand, checkScan } from './scan.js';
import { trend } from './chart.js';
import { siteStorage } from './storage.js';
import { demoStorage } from './demo.js';

const demo = new URLSearchParams(location.search).has('demo');
const storage = demo ? demoStorage() : siteStorage();
let data = null, items = [];

// h('td', {class: 'x'}, 'text', node): text is always set as text, never as HTML
function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) el.setAttribute(k, v);
  el.append(...kids.filter((k) => k != null && k !== false));
  return el;
}
const button = (cls, text, onClick) => {
  const b = h('button', { type: 'button', class: cls }, text);
  b.addEventListener('click', onClick);
  return b;
};
const link = ([text, href]) => h('a', { href, target: '_blank', rel: 'noopener' }, text);
function error(s) {
  $('#sb-error').textContent = s;
  $('#sb-error').classList.toggle('hidden', !s);
}

// ---------- how each measure reads ----------
const dec = (n) => (v) => v.toLocaleString(undefined, { minimumFractionDigits: n, maximumFractionDigits: n });
const gripIn = (kg) => (isUS() ? kg / KG_PER_LB : kg);
const SHOW = {
  vo2: { fmt: dec(1), unit: 'mL/kg/min' },
  bp: { fmt: dec(0), unit: 'mmHg' },
  apob: { fmt: dec(0), unit: 'mg/dL' },
  a1c: { fmt: dec(1), unit: '%' },
  grip: { fmt: (v) => dec(isUS() ? 0 : 1)(gripIn(v)), unit: isUS() ? 'lb' : 'kg' },
  fat: { fmt: dec(1), unit: '%' },
  sleep: { fmt: (v) => hm(Math.round(v)).replace(/ 0m$/, ''), unit: '' },
};
const STATUS = {
  on: ['pill-good', '✓ On target'], close: ['pill-close', '~ Close'], off: ['pill-bad', '! Off target'],
  old: ['pill-neutral', 'Out of date'], few: ['pill-neutral', 'Not enough yet'], noprofile: ['pill-neutral', 'No target yet'], none: ['pill-neutral', 'No reading yet'],
};
const day = (iso) => parseIso(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
const sourceName = (s) => ({ 'google-health': 'Fitbit', whoop: 'Whoop', typed: 'Typed in' }[s] || s);
const valueText = (i, r) => `${r.op || ''}${SHOW[i.id].fmt(r.value)}${r.value2 != null ? `/${SHOW[i.id].fmt(r.value2)}` : ''}`;

function targetText(i) {
  const f = SHOW[i.id].fmt, u = SHOW[i.id].unit;
  if (!i.target) return 'Target depends on your age and sex';
  if (i.id === 'bp') return 'Target: under 120/80';
  if (i.id === 'vo2') return `Target: ${f(i.target.goal)} or more, better than 3 in 4 people your age`;
  if (i.id === 'grip') return `Target: ${f(i.target.goal)} ${u} or more, better than 6 in 10 people your age`;
  if (i.id === 'sleep') return 'Target: 7 hours or more a night';
  return `Target: under ${+i.target.goal.toFixed(1)}${u === '%' ? u : ` ${u}`}`;
}

function basis(i) {
  if (!i.averaged) return `${day(i.last.date)}, ${sourceName(i.last.source)}`;
  const what = i.id === 'sleep' ? 'night' : 'reading';
  return i.now.count === 1 ? `1 reading, ${day(i.last.date)}` : `Average of ${i.now.count} ${what}s in the 30 days to ${day(i.last.date)}`;
}

function changeText(i) {
  if (!i.change) return i.averaged ? 'No earlier readings to compare with yet' : 'First reading';
  const since = i.averaged ? 'the 90 days before' : day(i.before.date);
  if (i.change.dir === 'steady') return `→ Steady compared with ${since}`;
  const by = i.id === 'grip' ? dec(isUS() ? 0 : 1)(gripIn(Math.abs(i.change.by))) : SHOW[i.id].fmt(Math.abs(i.change.by));
  const unit = SHOW[i.id].unit === '%' ? 'points' : SHOW[i.id].unit;
  return `${i.change.by > 0 ? '↑ Up' : '↓ Down'} ${by}${unit ? ` ${unit}` : ''} from ${since}: ${i.change.dir}`;
}

// A related lab value from the same tests
function alsoText(i) {
  const extra = { apob: ['ldl', 'LDL cholesterol'], a1c: ['glucose', 'Glucose'] }[i.id];
  const r = extra && labReadings(data.labs, extra[0]).at(-1);
  return r ? `${extra[1]}: ${r.op || ''}${dec(0)(r.value)} mg/dL, ${day(r.date)}` : null;
}

const urgentText = () => h('p', { class: 'sb-urgent' },
  'Your last reading was above 180/120. Wait a minute and measure again. If it’s still that high and you have chest pain, shortness of breath, back pain, numbness, weakness, vision changes or trouble speaking, call 911. Without symptoms, contact your doctor as soon as you can. ',
  link(['American Heart Association advice', EMERGENCY_URL]));

// ---------- cards ----------
function history(i) {
  const typed = i.readings.some((r) => r.id);
  // tracker days are too many to list one by one, so they show as months
  const rows = i.last.source !== 'typed' && i.metric
    ? [...i.points].reverse().map((p) => h('tr', null, h('td', null, parseIso(p.date).toLocaleDateString(undefined, { month: 'short', year: 'numeric' })), h('td', null, valueText(i, p))))
    : [...i.readings].reverse().map((r) => h('tr', null, h('td', null, day(r.date)), h('td', null, valueText(i, r)),
      typed && h('td', null, button('link-btn', 'Delete', () => removeReading(i, r)))));
  return h('details', null, h('summary', null, 'All readings'), h('div', { class: 'table-scroll' },
    h('table', { class: 'data-table' }, h('thead', null, h('tr', null, h('th', { scope: 'col' }, i.last.source !== 'typed' && i.metric ? 'Monthly average' : 'Date'),
      h('th', { scope: 'col' }, SHOW[i.id].unit || 'Asleep'), typed && h('th', null, ''))), h('tbody', null, ...rows))));
}

function card(i) {
  const [cls, label] = STATUS[i.status];
  const has = i.readings.length > 0, also = alsoText(i);
  return h('article', { class: 'card sb-card', id: `m-${i.id}` },
    h('div', { class: 'card-head' }, h('h2', { class: 'card-title' }, i.name), h('span', { class: `pill ${cls}` }, label)),
    has && h('p', { class: 'sb-value' }, valueText(i, i.now), h('span', { class: 'unit' }, SHOW[i.id].unit)),
    has && h('p', { class: 'section-sub' }, basis(i)),
    h('p', { class: 'sb-sub' }, targetText(i), ' (', link(SOURCES[i.id]), ')'),
    has && h('p', { class: 'sb-sub' }, changeText(i)),
    also && h('p', { class: 'sb-sub' }, also),
    has && h('div', { class: 'sb-chart' }),
    i.urgent ? urgentText() : h('p', { class: 'sb-next' }, h('strong', null, 'Next: '), nextMove(i, data.sync)),
    has && history(i),
    h('div', { class: 'sb-foot' },
      HOW_TO[i.id] && button('ghost-btn', 'Add a reading', () => openReading(i)),
      i.lab && h('a', { class: 'ghost-btn', href: `./${demo ? '?demo=1' : ''}#labs` }, 'Open labs')));
}

// ---------- body scans ----------
const massUnit = () => (isUS() ? 'lb' : 'kg');
const scanUnit = (f) => (f.mass ? massUnit() : f.unit);
const scanValue = (f, v) => dec(f.dec)(f.mass && isUS() ? v / KG_PER_LB : v);
const withUnit = (f, v) => `${scanValue(f, v)}${scanUnit(f) === '%' ? '%' : scanUnit(f) ? ` ${scanUnit(f)}` : ''}`;

function scanChange(f, scan) {
  const was = scan.before && scan.before.data[f.id];
  if (was == null) return null;
  const text = scanValue(f, Math.abs(scan.data[f.id] - was));
  return Number(text.replace(/[^0-9]/g, '')) === 0 ? 'no change' : `${scan.data[f.id] > was ? '↑' : '↓'} ${text}`;
}

function scanNotes(scan) {
  const d = scan.data, near = scaleCompare(scan, data.metrics), one = dec(1);
  const notes = [];
  if (d.fat_pct_age_pctile != null) notes.push(`Body fat was at percentile ${d.fat_pct_age_pctile} for your age: about ${d.fat_pct_age_pctile} in 100 people in the report’s comparison group have less.`);
  if (d.t_score != null) notes.push(`Bone density was ${boneBand(d.t_score)}. A T-score of −1 or above counts as normal.`);
  if (near) {
    notes.push(Math.abs(near.diff) < 0.05 ? `Your scale agreed: it averaged ${one(near.value)}% within two weeks of the scan.`
      : `Your scale averaged ${one(near.value)}% within two weeks of the scan, so it reads about ${one(Math.abs(near.diff))} points ${near.diff > 0 ? 'lower' : 'higher'}.`);
  } else notes.push('There’s no scale reading within two weeks of the scan to compare it with.');
  return notes;
}

function scanCard(scan) {
  const d = scan.data, rows = FIELDS.filter((f) => d[f.id] != null), changed = rows.some((f) => scanChange(f, scan));
  const mass = FIELDS.find((f) => f.mass);
  return h('article', { class: 'card sb-card' },
    h('div', { class: 'card-head' }, h('h2', { class: 'card-title' }, `DEXA scan, ${day(scan.date)}`), d.device && h('span', { class: 'section-sub' }, d.device)),
    h('div', { class: 'table-scroll' }, h('table', { class: 'data-table' },
      h('thead', null, h('tr', null, h('th', { scope: 'col' }, 'Measure'), h('th', { scope: 'col' }, 'Result'), changed && h('th', { scope: 'col' }, `Since ${day(scan.before.date)}`))),
      h('tbody', null, ...rows.map((f) => h('tr', null, h('td', null, f.name), h('td', null, withUnit(f, d[f.id])), changed && h('td', null, scanChange(f, scan) || '—')))))),
    ...scanNotes(scan).map((t) => h('p', { class: 'sb-sub' }, t)),
    d.regions && d.regions.length > 0 && h('details', null, h('summary', null, 'By body part'), h('div', { class: 'table-scroll' }, h('table', { class: 'data-table' },
      h('thead', null, h('tr', null, ...['Part', 'Body fat', `Fat (${massUnit()})`, `Lean (${massUnit()})`].map((t) => h('th', { scope: 'col' }, t)))),
      h('tbody', null, ...d.regions.map((r) => h('tr', null, h('td', null, r.name), h('td', null, `${dec(1)(r.fat_pct)}%`), h('td', null, scanValue(mass, r.fat_kg)), h('td', null, scanValue(mass, r.lean_kg)))))))),
    h('div', { class: 'sb-foot' }, button('link-btn', 'Delete', () => removeScan(scan))));
}

function drawScans() {
  $('#sb-scans').replaceChildren(...scans(data.typed, isoDate(new Date())).reverse().map(scanCard));
}

function drawCharts() {
  for (const i of items) {
    const box = $(`#m-${i.id} .sb-chart`);
    if (box) {
      trend(box, {
        points: i.points, targets: i.target ? [i.target.goal, i.target.goal2].filter((t) => t != null) : [], fmt: SHOW[i.id].fmt, unit: SHOW[i.id].unit,
        names: i.id === 'bp' ? ['top', 'bottom'] : null, label: `${i.name} over time`,
      });
    }
  }
}

function draw() {
  items = scoreboard(data, isoDate(new Date()));
  $('#sb-count').textContent = `${onTarget(items)} of ${items.length}`;
  $('#sb-count-label').textContent = 'on target';
  const p = data.profile;
  $('#sb-about').textContent = p ? `Targets for a ${p.sex === 'male' ? 'man' : 'woman'} aged about ${ageOf(p, isoDate(new Date()))}` : 'Three targets depend on your age and sex.';
  $('#btn-profile').textContent = p ? 'Change' : 'Add age and sex';
  const first = doFirst(items);
  $('#sb-first').replaceChildren(...(first.length
    ? first.map((i) => h('li', null, h('a', { href: `#m-${i.id}` }, i.name), ': ', i.urgent ? 'your last reading was very high. Read what to do now.' : nextMove(i, data.sync)))
    : [h('li', null, 'Nothing needs work right now. Keep going.')]));
  const has = (i) => i.readings.length > 0;
  $('#sb-cards').replaceChildren(...items.filter(has).map(card));
  $('#sb-missing').replaceChildren(...items.filter((i) => !has(i)).map(card));
  $('#sb-missing-title').classList.toggle('hidden', items.every(has));
  drawScans();
  drawCharts();
}

async function reload() {
  data = await storage.load(isoDate(new Date()));
  draw();
}

// ---------- dialogs ----------
for (const b of document.querySelectorAll('[data-close]')) b.addEventListener('click', () => b.closest('dialog').close());

// Runs `save` once per press, shows what went wrong in the dialog, and closes it when saved
function onSubmit(form, errorSel, save) {
  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const submit = form.querySelector('[type="submit"]');
    if (submit.disabled) return;
    submit.disabled = true;
    $(errorSel).textContent = '';
    try {
      const problem = await save();
      if (problem) { $(errorSel).textContent = problem; return; }
      form.closest('dialog').close();
      refresh();
    } catch (e) { $(errorSel).textContent = e.message; } finally { submit.disabled = false; }
  });
}
const refresh = () => reload().then(() => error(''), (e) => error(e.message));

let adding = null, fields = {};
function openReading(i) {
  adding = i.id;
  $('#reading-title').textContent = `Add ${{ bp: 'blood pressure', grip: 'grip strength', fat: 'body fat', vo2: 'cardio fitness (VO₂ max)' }[i.id]}`;
  $('#reading-help').textContent = HOW_TO[i.id];
  $('#reading-error').textContent = '';
  const number = (mode) => h('input', { type: 'number', step: 'any', inputmode: mode });
  fields = { value: number(i.id === 'bp' ? 'numeric' : 'decimal'), date: h('input', { type: 'date', max: isoDate(new Date()) }) };
  fields.date.value = isoDate(new Date());
  if (i.id === 'bp') fields.value2 = number('numeric');
  $('#reading-fields').replaceChildren(
    h('label', null, i.id === 'bp' ? 'Top number' : `Reading (${SHOW[i.id].unit})`, fields.value),
    ...(fields.value2 ? [h('label', null, 'Bottom number', fields.value2)] : []),
    h('label', null, 'Date', fields.date));
  $('#reading-dialog').showModal();
  fields.value.focus();
}
const typedNumber = (input) => (input.value.trim() === '' ? NaN : Number(input.value));
onSubmit($('#reading-form'), '#reading-error', async () => {
  const typed = typedNumber(fields.value);
  const reading = { type: adding, date: fields.date.value, value: adding === 'grip' && isUS() ? typed * KG_PER_LB : typed };
  if (fields.value2) reading.value2 = typedNumber(fields.value2);
  const problem = checkReading(reading, isoDate(new Date()));
  if (problem) return problem;
  await storage.addReading(reading);
  return '';
});
async function removeReading(i, r) {
  if (!confirm(`Delete the ${i.name.toLowerCase()} reading from ${day(r.date)}?`)) return;
  try { await storage.deleteReading(r.id); } catch (e) { error(e.message); return; }
  refresh();
}

async function removeScan(scan) {
  if (!confirm(`Delete the scan from ${day(scan.date)}?`)) return;
  try { await storage.deleteReading(scan.id); } catch (e) { error(e.message); return; }
  refresh();
}

let scanInputs = {};
$('#btn-scan').addEventListener('click', () => {
  scanInputs = { date: h('input', { type: 'date', max: isoDate(new Date()) }) };
  for (const f of FIELDS) scanInputs[f.id] = h('input', { type: 'number', step: 'any', inputmode: f.id === 't_score' ? 'text' : 'decimal' });
  $('#scan-fields').replaceChildren(h('label', null, 'Date of the scan', scanInputs.date),
    ...FIELDS.map((f) => h('label', null, scanUnit(f) ? `${f.name} (${scanUnit(f)})` : f.name, scanInputs[f.id])));
  $('#scan-error').textContent = '';
  $('#scan-dialog').showModal();
});
onSubmit($('#scan-form'), '#scan-error', async () => {
  const scan = { type: 'dexa', date: scanInputs.date.value };
  for (const f of FIELDS) {
    const v = typedNumber(scanInputs[f.id]);
    if (!Number.isNaN(v)) scan[f.id] = f.mass && isUS() ? v * KG_PER_LB : v;
  }
  const problem = checkScan(scan, isoDate(new Date()));
  if (problem) return problem;
  await storage.addReading(scan);
  return '';
});

$('#btn-profile').addEventListener('click', () => {
  const p = data.profile || {};
  $('#in-year').value = p.birthYear || '';
  $('#in-sex').value = p.sex || '';
  $('#profile-error').textContent = '';
  $('#profile-dialog').showModal();
});
onSubmit($('#profile-form'), '#profile-error', async () => {
  const profile = { birthYear: typedNumber($('#in-year')), sex: $('#in-sex').value };
  const problem = checkProfile(profile, isoDate(new Date()));
  if (problem) return problem;
  await storage.saveProfile(profile);
  return '';
});

// ---------- boot ----------
let width = 0;
new ResizeObserver(([e]) => {
  const w = Math.round(e.contentRect.width);
  if (w !== width && width) drawCharts();
  width = w;
}).observe($('main'));

async function boot() {
  const theme = localStorage.getItem(THEME_KEY);
  if (theme === 'light' || theme === 'dark') document.documentElement.setAttribute('data-theme', theme);
  try {
    data = await storage.load(isoDate(new Date()));
    $('#sb-page').classList.remove('hidden');
    draw();
    $('#sb-status').textContent = demo ? 'Demo: made-up data' : '';
  } catch (e) {
    $('#sb-status').textContent = '';
    error(e.message);
  }
}
boot();
