# GHealth Dashboard
Live demo: https://not-a-feature.github.io/GHealth_Dashboard/

A private dashboard for your Google Health data — steps, sleep, heart rate,
workouts and more - pulled straight from the **Google Health API** into your
browser.

<img width="600" alt="grafik" src="https://github.com/user-attachments/assets/ef4b40b6-f454-4ca1-a864-e15d85b5fc68" />

**Plain static site.** The files talk to Google's OAuth and Health API
directly from the browser. Your credentials, tokens and cached data live
only in local storage — no server involved, unless you turn on the optional
[automatic sync](worker/README.md) in your own Cloudflare account.

**Demo mode:** append `?demo=1` to the URL to try the UI with sample data —
no Google account needed.

## Run it or use the demo

```
python -m http.server 8180
# or: npx serve
```

Or host it anywhere (GitHub Pages, Netlify, your own server) and register that
exact URL in your OAuth client's origins/redirect URIs. 

## One-time Google setup

1. [Google Cloud Console](https://console.cloud.google.com/) → create a
   project.
2. **APIs & Services → Library** → enable "Google Health API".
3. **APIs & Services → OAuth consent screen** → type **External** → add
   yourself as a **test user** (required, or sign-in fails with
   `access_denied`).
4. **APIs & Services → Credentials → Create credentials → OAuth client ID** →
   **Desktop app** for localhost, **Web application** for a hosted site.
5. Paste the **Client ID**/**Secret** into the dashboard's setup screen, sign
   in. The "unverified app" warning is expected — choose *Continue*.

> In *Testing* mode, sign-in expires after ~7 days. Publishing the consent
> screen (still just for you) removes that limit.

## What you get

- **Today:** stat tiles (steps, active zone minutes, active energy, resting
  HR, sleep, weight) with trends, a weekly cardio-load ring, and today's
  intraday HR curve.
- **Trends (7/30/90 days):** steps, sleep stages, resting HR, weight, AZM,
  active energy, HRV, SpO₂, respiratory rate, HR zones, distance, floors,
  VO₂ max, body fat (when available). Click any tile for a 90-day
  drill-down; click a night for its hypnogram.
- **Workouts:** activity list with duration/distance/calories/HR; detail
  page adds an HR curve, GPS route map, pace splits and elevation profile.
- **Labs:** add a blood test PDF (Quest, LabCorp, Randox and similar layouts),
  check what was read, and each marker gets a chart with the range that lab
  printed. Click a marker to see it above your resting HR, HRV, sleep and weight,
  with an average for the 30 days before each test. A Whoop export (.zip) adds
  that history. Units are converted (mmol/L → mg/dL and so on). PDFs are read in
  the browser and never sent or kept.
- **Daily check-in** (`checkin.html`): tap in gym, sauna, red light,
  supplements and energy from a phone. Works without a Google sign-in;
  entries stay in that browser, or sync through the
  site's own `/api` where the host has one. Try it with `checkin.html?demo=1`.
- **Morning game plan** (`plan.html`): push, go easy or recover, from last
  night's sleep, HRV and resting heart rate against your own past 60 days, with
  a workout and a bedtime. Add it to a phone's Home Screen to get it as a
  notification each morning. Needs automatic sync (see `worker/`). Try it with
  `plan.html?demo=push`, `easy` or `recover`.
- **Doctor packet** (`packet.html`): labs, 90-day averages, supplements and your
  questions on one page to print or save as a PDF. Needs the site's `/api`
  (see `worker/`). Try it with `packet.html?demo=1`.
- **Longevity scoreboard** (`scoreboard.html`): cardio fitness, blood pressure,
  ApoB, blood sugar, grip strength, body fat and sleep, each with a target from
  published guidelines or norms, its trend and a next move. DEXA body scans sit
  below, compared with your scale. Needs the site's `/api`. Try it with `scoreboard.html?demo=1`.
- Every chart has a **Table** toggle and **CSV** export. **Export all** saves
  every trend as one CSV: a row per day, for all loaded days. Light/dark theme
  follows your system.

## Troubleshooting

- **"Couldn't load" / 403:** that data type may not exist for your
  account/device, or the API isn't enabled in your Cloud project.
- **Stale numbers:** it paints from cache then re-fetches; **Refresh**
  forces it.
- **Sleep without stages:** shown as "light" sleep (Google doesn't break it
  down).
- **Missing day:** a gap, not a zero — device likely wasn't worn/synced.
- **Sign-in fails in one browser only:** re-paste credentials via "Change
  API credentials…" or try another profile.
- Sign out (top right) revokes the token and clears local caches. While
  automatic sync is on it only clears this browser, because revoking would stop
  the sync too; turn that off first to revoke everything. If lab
  results are saved in the browser, it asks whether to delete those too.

## Layout

```
index.html     app shell: setup → sign-in → dashboard → detail pages
checkin.html   daily check-in page (js/checkin/)
packet.html    doctor visit packet (js/packet/)
plan.html      morning game plan (js/plan/); plan-sw.js shows its notification
scoreboard.html  longevity scoreboard (js/scoreboard/)
styles.css     light/dark theme
js/app/        OAuth PKCE flow, API client, caching, rendering
js/labs/       lab report reader, marker list and units, storage
js/charts/     hand-rolled SVG charts
vendor/pdfjs/  Mozilla's pdf.js, loaded only when a PDF is opened
test/          node --test test/*.test.mjs
worker/        optional: daily sync to private storage (Cloudflare)
```
