// Check-in records. An untapped habit has no entry, so `true` always means
// "done" and anything else on a logged day means "not done".
export const ENERGY = ['Very low', 'Low', 'OK', 'Good', 'Great'];

// Only generic defaults here: personal lists belong in storage, not in code.
export const defaultItems = () => ({
  habits: [
    { id: 'gym', name: 'Gym' },
    { id: 'sauna', name: 'Sauna' },
    { id: 'red-light', name: 'Red light' },
  ],
  supplements: [],
});

export const emptyDay = (date) => ({
  date, updatedAt: 0, habits: {}, supplements: {}, energy: null, note: '',
});

const anyOn = (o) => Object.values(o || {}).some(Boolean);
// A day with nothing entered is "not logged", which is different from "did nothing".
export const isLogged = (d) => !!d && (anyOn(d.habits) || anyOn(d.supplements) || d.energy != null || !!d.note);

// Items to show for a day: the active ones, plus removed ones this day has ticked.
export const visibleItems = (list, ticks) => list.filter((it) => !it.removed || ticks[it.id]);

// Apply the edit form's rows [{id?, name}] to a list. Ids never change or get
// reused, so a rename keeps history; dropped items are only marked removed.
export function applyEdits(list, rows, newId) {
  const kept = new Map(rows.filter((r) => r.id && r.name.trim()).map((r) => [r.id, r.name.trim()]));
  const out = list.map((it) => {
    if (it.removed) return it;
    return kept.has(it.id) ? { ...it, name: kept.get(it.id) } : { ...it, removed: true };
  });
  for (const r of rows) {
    const name = r.name.trim();
    if (r.id || !name) continue;
    // adding back something removed earlier picks its history up again
    const old = out.find((it) => it.removed && it.name.toLowerCase() === name.toLowerCase());
    if (old) { delete old.removed; old.name = name; } else out.push({ id: newId(), name });
  }
  return out;
}

export function csvTable(days, items) {
  const cols = ['habits', 'supplements'].flatMap((kind) => items[kind].map((it) => ({ kind, it })));
  return {
    head: ['date', ...cols.map((c) => c.it.name), 'energy (1-5)', 'note'],
    rows: days.filter(isLogged).map((d) => [
      d.date, ...cols.map((c) => (d[c.kind][c.it.id] ? 1 : 0)), d.energy, d.note,
    ]),
  };
}
