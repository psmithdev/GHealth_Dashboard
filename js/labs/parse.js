// Turns the text of a lab report into a list of results. Works from words and
// their positions on the page, so it doesn't depend on one lab's layout:
// a result is a row that starts with a name and is followed by a number.
// No DOM and no network: nothing here can send a report anywhere.
import { MARKERS, lookup, findUnit, normUnit, convert, knowsUnit, tidy } from './markers.js';

// ---------- words → rows → cells ----------
// items: [{ str, x, y, w, size }] for one page, y growing upwards (as in PDF)
export function toRows(items) {
  const words = items.filter((i) => i.str.trim()).sort((a, b) => b.y - a.y || a.x - b.x);
  const rows = [];
  for (const w of words) {
    const row = rows[rows.length - 1];
    if (row && row.y - w.y <= Math.min(3.2, (w.size || 8) * 0.45)) row.words.push(w);
    else rows.push({ y: w.y, words: [w] });
  }
  return rows.map((r) => {
    r.words.sort((a, b) => a.x - b.x);
    const cells = [];
    let end = null;
    for (const w of r.words) {
      const gap = end == null ? Infinity : w.x - end;
      if (gap > (w.size || 8) * 0.9) cells.push(w.str.trim());
      else cells[cells.length - 1] += (gap > (w.size || 8) * 0.12 && !/\s$/.test(cells[cells.length - 1]) ? ' ' : '') + w.str;
      end = w.x + w.w;
    }
    return cells.map((c) => c.replace(/\s+/g, ' ').trim());
  });
}

// ---------- dates ----------
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const DATE_RE = /(\d{4})[/-](\d{1,2})[/-](\d{1,2})|(\d{1,2})[/.](\d{1,2})[/.](\d{4}|\d{2})(?!\d)|(\d{1,2})[- ]([A-Za-z]{3})[a-z]*[- ,]+(\d{4})|([A-Za-z]{3})[a-z]*\.? (\d{1,2}),? (\d{4})/;

const iso = (y, m, d) => {
  const t = new Date(Date.UTC(y, m - 1, d));
  return m >= 1 && m <= 12 && t.getUTCDate() === d ? t.toISOString().slice(0, 10) : null;
};
// dayFirst: true / false when another date in the report settles it, else null
function readDate(text, dayFirst) {
  const m = String(text).match(DATE_RE);
  if (!m) return null;
  if (m[1]) return { date: iso(+m[1], +m[2], +m[3]) };
  if (m[4]) {
    const y = m[6].length === 2 ? 2000 + +m[6] : +m[6];
    const a = +m[4], b = +m[5];
    const df = a > 12 ? true : b > 12 ? false : dayFirst;
    return { date: df ? iso(y, b, a) : iso(y, a, b), unsure: df == null && a !== b };
  }
  const mon = MONTHS.indexOf((m[8] || m[10]).toLowerCase()) + 1;
  return mon ? { date: m[8] ? iso(+m[9], mon, +m[7]) : iso(+m[12], mon, +m[11]) } : null;
}
function slashOrder(text) {
  let day = false, month = false;
  for (const m of text.matchAll(/(?<![\d/])(\d{1,2})\/(\d{1,2})\/(?:\d{4}|\d{2})(?!\d)/g)) {
    if (+m[1] > 12) day = true;
    if (+m[2] > 12) month = true;
  }
  return day === month ? null : day;
}
function findDate(rows, dayFirst) {
  for (const [re, kind] of [[/collect/i, 'collected'], [/received/i, 'received'], [/report(ed|ing)?\b/i, 'reported']]) {
    for (let i = 0; i < rows.length; i++) {
      const line = rows[i].join('  ');
      const at = line.search(re);
      if (at < 0) continue;
      const here = readDate(line.slice(at), dayFirst);
      if (here && here.date) return { ...here, kind };
      // column headings: the date sits under the label
      if (line.length > 160 && kind !== 'collected') continue;
      const below = rows[i + 1] && readDate(rows[i + 1].join('  '), dayFirst);
      if (below && below.date && /date|time|:$|collected$/i.test(line)) return { ...below, kind };
    }
  }
  return { date: null, kind: null };
}

// ---------- reference ranges ----------
// Returns { lo, hi, loIncl, hiIncl } in the printed unit; missing side = null.
export function parseRange(text, sex) {
  let t = String(text || '').replace(/[–—−]/g, '-').replace(/(\d),(?=\d{3})/g, '$1').replace(/>\s*or\s*=/gi, '>=').replace(/<\s*or\s*=/gi, '<=')
    .replace(/≥/g, '>=').replace(/≤/g, '<=').replace(/\(calc\)/gi, '').trim();
  if (!t) return null;
  if (/\b(male|m)\s*:/i.test(t) && /\b(female|f)\s*:/i.test(t)) {
    const m = t.match(sex === 'F' ? /\b(?:female|f)\s*:\s*([^,;]*)/i : /(?:^|[^a-z])(?:male|m)\s*:\s*([^,;]*)/i);
    if (!sex || !m) return null; // two ranges and no way to tell which applies
    t = m[1];
  }
  const parts = t.split(/[;,]/).map((s) => s.trim()).filter((s) => /\d/.test(s));
  const part = parts.find((s) => /optimal|desirable|normal|in range|fast|adult/i.test(s)) || parts[0];
  if (!part) return null;
  const n = '(-?\\d*\\.?\\d+)';
  let m;
  if ((m = part.match(new RegExp(`${n}\\s*-\\s*${n}`)))) {
    if (/pre-?\s*(dm|diab)/i.test(part)) return { lo: null, hi: +m[1], hiIncl: false };
    return +m[1] < +m[2] ? { lo: +m[1], hi: +m[2], loIncl: true, hiIncl: true } : null;
  }
  if ((m = part.match(new RegExp(`(<=?|>=?)\\s*${n}`)))) {
    const v = +m[2], incl = m[1].length === 2, below = m[1][0] === '<';
    // "High risk: <1.0" names the bad side, so the good side is the other one
    if (/high risk|deficien|abnormal/i.test(part)) return below ? { lo: v, hi: null, loIncl: true } : { lo: null, hi: v, hiIncl: true };
    return below ? { lo: null, hi: v, hiIncl: incl } : { lo: v, hi: null, loIncl: incl };
  }
  return null;
}
// 'high' | 'low' | null, compared in the printed unit so rounding can't flip it
export function flagOf(value, r) {
  if (value == null || !r) return null;
  if (r.hi != null && (r.hiIncl ? value > r.hi : value >= r.hi)) return 'high';
  if (r.lo != null && (r.loIncl ? value < r.lo : value <= r.lo)) return 'low';
  return null;
}

// ---------- one row ----------
const VALUE = /^([<>]=?|≤|≥)?\s*(\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?|\.\d+)\s*(?:\*+|H{1,2}|L{1,2}|A|High|Low|Abnormal)?(?:\s+(.*))?$/;
// words some labs print between the name and the number
const VERDICT = /^(in range|optimal|near optimal|normal|low|high|very high|elevated|borderline( high)?|critical( low| high)?|abnormal|above|below|h|l|a|\*+|flag)$/i;
const CJK = /[\u2E80-\u9FFF\uF900-\uFAFF]/; // names repeated in Chinese between the columns
const HEADER = /\b(dob|birth|phone|tel|fax|page|patient|specimen|account|address|age|requisition|client|physician|director|clia|npi|license|passport|street|suite|collected|received|reported|printed|ordered|control|gender|sex|version)\b/i;
// blood names that a urine test also uses: they need the section to tell them apart
const URINE_TOO = new Set(['glucose', 'protein', 'bili', 'wbc', 'rbc', 'alb', 'creat', 'ca', 'na', 'k', 'hgb']);

function readRow(cells) {
  let c = cells.filter((x, i) => x && !(i && CJK.test(x)));
  if (c.length > 1 && /^(\d{1,3}|[*~•-]+)$/.test(c[0])) c = c.slice(1);
  if (!c.length) return null;
  let name = c[0], rest = c.slice(1);
  // "Glucose 92 mg/dL" set as one run of text
  if (!rest.length || !lookup(name).length) {
    const m = name.match(/^(.*?[A-Za-z)%])\s+((?:[<>]=?\s*)?\d[\d.,]*(?:\s+.*)?)$/);
    if (m && lookup(m[1]).length && VALUE.test(m[2])) { name = m[1]; rest = [m[2], ...rest]; }
  }
  let op = null, value = null, tail = [];
  for (let i = 0; i < rest.length; i++) {
    if (/^less (than|then)$/i.test(rest[i])) { op = '<'; continue; }
    if (/^greater (than|then)$/i.test(rest[i])) { op = '>'; continue; }
    if (VERDICT.test(rest[i])) continue;
    const m = rest[i].replace(/^\*+/, '').match(VALUE);
    if (!m) return null; // words where the number should be: not a numeric result
    if (m[3] && !findUnit(m[3]) && !/^(final|high|low|normal|h|l|a)\b/i.test(m[3])) return null;
    if (m[1]) op = m[1].replace('≤', '<=').replace('≥', '>=');
    value = Number(m[2].replace(/,/g, ''));
    tail = [m[3] || '', ...rest.slice(i + 1)].filter(Boolean);
    break;
  }
  if (value == null) return null;
  // current LabCorp layout: "previous result and date" sits before the unit
  tail = tail.filter((t, i) => !(DATE_RE.test(t) || (/^[<>]?[\d.]+$/.test(t) && tail[i + 1] && DATE_RE.test(tail[i + 1]))));
  if (tail.length && /^(\d{2}|[A-Z]{2,3}\d?)$/.test(tail[tail.length - 1])) tail.pop(); // the performing lab's code
  let unit = '', printedUnit = '';
  const range = [];
  for (const t of tail) {
    if (VERDICT.test(t)) continue;
    const u = !unit && findUnit(t);
    if (u) { unit = u.unit; printedUnit = u.printed; if (/\d/.test(u.rest)) range.push(u.rest); } else if (/\d/.test(t)) range.push(t);
  }
  return { name, op, value, unit, printedUnit, range: range.join(' ').trim() };
}

// Builds a stored result from what a row printed. `marker` may be null.
export function makeResult(marker, row, sex) {
  const r = parseRange(row.range, sex);
  const flag = row.op ? null : flagOf(row.value, r);
  const issues = [];
  let unit = row.unit;
  let conv = (v) => v;
  if (marker) {
    if (!unit) { unit = marker.unit; if (marker.unit !== 'ratio') issues.push(`No unit was printed. Assumed ${marker.unit}.`); }
    if (knowsUnit(marker, unit)) { const u = unit; conv = (v) => convert(marker, v, u); unit = marker.unit; } else {
      issues.push(`Printed in ${unit}, which doesn't convert to ${marker.unit}. Kept as printed, on its own chart.`);
    }
  }
  return {
    marker: marker ? marker.id : null,
    name: marker ? marker.name : row.name.replace(/^[*~•\s-]+/, ''),
    group: marker ? marker.group : 'Other',
    op: row.op || null,
    value: tidy(conv(row.value)),
    unit,
    low: r && r.lo != null ? tidy(conv(r.lo)) : null,
    high: r && r.hi != null ? tidy(conv(r.hi)) : null,
    flag,
    printed: { name: row.name, value: `${row.op || ''}${row.value}`, unit: row.printedUnit || row.unit, range: row.range },
    issues,
  };
}

// ---------- the whole report ----------
const LABS = [[/quest\s+diagnostics/i, 'Quest'], [/lab\s?corp|laboratory corporation of america/i, 'LabCorp'], [/randox/i, 'Randox'],
  [/lab e express/i, 'Lab E Express'], [/lablink/i, 'LabLink'], [/bioreference/i, 'BioReference'], [/sonora quest/i, 'Sonora Quest'],
  [/mayo clinic laborator/i, 'Mayo Clinic Laboratories'], [/arup laborator/i, 'ARUP']];

// opts.sex: 'M' or 'F', for a report that prints separate ranges but not the sex
export function parseReport(pages, opts = {}) {
  const rows = pages.flatMap(toRows).filter((r) => r.length);
  const text = rows.map((r) => r.join('  ')).join('\n');
  const dayFirst = slashOrder(text);
  const when = findDate(rows, dayFirst);
  const sm = text.match(/\b(?:gender|sex(?:\s*\/\s*age)?)\s*:?\s*(male|female|m|f)\b/i);
  const sa = text.match(/(?:^|\s)([MF])\s*\/\s*\d{1,3}(?:\s|$)/m); // "Sex/Age: M / 34", when the two print on different lines
  const sex = opts.sex || (sm ? sm[1][0].toUpperCase() : sa ? sa[1] : null);
  const lab = LABS.map(([re, n]) => [text.search(re), n]).filter(([i]) => i >= 0).sort((a, b) => a[0] - b[0]).map(([, n]) => n)[0] || '';

  const results = new Map(), others = new Map();
  let urine = false;
  rows.forEach((cells, i) => {
    const line = cells.join(' ');
    const row = readRow(cells);
    if (!row) {
      if (/urin|microscopic/i.test(line) && line.length < 80) urine = true;
      else if (urine && cells.length <= 2 && /\b(cbc|metabolic|lipid|thyroid|iron|vitamin|hormone|blood count)\b/i.test(line)) urine = false;
      return;
    }
    if (/\burin/i.test(row.name)) return;
    if (!row.range && rows[i + 1]) { // "Reference range: 65-99 mg/dL" on the next line
      const m = rows[i + 1].join(' ').match(/^reference (?:range|interval)\s*:?\s*(.*)$/i);
      if (m) {
        const u = findUnit(m[1]);
        row.range = u ? u.rest : m[1];
        if (u && !row.unit) { row.unit = u.unit; row.printedUnit = u.printed; }
      }
    }
    const cands = lookup(row.name);
    const marker = cands.find((m) => row.unit && knowsUnit(m, row.unit)) || cands[0] || null;
    if (marker) {
      if (urine) {
        if (URINE_TOO.has(marker.id)) return;
        urine = false;
      }
      const res = makeResult(marker, row, sex);
      const prev = results.get(marker.id);
      // labs repeat a result under several headings; two different numbers need a look
      if (!prev) results.set(marker.id, res);
      else if (prev.printed.value !== res.printed.value && !prev.issues.some((s) => s.startsWith('Printed again'))) prev.issues.push(`Printed again as ${res.printed.value} ${res.printed.unit}`.trim() + '.');
      return;
    }
    if (urine || !row.unit || HEADER.test(row.name) || !/[A-Za-z]{2}/.test(row.name) || row.name.length > 60 || /[•:]/.test(row.name)) return;
    if (!others.has(row.name)) others.set(row.name, makeResult(null, row, sex));
  });
  return {
    date: when.date, dateKind: when.kind, dateUnsure: !!when.unsure, lab, sex,
    results: [...results.values()], others: [...others.values()],
    hasText: text.length > 40,
    needsSex: !sex && /\b(male|m)\s*:\s*[<>]?\s*\d/i.test(text) && /\b(female|f)\s*:\s*[<>]?\s*\d/i.test(text),
  };
}

// ---------- results spreadsheet (this page's own CSV, or a hand-made one) ----------
export function parseCsv(text) {
  const rows = [[]];
  let cell = '', q = false;
  const s = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (q) {
      if (ch === '"' && s[i + 1] === '"') { cell += '"'; i++; } else if (ch === '"') q = false; else cell += ch;
    } else if (ch === '"') q = true;
    else if (ch === ',') { rows[rows.length - 1].push(cell); cell = ''; } else if (ch === '\n') { rows[rows.length - 1].push(cell.replace(/\r$/, '')); cell = ''; rows.push([]); } else cell += ch;
  }
  rows[rows.length - 1].push(cell);
  return rows.filter((r) => r.some((c) => c.trim()));
}
export function parseResultsCsv(text) {
  const [head, ...rows] = parseCsv(text);
  const col = (re) => head.findIndex((h) => re.test(h.trim()));
  const at = { date: col(/^(collected|date)$/i), lab: col(/^lab$/i), name: col(/^marker$/i), value: col(/^result as printed$/i), unit: col(/^unit as printed$/i), range: col(/^range as printed$/i) };
  if (at.date < 0 || at.name < 0 || at.value < 0 || at.unit < 0) return null;
  const draws = new Map();
  for (const r of rows) {
    const d = readDate(r[at.date], null);
    const vm = String(r[at.value]).trim().match(/^([<>]=?)?\s*(-?[\d.]+)$/);
    if (!d || !d.date || !vm) continue;
    const row = { name: r[at.name], op: vm[1] || null, value: +vm[2], unit: normUnit(r[at.unit]), printedUnit: r[at.unit], range: at.range < 0 ? '' : r[at.range] };
    // the range column may repeat the unit and carry a note ("low if <1.0 mmol/L")
    const u = findUnit(row.range);
    if (u) row.range = u.rest;
    row.range = row.range.replace(/^low if/i, 'High risk:').replace(/^pre-diabetes/i, 'Pre-DM:');
    const cands = lookup(row.name);
    const marker = cands.find((m) => knowsUnit(m, row.unit)) || cands[0] || null;
    if (!draws.has(d.date)) draws.set(d.date, { date: d.date, dateKind: 'collected', lab: at.lab < 0 ? '' : r[at.lab], results: [], others: [], hasText: true });
    draws.get(d.date).results.push(makeResult(marker, row, 'M'));
  }
  return [...draws.values()];
}
export { MARKERS };
