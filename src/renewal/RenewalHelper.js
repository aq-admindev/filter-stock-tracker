/**
 * =============================================================
 *  RenewalHelper.js  —  Helpers for sending records to Renewal
 * =============================================================
 *  Used by SendRecordToRenewal.js, SendPreviousMonth.js and
 *  SyncToServiceHistory.js. Nothing here is run directly.
 *
 *  Flow:  Service Log History (tab in this Tracker)
 *           -> "Service history" in the Renewal spreadsheet
 *  Only 6th / 12th services with a done status are sent
 *  (RENEWAL_CONFIG.SERVICE_NUMBER_PREFIXES / DONE_STATUSES).
 *  Columns are copied BY POSITION: Service history must have the same
 *  columns, in the same order, as Service Log History.
 *
 *  Settings: RENEWAL_CONFIG at the end of src/config/Config.js.
 *  Shared helpers from servicelog/: getLastDataRow, getExistingServiceIdsInTarget,
 *  serviceLogSpreadsheetId_, requireServiceLogEnv_. Every file shares one
 *  global scope, so new names here must not be used by another file.
 */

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
