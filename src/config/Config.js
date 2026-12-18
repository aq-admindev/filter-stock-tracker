const REDEEM_CONFIG = Object.freeze({
  SERVICE_SHEET: "Service Schedule",
  SERVICE_HEADER_ROW: 7,
  SERVICE_DATA_START_ROW: 9,
  // Optional column (Q) shown in the technician's Telegram message. Blank = not shown.
  SERVICE_TIME_HEADER: "Time",
  SHEET_NAME: "Redeem Filter List",
  TIME_ZONE: "Asia/Phnom_Penh",
  TELEGRAM_TOKEN_PROPERTY: "TELEGRAM_BOT_TOKEN",
  TELEGRAM_CHAT_ID_PROPERTY: "TELEGRAM_CHAT_ID",
  TELEGRAM_SENT_PROPERTY: "TELEGRAM_SENT_KEYS",
  TELEGRAM_FILE_CHAT_ID_PROPERTY: "TELEGRAM_REDEEM_FILE_CHAT_ID",
  TELEGRAM_FILE_TOPIC_ID_PROPERTY: "TELEGRAM_REDEEM_FILE_TOPIC_ID",
  TELEGRAM_FILE_SENT_PROPERTY: "TELEGRAM_REDEEM_FILE_SENT_DATES",
  REDEEM_ID_COUNTER_PROPERTY: "REDEEM_ID_COUNTERS",
  REDEEM_REPLACED_PROPERTY: "REDEEM_REPLACED_IDS",
  TELEGRAM_MESSAGE_MAX_CHARS: 3800,
  // Telegram refuses bursts (about 20 messages a minute into one group), so messages go one
  // at a time and a refused one is retried after the wait Telegram asks for.
  TELEGRAM_SEND_GAP_MS: 1000,
  TELEGRAM_MAX_ATTEMPTS: 5,
  // Most time one Generate may spend waiting on Telegram, to stay inside Apps Script's 6 minutes.
  TELEGRAM_RETRY_BUDGET_MS: 150000,
  ID_COLOR_RESET: "#FF0000",
  ID_COLOR_GENERATED: "#000000",
  QR_COLUMN: 1,
  TITLE_ROW_HEIGHT_PX: 34,
  QR_PX_PER_MODULE: 1.5,
  QR_MIN_SIZE_PX: 120,
  QR_MAX_SIZE_PX: 240
});

const SERVICE_SYNC_CONFIG = Object.freeze({
  SHEET_NAME: "Service Sync",
  HEADER_ROW: 1,
  DATA_START_ROW: 2,
  HISTORY_SHEET_NAME: "Service Log",
  HISTORY_HEADER_ROW: 1,
  HISTORY_DATA_START_ROW: 2,
  TARGET_SPREADSHEET_PROPERTY: "SERVICE_SYNC_TARGET_SPREADSHEET_ID",
  AUTOMATIC_HANDLER: "runAutomaticServiceStatusSync"
});

const SERVICE_LOG_CANDIDATES_CONFIG = Object.freeze({
  SHEET_NAME: "Service Log Candidates",
  HEADER_ROW: 1,
  DATA_START_ROW: 2,
  REQUIRED_HEADERS: [
    "Service By", "Client Name", "Times of SV", "Area", "Model", "Model Qty",
    "Filter 1", "Filter 2", "Filter 3", "Filter 4", "Filter 5",
    "Warehouse Filters", "Filter Codes",
    "Service Date", "Schedule ID", "Tracking Result", "Last Updated"
  ]
});

const RETURN_CANDIDATES_CONFIG = Object.freeze({
  SHEET_NAME: "Return Candidates",
  HEADER_ROW: 1,
  DATA_START_ROW: 2,
  REQUIRED_HEADERS: [
    "Return From", "Client Name", "Service By", "Schedule ID",
    "Filter 1", "Filter 2", "Filter 3", "Filter 4", "Filter 5",
    "Held Filters", "Filter Codes",
    "Service Date", "Last Updated"
  ]
});

const LEGACY_TRIGGER_HANDLERS = Object.freeze([
  "runAutomaticReturnSync",
  "runRefreshReturnFormChoices",
  "runProcessReturnFormSubmissions"
]);

const AUTOMATIC_SYSTEM_CONFIG = Object.freeze({
  HANDLER: "runAutomaticSystemCycle",
  LOCK_TIMEOUT_MS: 120000
});

const SERVICE_HISTORY_TECHNICIAN_MAP = Object.freeze({
  "HONGLY": "HONGLY",
  "KHAI": "KHAI",
  "KHEMARA": "KHEMARA",
  "MINI": "MINI",
  "NARY": "NARY",
  "RADY": "RADY",
  "REACH": "REACH",
  "SAMNANG": "SAMNANG",
  "SEANG": "SEANG",
  "SENGHOUR": "SENGHOUR",
  "SREY": "SREY",
  "SREY POV": "SREY POV",
  "SREYMOM": "SREYMOM",
  "THAVY": "THAVY",
  "VATHANA": "VATHANA",
  "YA": "YA",
  "SOTHARITH": "SOTHARITH",
  "SOKRAKSA": "SOKRAKSA",
  "SOPHEAK": "SOPHEAK",
  "SOKHENG": "SOKHENG",
  "VUTHA": "VUTHA",
  "LORNGDY": "LORNGDY",
  "SEAVSA EK": "SEAVSA EK",
  "CHANARIACH": "CHANARIACH",
  "KIMHAP": "KIMHAP"
});

const SERVICE_SYNC_RESULT = Object.freeze({
  WAITING: "Waiting",
  ACTION_REQUIRED: "Action Required",
  USED: "Used",
  REALLOCATED: "Reallocated",
  RETURNED: "Returned"
});

const SERVICE_SYNC_RESULT_BY_STATUS = Object.freeze({
  "delay": SERVICE_SYNC_RESULT.ACTION_REQUIRED,
  "delayed": SERVICE_SYNC_RESULT.ACTION_REQUIRED,
  "cancelled": SERVICE_SYNC_RESULT.ACTION_REQUIRED,
  "deliver invoice": SERVICE_SYNC_RESULT.USED,
  "deliver gift": SERVICE_SYNC_RESULT.USED,
  "service form": SERVICE_SYNC_RESULT.USED,
  "service form + invoice": SERVICE_SYNC_RESULT.USED,
  "done": SERVICE_SYNC_RESULT.USED,
  "done + not pay": SERVICE_SYNC_RESULT.USED
});

const SERVICE_SYNC_FILTER_SLOTS = Object.freeze([
  "Filter 1", "Filter 2", "Filter 3", "Filter 4", "Filter 5"
]);

const SERVICE_SYNC_AUTO_COLUMNS = Object.freeze([
  "Warehouse Filters", "Generate Note", "Area", "Source Hash"
]);

const SERVICE_SYNC_LEGACY_MANUAL_COLUMNS = Object.freeze([
  "Filter Resolution", "Reallocated To", "Reallocated Filters", "Returned Filter", "Returned Qty"
]);

const SERVICE_SYNC_REQUIRED_HEADERS = Object.freeze([
  "Tracking ID", "Schedule ID", "Redeem ID", "List Type", "Generated At", "Service Date",
  "Schedule Row", "Client Name", "Service By", "Times of SV", "Area", "Model", "Model Qty",
  "Filter 1", "Filter 2", "Filter 3", "Filter 4", "Filter 5",
  "Original Status", "Latest Status", "History Service ID", "History Timestamp",
  "Tracking Result", "Sync Error", "Last Synced At",
  "Resolved By", "Resolved At", "Return ID", "Warehouse Filters", "Source Hash"
]);

const MAIN_STOCK_CONFIG = Object.freeze({
  RETURN_SHEET: "Return Form",
  RETURN_HEADER_ROW: 1,
  RETURN_DATA_START_ROW: 2
});

const REDEEM_REQUIRED_HEADERS = Object.freeze([
  "Date", "Client Name", "Model", "Times of SV", "Filter", "Address",
  "Location Pin", "Service By", "Status", "Error"
]);

// Telegram message for every new Return Form row (see sync/ReturnNotify.js).
// Off until TELEGRAM_RETURN_CHAT_ID is set in Script Properties.
const RETURN_NOTIFY_CONFIG = Object.freeze({
  CHAT_ID_PROPERTY: "TELEGRAM_RETURN_CHAT_ID",
  TOPIC_ID_PROPERTY: "TELEGRAM_RETURN_TOPIC_ID",
  LAST_ROW_PROPERTY: "RETURN_NOTIFY_LAST_ROW",
  MAX_PER_CYCLE: 20,
  DATE_FORMAT: "dd/MM/yyyy"
});

// Copies of the whole Service Schedule sheet into Google Drive (see backup/ScheduleBackup.js).
// Each backup is a new spreadsheet in FOLDER_NAME with one tab named "<Month> <Year>".
const SCHEDULE_BACKUP_CONFIG = Object.freeze({
  // Drive folder that receives every backup (DEV and PROD alike). Id from the folder link
  // https://drive.google.com/drive/folders/<ID>. The account running the backup needs Editor access.
  // Leave "" to use the SCHEDULE_BACKUP_FOLDER_ID Script Property or an auto-created folder instead.
  FOLDER_ID: "1jiR8gpSAzKWxmc3oLIq3_kyYBkWAki-u",
  FOLDER_NAME: "Service Schedule Backups",
  FOLDER_ID_PROPERTY: "SCHEDULE_BACKUP_FOLDER_ID",
  LAST_AUTO_MONTH_PROPERTY: "SCHEDULE_BACKUP_LAST_AUTO_MONTH",
  FILE_PREFIX: "Service Schedule Backup - ",
  TAB_FORMAT: "MMMM yyyy",
  HANDLER: "runMonthlyScheduleBackup",
  // The trigger fires once a day in this hour and backs up only on the last day of the month.
  TRIGGER_HOUR: 22,
  // A month-end backup that failed or was skipped is made up in the first days of the next month.
  CATCH_UP_DAYS: 5
});

const RETURN_REQUIRED_HEADERS = Object.freeze([
  "ID", "Return Date", "Return From", "Client Name", "Return Category", "Stock Type", "Remark"
]);

const RETURN_CATEGORIES = Object.freeze([
  "Service", "Renewal", "FCS", "Stock", "TCS", "Special Request"
]);

// Technicians who no longer work here. A job still assigned to one of them is refused with a
// clear error. Needed because topics are matched by name: without this, "SREY POV" would match
// "SREY" and land in the wrong technician's topic. They stay in SERVICE_HISTORY_TECHNICIAN_MAP
// so their past submissions still match their old Service Sync rows.
const RETIRED_TECHNICIANS = Object.freeze(["SREY POV", "SREYMOM", "SEANG"]);

const TELEGRAM_TOPIC_PROPERTY_BY_TECHNICIAN = Object.freeze({
  "HONGLY": "TELEGRAM_TOPIC_ID_HONGLY",
  "KHEMARA": "TELEGRAM_TOPIC_ID_KHEMARA",
  "NARY": "TELEGRAM_TOPIC_ID_NARY",
  "REACH": "TELEGRAM_TOPIC_ID_REACH",
  "RADY": "TELEGRAM_TOPIC_ID_RADY",
  "SAMNANG": "TELEGRAM_TOPIC_ID_SAMNANG",
  "SENGHOUR": "TELEGRAM_TOPIC_ID_SENGHOUR",
  "SREY": "TELEGRAM_TOPIC_ID_SREY",
  "THAVY": "TELEGRAM_TOPIC_ID_THAVY",
  "VATHANA": "TELEGRAM_TOPIC_ID_VATHANA",
  "YA": "TELEGRAM_TOPIC_ID_YA",
  "MINI": "TELEGRAM_TOPIC_ID_MINI",
  "KHAI": "TELEGRAM_TOPIC_ID_KHAI",
  "SOTHARITH": "TELEGRAM_TOPIC_ID_SOTHARITH",
  "SOKRAKSA": "TELEGRAM_TOPIC_ID_SOKRAKSA",
  "SOPHEAK": "TELEGRAM_TOPIC_ID_SOPHEAK",
  "SOKHENG": "TELEGRAM_TOPIC_ID_SOKHENG",
  "VUTHA": "TELEGRAM_TOPIC_ID_VUTHA",
  "LORNGDY": "TELEGRAM_TOPIC_ID_LORNGDY",
  "SEAVSA EK": "TELEGRAM_TOPIC_ID_SEAVSA_EK",
  "CHANARIACH": "TELEGRAM_TOPIC_ID_CHANARIACH",
  "KIMHAP": "TELEGRAM_TOPIC_ID_KIMHAP"
});

const FILTER_NAME_BY_CODE = Object.freeze({
  "C-CB": "Carbon Filter for CANNON", "EX-PP": "External Sediment filter",
  "J-PC": "JIGSU pre-carbon", "J-PO": "JIGSU post-carbon",
  "J-SD": "JIGSU sediment", "J-UF": "JIGSU UF membrane",
  "JICO-PO": "JICO post-carbon", "JICO-PP": "JICO sediment",
  "JICO-UF": "JICO UF membrane", "L-AC": "Lock-type activated carbon",
  "L-C": "AURA C", "L-CTO": "TRICO CTO", "L-NO": "Lock-type aqua nano+",
  "L-PAC": "AURA sediment", "L-PC": "Lock-type pre-carbon",
  "L-PPC": "TRICO sediment", "L-RO": "AURA RO", "L-SD": "Lock-type sediment",
  "L-UDF": "TRICO UF membrane", "L-UF+": "Lock-type UF membrane",
  "MNL-PC": "Mineral365 pre-carbon", "MNL-PO": "Mineral365 post-carbon",
  "MNL-UF": "Mineral365 UF membrane", "MNL-C": "MNL-C",
  "MNL-NP": "MNL-NP", "MNL-U": "MNL-U",
  "MNL-ANTIBACTERIA": "MNL-ANTIBACTERIA", "MS-CB": "Mini-S carbon block",
  "MS-NO": "Mini-S nano+", "MS-SD": "Mini-S sediment",
  "SC-NNC": "Super Cooling NNC", "SC-W": "Super Cooling W",
  "U-AC": "U-type activated carbon", "U-NO": "U-type aqua nano+",
  "U-PC": "U-type pre-carbon", "U-SD": "U-type sediment",
  "U-UF+": "U-type UF membrane", "PVDF5000": "ROKKET 5000",
  "PVDF8000": "ROKKET 8000", "PVDF10000": "ROKKET 10000",
  "PVDF15000": "ROKKET 15000", "Ceramic Candle": "Ceramic Candle"
});

const REDEEM_EXCLUDED_STATUSES = Object.freeze([
  "delay", "delayed", "cancelled"
]);

// ===== PROVINCE DISABLED (temporarily) while reviewing Redeem Filter. =====
// const SEND_TO_PROVINCE_CONFIG = Object.freeze({
//   SHEET_NAME: "Send To Province",
//   OUTPUT_SHEET_NAME: "Send To Province List",
//   HEADER_ROW: 1,
//   DATA_START_ROW: 2,
//   TIME_ZONE: "Asia/Phnom_Penh",
//   DEST_CHAT_PROPERTY: "TELEGRAM_PROVINCE_FILE_CHAT_ID",
//   FILE_SENT_PROPERTY: "TELEGRAM_PROVINCE_FILE_SENT_KEYS"
// });

// const SEND_TO_PROVINCE_REQUIRED_HEADERS = Object.freeze([
//   "RequestID",
//   "Status",
//   "StockReceived",
//   "PackingStatus",
//   "Redeemed",
//   "Sent to Delivery yet?",
//   "Problem",
//   "LastUpdated"
// ]);

// Service Log copies (see servicelog/*.js). Copy only: rows stay in Service Log, because
// sync/StatusSync.js reads it every minute. Service Log is in this Tracker (no id needed).
//   - copyServiceLog:         Service Log -> CONFIRM (other spreadsheet), last day ~23:44
//   - moveAllRecordToHistory: Service Log -> TARGET  (tab in THIS Tracker), 1st ~01:30
// TARGET is in the same spreadsheet as Service Log, so it needs no id: DEV uses the DEV
// Tracker's tab, PROD the PROD Tracker's. CONFIRM has one id PER ENVIRONMENT; an
// environment without an id refuses to copy.
const SERVICE_LOG_CONFIG = Object.freeze({
  SOURCE: Object.freeze({
    SHEET: "Service Log", // records are copied from this sheet
    CELL_RANGE: "!A1:BO" // range on SHEET; header must be row 1
  }),
  // "Service Log History": copied BY POSITION, so its columns must be in Service Log's order
  TARGET: Object.freeze({
    // A tab in this Tracker (no id). Create it in DEV and PROD, header = Service Log's.
    SHEET: "Service Log History!A1",
    HEADER_ROW_NUM: 1,
    DATA_START_ROW_NUM: 2
  }),
  // "Confirm Service Log": copied BY HEADER NAME (missing columns are added)
  CONFIRM: Object.freeze({
    // Spreadsheet that holds the "Confirm Service Log" tab
    ID: Object.freeze({
      DEV: "1KX7xJ0SGNx-QSU5HPVZdYKWt47ke9F944akgUsQtWm4",  // test spreadsheet
      PROD: "1scRZM9iqijYtybapdg1_0pUWUFR4g1Iu-HSLMtPwZcI"
    }),
    SHEET: "Confirm Service Log"
  }),

  // Headers, matched exactly by moveRecordByDate (copyServiceLog ignores case and spaces)
  TIMESTAMP: "Timestamp",
  SERVICENUMBER: "#Number of Service",
  SERVICE_ID: "Service ID",
  STATUS: "#Status",
  DEFAULT_DATE_HEADER: "Timestamp", // rows without a date here are not copied

  // Display format for the Timestamp column written to Confirm Service Log
  TIMESTAMP_FORMAT: "dd/MM/yyyy HH:mm:ss",

  // Wait for the script lock. The tracker's 1-minute cycle uses the same lock, so wait it out.
  LOCK_TIMEOUT: 120000,

  // copyServiceLog trigger: daily ~23:44, copies on the last day of the month only.
  // Google runs it within about ±15 min, so never after midnight.
  COPY_TRIGGER_HANDLER: "runServiceLogMonthEndCopy",
  COPY_TRIGGER_HOUR: 23,
  COPY_TRIGGER_MINUTE: 44
});

// "Reset Sheet" (see reset/ResetSheet.js): empties the data so the whole flow starts clean.
// DEV and PROD. Only emails in ALLOWED_EMAILS_PROPERTY can run it; PROD needs the stronger
// confirm word and saves a full spreadsheet copy to the backup folder first.
// Header rows, formatting, drop-downs and formulas are kept.
const RESET_SHEET_CONFIG = Object.freeze({
  CONFIRM_WORD: Object.freeze({ DEV: "RESET", PROD: "RESET PROD" }),
  // Script Property: comma-separated emails allowed to run the reset. Unset = nobody.
  ALLOWED_EMAILS_PROPERTY: "RESET_SHEET_ALLOWED_EMAILS",
  // Old DEV-only name, still read so DEV keeps working until it is renamed.
  LEGACY_ALLOWED_EMAILS_PROPERTY: "DEV_RESET_ALLOWED_EMAILS",
  BACKUP_FILE_PREFIX: "Before Reset Sheet - ",
  // Sheets whose data rows are emptied, and the first data row of each.
  SHEETS: Object.freeze([
    Object.freeze({ name: REDEEM_CONFIG.SERVICE_SHEET, firstDataRow: REDEEM_CONFIG.SERVICE_DATA_START_ROW }),
    Object.freeze({ name: SERVICE_SYNC_CONFIG.SHEET_NAME, firstDataRow: SERVICE_SYNC_CONFIG.DATA_START_ROW }),
    Object.freeze({ name: SERVICE_SYNC_CONFIG.HISTORY_SHEET_NAME, firstDataRow: SERVICE_SYNC_CONFIG.HISTORY_DATA_START_ROW }),
    Object.freeze({ name: MAIN_STOCK_CONFIG.RETURN_SHEET, firstDataRow: MAIN_STOCK_CONFIG.RETURN_DATA_START_ROW })
  ]),
  // Script-maintained memory that points at the rows above. The script recreates each on next use.
  PROPERTIES: Object.freeze([
    REDEEM_CONFIG.TELEGRAM_SENT_PROPERTY,
    REDEEM_CONFIG.TELEGRAM_FILE_SENT_PROPERTY,
    REDEEM_CONFIG.REDEEM_ID_COUNTER_PROPERTY,
    REDEEM_CONFIG.REDEEM_REPLACED_PROPERTY,
    RETURN_NOTIFY_CONFIG.LAST_ROW_PROPERTY
  ])
});

// Renewal (see renewal/*.js): Service Log History (tab in this Tracker) -> "Service history"
// in the Renewal spreadsheet. Only 6th / 12th services that are done are sent.
//   - sendPreviousMonth:             last month's records, 1st ~02:05 (after the History copy)
//   - moveAllRecordToServiceHistory: all records (menu); can REMOVE Renewal rows, see REMOVE_MISSING
//   - syncToServiceHistory:          an edit in Service Log History updates the Renewal row
const RENEWAL_CONFIG = Object.freeze({
  SOURCE: Object.freeze({
    SHEET: "Service Log History", // tab in this Tracker, header in row 1
    RANGE: "Service Log History!A1:BO" // same columns as Service Log
  }),
  TARGET: Object.freeze({
    // Renewal spreadsheet, one id per environment (DEV -> test spreadsheet)
    ID: Object.freeze({
      DEV: "1KX7xJ0SGNx-QSU5HPVZdYKWt47ke9F944akgUsQtWm4", // test spreadsheet
      PROD: "1SwmxkuMS6pnNtNeDmEqO5gy6FAU6Ulga5sCvfgcyB34" // Renewal
    }),
    SHEET: "Service history",
    RANGE: "Service history!A1", // sheet + first column; copied BY POSITION
    HEADER_ROW: 6,
    DATA_START_ROW: 7
  }),

  // Which records are sent (headers matched exactly, # included)
  SERVICENUMBER: "#Number of Service",
  STATUS: "#Status",
  SERVICE_ID: "Service ID",
  TIMESTAMP: "Timestamp",
  SERVICE_NUMBER_PREFIXES: Object.freeze(["6", "12"]), // 6th and 12th service
  DONE_STATUSES: Object.freeze(["DONE", "DONE + PAY", "DONE + NOT PAY"]), // exact, as before
  TIMESTAMP_FORMAT: "dd/MM/yyyy HH:mm:ss",

  // "Send ALL" removes Renewal rows whose Service ID is no longer in Service Log History
  // (old behaviour). Set false to never delete from Renewal.
  REMOVE_MISSING: true,

  LOCK_TIMEOUT: 120000,

  // Monthly trigger: sendPreviousMonth on the 1st ~02:05
  MONTHLY_TRIGGER_HANDLER: "sendPreviousMonth",
  MONTHLY_TRIGGER_DAY: 1,
  MONTHLY_TRIGGER_HOUR: 2,
  MONTHLY_TRIGGER_MINUTE: 5,

  // Edit trigger: syncToServiceHistory
  SYNC_TRIGGER_HANDLER: "syncToServiceHistory"
});

// Return Form History (see returnform/CopyReturnForm.js): copies Return Form rows to the
// "Return Form History" tab of this Tracker. Copy only: Return Form is never changed,
// because sync/ReturnSync.js builds return ids from row numbers and sync/ReturnNotify.js
// remembers the last row (both need Return Form to stay adds-only).
const RETURN_HISTORY_CONFIG = Object.freeze({
  SOURCE_SHEET: "Return Form", // header row 1, data from row 2 (MAIN_STOCK_CONFIG)
  HISTORY_SHEET: "Return Form History", // tab in this Tracker; created if missing
  ID_HEADER: "ID", // Return Form's own key: duplicates are checked with it, rows without it are not copied
  DATE_HEADER: "Return Date", // shown with DATE_FORMAT in History
  DATE_FORMAT: "dd/MM/yyyy HH:mm:ss", // display format for Return Date in History
  LOCK_TIMEOUT: 120000,

  // Monthly trigger: 1st of the month ~01:45 (after the Service Log History copy)
  TRIGGER_HANDLER: "runReturnFormHistoryCopy",
  TRIGGER_DAY: 1,
  TRIGGER_HOUR: 1,
  TRIGGER_MINUTE: 45
});

// Generated-row lock (see schedule/ScheduleLock.js): the ID cell of every generated Service
// Schedule row is protected, so the row can be edited but not deleted. Who may still delete:
// the spreadsheet owner + RESET_SHEET_ALLOWED_EMAILS. Locks are recognised by DESCRIPTION.
const SCHEDULE_LOCK_CONFIG = Object.freeze({
  DESCRIPTION: "Generated row lock (do not remove)",
  MAX_NEW_LOCKS_PER_CYCLE: 40
});
