function ensureServiceScheduleIds_(spreadsheet, headers, rows, timeZone) {
  const sheet = findSheetByName_(spreadsheet, REDEEM_CONFIG.SERVICE_SHEET);
  const idColumn = headers.indexOf("ID") + 1;
  const usedIds = {};
  const rowCount = sheet.getLastRow() - REDEEM_CONFIG.SERVICE_DATA_START_ROW + 1;
  if (rowCount > 0) {
    sheet.getRange(REDEEM_CONFIG.SERVICE_DATA_START_ROW, idColumn, rowCount, 1)
      .getDisplayValues().forEach(function (values) {
        const id = displayValue_(values[0]);
        if (!id) return;
        if (usedIds[id]) throw new Error("Duplicate Service Schedule ID: " + id);
        usedIds[id] = true;
      });
  }
  const assignments = [];
  rows.forEach(function (row) {
    if (isValidScheduleId_(row.ID)) return;
    let id = "";
    do {
      id = buildServiceScheduleId_(row.Date, timeZone);
    } while (usedIds[id]);
    assignments.push({ rowNumber: row.__rowNumber, id: id });
    row.ID = id;
    usedIds[id] = true;
  });
  writeSparseColumnValues_(sheet, idColumn, assignments.map(function (assignment) {
    return { rowNumber: assignment.rowNumber, value: assignment.id };
  }));
  if (assignments.length) SpreadsheetApp.flush();
}

function setScheduleIdFontColor_(spreadsheet, headers, rowNumbers, color) {
  if (!rowNumbers.length) return 0;
  const sheet = findSheetByName_(spreadsheet, REDEEM_CONFIG.SERVICE_SHEET);
  const idColumn = headers.indexOf("ID") + 1;
  if (!sheet || idColumn <= 0) return 0;
  const unique = {};
  rowNumbers.forEach(function (rowNumber) {
    if (rowNumber > 0) unique[rowNumber] = true;
  });
  const sorted = Object.keys(unique).map(Number).sort(function (a, b) { return a - b; });
  if (!sorted.length) return 0;
  // A locked ID cell (schedule/ScheduleLock.js) refuses a staff member's colour change. The colour
  // is only a hint, so that is logged and skipped; the 1-minute cycle colours reset rows red.
  let start = 0;
  let coloured = 0;
  for (let index = 1; index <= sorted.length; index++) {
    if (index < sorted.length && sorted[index] === sorted[index - 1] + 1) continue;
    try {
      sheet.getRange(sorted[start], idColumn, index - start, 1).setFontColor(color);
      coloured += index - start;
    } catch (error) {
      Logger.log("ID colour skipped for rows " + sorted[start] + "-" + sorted[index - 1] + ": " + error.message);
    }
    start = index;
  }
  SpreadsheetApp.flush();
  return coloured;
}

function isValidScheduleId_(value) {
  return /^SS-\d{8}-[0-9A-F]{8}$/i.test(displayValue_(value));
}

function buildServiceScheduleId_(date, timeZone) {
  return "SS-" + Utilities.formatDate(coerceDate_(date), timeZone, "yyyyMMdd")
    + "-" + Utilities.getUuid().replace(/-/g, "").slice(0, 8).toUpperCase();
}

function writeRedeemRowErrors_(spreadsheet, targetRows, errorColumn, rowErrors) {
  const sheet = findSheetByName_(spreadsheet, REDEEM_CONFIG.SERVICE_SHEET);
  const rowsToWrite = targetRows.map(function (row) {
    return { rowNumber: row.__rowNumber, value: rowErrors.get(row.__rowNumber) || "" };
  });
  if (!rowsToWrite.length) return;
  writeSparseColumnValues_(sheet, errorColumn, rowsToWrite);
  SpreadsheetApp.flush();
}
