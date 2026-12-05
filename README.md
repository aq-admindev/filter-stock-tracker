# Filter Stock Tracker

Google Apps Script bound to the Tracker spreadsheet. It follows water-filter stock from the
moment a service is scheduled to the moment the filters are used or returned: it builds the
daily redeem lists, sends them to each technician on Telegram, tracks what every technician is
holding, matches their finished-work submissions back to the schedule, and keeps the warehouse
ledger in step.

Runtime V8, timezone `Asia/Bangkok`, dates handled as `Asia/Phnom_Penh`.

---

## The main flow

```
Service Schedule          admin schedules the job
       │
       │  menu: Generate Today's / Tomorrow's Redeem List
       ▼
Service Sync              one tracking row per job, Tracking Result = "Waiting"
       │                  + Telegram message to the technician
       │                  + Excel picking list to the warehouse
       │
       │  every 1 minute
       ▼
Service Log Candidates    lookup tab: only jobs still "Waiting"
       │
       ▼
AppSheet form             technician picks their job from drop-downs
       │
       ▼
Service Log History       one row per finished service
       │
       │  every 1 minute
       ▼
Service Sync              matched -> "Used" or "Action Required",
                          and the job drops off Candidates
```

A job that ends **Action Required** (delayed, cancelled) leaves its filters with the technician.
Those filters are then either reused on the technician's next job for the same client
(`Reallocated`) or handed back through the Return Form (`Returned`).

---

## Sheets

| Sheet | Header row | Data from | What it is |
|---|---|---|---|
| `Service Schedule` | 7 | 9 | Source of truth. One row per scheduled job. |
| `Service Sync` | 1 | 2 | Tracking table, one row per dispatched job. |
| `Service Log History` | 1 | 2 | Technician submissions, written by AppSheet. |
| `Service Log Candidates` | 1 | 2 | Rebuilt every minute. **Never edit by hand.** |
| `Return Candidates` | 1 | 2 | Pending returns for AppSheet. Rebuilt every minute. **Never edit by hand.** |
| `Redeem Filter List` | — | — | Rendered picking list, overwritten each run. |
| `Return Form` | 1 | 2 | Returned filters, one `Return Filters [CODE]` column per code. |
| `Send To Province` | 1 | 2 | Province requests from the sales form. |
| `Send To Province List` | — | — | Rendered province picking list. |

Row numbers live in `config/Config.js` — change them there, not in code.

### Tracking Result

| Value | Meaning |
|---|---|
| `Waiting` | Dispatched, not yet reported. **This is what feeds the AppSheet form.** |
| `Used` | Matched in history, filter counts agreed. |
| `Action Required` | Delayed, cancelled, or the counts disagreed. Technician still holds the filters. |
| `Reallocated` | Held filters were used on another job. **Terminal.** |
| `Returned` | Held filters came back through the Return Form. **Terminal.** |

Terminal means status sync will not change the row again.

---

## The five flows


**1. Redeem generation** — `redeem/Redeem.js`
Filters the schedule to one date, drops excluded statuses, validates every row, assigns `SS-`
ids, reuses held filters, renders the list, sends Telegram + Excel, then registers the rows in
Service Sync. All-or-nothing: one bad row and nothing is generated or sent, with the reason
written to the `Error` column.

All technicians generated in one run go into **one** redeem Excel, one section per technician.
A single QR code sits in column A under the last "Packed By:" (the same on the sheet), holding
a JSON summary of every section. It is generated inside the script (`core/QrCode.js`), so
nothing is sent to an outside service:

```json
{"v":2,"type":"service","date":"2026-12-01","lists":[
 {"id":"RFL-20261201-0001","technician":"HONGLY","warehouse":"L-SDx2, L-PC","onHand":"U-SD"},
 {"id":"RFL-20261201-0002","technician":"KHEMARA","warehouse":"J-SD","onHand":""}]}
```

Each `id` is the same `Redeem ID` written to Service Sync. Redeem IDs are unique per date
across every run that day: the number continues from the last one used for that date
(first run `-0001`…`-0003`, a later run or a regenerate after reset `-0004`, …), so a
scanned list always points to exactly one generation. A reset never frees a number.

When a technician is reset and generated again, their new list carries
`"replaces":["RFL-…-0003"]` in the QR (and an "UPDATED LIST - replaces …" line on the sheet and
Excel), so the scan system treats it as an update of the old list, not a new one. If it is reset
again, the next list replaces both (`0003 → 0006 → 0009` gives 0009 `["…-0003","…-0006"]`).
The links live in the `REDEEM_REPLACED_IDS` Script Property and are dropped after the date passes.
The scan system should: refuse an ID that a later scan listed in `replaces`, and for an update
give only the difference from what it already issued for the replaced IDs. Filters use the sheet's own
`CODExQTY` text to keep the QR small. It still scans with 16 technicians × 10 filters.

The Send To Province Excel carries the same kind of QR, with
`{"v":1,"type":"province","id":"REQ-…","date":"…","client":"…","requestBy":"…","items":[{"code":"L-SD","qty":3}]}`.

**2. Held-filter reuse** — `core/HeldFilters.js`
Before sending anyone to the warehouse, filters a technician already holds are handed to today's
jobs for the same client. Those become "already on hand" (✔) instead of "claim from warehouse" (☐).

**3. Status sync** — `sync/StatusSync.js`
Matches each Service Sync row to Service Log History on Client Name + Times of SV + Service By,
pushes the latest status back to the schedule, and validates model quantity and filter counts
before accepting `Used`.

**4. Returns** — AppSheet → `sync/ReturnSync.js`
AppSheet writes straight into the `Return Form` sheet, reading `Return Candidates` for its
drop-downs. Each row is matched to exactly one pending Service Sync row and deducted from its
filter slots. Everything back → `Returned`; something left → stays `Action Required`.

**5. Reset and regenerate** — `redeem/ResetRedeem.js`
Fix the Filter on Service Schedule, click **Reset Changed Rows**, click Generate. It compares
every Waiting Service Sync row against its Service Schedule row, lists what differs, and after
you confirm deletes those rows, restores any held filters to their source rows, marks the IDs
red, and deletes that technician's Telegram message from the chat. The shared redeem Excel is
deleted only when every technician in it is reset. Otherwise it stays, and the warehouse gets a
reply naming the technician whose section to ignore; their corrected list arrives as a new file.

A change pulls in **all** of that technician's Waiting rows for that date — one Telegram message
covers all their jobs and can't be partly deleted, and an Excel rebuilt from one row would give
the warehouse an incomplete picking list. Other technicians are untouched.

Detection uses the `Source Hash` column, a hash of everything the Telegram message prints
(client, model, times of SV, status, phone, address, pin, remark, filters). Rows generated
before that column existed fall back to comparing the fields Service Sync already stores.

---

## The automatic cycle

One trigger, `runAutomaticSystemCycle`, every minute. Order matters:

1. `syncServiceStatuses_` — move rows off `Waiting`
2. `refreshServiceLogCandidates_` — rebuild the AppSheet lookup tab
3. `syncReturnFormToServiceSync` — apply returns
4. `refreshReturnCandidates_` — rebuild the pending-returns lookup tab

Step 2 must follow step 1, or the lookup tab still offers jobs that were just completed.

Install it by running `setupAutomaticSystem` once from the editor. A ScriptLock makes a slow
cycle skip rather than overlap the next one.

---

## Menus

Two menu buttons, built by `onOpen` (`redeem/Redeem.js`).

**Redeem Filter List**

| Item | Does |
|---|---|
| Generate Today's Redeem List | Builds and sends today's lists. |
| Generate Tomorrow's Redeem List | Same, for tomorrow. |
| Reset Changed Rows | Finds rows edited since they were generated and undoes them so they can be sent again. Confirms first. |

**Refresh**

| Item | Does |
|---|---|
| Run System Cycle | Runs one full cycle by hand. |
| Refresh Service Log Candidates | Rebuilds the service AppSheet lookup tab immediately. |
| Refresh Return Candidates | Rebuilds the pending-returns lookup tab immediately. |

---

## Script Properties

No credentials are in the code. Set these in **Project Settings → Script Properties**.

**You set:**

| Property | For |
|---|---|
| `TELEGRAM_BOT_TOKEN` | The bot |
| `TELEGRAM_CHAT_ID` | Group carrying the technician topics |
| `TELEGRAM_REDEEM_FILE_CHAT_ID` | Where redeem Excel files go |
| `TELEGRAM_PROVINCE_FILE_CHAT_ID` | Where province Excel files go |
| `TELEGRAM_TOPIC_ID_<NAME>` | One per technician — 16 of them, listed in `config/Config.js` |
| `ENV_NAME` | `DEV` or `PROD`. DEV menus show `[DEV]` |
| `EXPECTED_SPREADSHEET_ID` | This environment's spreadsheet ID. Menus and the cycle refuse to touch any other sheet |
| `MAINTENANCE_MODE` | `true` during a release: the cycle skips and menus refuse. Delete it or set `false` afterwards |

**The script sets and maintains** (don't edit): `TELEGRAM_SENT_KEYS`,
`TELEGRAM_REDEEM_FILE_SENT_DATES`, `TELEGRAM_PROVINCE_FILE_SENT_KEYS`, `REDEEM_ID_COUNTERS`, `REDEEM_REPLACED_IDS`,
`SERVICE_SYNC_TARGET_SPREADSHEET_ID`, `RETURN_FORM_TRIGGER_VERSION`.

The full list of names (never values) is in `environments/properties.schema.json`. Run
`checkEnvironment()` from the Apps Script editor to see which are missing; it never prints values.
Never copy the script-maintained properties between DEV and PROD.

A missing topic id blocks the whole run with an error in the `Error` column rather than sending
to the wrong place.

---

## File map

| File | Owns |
|---|---|
| `config/Config.js` | Every constant: sheet names, rows, filter catalogue, technician maps |
| `core/Utils.js` | Sheet reading, header lookup, locking, normalization, the menu dialog |
| `core/Filters.js` | Filter text ↔ `{code, name, qty}`, quantity arithmetic |
| `core/HeldFilters.js` | Reusing filters a technician still holds |
| `core/QrCode.js` | QR encoder + PNG writer for the redeem list QR |
| `core/AutomaticSystem.js` | The one-minute cycle and its trigger |
| `redeem/Redeem.js` | The menu; building and rendering the redeem lists |
| `sync/ServiceSync.js` | The Service Sync table: schema repair, row registration |
| `sync/StatusSync.js` | Matching against Service Log History |
| `sync/ReturnSync.js` | Applying returns back onto Service Sync |
| `sync/ServiceLogCandidates.js` | The service AppSheet lookup tab |
| `sync/ReturnCandidates.js` | The pending-returns AppSheet lookup tab |
| `redeem/ResetRedeem.js` | Undoing a day's generation so it can be regenerated |
| `schedule/ScheduleIds.js` | `SS-` ids and the `Error` column on Service Schedule |
| `telegram/Telegram.js` | Messages, Excel export, delivery |
| `province/SendToProvince.js` | Province requests |
| `province/SendToProvinceSheet.js` | Province picking list and caption |

### AppSheet lookup tabs

Both are rebuilt whole every minute and must never be edited by hand.

| Tab | Feeds | Built from | Condition |
|---|---|---|---|
| `Service Log Candidates` | the service form | Service Sync | `Tracking Result = Waiting` |
| `Return Candidates` | the returns form | Service Sync | `isPendingReturnRecord_` — not terminal, requires action, still holding filters |

`Return Candidates` columns: `Return From` (normalized technician), `Client Name`, `Service By`,
`Schedule ID` (the AppSheet key), `Filter 1..5`, `Held Filters`, `Filter Codes`, `Service Date`,
`Last Updated`. Rows are deduplicated on `Client Name | technician`, the same key
`syncReturnToServiceSync_` matches on.

### Scoping the client list to the technician

```
SELECT(Return Candidates[Client Name],
       [Return From] = [_THISROW].[Return From])
```

Use `SELECT`, not `FILTER` — `FILTER` returns row **keys**, so the dropdown would list
`Schedule ID` values. For the same reason `Client Name` must be an **Enum**, never a Ref: a Ref
stores the key in the sheet, and `syncReturnToServiceSync_` matches on the client name text.

### Showing only the filters that apply

Both tabs carry a **`Filter Codes`** column — plain codes with the quantities stripped —
purely so `Show_If` works. `Warehouse Filters` and `Held Filters` keep their quantities for
display, and `formatFilterItem_` writes those as `L-SDx2`, which `IN(...)` will not match:

| Job needs | `Warehouse Filters` / `Held Filters` | `Filter Codes` |
|---|---|---|
| 1 × L-SD | `L-SD` | `L-SD` |
| 2 × L-SD | `L-SDx2` | `L-SD` |

Always match against `Filter Codes`. Do not use `CONTAINS` as a shortcut — the code list
overlaps (`L-C` inside `L-CTO`, `L-PC` inside `MNL-PC`, `MNL-U` inside `MNL-UF`), so substring
matching shows the wrong fields.

`Show_If` on each `Return Filters [CODE]` column:

```
IN("L-SD",
  SPLIT(
    ANY(SELECT(Return Candidates[Filter Codes],
      AND([Return From] = [_THISROW].[Return From],
          [Client Name] = [_THISROW].[Client Name]))),
    ", "))
```

Only the quoted code changes between fields. The service form uses the same shape against
`Service Log Candidates[Filter Codes]`.

`Return Category` choices: Service, Renewal, FCS, Stock, TCS, Special Request
(`RETURN_CATEGORIES` in `config/Config.js`). `Stock Type` must be `IN` — anything else is
refused by the sync. Set the `Return Form` table to **adds only**: return ids are built from the
row number, so deleting a row shifts every row below it and breaks reconciliation.

---

## Things that will bite you

- **All files share one global scope.** A syntax error anywhere breaks the whole project. If the
  menu stops appearing after an edit, that is why.
- **`Service Log Candidates` is rebuilt whole every minute.** Anything typed there is gone within
  the minute.
- **Nothing is sent twice.** Messages are keyed by Schedule ID, Excel files by a hash of their
  contents. To force a resend, clear the matching Script Property.
- **Adding a column to `SERVICE_SYNC_REQUIRED_HEADERS` is not enough** — add it to
  `SERVICE_SYNC_AUTO_COLUMNS` too, or every existing sheet fails with `Missing column(s)`.
- **Service Sync snapshots `Client Name` and `Service By`** when the row is created. Reassigning a
  job on the schedule afterwards does not update the tracking row, and the history match will
  quietly stop finding it.

---

## Deploying

Code lives in `src/`; only that folder reaches Apps Script. There is deliberately no `.clasp.json`
in the repo, so a bare `clasp push` fails. Use the guarded script instead:

```
npm run validate                         # syntax, stray files, duplicate global names — no push
npm run deploy:dev                       # working-tree src/ -> DEV
npm run deploy:prod                      # clean main == origin/main -> PROD, type PROD to confirm
npm run deploy:prod -- --ref <tag>       # roll PROD back to an earlier released commit
```

Every PROD deploy is tagged `prod-YYYYMMDD-HHMM` locally; push the tag to share it. Targets live in
`environments/dev.clasp.json` and `environments/prod.clasp.json`.

Branches: `main` = what runs in PROD, `develop` = integration and DEV, `feature/*` for work.

After a deploy, reload the spreadsheet so `onOpen` rebuilds the menu.
