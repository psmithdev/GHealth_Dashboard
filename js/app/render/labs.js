// Labs: add blood test PDFs, see each marker over time, and line it up with
// daily Fitbit and Whoop readings. #labs is the list, #lab/<key> one marker.
import { Charts } from '../../charts/index.js';
import { $, isoDate, addDays, parseIso, hm, downloadCsv } from '../util.js';
import { U } from '../units.js';
import { show, banner } from '../ui.js';
import { state } from '../state.js';
import { navFlag } from '../nav-state.js';
import { makeCard, statRow, appendTable, cardWrap } from './cards.js';
import { labs, loadLabs, saveDraw, deleteDraw, saveWhoop, sendUnsent, resultKey } from '../../labs/store.js';
import { readFile } from '../../labs/files.js';
import { parseReport, makeResult } from '../../labs/parse.js';
import { MARKERS, GROUPS, normUnit } from '../../labs/markers.js';
import { loadBefore, dailySeries, averageBefore, sourceName, BEFORE_DAYS } from '../../labs/history.js';

export const isLabsHash = () => /^#labs?(\/|$)/.test(location.hash);

const el = (tag, cls, text) => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
};
const button = (cls, text, onClick) => {
  const b = el('button', cls, text);
  b.type = 'button';
  b.addEventListener('click', onClick);
  return b;
};
const day = (iso) => parseIso(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
const count = (n, one) => `${n} ${one}${n === 1 ? '' : 's'}`;
const plain = (v) => (v == null ? '—' : Number(v.toPrecision(3)).toLocaleString(undefined, { maximumFractionDigits: 4 }));
const unitText = (u) => (u === 'ratio' ? '' : u.replace(/^10\^(\d)/, (_, n) => (n === '3' ? '×10³' : '×10⁶')).replace(/^u/, 'µ').replace('/uL', '/µL').replace(/m2$/, 'm²'));
const val = (r) => `${r.op || ''}${plain(r.value)}${unitText(r.unit) ? ' ' + unitText(r.unit) : ''}`;
const rangeText = (r) => (r.low != null && r.high != null ? `${plain(r.low)}–${plain(r.high)}` : r.high != null ? `up to ${plain(r.high)}` : r.low != null ? `${plain(r.low)} or more` : '');
const flagText = (f) => (f === 'high' ? '▲ above range' : f === 'low' ? '▼ below range' : '');

// every marker with its results, oldest first
function byMarker() {
  const out = new Map();
  for (const d of [...labs.draws].reverse()) {
    for (const r of d.data.results) {
      const k = resultKey(r);
      if (!out.has(k)) out.set(k, { key: k, name: r.name, group: r.group, unit: r.unit, points: [] });
      out.get(k).points.push({ ...r, date: d.date });
    }
  }
  const order = [...MARKERS.keys()];
  const rank = (k) => { const i = order.indexOf(k.split('|')[0]); return i < 0 ? 999 : i; };
  return [...out.values()].sort((a, b) => rank(a.key) - rank(b.key));
}
const goLab = (key) => { navFlag.internal = true; location.hash = 'lab/' + encodeURIComponent(key); };

// ---------- adding results ----------
let pending = []; // reports read but not saved: [{ report, date, lab, rows, url, name, scan }]
let notice = null; // { text, error }

const toRow = (res, keep) => ({ res, keep, marker: res.marker ? MARKERS.get(res.marker) : null });
const reviewOf = (report) => ({
  report, date: report.date || '', lab: report.lab, sex: report.sex,
  rows: [...report.results.map((r) => toRow(r, true)), ...report.others.map((r) => toRow(r, false))],
  url: report.file ? URL.createObjectURL(report.file) : null, name: report.file ? report.file.name : '',
});
function dropReview(p) {
  if (p.url) URL.revokeObjectURL(p.url);
  pending = pending.filter((x) => x !== p);
}

async function addFiles(files) {
  notice = { text: `Reading ${count(files.length, 'file')}…` };
  drawLabs();
  const done = [], bad = [];
  for (const f of files) {
    try {
      const got = await readFile(f);
      if (got.reports) pending.push(...got.reports.map(reviewOf));
      if (got.whoop) {
        await saveWhoop(got.whoop);
        done.push(`Added ${count(got.whoop.length, 'day')} of Whoop history, ${day(got.whoop[0].date)} to ${day(got.whoop[got.whoop.length - 1].date)}.`);
      }
    } catch (e) { bad.push(`${f.name}: ${e.message}`); }
  }
  notice = bad.length || done.length ? { text: [...done, ...bad].join(' '), error: bad.length > 0 } : null;
  drawLabs();
}

function addCard(body) {
  const card = el('div', 'card lab-add');
  const input = el('input');
  Object.assign(input, { type: 'file', multiple: true, accept: '.pdf,.csv,.zip', id: 'lab-file', className: 'visually-hidden' });
  input.addEventListener('change', () => { if (input.files.length) addFiles([...input.files]); });
  const pick = el('label', 'primary-btn', 'Add blood test');
  pick.htmlFor = 'lab-file';
  const text = el('div', 'lab-add-text');
  text.append(el('strong', null, 'Choose a lab report PDF, or drop it here'),
    el('span', 'fineprint', 'You check the results before they’re saved. The PDF is read in this browser and is never sent or kept. A Whoop export (.zip) or a results CSV works here too.'));
  card.append(input, pick, text);
  for (const ev of ['dragenter', 'dragover']) card.addEventListener(ev, (e) => { e.preventDefault(); card.classList.add('drop'); });
  card.addEventListener('dragleave', () => card.classList.remove('drop'));
  card.addEventListener('drop', (e) => { e.preventDefault(); card.classList.remove('drop'); if (e.dataTransfer.files.length) addFiles([...e.dataTransfer.files]); });
  body.appendChild(card);
  if (notice) body.appendChild(Object.assign(el('div', `banner${notice.error ? ' error' : ''}`, notice.text), { role: 'status' }));
}

// Another report (saved or waiting) taken up to three days earlier: probably
// the same blood draw, split over two PDFs by the lab.
function sameDraw(p) {
  if (!p.date || p.report.dateKind === 'collected') return null;
  const from = isoDate(addDays(parseIso(p.date), -3));
  return [...labs.draws.map((d) => d.date), ...pending.filter((x) => x !== p && x.report.dateKind === 'collected').map((x) => x.date)]
    .filter((d) => d >= from && d < p.date).sort().pop() || null;
}

function reviewCard(body, p) {
  const card = el('div', 'card lab-review');
  const head = el('div', 'card-head');
  const tw = el('div');
  tw.append(el('h3', 'card-title', 'Check these results'), el('div', 'card-sub', p.name));
  head.appendChild(tw);
  if (p.url) {
    const a = el('a', 'tbl-toggle', 'Open the PDF');
    Object.assign(a, { href: p.url, target: '_blank', rel: 'noopener' });
    head.appendChild(a);
  }
  card.appendChild(head);

  const form = el('div', 'lab-fields');
  const dateL = el('label', null, 'Blood drawn on ');
  const dateI = Object.assign(el('input'), { type: 'date', value: p.date, max: isoDate(new Date()) });
  dateI.addEventListener('change', () => { p.date = dateI.value; p.report.dateKind = 'collected'; p.report.dateUnsure = false; drawLabs(); });
  dateL.appendChild(dateI);
  const labL = el('label', null, 'Lab ');
  const labI = Object.assign(el('input'), { type: 'text', value: p.lab, placeholder: 'e.g. Quest' });
  labI.addEventListener('input', () => { p.lab = labI.value; });
  labL.appendChild(labI);
  form.append(dateL, labL);
  card.appendChild(form);

  const warn = (text, ...actions) => { const w = el('p', 'lab-warn', text + ' '); w.append(...actions); card.appendChild(w); };
  if (!p.date) warn('No date was found on this report. Enter the day the blood was drawn.');
  else if (p.report.dateUnsure) warn(`The report’s date could be day-first or month-first. Check that ${day(p.date)} is right.`);
  else if (p.report.dateKind !== 'collected') warn(`This report doesn’t print when the blood was drawn. ${day(p.date)} is the day it was ${p.report.dateKind}.`);
  const twin = sameDraw(p);
  if (twin) warn('', button('link-btn', `Same blood draw as ${day(twin)}? Use that date`, () => { p.date = twin; p.report.dateKind = 'collected'; drawLabs(); }));
  if (p.report.needsSex) {
    const pick = (sex, text) => button('link-btn', text, () => {
      const again = reviewOf({ ...parseReport(p.report.pages, { sex }), pages: p.report.pages });
      again.url = p.url; again.name = p.name; again.date = p.date; again.lab = p.lab;
      pending[pending.indexOf(p)] = again;
      drawLabs();
    });
    warn('This report prints separate ranges by sex. Use the ranges for:', pick('M', 'Male'), pick('F', 'Female'));
  }
  if (!p.report.hasText) warn('This PDF is a picture of a page, so there are no numbers to read. Add the results by hand below.');
  else if (!p.rows.length) warn('No results were found in this PDF. Add them by hand below.');

  const old = labs.draws.find((d) => d.date === p.date);
  const saved = new Map((old ? old.data.results : []).map((r) => [resultKey(r), r]));
  const save = button('primary-btn', '', async () => {
    const keep = p.rows.filter((r) => r.keep && r.res.value != null);
    save.disabled = true;
    try {
      await saveDraw(p.date, p.lab.trim(), keep.map((r) => r.res));
      dropReview(p);
      notice = { text: `Saved ${count(keep.length, 'result')} from ${day(p.date)}.` };
    } catch (e) { notice = { text: e.message, error: true }; }
    drawLabs();
  });
  const sync = () => {
    const n = p.rows.filter((r) => r.keep && r.res.value != null).length;
    save.textContent = `Save ${count(n, 'result')}`;
    save.disabled = !n || !p.date;
  };

  const scroll = el('div', 'table-scroll lab-table');
  const table = el('table', 'data-table');
  const tr = el('tr');
  for (const h of ['Keep', 'Test', 'Result', 'Unit', 'Lab’s range', '']) tr.appendChild(el('th', null, h));
  const thead = el('thead'); thead.appendChild(tr);
  const tbody = el('tbody');
  const addRow = (r) => {
    const row = el('tr');
    const cell = (...kids) => { const td = el('td'); td.append(...kids); row.appendChild(td); return td; };
    const name = r.marker ? r.marker.name : r.res.name;
    const box = Object.assign(el('input'), { type: 'checkbox', checked: r.keep, ariaLabel: `Keep ${name}` });
    box.addEventListener('change', () => { r.keep = box.checked; sync(); });
    cell(box);
    const nameTd = cell(name);
    if (r.res.printed.name && r.res.printed.name !== name) nameTd.appendChild(el('span', 'lab-printed', r.res.printed.name));
    const note = el('td', 'lab-note');
    const status = () => {
      const was = saved.get(resultKey(r.res));
      note.textContent = '';
      if (r.res.flag) note.appendChild(el('span', 'flag-text', flagText(r.res.flag)));
      const notes = [...r.res.issues];
      if (r.res.marker && r.res.value != null && r.res.printed.unit && normUnit(r.res.printed.unit) !== r.res.unit) notes.unshift(`= ${val(r.res)}`);
      if (!r.marker) notes.push('Not a test this page knows. Tick to keep it.');
      if (was && was.value !== r.res.value) notes.push(`Replaces ${val(was)}.`);
      if (notes.length) note.appendChild(el('span', null, notes.join(' ')));
    };
    const field = (value, label, cls) => {
      const i = Object.assign(el('input', cls), { type: 'text', value, ariaLabel: `${label} for ${name}` });
      i.addEventListener('input', () => {
        const m = v.value.trim().replace(',', '.').match(/^([<>]=?)?\s*(\d*\.?\d+)$/);
        v.classList.toggle('bad', !m);
        r.res = makeResult(r.marker, { name: r.res.printed.name || name, op: m && m[1], value: m ? +m[2] : null, unit: normUnit(u.value), printedUnit: u.value, range: g.value }, p.sex || 'M');
        if (!r.marker) r.res.name = name;
        status(); sync();
      });
      return i;
    };
    const v = field(r.res.value == null ? '' : r.res.printed.value, 'Result', 'num');
    const u = field(r.res.printed.unit, 'Unit', 'unit');
    const g = field(r.res.printed.range, 'Range', 'range');
    cell(v); cell(u); cell(g);
    row.appendChild(note);
    status();
    tbody.appendChild(row);
    return v;
  };
  p.rows.forEach(addRow);
  table.append(thead, tbody); scroll.appendChild(table); card.appendChild(scroll);

  const foot = el('div', 'lab-foot');
  const add = el('select');
  add.ariaLabel = 'Add a missing result';
  add.appendChild(new Option('Add a missing result…', ''));
  for (const grp of GROUPS) {
    const og = Object.assign(document.createElement('optgroup'), { label: grp });
    for (const m of MARKERS.values()) if (m.group === grp) og.appendChild(new Option(m.name, m.id));
    add.appendChild(og);
  }
  add.addEventListener('change', () => {
    const m = MARKERS.get(add.value);
    add.value = '';
    if (!m) return;
    const r = { marker: m, keep: true, res: makeResult(m, { name: m.name, op: null, value: null, unit: m.unit, printedUnit: m.unit, range: '' }, p.sex) };
    p.rows.push(r);
    addRow(r).focus();
    sync();
  });
  foot.append(save, add, button('link-btn', 'Discard', () => { dropReview(p); drawLabs(); }));
  card.appendChild(foot);
  sync();
  body.appendChild(card);
}

// ---------- charts ----------
const LAB_COLOR = 'var(--c-lab)';
function markerChart(b, m, from, to, height) {
  Charts.timeline(b, {
    from, to, height, unit: unitText(m.unit), fmt: plain, label: m.name,
    series: [{ name: m.name, color: LAB_COLOR, points: m.points, dots: true }],
    band: m.points.map((p) => ({ date: p.date, low: p.low, high: p.high })),
    tipExtra: (p) => [p.lab, rangeText(p) && `lab’s range ${rangeText(p)}`, flagText(p.flag)].filter(Boolean),
  });
}
const resultsTable = (m) => ({
  head: ['Date', 'Result', 'Lab’s range', 'Against range', 'Lab', 'As printed'],
  rows: [...m.points].reverse().map((p) => [p.date, val(p), rangeText(p) || '—', p.flag ? flagText(p.flag) : rangeText(p) ? 'in range' : '—', p.lab || '—', `${p.printed.value} ${p.printed.unit}`.trim()]),
});

function flagChips(parent, draw) {
  const out = draw.data.results.filter((r) => r.flag);
  if (!out.length) {
    parent.appendChild(el('p', 'fineprint', 'Every result was inside the range its lab printed.'));
    return;
  }
  const box = el('div', 'lab-chips');
  for (const r of out) {
    const b = button('lab-chip', '', () => goLab(resultKey(r)));
    b.append(el('strong', null, r.name), el('span', null, val(r)), el('span', 'flag-text', `${flagText(r.flag)}${rangeText(r) ? ` (${rangeText(r)})` : ''}`));
    box.appendChild(b);
  }
  parent.appendChild(box);
}

function exportLabs() {
  const rows = [];
  for (const d of labs.draws) {
    for (const r of d.data.results) {
      rows.push([d.date, r.lab, r.group, r.name, r.printed.value, r.printed.unit, r.printed.range, r.flag === 'high' ? 'above range' : r.flag === 'low' ? 'below range' : '', `${r.op || ''}${r.value}`, r.unit]);
    }
  }
  downloadCsv('lab-results.csv', ['Collected', 'Lab', 'Group', 'Marker', 'Result as printed', 'Unit as printed', 'Range as printed', 'Against that range', 'Result in common unit', 'Common unit'], rows);
}

// ---------- #labs ----------
function drawLabs() {
  if (!isLabsHash()) return renderLabsSection();
  const body = $('#detail-body');
  body.textContent = '';
  $('#detail-title').textContent = 'Labs';
  const n = labs.draws.length;
  $('#detail-sub').textContent = n ? `${count(n, 'blood test')}, ${day(labs.draws[n - 1].date)}${n > 1 ? ` to ${day(labs.draws[0].date)}` : ''}` : '';
  if (labs.err) body.appendChild(Object.assign(el('div', 'banner error', labs.err), { role: 'alert' }));
  addCard(body);
  for (const p of pending) reviewCard(body, p);
  if (labs.unsent) {
    const b = el('div', 'banner', `${count(labs.unsent, 'blood test')} ${labs.unsent === 1 ? 'is' : 'are'} saved only in this browser. `);
    b.appendChild(button('link-btn', 'Move to your private storage', async () => {
      try { await sendUnsent(); notice = { text: 'Moved to your private storage.' }; } catch (e) { notice = { text: e.message, error: true }; }
      drawLabs();
    }));
    body.appendChild(b);
  }
  if (!n) {
    if (!pending.length) body.appendChild(el('div', 'empty-note card', 'No blood tests yet. Add a report above, and each marker gets a chart here.'));
    return;
  }

  const latest = labs.draws[0];
  const card = el('div', 'card');
  const flagged = latest.data.results.filter((r) => r.flag).length;
  card.append(el('h3', 'card-title', `Latest test, ${day(latest.date)}`),
    el('div', 'card-sub', `${count(latest.data.results.length, 'result')}${latest.data.labs.length ? ` from ${latest.data.labs.join(' and ')}` : ''}, ${flagged} outside the lab’s printed range`));
  flagChips(card, latest);
  body.appendChild(card);

  const key = el('p', 'fineprint lab-key', 'Shaded area: the range that lab printed for you, which differs between labs. ▲ above it, ▼ below it. A range is a guide, not a diagnosis. Click a test’s name to see it beside your Fitbit and Whoop history.');
  body.appendChild(key);
  const markers = byMarker();
  const from = labs.draws[n - 1].date, to = latest.date;
  for (const g of GROUPS) {
    const inGroup = markers.filter((m) => m.group === g);
    if (!inGroup.length) continue;
    body.appendChild(el('h3', 'detail-section-title', g));
    const many = inGroup.filter((m) => m.points.length > 1), once = inGroup.filter((m) => m.points.length === 1);
    if (many.length) {
      const grid = el('div', 'card-grid');
      body.appendChild(grid);
      for (const m of many) {
        const last = m.points[m.points.length - 1];
        makeCard(grid, {
          title: m.name, sub: `${val(last)} on ${day(last.date)}${last.flag ? `  ${flagText(last.flag)}` : ''}`,
          onOpen: () => goLab(m.key),
          render: (b) => markerChart(b, m, from, to, 160),
          table: () => resultsTable(m),
        });
      }
    }
    if (once.length) {
      const c = el('div', 'card');
      c.appendChild(el('div', 'card-sub', 'Measured once'));
      const list = el('div', 'lab-chips');
      for (const m of once) {
        const p = m.points[0];
        const b = button('lab-chip', '', () => goLab(m.key));
        b.append(el('strong', null, m.name), el('span', null, val(p)));
        if (p.flag) b.appendChild(el('span', 'flag-text', flagText(p.flag)));
        b.appendChild(el('span', 'lab-when', day(p.date)));
        list.appendChild(b);
      }
      c.appendChild(list);
      body.appendChild(c);
    }
  }

  body.appendChild(el('h3', 'detail-section-title', 'Your blood tests'));
  const list = el('div', 'card lab-draws');
  for (const d of labs.draws) {
    const row = el('div', 'lab-draw');
    row.append(el('strong', null, day(d.date)), el('span', 'card-sub', `${d.data.labs.join(', ') || 'Lab not given'} · ${count(d.data.results.length, 'result')}`));
    row.appendChild(button('link-btn', 'Delete', async () => {
      if (!confirm(`Delete all ${d.data.results.length} results from ${day(d.date)}? This can’t be undone.`)) return;
      try { await deleteDraw(d.date); notice = { text: `Deleted the results from ${day(d.date)}.` }; } catch (e) { notice = { text: e.message, error: true }; }
      drawLabs();
    }));
    list.appendChild(row);
  }
  body.appendChild(list);
  const foot = el('div', 'lab-foot');
  foot.append(button('ghost-btn', 'Download all results', exportLabs), el('span', 'fineprint', {
    cloud: 'Saved in your private storage.', demo: 'Made-up sample results. Anything you add here is gone when you leave the demo.',
  }[labs.mode] || 'Saved in this browser only. Clearing its site data deletes them, so download a copy.'));
  body.appendChild(foot);
}

// ---------- #lab/<key>: one marker beside daily readings ----------
const PANELS = [
  { key: 'rhr', title: 'Resting heart rate', unit: () => 'bpm', conv: (v) => v, fmt: (v) => Charts.fmtNum(v, 0), avg: (v) => `${Charts.fmtNum(v, 1)} bpm` },
  { key: 'hrv', title: 'Heart rate variability', unit: () => 'ms', conv: (v) => v, fmt: (v) => Charts.fmtNum(v, 0), avg: (v) => `${Charts.fmtNum(v, 1)} ms` },
  { key: 'sleep', title: 'Sleep', unit: () => '', conv: (v) => v / 60, fmt: (v) => `${Number(v.toFixed(1))}h`, avg: (v) => hm(v * 60) },
  { key: 'weight', title: 'Weight', unit: U.weightUnit, conv: (v) => U.weight(v), fmt: (v) => Charts.fmtNum(v, 0), avg: (v) => `${Charts.fmtNum(v, 1)} ${U.weightUnit()}` },
];
const SOURCE_COLOR = { 'google-health': 'var(--c-src-fitbit)', whoop: 'var(--c-src-whoop)' };
let years = null; // 0 = all; null = not chosen yet

// Weekly averages once a daily line would be a smear.
function weekly(points) {
  const by = new Map();
  for (const p of points) {
    const d = parseIso(p.date);
    const k = isoDate(addDays(d, -((d.getDay() + 6) % 7)));
    by.set(k, [...(by.get(k) || []), p.value]);
  }
  return [...by.entries()].map(([date, v]) => ({ date, value: v.reduce((a, b) => a + b, 0) / v.length, title: `Week of ${day(date)}, average` }));
}

function drawMarker(key) {
  const body = $('#detail-body');
  const m = byMarker().find((x) => x.key === key);
  body.textContent = '';
  if (!m) { $('#detail-title').textContent = 'Labs'; $('#detail-sub').textContent = ''; return Charts.emptyNote(body, 'No results for this test.'); }
  $('#detail-title').textContent = m.name;
  $('#detail-sub').textContent = [m.group, unitText(m.unit)].filter(Boolean).join(' · ');
  const last = m.points[m.points.length - 1], prev = m.points[m.points.length - 2];
  statRow(body, [
    { label: `latest, ${day(last.date)}${last.flag ? ' · ' + flagText(last.flag) : ''}`, value: val(last) },
    ...(prev ? [{ label: `change since ${day(prev.date)}`, value: prev.op || last.op ? '—' : `${last.value >= prev.value ? '+' : '−'}${plain(Math.abs(last.value - prev.value))}` }] : []),
    { label: `${last.lab || 'the lab'}’s printed range`, value: rangeText(last) || 'none printed' },
  ]);

  const today = isoDate(new Date());
  const first = m.points[0].date;
  if (years == null) { // a long history squeezes the wearable data into a sliver, so open on the recent part
    const recent = isoDate(addDays(parseIso(today), -365 * 3));
    years = first < isoDate(addDays(parseIso(today), -365 * 5)) && m.points.filter((p) => p.date >= recent).length > 1 ? 3 : 0;
  }
  const from = years ? isoDate(addDays(parseIso(today), -365 * years)) : (first < isoDate(addDays(parseIso(today), -90)) ? isoDate(addDays(parseIso(first), -30)) : isoDate(addDays(parseIso(today), -90)));
  const seg = el('div', 'segmented');
  seg.setAttribute('role', 'group'); seg.ariaLabel = 'Period';
  for (const [n, t] of [[0, 'All'], [3, '3 years'], [1, '1 year']]) seg.appendChild(button(n === years ? 'active' : '', t, () => { years = n; drawMarker(key); }));
  const bar = el('div', 'filter-row'); bar.appendChild(seg); body.appendChild(bar);

  const dates = m.points.map((p) => p.date);
  const block = (title, sub, draw) => {
    const card = cardWrap(body);
    const h = el('div', 'card-head'), tw = el('div');
    tw.append(el('h3', 'card-title', title), el('div', 'card-sub', sub));
    h.appendChild(tw);
    card.parentNode.insertBefore(h, card);
    draw(card);
  };
  block(m.name, 'Shaded: the range that lab printed', (b) => markerChart(b, m, from, today, 210));

  const long = (parseIso(today) - parseIso(from)) / 86400000 > 400;
  const averages = [];
  for (const p of PANELS) {
    const daily = dailySeries(p.key).map((r) => ({ ...r, value: p.conv(r.value) }));
    averages.push([p, dates.map((d) => averageBefore(daily, d))]);
    if (!daily.length) continue;
    const srcs = [...new Set(daily.map((r) => r.source))].sort();
    const series = srcs.map((s) => {
      const pts = daily.filter((r) => r.source === s);
      return { name: sourceName(s), color: SOURCE_COLOR[s] || 'var(--muted)', points: long ? weekly(pts) : pts, maxGapDays: long ? 21 : 10 };
    });
    block(p.title, `${long ? 'Weekly average' : 'Daily'} from ${srcs.map(sourceName).join(' and ')}. Dashed lines: blood tests`, (b) => {
      Charts.timeline(b, { from, to: today, series, marks: dates, unit: p.unit(), fmt: p.fmt, height: 150, label: p.title });
      if (series.length > 1) Charts.legend(b, series);
    });
  }

  const got = averages.filter(([, v]) => v.some(Boolean));
  if (got.length) {
    body.appendChild(el('h3', 'detail-section-title', `Your ${BEFORE_DAYS} days before each test`));
    appendTable(body, ['Blood test', m.name, ...got.map(([p]) => p.title), 'From'],
      m.points.map((pt, i) => [day(pt.date), val(pt), ...got.map(([p, v]) => (v[i] ? p.avg(v[i].value) : '—')),
        [...new Set(got.map(([, v]) => v[i] && sourceName(v[i].source)).filter(Boolean))].join(', ') || '—']).reverse(), `${m.name} and the month before`);
    body.appendChild(el('p', 'fineprint', 'Averages of the days that have a reading. Fitbit and Whoop measure differently, so compare across the two with care. With this few blood tests, two things moving together may be chance.'));
  } else {
    body.appendChild(el('p', 'fineprint', 'No Fitbit or Whoop readings from the month before these tests. To add Whoop history, choose its export zip on the Labs page.'));
  }
  body.appendChild(el('h3', 'detail-section-title', 'All results'));
  const t = resultsTable(m);
  appendTable(body, t.head, t.rows, m.name);
}

// ---------- routing ----------
let shownHash = null;
export function showLabs() {
  state.currentDetail = null;
  state.currentWorkout = null;
  show('view-detail');
  const moved = shownHash !== location.hash;
  const m = location.hash.match(/^#lab\/(.+)$/);
  let key = m && m[1];
  try { key = key && decodeURIComponent(key); } catch { /* malformed bookmark: use as is */ }
  const draw = () => {
    if (!isLabsHash() || (key && location.hash !== m[0])) return;
    if (key) drawMarker(key); else drawLabs();
  };
  // Fitbit data arriving mid-review must not rebuild the form being typed in
  if (!moved && !key && labs.mode) return;
  shownHash = location.hash;
  if (moved) { notice = null; window.scrollTo(0, 0); }
  if (!labs.mode) $('#detail-body').textContent = '';
  loadLabs().then(() => {
    draw();
    let timer = null;
    if (key) loadBefore(() => { clearTimeout(timer); timer = setTimeout(draw, 300); });
  });
}
export const leaveLabs = () => { shownHash = null; };
// after a resize or a units change
export function redrawLabs() {
  if (pending.length && location.hash === '#labs') return;
  shownHash = shownHash && location.hash === '#labs' ? null : shownHash;
  showLabs();
}

// ---------- the Labs strip on the dashboard ----------
export function renderLabsSection() {
  const box = $('#labs-summary');
  loadLabs().then(() => {
    box.textContent = '';
    const card = el('div', 'card');
    const latest = labs.draws[0];
    if (labs.err && !latest) card.appendChild(el('p', 'fineprint', labs.err));
    else if (!latest) card.appendChild(el('p', 'fineprint', 'Add a blood test PDF to chart your results beside your Fitbit and Whoop history.'));
    else {
      card.append(el('h3', 'card-title', `Latest test, ${day(latest.date)}`), el('div', 'card-sub', `${count(latest.data.results.length, 'result')}, ${latest.data.results.filter((r) => r.flag).length} outside the lab’s printed range`));
      flagChips(card, latest);
    }
    box.appendChild(card);
  }).catch((e) => banner(String(e.message || e), true));
}
export function wireLabs() {
  $('#btn-labs').addEventListener('click', () => { navFlag.internal = true; location.hash = 'labs'; });
}
