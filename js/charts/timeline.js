import { E, M, frame, drawYAxis, emptyNote, makeTip, tipTitle, tipRow, fmtNum, yScale } from './core.js';

const DAY = 86400000;
const ms = (iso) => Date.parse(iso + 'T00:00:00Z');
const fullDate = (iso) => new Date(iso + 'T00:00:00').toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });

// Ticks on year or month starts, whichever leaves room for the labels.
function dateTicks(from, to, width) {
  const want = Math.max(2, Math.floor(width / 70));
  const months = (to - from) / (30.44 * DAY);
  const step = [1, 2, 3, 6, 12, 24, 36, 60, 120].find((s) => months / s <= want) || 120;
  const out = [];
  const d = new Date(from);
  let m = d.getUTCFullYear() * 12 + d.getUTCMonth();
  for (m = Math.ceil(m / step) * step; ; m += step) {
    const t = Date.UTC(Math.floor(m / 12), m % 12, 1);
    if (t > to) break;
    if (t < from) continue;
    const at = new Date(t);
    out.push([t, step >= 12 ? String(at.getUTCFullYear())
      : at.toLocaleDateString(undefined, { month: 'short', timeZone: 'UTC', ...(m % 12 === 0 || !out.length ? { year: 'numeric' } : {}) })]);
  }
  return out;
}

// A chart with a true time axis, for readings at uneven intervals.
// series: [{ name, color, points: [{ date, value, ... }], dots, maxGapDays }]
//   a point may carry flag 'high' | 'low', drawn as a triangle pointing that way
// band: [{ date, low, high }] the normal range in force at each reading
// marks: dates to rule across the plot (blood draws)
export function timeline(container, { from, to, series, band = [], marks = [], fmt = (v) => fmtNum(v), unit = '', height = 170, tipExtra = null, label = 'Chart' }) {
  const inView = (p) => p.value != null && p.date >= from && p.date <= to;
  const shown = series.map((s) => ({ ...s, points: s.points.filter(inView) }));
  const all = shown.flatMap((s) => s.points.map((p) => ({ ...p, s }))).sort((a, b) => (a.date < b.date ? -1 : 1));
  if (!all.length) return emptyNote(container, 'Nothing recorded in this period.');
  const { svg, pw, ph } = frame(container, height);
  svg.setAttribute('aria-label', label);
  const tip = makeTip(container);
  const bands = band.filter((b) => b.date >= from && b.date <= to);
  const scale = yScale([...all.map((p) => p.value), ...bands.flatMap((b) => [b.low, b.high])]);
  if (scale.lo < 0 && all.every((p) => p.value >= 0)) { // nothing here goes below zero
    scale.lo = 0;
    scale.ticks = scale.ticks.filter((t) => t >= 0);
    if (scale.ticks[0] !== 0) scale.ticks.unshift(0);
  }
  const t0 = ms(from), t1 = Math.max(ms(to), t0 + DAY);
  const X = (iso) => M.l + 8 + ((ms(iso) - t0) / (t1 - t0)) * (pw - 16);
  const Y = (v) => M.t + ph - ((v - scale.lo) / (scale.hi - scale.lo)) * ph;

  // the range each lab printed, held from halfway to its neighbours
  bands.forEach((b, i) => {
    if (b.low == null && b.high == null) return;
    const x0 = i ? (X(bands[i - 1].date) + X(b.date)) / 2 : M.l;
    const x1 = i < bands.length - 1 ? (X(b.date) + X(bands[i + 1].date)) / 2 : M.l + pw;
    const top = b.high == null ? M.t : Y(b.high), bot = b.low == null ? M.t + ph : Y(b.low);
    E('rect', { x: x0, y: top, width: Math.max(0, x1 - x0), height: Math.max(0, bot - top), class: 'range-band' }, svg);
  });
  drawYAxis(svg, scale, ph, pw, fmt);
  for (const [t, text] of dateTicks(t0, t1, pw)) {
    const x = M.l + 8 + ((t - t0) / (t1 - t0)) * (pw - 16);
    if (x > M.l + pw - 12) continue;
    E('text', { x, y: M.t + ph + 16, 'text-anchor': x < M.l + 20 ? 'start' : 'middle', class: 'axis-text' }, svg).textContent = text;
  }
  for (const d of marks) if (d >= from && d <= to) E('line', { x1: X(d), x2: X(d), y1: M.t, y2: M.t + ph, class: 'draw-line' }, svg);

  for (const s of shown) {
    let d = '', prev = null;
    for (const p of s.points) {
      const gap = prev && s.maxGapDays && ms(p.date) - ms(prev.date) > s.maxGapDays * DAY;
      d += `${!prev || gap ? 'M' : 'L'}${X(p.date).toFixed(1)},${Y(p.value).toFixed(1)}`;
      prev = p;
    }
    E('path', { d, fill: 'none', style: `stroke:${s.color};stroke-width:2;stroke-linejoin:round;stroke-linecap:round` }, svg);
    if (!s.dots) continue;
    for (const p of s.points) {
      const x = X(p.date), y = Y(p.value);
      if (p.flag) {
        const k = p.flag === 'high' ? -1 : 1;
        E('path', { d: `M${x - 6},${y - 4.5 * k}H${x + 6}L${x},${y + 6 * k}Z`, class: 'flag-mark' }, svg);
      } else E('circle', { cx: x, cy: y, r: 4.5, style: `fill:${s.color};stroke:var(--surface);stroke-width:2` }, svg);
    }
  }

  const cross = E('line', { y1: M.t, y2: M.t + ph, class: 'crosshair', style: 'display:none' }, svg);
  const dot = E('circle', { r: 4.5, style: 'display:none;stroke:var(--surface);stroke-width:2' }, svg);
  let cur = all.length - 1;
  const showAt = (i) => {
    cur = i;
    const p = all[i], x = X(p.date);
    cross.setAttribute('x1', x); cross.setAttribute('x2', x); cross.style.display = '';
    dot.setAttribute('cx', x); dot.setAttribute('cy', Y(p.value));
    dot.style.fill = p.s.color; dot.style.display = p.flag ? 'none' : '';
    tip.show(x, M.t + 8, (el) => {
      tipTitle(el, p.title || fullDate(p.date));
      tipRow(el, { color: p.s.color, value: `${p.op || ''}${fmt(p.value)}${unit ? ' ' + unit : ''}`, name: shown.length > 1 || !p.s.dots ? p.s.name : undefined });
      if (tipExtra) for (const line of tipExtra(p)) tipRow(el, { value: '', name: line });
    });
  };
  const hide = () => { cross.style.display = 'none'; dot.style.display = 'none'; tip.hide(); };
  const hit = E('rect', { x: M.l, y: M.t, width: pw, height: ph, fill: 'transparent', tabindex: 0, class: 'bar-hit', 'aria-label': `${label}: use arrow keys to inspect values` }, svg);
  hit.addEventListener('pointermove', (ev) => {
    const px = ev.clientX - svg.getBoundingClientRect().left;
    let best = 0;
    all.forEach((p, i) => { if (Math.abs(X(p.date) - px) < Math.abs(X(all[best].date) - px)) best = i; });
    showAt(best);
  });
  hit.addEventListener('pointerleave', hide);
  hit.addEventListener('focus', () => showAt(cur));
  hit.addEventListener('blur', hide);
  hit.addEventListener('keydown', (ev) => {
    if (ev.key !== 'ArrowLeft' && ev.key !== 'ArrowRight') return;
    ev.preventDefault();
    showAt(Math.max(0, Math.min(all.length - 1, cur + (ev.key === 'ArrowLeft' ? -1 : 1))));
  });
}
