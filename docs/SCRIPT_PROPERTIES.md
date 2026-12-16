# Script Properties: setup checklist

Every setting that differs between **DEV** and **PROD** lives in **Script Properties**, never in the code.
Set them separately in each Apps Script project:

**Apps Script editor → ⚙️ Project Settings → Script Properties → Edit script properties → Add script property**

> ⚠️ **Never** put these values in the code, in GitHub, or in chat. **Never** copy properties from DEV to
> PROD (or back). Each environment has its own bot, groups, and counters.

After setting them, run **`checkEnvironment`** in the editor (choose it in the function list → **Run** →
look at the log). It lists any missing property **names** and never shows values.

---

## 1. Environment (required)

| Property | DEV value | PROD value | What it does |
|---|---|---|---|
| `ENV_NAME` | `DEV` | `PROD` | DEV menus show `[DEV]` |
| `EXPECTED_SPREADSHEET_ID` | DEV spreadsheet ID | PROD spreadsheet ID | The script refuses to work on any other spreadsheet |
| `MAINTENANCE_MODE` | *(leave unset)* | *(leave unset)* | Set to `true` **only during a release**: the 1-minute cycle pauses and menus refuse. Delete it afterwards |

## 2. Telegram bot (required)

| Property | Value | Notes |
|---|---|---|
| `TELEGRAM_BOT_TOKEN` | Bot token from @BotFather | 🔒 Secret. **DEV and PROD use different bots** |

## 3. Telegram groups (required)

| Property | Value | What goes there |
|---|---|---|
| `TELEGRAM_CHAT_ID` | Group ID (starts with `-100`) | Technician group, which holds one topic per technician |
| `TELEGRAM_REDEEM_FILE_CHAT_ID` | Group ID (starts with `-100`) | Redeem Excel files for the warehouse |

## 4. Technician topics (required: all 25)

Each is the **topic ID** inside the technician group (`TELEGRAM_CHAT_ID`). If one is missing, generating a
list stops with an error instead of sending to the wrong place.

| Technician | Property |
|---|---|
| HONGLY | `TELEGRAM_TOPIC_ID_HONGLY` |
| KHAI | `TELEGRAM_TOPIC_ID_KHAI` |
| KHEMARA | `TELEGRAM_TOPIC_ID_KHEMARA` |
| MINI | `TELEGRAM_TOPIC_ID_MINI` |
| NARY | `TELEGRAM_TOPIC_ID_NARY` |
| RADY | `TELEGRAM_TOPIC_ID_RADY` |
| REACH | `TELEGRAM_TOPIC_ID_REACH` |
| SAMNANG | `TELEGRAM_TOPIC_ID_SAMNANG` |
| SEANG | `TELEGRAM_TOPIC_ID_SEANG` |
| SENGHOUR | `TELEGRAM_TOPIC_ID_SENGHOUR` |
| SREY | `TELEGRAM_TOPIC_ID_SREY` |
| SREY POV | `TELEGRAM_TOPIC_ID_SREY_POV` |
| SREYMOM | `TELEGRAM_TOPIC_ID_SREYMOM` |
| THAVY | `TELEGRAM_TOPIC_ID_THAVY` |
| VATHANA | `TELEGRAM_TOPIC_ID_VATHANA` |
| YA | `TELEGRAM_TOPIC_ID_YA` |
| SOTHARITH | `TELEGRAM_TOPIC_ID_SOTHARITH` |
| SOKRAKSA | `TELEGRAM_TOPIC_ID_SOKRAKSA` |
| SOPHEAK | `TELEGRAM_TOPIC_ID_SOPHEAK` |
| SOKHENG | `TELEGRAM_TOPIC_ID_SOKHENG` |
| VUTHA | `TELEGRAM_TOPIC_ID_VUTHA` |
| LORNGDY | `TELEGRAM_TOPIC_ID_LORNGDY` |
| SEAVSA EK | `TELEGRAM_TOPIC_ID_SEAVSA_EK` |
| CHANARIACH | `TELEGRAM_TOPIC_ID_CHANARIACH` |
| KIMHAP | `TELEGRAM_TOPIC_ID_KIMHAP` |

*Adding a technician:* add them to `TELEGRAM_TOPIC_PROPERTY_BY_TECHNICIAN` in `src/config/Config.js`,
deploy, then add the new `TELEGRAM_TOPIC_ID_<NAME>` property in **both** DEV and PROD.

## 5. Optional features

| Property | Value | What it does when set | When not set |
|---|---|---|---|
| `TELEGRAM_REDEEM_FILE_TOPIC_ID` | Topic ID in the redeem file group | Redeem Excel file and its reset notices go into this topic | Sent to the group's main chat |
| `TELEGRAM_RETURN_CHAT_ID` | Group ID (starts with `-100`) | Sends a message for every new Return Form row | Return messages are off |
| `TELEGRAM_RETURN_TOPIC_ID` | Topic ID in that group | Return messages go into this topic | Sent to the group's main chat |
| `RESET_SHEET_ALLOWED_EMAILS` | Emails, comma-separated | These people see and can run **Reset Sheet** (wipes the data). In PROD a full copy is saved first and they must type `RESET PROD` | Nobody can run it and the button is hidden. Keep the PROD list as short as possible. (Old DEV name `DEV_RESET_ALLOWED_EMAILS` still works) |
| `TELEGRAM_PROVINCE_FILE_CHAT_ID` | Group ID | Province Excel files | *(province feature is currently disabled, so not needed)* |

---

## 6. Set by the script: do not add or edit

The script creates and updates these itself. Leave them alone unless a fix calls for it.

| Property | What it holds | If you delete it |
|---|---|---|
| `SERVICE_SYNC_TARGET_SPREADSHEET_ID` | Spreadsheet the 1-minute trigger works on | Re-created when the spreadsheet is opened |
| `TELEGRAM_SENT_KEYS` | Technician messages already sent | Today's messages could be **sent again** |
| `TELEGRAM_REDEEM_FILE_SENT_DATES` | Excel files already sent | Today's Excel could be **sent again** |
| `REDEEM_ID_COUNTERS` | Last Redeem ID number per date | ⚠️ Redeem IDs could **repeat**. Never delete it in PROD |
| `REDEEM_REPLACED_IDS` | Which lists replace which | QR "replaces" links are lost |
| `RETURN_NOTIFY_LAST_ROW` | Last Return Form row sent to Telegram | Restarts from the current last row (old rows are not sent) |
| `SCHEDULE_BACKUP_FOLDER_ID` | Drive folder for Service Schedule backups | A folder is found or created again on the next backup |
| `SCHEDULE_BACKUP_LAST_AUTO_MONTH` | Last month the auto backup was made | Last month may be backed up again in the first 5 days of a month |
| `RETURN_FORM_TRIGGER_VERSION` | Old trigger marker | Nothing |
| `TELEGRAM_PROVINCE_FILE_SENT_KEYS` | Province files already sent | *(province disabled)* |

---

## How to find each value

**Spreadsheet ID:** open the spreadsheet. The ID is the long part of the URL:
`https://docs.google.com/spreadsheets/d/`**`THIS_PART_IS_THE_ID`**`/edit`

**Bot token:** in Telegram, open **@BotFather** → `/mybots` → choose the bot → **API Token**.
Use a separate bot for DEV.

**Group ID (`-100…`):**
1. Add the bot to the group (as admin, so it can post in topics).
2. Open the group in **Telegram Web** (web.telegram.org/a/). The URL shows `#-100…`, and that number is the
   group ID.
   *Alternative:* send any message in the group, then open
   `https://api.telegram.org/bot<TOKEN>/getUpdates` in your browser and read `"chat":{"id":-100…}`.

**Topic ID:** in the group, right-click a message inside the topic → **Copy Message Link**.
The link looks like `https://t.me/c/1234567890/`**`15`**`/890`. The **middle number (`15`) is the topic ID**.
(For the topic's first message, the link may look like `…/1234567890/15`. Then it's the last number.)

---

## Quick checklist

**DEV project**
- [ ] `ENV_NAME` = `DEV`
- [ ] `EXPECTED_SPREADSHEET_ID` = DEV spreadsheet ID
- [ ] `TELEGRAM_BOT_TOKEN` = **DEV** bot token
- [ ] `TELEGRAM_CHAT_ID` = DEV technician group
- [ ] `TELEGRAM_REDEEM_FILE_CHAT_ID` = DEV redeem file group
- [ ] 25 × `TELEGRAM_TOPIC_ID_<NAME>` (DEV topics)
- [ ] Optional: `TELEGRAM_REDEEM_FILE_TOPIC_ID`, `TELEGRAM_RETURN_CHAT_ID`, `TELEGRAM_RETURN_TOPIC_ID`
- [ ] Optional: `RESET_SHEET_ALLOWED_EMAILS` = emails allowed to use **Reset Sheet**
- [ ] Run `checkEnvironment` → `Environment: DEV`, `Spreadsheet guard: OK`, `All required properties are set.`

**PROD project**
- [ ] `ENV_NAME` = `PROD`
- [ ] `EXPECTED_SPREADSHEET_ID` = PROD spreadsheet ID
- [ ] `TELEGRAM_BOT_TOKEN` = **PROD** bot token
- [ ] `TELEGRAM_CHAT_ID` = PROD technician group
- [ ] `TELEGRAM_REDEEM_FILE_CHAT_ID` = PROD redeem file group
- [ ] 25 × `TELEGRAM_TOPIC_ID_<NAME>` (PROD topics)
- [ ] Optional: `TELEGRAM_REDEEM_FILE_TOPIC_ID`, `TELEGRAM_RETURN_CHAT_ID`, `TELEGRAM_RETURN_TOPIC_ID`
- [ ] Run `checkEnvironment` → `Environment: PROD`, `Spreadsheet guard: OK`, `All required properties are set.`

---

## ⚠️ PROD reminders (read before setting up or releasing to PROD)

Easy to miss. Go through this list every time you touch PROD Script Properties.

**Must be set**
- [ ] `ENV_NAME` is exactly `PROD` (capitals, no spaces). Without it the menus and guards cannot tell
      PROD from DEV.
- [ ] `EXPECTED_SPREADSHEET_ID` is set to the **PROD** spreadsheet ID. It is easy to forget (DEV ran
      without it for a while). If it is missing, `checkEnvironment` says `Spreadsheet guard: NOT ACTIVE`.
      Copy the ID from the PROD spreadsheet's own URL, never from DEV.
- [ ] `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`, `TELEGRAM_REDEEM_FILE_CHAT_ID` and all 25 topic IDs are
      the **PROD** ones. A DEV value here sends real lists to the test group, or test lists to technicians.
- [ ] If return messages are wanted in PROD: `TELEGRAM_RETURN_CHAT_ID` (+ `TELEGRAM_RETURN_TOPIC_ID`).
      `checkEnvironment` does **not** report missing optional properties.

**Reset Sheet in PROD** (wipes LIVE data)
- [ ] `RESET_SHEET_ALLOWED_EMAILS` lists only the people who may wipe PROD. Leave it unset to turn
      Reset Sheet off completely (button hidden, refused).
- [ ] `EXPECTED_SPREADSHEET_ID` must be set, or Reset Sheet refuses in PROD.
- [ ] The backup Drive folder (`SCHEDULE_BACKUP_CONFIG.FOLDER_ID`) must be reachable by those people:
      Reset Sheet saves a full copy there first and stops if it cannot.
- [ ] After a PROD reset, Redeem IDs restart at `-0001` for each date. Tell the warehouse / scan system.

**Must NOT be set in PROD**
- [ ] No `MAINTENANCE_MODE` left at `true` after a release (the 1-minute cycle stays paused).

**Never delete or copy in PROD** (section 6)
- [ ] Do not delete `TELEGRAM_SENT_KEYS`, `TELEGRAM_REDEEM_FILE_SENT_DATES`, `REDEEM_ID_COUNTERS`,
      `REDEEM_REPLACED_IDS` or `RETURN_NOTIFY_LAST_ROW` by hand: messages could be resent and Redeem
      IDs repeat. Only **Reset Sheet** deletes them, together with the data they point at.
- [ ] Never copy any property from DEV to PROD.

**Not a property, but set up once from the PROD Apps Script editor**
- [ ] `setupAutomaticSystem`: the 1-minute cycle trigger.
- [ ] Monthly backup: menu **Backup → Turn On Monthly Auto Backup**.
- [ ] Service Log copies (`servicelog/`): `installCopyServiceLogTrigger` and
      `installMoveAllRecordHistoryTrigger`. First check the target spreadsheet ids in
      `SERVICE_LOG_CONFIG` (`src/config/Config.js`) are the right PROD files ("confirm before release").

**Check**
- [ ] Run `checkEnvironment` → `Environment: PROD`, `Spreadsheet guard: OK`, `All required properties are set.`
- [ ] Reload PROD: menus have **no** `[DEV]`. Reset Sheet shows only if `RESET_SHEET_ALLOWED_EMAILS` is set.

The machine-readable list of names is `environments/properties.schema.json`.
