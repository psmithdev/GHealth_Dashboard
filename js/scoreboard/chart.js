// A small trend: readings placed by date, with the target as a dashed line.
import { E, makeTip, tipTitle, tipRow, niceStep } from '../charts/core.js';
import { parseIso } from '../app/util.js';

const H = 120;

// points: [{ date, value, value2?, month }]; targets: [number]
export function trend(box, { points, targets, fmt, unit, names, label }) {
  box.replaceChildren();
  const w = Math.max(box.clientWidth, 200);
  const svg = E('svg', { width: w, height: H, viewBox: `0 0 ${w} ${H}`, role: 'img', 'aria-label': label }, box);
  const lines = points[0].value2 == null ? ['value'] : ['value', 'value2'];
  const PAD = { t: 16, r: 12, b: lines.length > 1 ? 34 : 20, l: 12 };
  const all = [...points.flatMap((p) => lines.map((k) => p[k])), ...targets];
  const lo = Math.min(...all), hi = Math.max(...all), span = hi - lo || niceStep(hi / 10);
  const times = points.map((p) => +parseIso(p.date));
  const t0 = times[0], t1 = times.at(-1);
  const X = (t) => (t1 === t0 ? w / 2 : PAD.l + ((t - t0) / (t1 - t0)) * (w - PAD.l - PAD.r));
  const Y = (v) => PAD.t + (1 - (v - lo) / span) * (H - PAD.t - PAD.b);

  for (const t of targets) {
    E('line', { x1: PAD.l, x2: w - PAD.r, y1: Y(t), y2: Y(t), class: 'sb-target' }, svg);
  }
  const when = (p) => parseIso(p.date).toLocaleDateString(undefined, p.month ? { month: 'short', year: 'numeric' } : { month: 'short', day: 'numeric', year: 'numeric' });
  E('text', { x: PAD.l, y: H - 4, class: 'axis-text' }, svg).textContent = points.length > 1 ? when(points[0]) : '';
  E('text', { x: points.length > 1 ? w - PAD.r : w / 2, y: H - 4, 'text-anchor': points.length > 1 ? 'end' : 'middle', class: 'axis-text' }, svg).textContent = when(points.at(-1));
  for (const k of lines) {
    E('path', { d: points.map((p, i) => `${i ? 'L' : 'M'}${X(times[i]).toFixed(1)},${Y(p[k]).toFixed(1)}`).join(''), fill: 'none', style: 'stroke:var(--accent);stroke-width:2;stroke-linejoin:round;stroke-linecap:round' }, svg);
    points.forEach((p, i) => {
      if (points.length > 15 && i < points.length - 1) return;
      E('circle', { cx: X(times[i]), cy: Y(p[k]), r: 4, style: 'fill:var(--accent);stroke:var(--surface);stroke-width:2' }, svg);
    });
  }

  // on top of the lines; below the target, unless it sits near the dates
  for (const t of targets) {
    E('text', { x: PAD.l, y: Y(t) + (Y(t) < H / 2 || lines.length > 1 ? 13 : -5), class: 'axis-text' }, svg).textContent = `Target ${fmt(t)}`;
  }

  const tip = makeTip(box);
  const cross = E('line', { y1: PAD.t, y2: H - PAD.b, class: 'crosshair', style: 'display:none' }, svg);
  let at = points.length - 1;
  const showAt = (i) => {
    at = i;
    cross.setAttribute('x1', X(times[i])); cross.setAttribute('x2', X(times[i])); cross.style.display = '';
    tip.show(X(times[i]), PAD.t, (el) => {
      tipTitle(el, when(points[i]) + (points[i].month ? ' average' : ''));
      lines.forEach((k, n) => tipRow(el, { color: 'var(--accent)', value: `${fmt(points[i][k])} ${unit}`.trim(), name: names && names[n] }));
      targets.forEach((t) => tipRow(el, { value: fmt(t), name: 'target' }));
    });
  };
  const hide = () => { cross.style.display = 'none'; tip.hide(); };
  const hit = E('rect', { x: 0, y: 0, width: w, height: H, fill: 'transparent', tabindex: 0, class: 'bar-hit', 'aria-label': `${label}. Use the arrow keys to read values.` }, svg);
  hit.addEventListener('pointermove', (ev) => {
    const x = ev.clientX - svg.getBoundingClientRect().left;
    showAt(times.reduce((best, t, i) => (Math.abs(X(t) - x) < Math.abs(X(times[best]) - x) ? i : best), 0));
  });
  hit.addEventListener('pointerleave', hide);
  hit.addEventListener('focus', () => showAt(at));
  hit.addEventListener('blur', hide);
  hit.addEventListener('keydown', (ev) => {
    const step = { ArrowLeft: -1, ArrowRight: 1 }[ev.key];
    if (!step) return;
    ev.preventDefault();
    showAt(Math.max(0, Math.min(points.length - 1, at + step)));
  });
}
