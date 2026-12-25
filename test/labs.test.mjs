// node --test test/*.test.mjs — every report below is made up.
import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

// the site's .js files are ES modules without a package.json saying so
registerHooks({ load: (url, ctx, next) => next(url, url.includes('/js/labs/') ? { ...ctx, format: 'module' } : ctx) });
const { parseReport, parseRange, flagOf, parseResultsCsv } = await import('../js/labs/parse.js');
const { lookup, normUnit, convert, MARKERS } = await import('../js/labs/markers.js');

// lines of cells → positioned words, one column every 100 points
const page = (...lines) => lines.map((cells, i) => cells.map((str, c) => ({ str, x: 40 + c * 150, y: 700 - i * 12, w: str.length * 4, size: 8 }))).flat();
const get = (rep, id) => rep.results.find((r) => r.marker === id);

test('US layout: value, then range and unit together', () => {
  const r = parseReport([page(
    ['Quest Diagnostics', 'Gender: F'], ['Collected: 03/18/2021 / 08:05', 'Reported: 03/20/2021'],
    ['LDL-CHOLESTEROL', '111', 'mg/dL (calc)', 'NL1'], ['Reference range: <100'],
    ['HDL CHOLESTEROL', '61', '> OR = 50 mg/dL', 'NL1'], ['BUN/CREATININE RATIO', 'NOT APPLICABLE', '6-22 (calc)'],
    ['ABSOLUTE NEUTROPHILS', '3100', '1500-7800 cells/uL'], ['NEUTROPHILS', '55.1', '%'],
  )]);
  assert.equal(r.date, '2021-03-18');
  assert.equal(r.dateUnsure, false);
  assert.equal(r.lab, 'Quest');
  assert.deepEqual([get(r, 'ldl').value, get(r, 'ldl').high, get(r, 'ldl').flag], [111, 100, 'high']);
  assert.deepEqual([get(r, 'hdl').low, get(r, 'hdl').flag], [50, null]);
  assert.equal(get(r, 'buncreat'), undefined); // a range alone is not a result
  assert.deepEqual([get(r, 'neut').value, get(r, 'neut').unit, get(r, 'neutpct').value], [3.1, '10^3/uL', 55.1]);
});

test('metric layout: converts value and range, picks the range for the sex, reads day-first dates', () => {
  const r = parseReport([page(
    ['Sex/Age', 'M / 40'], ['Sample Collection Date : 04/02/2025', 'Report: 23/02/2025'],
    ['1', 'Cholesterol, Total', '總膽固醇', '5.0', 'mmol/L', 'Desirable:<5.2, High:>6.2'],
    ['2', 'Creatinine', '肌酸酐', '110', 'umol/ L', 'Male:64-104 ; Female:49-90'],
    ['3', 'Vitamin B12', '维生素B12', '400', 'pg/mL', '187 - 1059'],
  )]);
  assert.equal(r.date, '2025-02-04');
  assert.deepEqual([get(r, 'chol').value, get(r, 'chol').unit, get(r, 'chol').high], [193.4, 'mg/dL', 201.1]);
  assert.deepEqual([get(r, 'creat').value, get(r, 'creat').flag], [1.244, 'high']);
  assert.equal(get(r, 'b12').value, 400);
});

test('asks when it cannot know', () => {
  const r = parseReport([page(['Date Received 04/02/2025'], ['ALT', '30', 'U/L', 'Male:<50 ; Female:<35'])]);
  assert.deepEqual([r.dateKind, r.dateUnsure, r.needsSex], ['received', true, true]);
  assert.equal(get(r, 'alt').high, null);
  assert.equal(parseReport([page(['Date Received 04/02/2025'], ['ALT', '30', 'U/L', 'Male:<50 ; Female:<35'])], { sex: 'F' }).results[0].high, 35);
  assert.equal(parseReport([[]]).hasText, false);
});

test('urine results do not stand in for blood results', () => {
  const r = parseReport([page(['Urinalysis, Complete'], ['Glucose', '15', 'mg/dL'], ['WBC', '3', '/hpf'], ['Lipid Panel'], ['Triglycerides', '90', 'mg/dL', '0-149'])]);
  assert.deepEqual(r.results.map((x) => x.marker), ['tg']);
});

test('previous results and "less than" values', () => {
  const r = parseReport([page(['Glucose 01', '92', '99 04/01/2020', 'mg/dL', '70-99'], ['Lead', 'Less than', '1', 'ug/dL', '1 - 3.5'], ['hs-CRP', '<0.2', 'mg/L', '<1.0'])]);
  assert.deepEqual([get(r, 'glucose').value, get(r, 'glucose').low], [92, 70]);
  assert.deepEqual([get(r, 'lead').op, get(r, 'lead').value, get(r, 'lead').flag], ['<', 1, null]);
  assert.equal(get(r, 'hscrp').op, '<');
});

test('unknown tests are offered apart, unconvertible units are kept as printed', () => {
  const r = parseReport([page(['Zonulin', '30', 'ng/mL', '0-45'], ['Lipoprotein (a)', '12', 'mg/dL', '<30'])]);
  assert.deepEqual(r.others.map((x) => [x.name, x.value]), [['Zonulin', 30]]);
  assert.deepEqual([get(r, 'lpa').unit, get(r, 'lpa').issues.length], ['mg/dL', 1]);
});

test('ranges and edges', () => {
  assert.equal(flagOf(100, parseRange('<100')), 'high');
  assert.equal(flagOf(100, parseRange('65-100')), null);
  assert.equal(flagOf(0.9, parseRange('High Risk:<1.0')), 'low');
  assert.equal(parseRange('Pre-DM:5.7-6.2; DM:>6.2').hi, 5.7);
  assert.equal(parseRange('Not Estab.'), null);
});

test('names and units', () => {
  assert.equal(normUnit('x10E3/uL'), '10^3/uL');
  assert.equal(normUnit('mIU/L'), 'uIU/mL');
  assert.equal(normUnit('µmol/L'), 'umol/L');
  assert.equal(lookup('AST (SGOT)')[0].id, 'ast');
  assert.equal(Math.round(convert(MARKERS.get('a1c'), 42, 'mmol/mol') * 10) / 10, 6);
});

test('results CSV', () => {
  const [d] = parseResultsCsv('Collected,Lab,Marker,Result as printed,Unit as printed,Range as printed\n2020-01-02,X,"Calcium, total",2.3,mmol/L,2.2-2.6 mmol/L\n');
  assert.deepEqual([d.date, d.results[0].marker, d.results[0].value], ['2020-01-02', 'ca', 9.218]);
});
