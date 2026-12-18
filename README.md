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
`CODExQTY` text and the JSON is written on one line, to keep the QR small. It is shown at
1.5 px per QR square, 120–240 px (`QR_*` in `config/Config.js`). Somewhere past 20 technicians (depends on filters)
in one run is more data than a QR code can hold: the list is still generated and sent, without
a QR, and the result message says so.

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

5. `notifyNewReturnRows_` — send a Telegram message for each new Return Form row
6. `syncScheduleRowLocks_` — lock the `ID` cell of every generated Service Schedule row (see below)

Step 2 must follow step 1, or the lookup tab still offers jobs that were just completed.

**Return messages** (`sync/ReturnNotify.js`): every new row AppSheet adds to `Return Form` (IN or OUT)
is posted to `TELEGRAM_RETURN_CHAT_ID`:

```
💧 Filter Report for Date: 07/12/2026
Filter ID: FIL-20261207-0018
~ Take From: KHEMARA
~  Category: Service
~  Stock Type: OUT
~  Filters: [U-AC] 1, [U-NO] 1, [L-SD] 3
```

`Filter ID` is the row's `ID` column, `Take From` is `Return From`, and Filters lists every non-zero
`Return Filters [CODE]` column. Each row is sent once (`RETURN_NOTIFY_LAST_ROW` remembers the last row
sent). The first run starts from the current last row, so old rows are not sent. A failed send is
retried next minute and never stops the cycle.

Install it by running `setupAutomaticSystem` once from the editor. A ScriptLock makes a slow
cycle skip rather than overlap the next one.

---

**Generated-row lock** (`schedule/ScheduleLock.js`): once a row is generated (its ID is in Service
Sync), its `ID` cell on Service Schedule is protected. Staff can still edit every other cell, but
cannot delete the row or clear its ID. Only the spreadsheet owner and the emails in
`RESET_SHEET_ALLOWED_EMAILS` can. After **Reset Changed Rows** the lock is removed and the ID turns
red within a minute. Locks are only created when the cycle runs as the owner or an allowed email
(the 1-minute trigger), never from a staff member's click. Because of the locks, staff cannot sort
Service Schedule or cut and paste whole rows. Never remove a lock named "Generated row lock" by hand:
the next minute puts it back.

---

## Menus

Three menu buttons, built by `onOpen` (`redeem/Redeem.js`).

**Redeem Filter List**

| Item | Does |
|---|---|
| Generate Today's Redeem List | Builds and sends today's lists. |
| Generate Tomorrow's Redeem List | Same, for tomorrow. |
| Reset Changed Rows | Finds rows edited since they were generated and undoes them so they can be sent again. Confirms first. |
| Reset Sheet | DEV and PROD (`reset/ResetSheet.js`). Empties the data rows of `Service Schedule`, `Service Sync`, `Service Log` and `Return Form` (headers, formatting, drop-downs and formulas kept), the `Redeem Filter List`, and deletes `TELEGRAM_SENT_KEYS`, `TELEGRAM_REDEEM_FILE_SENT_DATES`, `REDEEM_ID_COUNTERS`, `REDEEM_REPLACED_IDS`, `RETURN_NOTIFY_LAST_ROW`. Only emails in the Script Property `RESET_SHEET_ALLOWED_EMAILS` (comma-separated; unset = nobody, button hidden). DEV: type `RESET`. PROD: type `RESET PROD`, and a full copy of the spreadsheet is saved to the backup folder first (no copy = nothing cleared). |

**Refresh**

| Item | Does |
|---|---|
| Run System Cycle | Runs one full cycle by hand. |
| Refresh Service Log Candidates | Rebuilds the service AppSheet lookup tab immediately. |
| Refresh Return Candidates | Rebuilds the pending-returns lookup tab immediately. |

**Backup** (`backup/ScheduleBackup.js`)

| Item | Does |
|---|---|
| Back Up Service Schedule Now | Copies the whole `Service Schedule` sheet to a **new spreadsheet** in Google Drive. |
| Turn On Monthly Auto Backup | Daily trigger (about 22:00) that backs up on the **last day of every month**. |
| Turn Off Monthly Auto Backup | Removes that trigger. Existing backups stay in Drive. |

Backups go to the Drive folder set in `SCHEDULE_BACKUP_CONFIG.FOLDER_ID` (`config/Config.js`), the same
folder for DEV and PROD; every file name starts with `DEV - ` or `PROD - ` (from `ENV_NAME`, or
the project's script id when that is unset). The account running the backup needs Editor access
to it. If the folder can't be opened the backup stops with an error rather than saving elsewhere. Each one is a new spreadsheet with one tab named after the month:

| | File | Tab |
|---|---|---|
| Monthly auto | `PROD - Service Schedule Backup - December 2026` | `December 2026` |
| Manual | `PROD - Service Schedule Backup - December 2026 (manual 14-12 15:30)` | `December 2026` |

Formatting is kept; formulas are saved as the values they showed. If a month-end backup is missed
(error, maintenance mode) it is made up in the first 5 days of the next month. A failed auto backup
throws, so Google emails the trigger owner. With `FOLDER_ID` left `""`, the
`SCHEDULE_BACKUP_FOLDER_ID` Script Property is used, and failing that a `Service Schedule Backups`
folder in the runner's My Drive.

---

## Script Properties

No credentials are in the code. Set these in **Project Settings → Script Properties**.

**Step-by-step setup checklist (what to enter, where to find each value): [docs/SCRIPT_PROPERTIES.md](docs/SCRIPT_PROPERTIES.md)**

**You set:**

| Property | For |
|---|---|
| `TELEGRAM_BOT_TOKEN` | The bot |
| `TELEGRAM_CHAT_ID` | Group carrying the technician topics |
| `TELEGRAM_REDEEM_FILE_CHAT_ID` | Where redeem Excel files go |
| `TELEGRAM_REDEEM_FILE_TOPIC_ID` | Optional. Topic for the redeem Excel file (and its reset notices) inside that group |
| `TELEGRAM_PROVINCE_FILE_CHAT_ID` | Where province Excel files go |
| `TELEGRAM_TOPIC_ID_<NAME>` | One per technician — 22 of them, listed in `config/Config.js` |
| `TELEGRAM_RETURN_CHAT_ID` | Optional. Group that gets a message for every new Return Form row (off while unset) |
| `TELEGRAM_RETURN_TOPIC_ID` | Optional. Topic inside that group |
| `ENV_NAME` | `DEV` or `PROD`. DEV menus show `[DEV]` |
| `EXPECTED_SPREADSHEET_ID` | This environment's spreadsheet ID. Menus and the cycle refuse to touch any other sheet |
| `MAINTENANCE_MODE` | `true` during a release: the cycle skips and menus refuse. Delete it or set `false` afterwards |

**The script sets and maintains** (don't edit): `TELEGRAM_SENT_KEYS`,
`TELEGRAM_REDEEM_FILE_SENT_DATES`, `TELEGRAM_PROVINCE_FILE_SENT_KEYS`, `REDEEM_ID_COUNTERS`, `REDEEM_REPLACED_IDS`,
`SERVICE_SYNC_TARGET_SPREADSHEET_ID`, `RETURN_FORM_TRIGGER_VERSION`, `RETURN_NOTIFY_LAST_ROW`,
`SCHEDULE_BACKUP_FOLDER_ID`, `SCHEDULE_BACKUP_LAST_AUTO_MONTH`.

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
| `backup/ScheduleBackup.js` | Manual and month-end backups of Service Schedule to Drive |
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

## Deploying (step-by-step guide)

Code lives in `src/`. Only that folder reaches Apps Script. There is deliberately **no `.clasp.json`**
in the repo, so typing `clasp push` by itself fails. **Always deploy with the `npm run` commands below.**

| Branch | Meaning |
|---|---|
| `main` | Exactly what runs in **PROD** |
| `develop` | What runs in **DEV** (tested, waiting for release) |
| `feature/...` | Your work in progress |

All commands are typed in **PowerShell** (or the VS Code terminal) inside the project folder:

```powershell
cd "C:\Users\USER\Desktop\Filter Packing list"
```

### 0. One-time setup (new computer only)

```powershell
npm install -g @google/clasp      # Apps Script command line tool
clasp login                       # sign in with the Google account that owns the scripts
git clone https://github.com/aq-admindev/filter-stock-tracker.git "Filter Packing list"
```

### 1. Make a change and test it in DEV

```powershell
git switch develop
git pull                                   # get the latest code
git switch -c feature/short-description    # e.g. feature/fix-return-sync

# ...edit files inside src\ ...

npm run validate                           # checks the code, pushes nothing
npm run deploy:dev                         # sends your code to DEV Apps Script
```

Then **reload the DEV spreadsheet** (menus show `[DEV]`) and test the change.
Repeat *edit → `npm run deploy:dev` → test* as often as you like.

When it works, save it in git and on GitHub:

```powershell
git add -A
git commit -m "Short description of the change"
git push -u origin feature/short-description
```

### 2. Move the tested change into `develop`

```powershell
git switch develop
git pull
git merge --no-ff feature/short-description
git push
npm run deploy:dev                         # DEV now runs exactly what is in develop
```

(Or open a Pull Request on GitHub from `feature/...` into `develop` and merge it there, then
`git switch develop`, `git pull`, `npm run deploy:dev`.)

### 3. Release to PROD

**Before you start, check:**

- [ ] The change was tested in DEV and works.
- [ ] If the change needs a new or renamed **sheet / column** or an **AppSheet** change, do that in PROD
      first. Never rename a sheet or column that AppSheet PROD uses without updating AppSheet at the same time.
- [ ] Back up the PROD spreadsheet: **File → Make a copy** (name it `BACKUP yyyy-mm-dd`).
- [ ] Pick a quiet time (no one generating lists; AppSheet users have synced).
- [ ] Optional for bigger changes: in PROD Script Properties set `MAINTENANCE_MODE` = `true`
      (the 1-minute cycle pauses, menus refuse to run).

**Then:**

```powershell
git switch main
git pull
git merge --no-ff develop
git push                                   # GitHub main = what you are about to release
npm run deploy:prod                        # shows a summary, then asks you to type PROD
```

Type **`PROD`** and press Enter. Anything else cancels and nothing is pushed.
The script tags the release (for example `prod-20261207-0316`). Share the tag on GitHub:

```powershell
git push origin --tags
git switch develop                         # go back to develop for the next change
```

**After the release:**

1. Reload the PROD spreadsheet. Menus should appear **without** `[DEV]`.
2. Apps Script editor (PROD) → choose `checkEnvironment` → **Run** → check the log says `Environment: PROD`
   and `Spreadsheet guard: OK`.
3. If you turned on `MAINTENANCE_MODE`, delete it (or set `false`).
4. Refresh → **Run System Cycle** once, then watch **Executions** in the Apps Script editor for errors
   over the next hour.

### 4. Something went wrong in PROD? Roll back

```powershell
git tag --list "prod-*"                                  # list earlier releases
npm run deploy:prod -- --ref prod-20261205-1016          # put an earlier release back (type PROD)
```

Use `--ref baseline-prod-2026-12-05` to return to the code PROD had before this repo existed.
Rolling back only changes the **code**. Sheet or AppSheet changes must be undone by hand
(restore from your backup copy or with **File → Version history**; AppSheet: **Manage → Versions → Restore**).

### 5. If the deploy script stops you

| Message | What to do |
|---|---|
| `PROD deploys run from 'main'` | `git switch main` and try again |
| `Working tree is not clean` | Commit (`git add -A`, `git commit -m ...`) or undo your unsaved edits first |
| `Local main differs from origin/main` | `git pull` then `git push`, so GitHub and your PC match |
| `Validation failed: syntax error` | Fix the file and line it names |
| `'x' is declared in both A and B` | Two files define the same name. In Apps Script they would overwrite each other. Rename one |
| `not an Apps Script file` | Only `.js` / `.html` / `appsscript.json` belong in `src/`. Move the file out |
| `is not part of origin/main` | `--ref` can only roll back to code that was already released |
| `clasp push failed` / login errors | Run `clasp login` again |
| `Permission ... denied` on `git push` | Your GitHub account needs write access to the repo |

### Golden rules

- Never type `clasp push` directly. Always use `npm run deploy:dev` / `npm run deploy:prod`.
- Never edit code in the Apps Script web editor. The next deploy overwrites it. Edit in `src/`.
- Test everything in DEV first. PROD only ever receives `main`.
- Never copy Script Properties from DEV to PROD (or the reverse). Each has its own bot, chats, and counters.
