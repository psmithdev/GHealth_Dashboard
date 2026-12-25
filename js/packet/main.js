import { $, isoDate } from '../app/util.js';
import { U } from '../app/units.js';
import { THEME_KEY } from '../app/constants.js';
import {
  byTest, sortTests, drawDates, valueText, flagLetter, rangeText, longDate, shortDate,
  draftQuestions, trends, sourceName, habitCounts, supplementNames, RECENT_DAYS, WINDOW_DAYS,
} from './model.js';
import { siteStorage } from './storage.js';
import { demoStorage } from './demo.js';

const demo = new URLSearchParams(location.search).get('demo') === '1';
const storage = demo ? demoStorage() : siteStorage();
const today = isoDate(new Date());

// h('td', {class: 'x'}, 'text', node): text is always set as text, never as HTML
function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) el.setAttribute(k, v);
  el.append(...kids.filter((k) => k != null));
  return el;
}
const p = (...kids) => h('p', null, ...kids);
const bold = (s) => h('strong', null, s);
const fill = (sel, ...kids) => $(sel).replaceChildren(...kids.filter(Boolean));
const status = (s) => { $('#pk-status').textContent = s; };
function error(s) {
  $('#pk-error').textContent = s;
  $('#pk-error').classList.toggle('hidden', !s);
}

const table = (head, rows) => h('div', { class: 'pk-scroll' }, h('table', null,
  h('thead', null, h('tr', null, ...head.map((c) => h('th', { scope: 'col' }, c)))),
  h('tbody', null, ...rows.map(([first, ...rest]) => h('tr', null, h('th', { scope: 'row' }, ...[first].flat()), ...rest.map((c) => h('td', null, c)))))));

// ---------- what the person types ----------
const FIELDS = {
  about: ['#pk-about', 'Name, birth date and height', 2],
  questions: ['#pk-questions', 'My questions, one per line', 6],
  medicines: ['#pk-meds', 'Medicines and doses, with any supplement doses not listed', 3],
  allergies: ['#pk-background', 'Allergies', 2],
  history: ['#pk-background', 'Past conditions, surgeries and family history', 3],
  symptoms: ['#pk-background', 'Current symptoms', 2],
  other: ['#pk-background', 'Blood pressure, alcohol, tobacco and anything else', 2],
};
const inputs = {};
let edited = 0, saved = 0, saving = null;

function field(key, value) {
  const [, label, rows] = FIELDS[key];
  const input = h('textarea', { rows, maxlength: 5000 });
  const paper = h('div', { class: 'pk-print' });
  input.value = value || '';
  // paper gets plain text, because a printed textarea is cut off at its box
  const copy = () => {
    paper.textContent = input.value.trim();
    input.style.height = 'auto'; // grow to fit, so long answers aren't hidden
    if (input.scrollHeight) input.style.height = `${input.scrollHeight + 2}px`;
  };
  requestAnimationFrame(copy); // once it is on the page and has a width
  copy();
  input.addEventListener('input', () => { copy(); edited++; status('Not saved yet'); });
  input.addEventListener('change', save);
  inputs[key] = input;
  return h('label', { class: 'pk-field' }, h('span', null, label), input, paper);
}

function save() {
  saving ||= (async () => {
    try {
      while (saved !== edited) {
        const at = edited;
        status('Saving…');
        const msg = await storage.save(Object.fromEntries(Object.entries(inputs).map(([k, i]) => [k, i.value.trim()])));
        saved = at;
        error('');
        status(msg);
      }
    } catch (e) {
      status('Not saved');
      error(e.message);
    } finally { saving = null; }
  })();
  return saving;
}
addEventListener('beforeunload', (e) => { if (saved !== edited) e.preventDefault(); });

// ---------- sections ----------
const withUnit = (t) => [t.name, h('span', { class: 'pk-unit' }, ` ${t.unit || ''}`)];
const cell = (r) => (!r ? '–' : r.flag ? h('span', { class: 'pk-flag' }, `${valueText(r)} ${flagLetter(r)}`) : valueText(r));

function labTable(tests) {
  const dates = drawDates(tests);
  return table(['Test', ...dates.map(shortDate), 'Latest lab’s range'], tests.map((t) => [
    withUnit(t), ...dates.map((d) => cell(t.readings.find((r) => r.date === d))), rangeText(t.last),
  ]));
}

function drawLabs(tests, { now, earlier, within, noRange }) {
  if (!tests.length) {
    fill('#pk-labs', p('No lab results are saved in the dashboard yet.'));
    fill('#pk-other', p('None saved.'));
    return;
  }
  fill('#pk-labs', ...(now.length ? [
    p('Tests whose latest result was outside the range that lab printed. H is above, L is below. Ranges differ between labs.'),
    labTable(now),
  ] : [p('No test was outside the lab’s printed range the last time it was measured.')]));

  // everything else, under the date it was last measured
  const list = (group) => [...new Set(group.map((t) => t.last.date))].sort().reverse().map((d) => p(
    bold(`${longDate(d)}: `), group.filter((t) => t.last.date === d).map((t) => `${t.name} ${valueText(t.last)} ${t.unit || ''}`.trim()).join('; '), '.',
  ));
  const h3 = (s) => h('h3', null, s);
  fill('#pk-other',
    ...(earlier.length ? [h3('Outside the range before, not flagged the last time'), labTable(earlier)] : []),
    ...(within.length ? [h3('Never flagged, latest result within the lab’s range'), ...list(within)] : []),
    ...(noRange.length ? [h3('No range on the latest report'), ...list(noRange)] : []),
    !earlier.length && !within.length && !noRange.length && p('None.'));
}

function drawTrends(rows, habits) {
  const show = (m, a) => (!a ? '–' : `${m.weight ? `${U.weight(a.value).toFixed(1)} ${U.weightUnit()}` : m.show(a.value)} (${a.days} day${a.days === 1 ? '' : 's'})`);
  const found = trends(rows, today);
  fill('#pk-trends',
    found.length
      ? table(['Average', `Last ${RECENT_DAYS} days`, `${RECENT_DAYS + 1} to ${WINDOW_DAYS} days ago`, 'Source'], found.map((m) => [m.name, show(m, m.now), show(m, m.before), sourceName(m.source)]))
      : p(`Nothing recorded in the last ${WINDOW_DAYS} days.`),
    found.length && p('In brackets: how many days had a reading. These come from a consumer wearable.'),
    habits.length && p(bold(`Habits, last ${RECENT_DAYS} days: `), habits.map((x) => `${x.name} on ${x.done} of ${x.logged} logged days`).join('; '), '.'));
}

function draw({ labs, metrics, items, checkins, notes }) {
  const tests = byTest(labs), sorted = sortTests(tests);
  const values = notes || { questions: draftQuestions(sorted.now) };
  drawLabs(tests, sorted);
  drawTrends(metrics, habitCounts(checkins, items));
  const supps = supplementNames(items);
  fill('#pk-meds', supps.length ? p(bold('Supplements: '), supps.join('; '), '.') : p('No supplements are listed in the daily check-in.'));
  if (!notes && sorted.now.length) $('#pk-questions').append(h('p', { class: 'section-sub pk-screen' }, 'Drafted from your latest flagged labs. Edit or delete them.'));
  for (const [key, [where]] of Object.entries(FIELDS)) $(where).append(field(key, values[key]));
}

// ---------- boot ----------
$('#btn-print').addEventListener('click', () => { save(); print(); });

async function boot() {
  const theme = localStorage.getItem(THEME_KEY);
  if (theme === 'light' || theme === 'dark') document.documentElement.setAttribute('data-theme', theme);
  $('#pk-date').textContent = longDate(today);
  status('Loading…');
  try {
    // All or nothing: a packet that silently lacks a section could mislead.
    draw(await storage.load(today));
    status(demo ? 'Demo: made-up data' : '');
    $('#btn-print').disabled = false;
  } catch (e) {
    status('');
    $('#pk-page').classList.add('hidden');
    error(e.message);
  }
  $('#pk-page').removeAttribute('aria-busy');
}
boot();
