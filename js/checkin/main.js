import { $, isoDate, addDays, parseIso, downloadCsv } from '../app/util.js';
import { THEME_KEY } from '../app/constants.js';
import { siteStorage, memoryStorage, REPLACED } from './storage.js';
import { ENERGY, defaultItems, emptyDay, isLogged, visibleItems, applyEdits, csvTable } from './model.js';

const demo = new URLSearchParams(location.search).has('demo');
const todayIso = () => isoDate(new Date());
const shift = (iso, n) => isoDate(addDays(parseIso(iso), n));

let storage = siteStorage;
let items = defaultItems();
let today = todayIso();
let day = emptyDay(today);
let week = new Map(); // date -> day, for the strip
let opening = 0; // ignores a slow load once another day was opened

function el(tag, props = {}, ...kids) {
  const n = Object.assign(document.createElement(tag), props);
  n.append(...kids);
  return n;
}
function error(msg) {
  $('#ci-error').textContent = msg || '';
  $('#ci-error').classList.toggle('hidden', !msg);
}
const status = (msg) => { $('#ci-status').textContent = msg; };

// ---------- rendering ----------
function renderHead() {
  $('#day-title').textContent = day.date === today ? 'Today'
    : day.date === shift(today, -1) ? 'Yesterday'
      : parseIso(day.date).toLocaleDateString(undefined, { weekday: 'long' });
  $('#day-date').textContent = parseIso(day.date)
    .toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
  $('#day-next').disabled = day.date >= today;
  $('#ci-week').replaceChildren(...[-6, -5, -4, -3, -2, -1, 0].map((n) => {
    const date = shift(today, n);
    const d = parseIso(date);
    const logged = isLogged(week.get(date));
    const b = el('button', { className: 'ci-weekday' },
      el('span', { textContent: d.toLocaleDateString(undefined, { weekday: 'narrow' }) }),
      el('span', { className: 'ci-daynum' + (logged ? ' logged' : ''), textContent: d.getDate() }));
    b.setAttribute('aria-label', `${d.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })}, ${logged ? 'logged' : 'not logged'}`);
    if (date === day.date) b.setAttribute('aria-current', 'date');
    b.addEventListener('click', () => openDay(date));
    return b;
  }));
}

function toggleButton(kind, it) {
  const b = el('button', { className: 'ci-toggle' },
    el('span', { className: 'ci-check', textContent: '✓' }), el('span', { textContent: it.name }));
  b.lastChild.className = 'ci-name';
  b.firstChild.setAttribute('aria-hidden', 'true');
  b.setAttribute('aria-pressed', String(!!day[kind][it.id]));
  b.addEventListener('click', () => {
    if (day[kind][it.id]) delete day[kind][it.id];
    else day[kind][it.id] = true;
    b.setAttribute('aria-pressed', String(!!day[kind][it.id]));
    syncAllButton();
    save();
  });
  return b;
}

const activeSupps = () => items.supplements.filter((it) => !it.removed);
function syncAllButton() {
  const list = activeSupps();
  $('#supps-all').classList.toggle('hidden', list.length < 2 || list.every((it) => day.supplements[it.id]));
}

function renderDay() {
  renderHead();
  $('#ci-habits').replaceChildren(...visibleItems(items.habits, day.habits).map((it) => toggleButton('habits', it)));
  const supps = visibleItems(items.supplements, day.supplements).map((it) => toggleButton('supplements', it));
  if (!supps.length) {
    const add = el('button', { className: 'link-btn', textContent: '+ Add what you take' });
    add.addEventListener('click', () => openItems('supplements'));
    supps.push(add);
  }
  $('#ci-supps').replaceChildren(...supps);
  syncAllButton();
  $('#ci-energy').replaceChildren(...ENERGY.map((name, i) => {
    const b = el('button', { className: 'ci-level' },
      el('strong', { textContent: i + 1 }), el('span', { textContent: name }));
    b.setAttribute('aria-pressed', String(day.energy === i + 1));
    b.addEventListener('click', () => {
      day.energy = day.energy === i + 1 ? null : i + 1; // tap again to clear
      [...$('#ci-energy').children].forEach((c, j) => c.setAttribute('aria-pressed', String(day.energy === j + 1)));
      save();
    });
    return b;
  }));
  $('#ci-note').value = day.note;
}

// ---------- loading and saving ----------
async function openDay(date) {
  flushNote();
  const mine = ++opening;
  try {
    await saves; // or the read below could miss what was just tapped
    const from = shift(today, -6);
    const [recent, picked] = await Promise.all([
      storage.getDays(from, today),
      date < from ? storage.getDays(date, date) : null,
    ]);
    if (mine !== opening) return;
    week = new Map(recent.map((d) => [d.date, d]));
    day = { ...emptyDay(date), ...(picked ? picked[0] : week.get(date)) };
    status('');
    error('');
    renderDay();
  } catch {
    if (mine === opening) error("Couldn't load your check-ins. Check your connection and try again.");
  }
}

let saves = Promise.resolve(); // one at a time, so an older save can't land last
let saveNo = 0;
function save() {
  const mine = ++saveNo;
  day.updatedAt = Math.max(Date.now(), day.updatedAt + 1); // a slow clock must not lose to the version it edits
  const copy = structuredClone(day);
  week.set(copy.date, copy);
  renderHead();
  status('Saving…');
  saves = saves.then(() => storage.putDay(copy)).then(
    (msg) => {
      if (mine !== saveNo) return;
      error('');
      if (msg === REPLACED) openDay(day.date).then(() => status(msg));
      else status(msg);
    },
    () => { status(''); error("That didn't save. Your next tap will try again."); },
  );
}

let noteTimer = null;
function flushNote() {
  if (noteTimer == null) return;
  clearTimeout(noteTimer);
  noteTimer = null;
  day.note = $('#ci-note').value.trim();
  save();
}
$('#ci-note').addEventListener('input', () => {
  clearTimeout(noteTimer);
  noteTimer = setTimeout(flushNote, 600);
});
$('#ci-note').addEventListener('blur', flushNote);

$('#supps-all').addEventListener('click', () => {
  for (const it of activeSupps()) day.supplements[it.id] = true;
  renderDay();
  save();
});
$('#day-prev').addEventListener('click', () => openDay(shift(day.date, -1)));
$('#day-next').addEventListener('click', () => { if (day.date < today) openDay(shift(day.date, 1)); });

// Phones keep the page alive for days: on return, pick up other devices' edits,
// and move on to the new day if it was left open on the old "today".
document.addEventListener('visibilitychange', async () => {
  if (document.hidden) { flushNote(); return; }
  if ($('#items-dialog').open) return;
  const wasToday = day.date === today;
  today = todayIso();
  try { items = (await storage.getItems()) || items; } catch { /* keep the lists on screen */ }
  openDay(wasToday ? today : day.date);
});

// ---------- editing the lists ----------
function editRow(it = { name: '' }) {
  const input = el('input', { type: 'text', value: it.name, maxLength: 60 });
  input.dataset.id = it.id || '';
  input.setAttribute('aria-label', it.name || 'New item');
  const rm = el('button', { type: 'button', className: 'ci-remove', textContent: '×' });
  rm.setAttribute('aria-label', `Remove ${it.name || 'item'}`);
  const row = el('div', { className: 'ci-edit-row' }, input, rm);
  rm.addEventListener('click', () => row.remove());
  return row;
}
function addRow(kind) {
  const row = editRow();
  $(`#edit-${kind}`).append(row);
  row.firstChild.focus();
}
function openItems(addTo) {
  for (const kind of ['habits', 'supplements']) {
    $(`#edit-${kind}`).replaceChildren(...items[kind].filter((it) => !it.removed).map(editRow));
  }
  $('#items-dialog').showModal();
  if (addTo) addRow(addTo);
}
$('#btn-items').addEventListener('click', () => openItems());
$('#items-cancel').addEventListener('click', () => $('#items-dialog').close());
for (const b of document.querySelectorAll('[data-add]')) b.addEventListener('click', () => addRow(b.dataset.add));
$('#items-form').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const next = {};
  for (const kind of ['habits', 'supplements']) {
    const rows = [...$(`#edit-${kind}`).querySelectorAll('input')].map((i) => ({ id: i.dataset.id, name: i.value }));
    next[kind] = applyEdits(items[kind], rows, () => crypto.randomUUID());
  }
  $('#items-dialog').close();
  try {
    const msg = await storage.putItems(next);
    items = next;
    error('');
    status(msg);
    renderDay();
  } catch {
    error("Your lists didn't save. Try again.");
  }
});

$('#btn-csv').addEventListener('click', async () => {
  flushNote();
  await saves;
  try {
    const { head, rows } = csvTable(await storage.getDays(shift(today, -3650), today), items);
    if (!rows.length) { status('Nothing logged yet.'); return; }
    downloadCsv(`check-ins-to-${today}.csv`, head, rows);
  } catch {
    error("Couldn't load your check-ins. Check your connection and try again.");
  }
});

// ---------- boot ----------
function demoStorage() {
  const it = defaultItems();
  it.supplements = ['A', 'B', 'C'].map((x) => ({ id: x, name: `Supplement ${x}` }));
  const days = {};
  for (const n of [-6, -5, -3, -2, -1]) {
    const date = shift(today, n);
    days[date] = { ...emptyDay(date), habits: { gym: n % 2 === 0, sauna: n === -3 }, supplements: { A: true, B: true }, energy: 3 + (n % 2) };
  }
  return memoryStorage(days, it);
}

async function boot() {
  const theme = localStorage.getItem(THEME_KEY);
  if (theme === 'light' || theme === 'dark') document.documentElement.setAttribute('data-theme', theme);
  if (demo) storage = demoStorage();
  try {
    items = (await storage.getItems()) || items;
  } catch {
    error("Couldn't load your lists. Check your connection and reload.");
    return;
  }
  await openDay(today);
}
boot();
