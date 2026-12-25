# Automatic sync

An optional Cloudflare Worker that serves the dashboard and saves your Google
Health data to a private database (Cloudflare D1) in your own account, every six
hours, without the page being open. It fits the free plan.

## What is stored

- **Daily numbers:** steps, active zone minutes, active energy, distance,
  floors, heart rate zones, resting heart rate, HRV, SpO₂, respiratory rate,
  VO₂ max, weight, body fat and sleep totals.
- **Sessions:** each night's sleep stages, and each workout's summary.
- **What other features save:** check-ins, labs, settings.
- **A Google sign-in key**, encrypted with a second key (`SYNC_KEY`) that is kept
  apart from the database, in the Worker's secrets.
- **Phones that want the morning notification:** their push address and the
  chosen time. The text is encrypted for that phone, so Apple's or Google's push
  service can't read it. **Turn off** in the game plan page removes the address.

GPS routes and minute-by-minute heart rate are not stored. The Google key is the
one the dashboard already uses. It is read-only, but its permissions do include
workout locations.

## Who can read it

Every `/api` call must carry a valid login from your Cloudflare Access
application, checked by the Worker itself. If Access is missing or misconfigured,
the API refuses everyone. Access service tokens can read daily numbers only.
Cloudflare, as the host, runs the code and holds both keys.

**Turn off** deletes the stored Google key. **Turn off and erase** also deletes all
synced data. D1 keeps restorable backups for 7 days on the free plan (30 on paid),
so deleted rows can be recovered until then.

## Set up

The site must already be behind a Cloudflare Access login.

```
cd worker
npm install
cp wrangler.example.jsonc wrangler.jsonc      # ignored by git
npx wrangler d1 create health                 # put the id in wrangler.jsonc
# also fill in ACCESS_TEAM_DOMAIN and ACCESS_AUD (Zero Trust → Access → the application)
npx wrangler d1 migrations apply health --remote
npx wrangler deploy
openssl rand -base64 32 | npx wrangler secret put SYNC_KEY
```

Then open the dashboard and choose **Auto-sync → Turn on**. The last 10 days
arrive right away, and older history, back to `BACKFILL_FROM`, fills in over about
a day. If Google asks you to sign in again every week, set the app to "In
production" on the OAuth consent screen.

## API

All JSON, same origin. Dates are local calendar days. A missing reading is absent
or `null`, never zero.

| Call | |
|---|---|
| `GET /api/daily?from=&to=` | one row per day, a column per metric; `&format=csv` |
| `GET /api/metrics?from=&to=` | one row per reading; `&metric=a,b`, `&source=` |
| `PUT /api/metrics` | `{source, rows: [{date, metric, value}]}` for imports |
| `GET /api/records/KIND` | `?from=&to=` optional |
| `GET`, `PUT`, `DELETE /api/records/KIND/ID` | save `{date, updatedAt, data}`; the newest `updatedAt` wins, a stale save gets 409 |
| `GET /api/status` | sync state |
| `GET /api/plan?date=` | the morning game plan for a day |
| `POST /api/push/subscribe`, `unsubscribe`, `test` | the morning notification for one device |

## Tests

`npm test` runs against a local D1 with made-up data and a stand-in for Google.
