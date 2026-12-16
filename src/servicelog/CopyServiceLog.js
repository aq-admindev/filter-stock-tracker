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
 *  install once with installCopyServiceLogTrigger).
 *  copyServiceLog(true) is a preview: it counts, changes nothing.
 *
 *  Writes to the spreadsheet set for this environment in
 *  SERVICE_LOG_CONFIG.CONFIRM.ID: DEV -> test spreadsheet, PROD -> real one.
 *
 *  Uses the helpers in helperFunction.js (sections A, C, D, E).
 */

// Confirm Service Log target, in the { id, sheet } shape copyToHistorySheet_ expects.
// Settings live in SERVICE_LOG_CONFIG.CONFIRM (config/Config.js).
function confirmServiceLogTarget_() {
  return {
    id: serviceLogSpreadsheetId_(SERVICE_LOG_CONFIG.CONFIRM.ID, "Confirm Service Log"),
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
  requireServiceLogEnv_();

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

/** Menu button: Refresh -> "Copy Service Log to Confirm Service Log" (redeem/Redeem.js onOpen) */
function runCopyServiceLogNow() {
  runMenuAction_("Copy to Confirm Service Log", function () {
    return copyServiceLog().join("\n")
      + "\n\nRecords already there were skipped. Service Log is unchanged.";
  });
}

/** Run once from the editor. Safe to run again: the old trigger is removed first. */
function installCopyServiceLogTrigger() {
  requireServiceLogEnv_();
  serviceLogSpreadsheetId_(SERVICE_LOG_CONFIG.CONFIRM.ID, "Confirm Service Log");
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

// =============================================================
// ===== Which spreadsheet to write to (per environment)
// =============================================================
// SERVICE_LOG_CONFIG.TARGET.ID and .CONFIRM.ID hold one id per environment
// ({ DEV: test spreadsheet, PROD: real one }), so DEV test rows never reach
// the real sheets. envLabel_() and assertEnvironment_() are in config/Env.js.

// The spreadsheet id for this project's environment. Throws when none is set.
//   ids  : SERVICE_LOG_CONFIG.TARGET.ID or SERVICE_LOG_CONFIG.CONFIRM.ID
//   what : sheet name, for the error message
function serviceLogSpreadsheetId_(ids, what) {
  const env = envLabel_();
  const id = String((ids && ids[env]) || "").trim();
  if (!id) {
    throw new Error("No " + what + " spreadsheet is set for " + (env || "this project")
      + " in SERVICE_LOG_CONFIG (config/Config.js). Nothing was copied.");
  }
  return id;
}

// Refuses when this project is pointed at the wrong Tracker spreadsheet
// (EXPECTED_SPREADSHEET_ID), the same guard the rest of the tracker uses.
function requireServiceLogEnv_() {
  assertEnvironment_();
}
