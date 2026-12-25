// Reads the files a person drops on the Labs page. Everything happens in this
// tab: pdf.js is served from this site and gets the bytes, never a URL.
import { parseReport, parseResultsCsv, parseCsv } from './parse.js';

let pdfjs = null;
async function loadPdfjs() {
  if (!pdfjs) {
    pdfjs = await import('../../vendor/pdfjs/pdf.min.js');
    pdfjs.GlobalWorkerOptions.workerSrc = new URL('../../vendor/pdfjs/pdf.worker.min.js', import.meta.url).href;
  }
  return pdfjs;
}

async function pdfPages(buf) {
  const lib = await loadPdfjs();
  const task = lib.getDocument({ data: new Uint8Array(buf), isEvalSupported: false, verbosity: 0 });
  try {
    const doc = await task.promise;
    const pages = [];
    for (let i = 1; i <= doc.numPages; i++) {
      const text = await (await doc.getPage(i)).getTextContent();
      pages.push(text.items
        .filter((t) => t.str && Math.abs(t.transform[1]) < 0.1) // skip sideways text
        .map((t) => ({ str: t.str, x: t.transform[4], y: t.transform[5], w: t.width, size: Math.hypot(t.transform[2], t.transform[3]) })));
    }
    return pages;
  } finally { task.destroy(); }
}

// ---------- Whoop export ----------
// Pull one named file out of a zip, using the browser's own inflate.
async function unzipOne(buf, nameRe) {
  const v = new DataView(buf);
  let e = buf.byteLength - 22;
  while (e >= 0 && v.getUint32(e, true) !== 0x06054b50) e--;
  if (e < 0) throw new Error('This zip file is damaged.');
  let p = v.getUint32(e + 16, true);
  for (let n = v.getUint16(e + 10, true); n > 0; n--) {
    const method = v.getUint16(p + 10, true), size = v.getUint32(p + 20, true);
    const nl = v.getUint16(p + 28, true), xl = v.getUint16(p + 30, true), cl = v.getUint16(p + 32, true);
    const at = v.getUint32(p + 42, true);
    const name = new TextDecoder().decode(new Uint8Array(buf, p + 46, nl));
    if (nameRe.test(name)) {
      const start = at + 30 + v.getUint16(at + 26, true) + v.getUint16(at + 28, true);
      const raw = new Blob([new Uint8Array(buf, start, size)]);
      if (method === 0) return raw.text();
      if (method !== 8) throw new Error('This zip file uses a compression this page can’t open.');
      return new Response(raw.stream().pipeThrough(new DecompressionStream('deflate-raw'))).text();
    }
    p += 46 + nl + xl + cl;
  }
  return null;
}

// Whoop's physiological_cycles.csv → one row per day, dated by the morning you
// woke up. Journal entries and workouts in the export are never opened.
export function parseWhoop(text) {
  const [head, ...rows] = parseCsv(text);
  const col = (s) => head.findIndex((h) => h.trim().toLowerCase().startsWith(s));
  const at = { start: col('cycle start'), wake: col('wake onset'), rhr: col('resting heart rate'), hrv: col('heart rate variability'), asleep: col('asleep duration'), rr: col('respiratory rate'), spo2: col('blood oxygen') };
  if (at.start < 0 || at.rhr < 0 || at.hrv < 0) return null;
  const num = (r, i) => (i < 0 || r[i] == null || r[i].trim() === '' || !Number.isFinite(+r[i]) ? null : +r[i]);
  const days = new Map();
  for (const r of rows) {
    const date = String((at.wake >= 0 && r[at.wake]) || r[at.start]).slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || days.has(date)) continue;
    const d = { date, rhr: num(r, at.rhr), hrv: num(r, at.hrv), sleep: num(r, at.asleep), rr: num(r, at.rr), spo2: num(r, at.spo2) };
    if (d.rhr != null || d.hrv != null || d.sleep != null) days.set(date, d);
  }
  return [...days.values()].sort((a, b) => (a.date < b.date ? -1 : 1));
}

// → { reports: [...] } or { whoop: [...] }
export async function readFile(file) {
  const buf = await file.arrayBuffer();
  const sig = String.fromCharCode(...new Uint8Array(buf.slice(0, 5)));
  if (sig.startsWith('%PDF') || /\.pdf$/i.test(file.name)) {
    let pages;
    try { pages = await pdfPages(buf); } catch (e) {
      throw new Error(e && e.name === 'PasswordException'
        ? 'This PDF has a password. Save a copy without one, then add that.'
        : 'This PDF couldn’t be opened. It may be damaged.');
    }
    return { reports: [{ ...parseReport(pages), pages, file }] };
  }
  if (sig.startsWith('PK')) {
    const csv = await unzipOne(buf, /(^|\/)physiological_cycles\.csv$/i);
    const whoop = csv && parseWhoop(csv);
    if (!whoop) throw new Error('This zip isn’t a Whoop export (no physiological_cycles.csv inside).');
    return { whoop };
  }
  const text = new TextDecoder().decode(buf);
  const reports = /\.csv$/i.test(file.name) ? parseResultsCsv(text) : null;
  if (reports && reports.length) return { reports };
  const whoop = /\.csv$/i.test(file.name) ? parseWhoop(text) : null;
  if (whoop) return { whoop };
  throw new Error('This page reads lab report PDFs, its own results CSV, and Whoop export zips.');
}
