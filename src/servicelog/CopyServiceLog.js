/**
 * =============================================================
 *  copyservicelog.js  —  Copy Service Log (rows are KEPT)
 * =============================================================
 *  copyServiceLog():
 *    copies every dated row of Service Log to "Confirm Service Log"
 *    (other spreadsheet) ONLY. No monthly sheets.
 *    Nothing is deleted from Service Log.
 *
 *  A row whose Service ID is already in Confirm Service Log is
 *  skipped, so running it again never makes duplicates.
 *
 *  Runs on the last day of every month at ~23:44 (runServiceLogMonthEndCopy,
 *  install once with installCopyServiceLogTrigger from the PROD editor).
 *  copyServiceLog(true) is a preview: it counts, changes nothing.
 *
 *  Writes to another (PROD) spreadsheet, so a real copy runs only in the
 *  PROD project. A preview works anywhere.
 *
 *  Uses the helpers in helperFunction.js (sections A, C, D, E).
 */

// Confirm Service Log target, in the { id, sheet } shape copyToHistorySheet_ expects.
// Settings live in SERVICE_LOG_CONFIG.CONFIRM (config/Config.js).
function confirmServiceLogTarget_() {
  return {
    id: SERVICE_LOG_CONFIG.CONFIRM.ID,
    sheet: SERVICE_LOG_CONFIG.CONFIRM.SHEET,
  };
}

/**
 *   dryRun === true : only count what WOULD be copied (Preview), change nothing
 * Returns the result lines (also logged, and shown as a toast on a real run).
 */
function copyServiceLog(dryRun) {
  const preview = dryRun === true; // a trigger's event object is never a dry run
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const source = ss.getSheetByName(SERVICE_LOG_CONFIG.SOURCE.SHEET);
  if (!source)
    throw new Error('Sheet "' + SERVICE_LOG_CONFIG.SOURCE.SHEET + '" not found');

  const dateCol = findColumn_(source, SERVICE_LOG_CONFIG.DEFAULT_DATE_HEADER);
  if (!dateCol)
    throw new Error(
      '"' +
        SERVICE_LOG_CONFIG.DEFAULT_DATE_HEADER +
        '" column not found in ' +
        source.getName()
    );

  // Dated rows only (with their number formats, so time stays time)
  const lastRow = source.getLastRow();
  const dataRange =
    lastRow < 2
      ? null
      : source.getRange(2, 1, lastRow - 1, source.getLastColumn());
  const data = dataRange ? dataRange.getValues() : [];
  const allFormats = dataRange ? dataRange.getNumberFormats() : [];
  const rows = [];
  const formats = [];
  data.forEach((row, i) => {
    if (!toDate_(row[dateCol - 1])) return;
    rows.push(row);
    formats.push(allFormats[i]);
  });
  if (!rows.length) {
    Logger.log("Copy Service Log: no dated rows");
    return ["no dated rows to copy"];
  }

  if (preview) return previewServiceLogCopy_(source, rows);
  requireServiceLogProd_();

  const lock = LockService.getScriptLock();
  lock.waitLock(SERVICE_LOG_CONFIG.LOCK_TIMEOUT);
  try {
    // Confirm Service Log (append, skip known Service IDs)
    const hist = copyToHistorySheet_(
      source,
      rows,
      confirmServiceLogTarget_(),
      formats
    );
    SpreadsheetApp.flush();
    const lines = [
      hist.name +
        ": +" +
        hist.added +
        " added, " +
        hist.skipped +
        " skipped" +
        (hist.newColumns.length
          ? ", new column(s): " + hist.newColumns.join(", ")
          : ""),
    ];

    const message = lines.join("\n");
    Logger.log("Copy Service Log\n" + message);
    try {
      ss.toast(message, "Copy Service Log", 15);
    } catch (e) {
      /* no UI — already in the log */
    }
    return lines;
  } finally {
    lock.releaseLock();
  }
}

// Preview: count new vs. already-there rows for Confirm Service Log
function previewServiceLogCopy_(source, rows) {
  const srcIdCol = hsReadHeader_(source, 1)
    .map(hsKey_)
    .indexOf(hsKey_(SERVICE_LOG_CONFIG.SERVICE_ID));

  const h = confirmServiceLogTarget_();
  const history = SpreadsheetApp.openById(h.id).getSheetByName(h.sheet);
  let ids = new Set();
  if (history) {
    const header = hsReadHeader_(history, 1);
    const idCol = header.map(hsKey_).indexOf(hsKey_(SERVICE_LOG_CONFIG.SERVICE_ID));
    ids = readIds_(
      history,
      idCol,
      getLastDataRow(history, 1, Math.max(header.length, 1), 2)
    );
  }
  const c = countNew_(rows, srcIdCol, ids);
  const lines = [
    "WOULD copy to " +
      h.sheet +
      ": +" +
      c.added +
      " new, " +
      c.skipped +
      " already there" +
      (history ? "" : " (sheet would be created)"),
  ];

  Logger.log("Preview Copy Service Log\n" + lines.join("\n"));
  return lines;
}

// Service IDs in one column (rows 2..lastRow)
function readIds_(sheet, idCol, lastRow) {
  const ids = new Set();
  if (idCol === -1 || lastRow < 2) return ids;
  sheet
    .getRange(2, idCol + 1, lastRow - 1, 1)
    .getValues()
    .forEach((r) => {
      const id = String(r[0]).trim();
      if (id) ids.add(id);
    });
  return ids;
}

// How many rows would be added / skipped (same rule as the real copy)
function countNew_(rows, srcIdCol, ids) {
  let added = 0;
  rows.forEach((row) => {
    const id = srcIdCol === -1 ? "" : String(row[srcIdCol]).trim();
    if (id && ids.has(id)) return;
    if (id) ids.add(id);
    added++;
  });
  return { added: added, skipped: rows.length - added };
}

// =============================================================
// ===== Trigger: last day of the month, ~23:44
// =============================================================
// Apps Script has no "last day of month" trigger, so it runs every day
// and copies only on the last day. It runs before moveAllRecordToHistory
// (1st, ~01:30), the same order as the old project.

function runServiceLogMonthEndCopy() {
  if (isMaintenanceMode_()) {
    Logger.log("Copy Service Log skipped: maintenance mode is on.");
    return;
  }
  if (!isLastDayOfMonth_(new Date())) return;
  copyServiceLog();
}

/** Run once from the PROD editor. Safe to run again: the old trigger is removed first. */
function installCopyServiceLogTrigger() {
  requireServiceLogProd_();
  removeCopyServiceLogTrigger();
  ScriptApp.newTrigger(SERVICE_LOG_CONFIG.COPY_TRIGGER_HANDLER)
    .timeBased()
    .everyDays(1)
    .atHour(SERVICE_LOG_CONFIG.COPY_TRIGGER_HOUR)
    .nearMinute(SERVICE_LOG_CONFIG.COPY_TRIGGER_MINUTE)
    .inTimezone(Session.getScriptTimeZone())
    .create();
  Logger.log("Trigger created: " + SERVICE_LOG_CONFIG.COPY_TRIGGER_HANDLER + " daily ~"
    + SERVICE_LOG_CONFIG.COPY_TRIGGER_HOUR + ":" + SERVICE_LOG_CONFIG.COPY_TRIGGER_MINUTE
    + " (copies on the last day of the month only)");
}

function removeCopyServiceLogTrigger() {
  ScriptApp.getProjectTriggers()
    .filter((t) => t.getHandlerFunction() === SERVICE_LOG_CONFIG.COPY_TRIGGER_HANDLER)
    .forEach((t) => ScriptApp.deleteTrigger(t));
}

// Confirm Service Log and Service Log History are PROD spreadsheets: never write to them
// from DEV. Used by copyServiceLog and moveRecordByDate.
// envLabel_() and assertEnvironment_() are in config/Env.js.
function requireServiceLogProd_() {
  if (envLabel_() !== "PROD") {
    throw new Error("The Service Log copies write to PROD spreadsheets (Confirm Service Log, "
      + "Service Log History), so they run only in the PROD project (this is "
      + (envLabel_() || "an unknown project") + "). "
      + "copyServiceLog(true) gives a preview that changes nothing.");
  }
  assertEnvironment_();
}
