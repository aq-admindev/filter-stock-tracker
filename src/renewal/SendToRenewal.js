/**
 * =============================================================
 *  SendToRenewal.js  —  Service Log History -> Renewal
 * =============================================================
 *  Sends records from the "Service Log History" tab of this Tracker to
 *  "Service history" in the Renewal spreadsheet. Only 6th / 12th services
 *  with a done status are sent. Columns are copied BY POSITION: Service
 *  history must have the same columns, in the same order (header in row 6,
 *  data from row 7).
 *
 *  What to run
 *    Menu  Refresh -> "Send Last Month to Renewal"  runSendPreviousMonthNow
 *    Menu  Refresh -> "Send All to Renewal"         runSendAllToRenewalNow
 *    Editor, once: installSendPreviousMonthTrigger  (1st of the month ~02:05)
 *    Editor, once: installSyncServiceHistoryTrigger (on edit of this Tracker)
 *
 *  Settings: RENEWAL_CONFIG at the end of src/config/Config.js
 *    (Renewal spreadsheet id per environment: DEV -> test, PROD -> real).
 *
 *  Sections
 *    A. Menu buttons
 *    B. Send last month   (monthly trigger, never removes rows)
 *    C. Send all          (can REMOVE Renewal rows: RENEWAL_CONFIG.REMOVE_MISSING)
 *    D. Edit sync         (edit in Service Log History -> same row in Renewal)
 *    E. Helpers           (the send itself, filter, dates, messages)
 *
 *  Common changes
 *    - Other service numbers / statuses -> RENEWAL_CONFIG.SERVICE_NUMBER_PREFIXES
 *                                          / DONE_STATUSES (or isRenewalRecord_, E)
 *    - Never delete from Renewal        -> RENEWAL_CONFIG.REMOVE_MISSING: false
 *    - Trigger time                     -> RENEWAL_CONFIG.MONTHLY_TRIGGER_*
 *    - Header / data rows in Renewal    -> RENEWAL_CONFIG.TARGET.HEADER_ROW / DATA_START_ROW
 *  Uses from servicelog/: getLastDataRow, getExistingServiceIdsInTarget,
 *  serviceLogSpreadsheetId_, requireServiceLogEnv_. Every file shares one
 *  global scope: a new function needs a name no other file uses.
 */

// =============================================================
// ===== A. Menu buttons (redeem/Redeem.js onOpen, Refresh menu)
// =============================================================

/** Menu button: Refresh -> "Send Last Month to Renewal" (redeem/Redeem.js onOpen) */
function runSendPreviousMonthNow() {
  runMenuAction_("Send Last Month to Renewal", function () {
    return renewalResultMessage_(sendPreviousMonth());
  });
}

/** Menu button: Refresh -> "Send All to Renewal" (redeem/Redeem.js onOpen) */
function runSendAllToRenewalNow() {
  runMenuAction_("Send All to Renewal", function () {
    return renewalResultMessage_(moveAllRecordToServiceHistory());
  });
}

// =============================================================
// ===== B. Send last month: 1st of the month ~02:05, after the History copy (~01:30)
// =============================================================
// Previous month only (run in October -> September). Nothing is removed.

function sendPreviousMonth() {
  if (isMaintenanceMode_()) {
    Logger.log("Send previous month skipped: maintenance mode is on.");
    return { sent: 0, removed: [] };
  }
  const range = previousMonthRange_(new Date());
  Logger.log("Sending previous month: " + range.start + " -> " + range.end);
  return sendRecordByDate(range.start, range.end);
}

/** Run once from the editor. Safe to run again: the old trigger is removed first. */
function installSendPreviousMonthTrigger() {
  requireServiceLogEnv_();
  serviceLogSpreadsheetId_(RENEWAL_CONFIG.TARGET.ID, "Renewal"); // stop if none set
  removeSendPreviousMonthTrigger();
  const trigger = ScriptApp.newTrigger(RENEWAL_CONFIG.MONTHLY_TRIGGER_HANDLER)
    .timeBased()
    .onMonthDay(RENEWAL_CONFIG.MONTHLY_TRIGGER_DAY)
    .atHour(RENEWAL_CONFIG.MONTHLY_TRIGGER_HOUR)
    .nearMinute(RENEWAL_CONFIG.MONTHLY_TRIGGER_MINUTE)
    .inTimezone(Session.getScriptTimeZone())
    .create();
  Logger.log("Send previous month trigger created: " + trigger.getUniqueId());
}

function removeSendPreviousMonthTrigger() {
  ScriptApp.getProjectTriggers()
    .filter((t) => t.getHandlerFunction() === RENEWAL_CONFIG.MONTHLY_TRIGGER_HANDLER)
    .forEach((t) => ScriptApp.deleteTrigger(t));
}

// =============================================================
// ===== C. Send all
// =============================================================
// Every matching record not in Renewal yet. Renewal rows whose Service ID is no
// longer in Service Log History are REMOVED when RENEWAL_CONFIG.REMOVE_MISSING is true.

/** SEND ALL SERVICE (6th & 12th, done) TO SERVICE HISTORY AT RENEWAL */
function moveAllRecordToServiceHistory() {
  console.log("Triggered at: " + new Date());
  return sendRecord();
}

/** Same as above (name kept from the old project) */
function sendRecord() {
  return sendRecordByDate(); // no dates = all months
}

// =============================================================
// ===== D. Edit sync: Service Log History -> Renewal
// =============================================================
// An edit in Service Log History overwrites the row with the same Service ID in
// Service history. Rows not in Renewal are left alone. Edits on other tabs are
// ignored at once. Compared and written BY POSITION.

function syncToServiceHistory(e) {
  // The Tracker is edited all day: only react to Service Log History
  if (e && e.range && e.range.getSheet().getName() !== RENEWAL_CONFIG.SOURCE.SHEET) return;
  if (isMaintenanceMode_()) return;
  try {
    requireServiceLogEnv_();
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const sourceSheet = ss.getSheetByName(RENEWAL_CONFIG.SOURCE.SHEET);
    if (!sourceSheet) throw new Error('Sheet "' + RENEWAL_CONFIG.SOURCE.SHEET + '" not found');
    const targetSheet = renewalSpreadsheet_().getSheetByName(RENEWAL_CONFIG.TARGET.SHEET);
    if (!targetSheet) throw new Error('Sheet "' + RENEWAL_CONFIG.TARGET.SHEET + '" not found in Renewal');

    const start = RENEWAL_CONFIG.TARGET.DATA_START_ROW;
    const sourceLastColumn = sourceSheet.getLastColumn();
    const targetLastColumn = targetSheet.getLastColumn();
    const sourceLastRow = sourceSheet.getLastRow();
    const targetLastRow = targetSheet.getLastRow();
    if (sourceLastRow < 2) return Logger.log("No data in Service Log History");
    if (targetLastRow < start) return Logger.log("No data in Service history");

    const sourceHeader = sourceSheet.getRange(1, 1, 1, sourceLastColumn).getValues()[0];
    const targetHeader = targetSheet
      .getRange(RENEWAL_CONFIG.TARGET.HEADER_ROW, 1, 1, targetLastColumn)
      .getValues()[0];
    const sourceIdCol = sourceHeader.indexOf(RENEWAL_CONFIG.SERVICE_ID);
    const targetIdCol = targetHeader.indexOf(RENEWAL_CONFIG.SERVICE_ID);
    if (sourceIdCol === -1) throw new Error('"' + RENEWAL_CONFIG.SERVICE_ID + '" not found in Service Log History');
    if (targetIdCol === -1) throw new Error('"' + RENEWAL_CONFIG.SERVICE_ID + '" not found in Service history');

    // Only the edited rows when we know them, otherwise the whole sheet
    let firstRow = 2;
    let numRows = sourceLastRow - 1;
    if (e && e.range) {
      firstRow = Math.max(e.range.getRow(), 2);
      numRows = Math.min(e.range.getLastRow(), sourceLastRow) - firstRow + 1;
      if (numRows < 1) return;
    }
    const sourceData = sourceSheet.getRange(firstRow, 1, numRows, sourceLastColumn).getValues();
    const targetData = targetSheet
      .getRange(start, 1, targetLastRow - start + 1, targetLastColumn)
      .getValues();

    // Service ID -> index in targetData (first one wins)
    const targetIdMap = new Map();
    targetData.forEach((row, i) => {
      const id = String(row[targetIdCol]).trim();
      if (id && !targetIdMap.has(id)) targetIdMap.set(id, i);
    });

    const width = Math.min(sourceHeader.length, targetLastColumn);
    let updated = 0;
    sourceData.forEach((sourceRow) => {
      const id = String(sourceRow[sourceIdCol]).trim();
      const index = id ? targetIdMap.get(id) : undefined;
      if (index === undefined) return; // not in Renewal
      const targetRow = targetData[index];
      let changed = false;
      for (let col = 0; col < width; col++) {
        const a = sourceRow[col];
        const b = targetRow[col];
        const same = a instanceof Date && b instanceof Date
          ? a.getTime() === b.getTime()
          : String(a) === String(b);
        if (!same) { changed = true; break; }
      }
      if (!changed) return;
      // Write only that row, so the rest of Renewal is never rewritten
      targetSheet.getRange(start + index, 1, 1, width).setValues([sourceRow.slice(0, width)]);
      Logger.log("Renewal sync updated: " + id);
      updated++;
    });
    Logger.log(updated ? "Renewal sync: updated " + updated + " record(s)" : "Renewal sync: nothing to update");
  } catch (err) {
    Logger.log("Renewal sync error: " + err.message);
    throw err; // shows as failed in Executions
  }
}

/** Run once from the editor. Safe to run again: the old trigger is removed first. */
function installSyncServiceHistoryTrigger() {
  requireServiceLogEnv_();
  serviceLogSpreadsheetId_(RENEWAL_CONFIG.TARGET.ID, "Renewal"); // stop if none set
  removeSyncServiceHistoryTrigger();
  ScriptApp.newTrigger(RENEWAL_CONFIG.SYNC_TRIGGER_HANDLER)
    .forSpreadsheet(SpreadsheetApp.getActiveSpreadsheet())
    .onEdit()
    .create();
  Logger.log("Renewal auto sync trigger installed.");
}

function removeSyncServiceHistoryTrigger() {
  ScriptApp.getProjectTriggers()
    .filter((t) => t.getHandlerFunction() === RENEWAL_CONFIG.SYNC_TRIGGER_HANDLER)
    .forEach((t) => ScriptApp.deleteTrigger(t));
}

// =============================================================
// ===== E. Helpers
// =============================================================

// The Renewal spreadsheet for this environment (DEV -> test, PROD -> real)
function renewalSpreadsheet_() {
  return SpreadsheetApp.openById(
    serviceLogSpreadsheetId_(RENEWAL_CONFIG.TARGET.ID, "Renewal")
  );
}

// True when a row is a 6th / 12th service with a done status
function isRenewalRecord_(serviceNumber, status) {
  const number = String(serviceNumber).replace(/\s+/g, "").toLowerCase();
  const done = String(status).trim().replace(/\s+/g, " ");
  return (
    RENEWAL_CONFIG.SERVICE_NUMBER_PREFIXES.some((p) => number.startsWith(p)) &&
    RENEWAL_CONFIG.DONE_STATUSES.indexOf(done) !== -1
  );
}

/**
 * Send records from Service Log History to Service history (Renewal).
 *   startDate/endDate : only rows whose Timestamp is in this range (both or neither).
 *                       Without dates every row is checked, and Renewal rows whose
 *                       Service ID is gone from the source are removed
 *                       (only when RENEWAL_CONFIG.REMOVE_MISSING is true).
 * Skips rows whose Service ID is already in Renewal. Returns
 * { sent, removed: [ids] }.
 */
function sendRecordByDate(startDate, endDate) {
  requireServiceLogEnv_();
  const hasDates = !!(startDate && endDate);
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sourceRng = ss.getRange(RENEWAL_CONFIG.SOURCE.RANGE);
  const sourceSheet = sourceRng.getSheet();

  // Read from the range's first row down to the sheet's last row
  const startRow = sourceRng.getRow();
  const numRows = sourceSheet.getLastRow() - startRow + 1;
  if (numRows <= 1) {
    Logger.log("Renewal: no records in " + sourceSheet.getName());
    return { sent: 0, removed: [] };
  }
  const allData = sourceSheet
    .getRange(startRow, sourceRng.getColumn(), numRows, sourceRng.getNumColumns())
    .getValues();

  const header = allData[0];
  const headerMap = {};
  header.forEach((name, index) => (headerMap[name] = index));
  const serviceNumberCol = headerMap[RENEWAL_CONFIG.SERVICENUMBER];
  const statusCol = headerMap[RENEWAL_CONFIG.STATUS];
  const serviceIdCol = headerMap[RENEWAL_CONFIG.SERVICE_ID];
  const timeCol = headerMap[RENEWAL_CONFIG.TIMESTAMP];
  [
    [serviceNumberCol, RENEWAL_CONFIG.SERVICENUMBER],
    [statusCol, RENEWAL_CONFIG.STATUS],
    [serviceIdCol, RENEWAL_CONFIG.SERVICE_ID],
    [timeCol, RENEWAL_CONFIG.TIMESTAMP],
  ].forEach(([col, name]) => {
    if (col === undefined)
      throw new Error('Column "' + name + '" not found in ' + sourceSheet.getName() + ".");
  });

  const targetSS = renewalSpreadsheet_();
  const target = targetSS.getSheetByName(RENEWAL_CONFIG.TARGET.SHEET);
  if (!target)
    throw new Error('Sheet "' + RENEWAL_CONFIG.TARGET.SHEET + '" not found in the Renewal spreadsheet.');
  const targetCol = targetSS.getRange(RENEWAL_CONFIG.TARGET.RANGE).getColumn();

  const lock = LockService.getScriptLock();
  lock.waitLock(RENEWAL_CONFIG.LOCK_TIMEOUT);
  try {
    const existingIds = getExistingServiceIdsInTarget(
      target,
      RENEWAL_CONFIG.TARGET.DATA_START_ROW,
      targetCol,
      header.length,
      serviceIdCol
    );

    // Collect the records to send
    const sourceIds = new Set();
    const rows = [];
    for (let i = 1; i < allData.length; i++) {
      const row = allData[i];
      const serviceId = String(row[serviceIdCol]).trim();
      if (hasDates) {
        const ts = row[timeCol];
        if (!(ts instanceof Date) || isNaN(ts.getTime())) continue;
        if (ts < startDate || ts > endDate) continue;
      }
      if (serviceId) sourceIds.add(serviceId);
      if (!serviceId || existingIds.has(serviceId)) continue;
      if (!isRenewalRecord_(row[serviceNumberCol], row[statusCol])) continue;
      rows.push(row);
      existingIds.add(serviceId);
    }

    // Without dates: remove Renewal rows whose Service ID is gone from the source
    let removed = [];
    if (!hasDates && RENEWAL_CONFIG.REMOVE_MISSING) {
      const newIds = new Set(rows.map((r) => String(r[serviceIdCol]).trim()));
      removed = [...existingIds].filter((id) => !sourceIds.has(id) && !newIds.has(id));
      if (removed.length) {
        removeRowsByServiceIdTarget(
          target,
          removed,
          RENEWAL_CONFIG.TARGET.DATA_START_ROW,
          targetCol,
          header.length,
          serviceIdCol
        );
        Logger.log("Renewal: removed (no longer in source): " + removed.join(", "));
      }
    }

    // Oldest first
    rows.sort((a, b) => new Date(a[timeCol]) - new Date(b[timeCol]));

    // Header row in Renewal = Service Log History's header
    target
      .getRange(RENEWAL_CONFIG.TARGET.HEADER_ROW, targetCol, 1, header.length)
      .setValues([header]);

    if (rows.length) {
      const lastRow = getLastDataRow(
        target,
        targetCol,
        header.length,
        RENEWAL_CONFIG.TARGET.DATA_START_ROW
      );
      const writeRow = Math.max(lastRow + 1, RENEWAL_CONFIG.TARGET.DATA_START_ROW);
      if (writeRow + rows.length - 1 > target.getMaxRows())
        target.insertRowsAfter(target.getMaxRows(), writeRow + rows.length - 1 - target.getMaxRows());
      target.getRange(writeRow, targetCol, rows.length, header.length).setValues(rows);
      target
        .getRange(writeRow, targetCol + timeCol, rows.length, 1)
        .setNumberFormat(RENEWAL_CONFIG.TIMESTAMP_FORMAT);
    }
    SpreadsheetApp.flush();
    Logger.log("Renewal: sent " + rows.length + " record(s), removed " + removed.length);
    return { sent: rows.length, removed: removed };
  } finally {
    lock.releaseLock();
  }
}

/** Delete the Renewal rows whose Service ID is in idsToRemove (bottom up). */
function removeRowsByServiceIdTarget(sheet, idsToRemove, startRow, col, numCol, serviceIdColIndex) {
  const lastRow = getLastDataRow(sheet, col, numCol, startRow);
  if (lastRow < startRow) return;
  const data = sheet.getRange(startRow, col, lastRow - startRow + 1, numCol).getValues();
  const idSet = new Set(idsToRemove);
  for (let i = data.length - 1; i >= 0; i--) {
    if (idSet.has(String(data[i][serviceIdColIndex]).trim())) {
      sheet.deleteRow(startRow + i);
    }
  }
}

// First and last moment of the previous month (script time zone of the Date object)
function previousMonthRange_(today) {
  return {
    start: new Date(today.getFullYear(), today.getMonth() - 1, 1, 0, 0, 0, 0),
    end: new Date(today.getFullYear(), today.getMonth(), 0, 23, 59, 59, 999),
  };
}

// Message for the menu pop-ups
function renewalResultMessage_(result) {
  let msg = "Sent " + result.sent + " record(s) to Service history (Renewal).\n"
    + "Records already there were skipped.";
  if (result.removed.length)
    msg += "\n\nRemoved " + result.removed.length + " row(s) no longer in Service Log History:\n"
      + result.removed.join(", ");
  return msg;
}
