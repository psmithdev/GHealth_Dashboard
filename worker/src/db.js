export const SYNC_SOURCE = 'google-health';

export async function getState(db, key) {
  const row = await db.prepare('SELECT value FROM sync_state WHERE key = ?').bind(key).first();
  return row ? JSON.parse(row.value) : null;
}
export const setState = (db, key, value) => db
  .prepare('INSERT INTO sync_state (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value')
  .bind(key, JSON.stringify(value));

// Many rows travel as one JSON parameter: a single statement, well inside
// D1's parameter limit and cheap on the free plan's CPU allowance.
export const upsertMetrics = (db, source, rows, now) => db.prepare(`
  INSERT INTO daily_metrics (date, metric, source, value, updated_at)
  SELECT json_extract(value, '$[0]'), json_extract(value, '$[1]'), ?2, json_extract(value, '$[2]'), ?3
  FROM json_each(?1) WHERE true
  ON CONFLICT (date, metric, source) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
`).bind(JSON.stringify(rows.map((r) => [r.date, r.metric, r.value])), source, now);

// Make the stored sessions of [from, to] match what Google returned, so edited
// or merged sessions don't linger. Never called with an empty list: an empty
// answer is more likely a hiccup than a fortnight of deleted sleep.
export const replaceRecords = (db, kind, rows, from, to, now) => {
  const payload = JSON.stringify(rows.map((r) => [r.id, r.date, JSON.stringify(r.data)]));
  return [
    db.prepare(`
      DELETE FROM records WHERE kind = ?1 AND source = ?2 AND date BETWEEN ?3 AND ?4
        AND id NOT IN (SELECT json_extract(value, '$[0]') FROM json_each(?5))
    `).bind(kind, SYNC_SOURCE, from, to, payload),
    db.prepare(`
      INSERT INTO records (kind, id, date, source, updated_at, data)
      SELECT ?2, json_extract(value, '$[0]'), json_extract(value, '$[1]'), ?3, ?4, json_extract(value, '$[2]')
      FROM json_each(?1) WHERE true
      ON CONFLICT (kind, id) DO UPDATE SET
        date = excluded.date, source = excluded.source, updated_at = excluded.updated_at, data = excluded.data
    `).bind(payload, kind, SYNC_SOURCE, now),
  ];
};
