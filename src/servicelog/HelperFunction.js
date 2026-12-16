/**
 * =============================================================
 *  helperFunction.js  —  Helpers for the two Service Log copies
 * =============================================================
 *  You don't run anything in this file directly. It is used by:
 *
 *    ACTION 1  copyservicelog.js        copyServiceLog()
 *              Service Log -> "Confirm Service Log"  (SERVICE_LOG_CONFIG.CONFIRM)
 *              columns matched BY HEADER NAME          -> section C, D, E
 *
 *    ACTION 2  MoveRecordToHistory.js   moveAllRecordToHistory()
 *              Service Log -> "Service Log History"  (SERVICE_LOG_CONFIG.TARGET)
 *              columns copied BY POSITION              -> section B
 *
 *  Both copy only: nothing is ever deleted from Service Log, because the
 *  tracker's status sync (sync/StatusSync.js) reads it every minute.
 *  Both skip a row whose Service ID is already in the target, so running
 *  either one again never makes duplicates.
 *
 *  Settings (sheet names, spreadsheet ids, headers, trigger time) are in
 *  SERVICE_LOG_CONFIG at the end of src/config/Config.js — change them there.
 *
 *  Sections
 *    A. Shared           used by both actions
 *    B. Action 2         copy to Service Log History (by position)
 *    C. Action 1         copy to Confirm Service Log (by header name)
 *    D. Header by name   find a column by its header text
 *    E. Header sync      keep Confirm Service Log's columns in step
 *
 *  Common changes
 *    - A header was renamed in Service Log    -> SERVICE_LOG_CONFIG (TIMESTAMP, SERVICE_ID, ...)
 *    - Service Log got more columns           -> SERVICE_LOG_CONFIG.SOURCE.CELL_RANGE (Action 2)
 *                                                 Action 1 picks new columns up by itself
 *    - Copy only some rows (e.g. by status)   -> the loop in moveRecordByDate (B) for Action 2,
 *                                                 the row filter in copyServiceLog for Action 1
 *    - A new helper                           -> add it to the section it belongs to. Every
 *      file shares one global scope: pick a name no other file uses
 *      (npm run validate reports a clash).
 */

// =============================================================
// ===== A. Shared (both actions)
// =============================================================

/**
 * Last row (number) that has any value in columns col..col+numCols-1,
 * looking from startRow down. Returns startRow - 1 when there is no data.
 * Safer than sheet.getLastRow(), which counts rows that only hold formatting.
 */
function getLastDataRow(sheet, col, numCols, startRow) {
  const maxRows = sheet.getMaxRows();
  const range = sheet.getRange(startRow, col, maxRows - startRow + 1, numCols);
  const values = range.getValues();

  for (let i = values.length - 1; i >= 0; i--) {
    if (values[i].some((cell) => cell !== "" && cell !== null)) {
      return startRow + i;
    }
  }
  return startRow - 1; // no data found — "last row" is just before data starts
}

// Cell value -> Date, or null if empty / invalid
function toDate_(value) {
  if (!value) return null;
  const d = value instanceof Date ? value : new Date(value);
  return isNaN(d.getTime()) ? null : d;
}

// True if tomorrow (in the script time zone) is the 1st.
// Used by the Action 1 trigger: Apps Script has no "last day of month" trigger.
function isLastDayOfMonth_(date) {
  const tomorrow = new Date(date.getTime() + 24 * 60 * 60 * 1000);
  return (
    Utilities.formatDate(tomorrow, Session.getScriptTimeZone(), "d") === "1"
  );
}

// =============================================================
// ===== B. Action 2: copy to Service Log History (by position)
// =============================================================
// Columns are copied BY POSITION: Service Log History must have the same
// columns, in the same order, as Service Log (range SOURCE.CELL_RANGE).

/**
 * Service IDs already in the target sheet, as a Set.
 *   serviceIdColIndex : 0-based, inside the numCols columns read from col
 */
function getExistingServiceIdsInTarget(
  sheet,
  startRow,
  col,
  numCols,
  serviceIdColIndex
) {
  const lastRow = sheet.getLastRow();
  const ids = new Set();
  if (lastRow < startRow) return ids;

  const existingData = sheet
    .getRange(startRow, col, lastRow - startRow + 1, numCols)
    .getValues();
  existingData.forEach((row) => {
    const id = String(row[serviceIdColIndex]).trim();
    if (id) ids.add(id);
  });
  return ids;
}

/**
 * Copy Service Log (this Tracker) -> Service Log History (SERVICE_LOG_CONFIG.TARGET.ID:
 * DEV -> test spreadsheet, PROD -> real one).
 * (The name says "move" from the old project; it only copies now.)
 *
 *   sourceSheetName  : "Service Log"
 *   sourceRange      : range on that sheet, header in its first row ("!A1:BO")
 *   targetRangeStart : "Service Log History!A1" (sheet + first column in the target)
 *   startDate/endDate: not used (the date filter below is switched off)
 *
 * Steps: read Service Log -> skip rows with no Service ID or one already in
 * History -> sort the new rows by Timestamp -> rewrite History's header row ->
 * append the new rows below the last filled row -> format the Timestamp column.
 */
function moveRecordByDate(
  sourceSheetName,
  sourceRange,
  targetRangeStart,
  startDate,
  endDate
) {
  console.log("Hello sent record");
  try {
    requireServiceLogEnv_();
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const sourceSheet = ss.getSheetByName(sourceSheetName);
    if (!sourceSheet) {
      throw new Error("Source sheet not found.");
    }
    const sourceRng = sourceSheet.getRange(sourceRange);
    const allData = sourceRng.getValues();
    const header = allData[0];
    const headerMap = {};
    header.forEach((name, index) => (headerMap[name] = index));

    // Header names must match EXACTLY (spaces and # included)
    const serviceNumberCol = headerMap[SERVICE_LOG_CONFIG.SERVICENUMBER];
    const statusCol = headerMap[SERVICE_LOG_CONFIG.STATUS];
    const serviceIdCol = headerMap[SERVICE_LOG_CONFIG.SERVICE_ID];
    const timeCol = headerMap[SERVICE_LOG_CONFIG.TIMESTAMP];
    const sourceIds = new Set();

    // Target sheet (in the Service Log History spreadsheet)
    const targetSS = SpreadsheetApp.openById(
      serviceLogSpreadsheetId_(SERVICE_LOG_CONFIG.TARGET.ID, "Service Log History")
    );
    const targetSheetRng = targetSS.getRange(targetRangeStart);
    const newData = targetSS.getSheetByName(targetSheetRng.getSheet().getName());

    // Stop before copying anything if a column or the target is missing
    if (serviceNumberCol === undefined) {
      throw new Error('Column "Number of Service" not found.');
    }
    if (statusCol === undefined) {
      throw new Error('Column "Status" not found.');
    }
    if (serviceIdCol === undefined) {
      throw new Error('Column "' + SERVICE_LOG_CONFIG.SERVICE_ID + '" not found.');
    }
    if (timeCol === undefined) {
      throw new Error('Column "' + SERVICE_LOG_CONFIG.TIMESTAMP + '" not found.');
    }
    if (!newData) {
      throw new Error("Target sheet not found.");
    }
    const exsitingIds = getExistingServiceIdsInTarget(
      newData,
      SERVICE_LOG_CONFIG.TARGET.DATA_START_ROW_NUM,
      targetSheetRng.getColumn(),
      header.length,
      serviceIdCol
    );

    // Collect the rows to copy (data[0] is the header)
    const data = [header];
    // const doneStatuses = ["DONE", "DONE + PAY", "DONE + NOT PAY"];
    for (let i = 1; i < allData.length; i++) {
      const serviceNumber = String(allData[i][serviceNumberCol]).trim();
      const status = String(allData[i][statusCol]).trim().replace(/\s+/g, " ");
      // Date filter (switched off): copy only rows between startDate and endDate
      // const timestamp = allData[i][timeCol];
      // if (startDate && endDate) {
      //   if (!(timestamp instanceof Date) || isNaN(timestamp.getTime())) {
      //     continue;
      //   }
      //   if (timestamp < startDate || timestamp > endDate) {
      //     continue;
      //   }
      // }
      const serviceId = String(allData[i][serviceIdCol]).trim();
      if (serviceId) sourceIds.add(serviceId);

      // No Service ID, or already in History -> skip
      if (!serviceId || exsitingIds.has(serviceId)) {
        continue;
      }

      // Status filter (switched off): copy only 6th/12th services that are done
      // const normalizedServiceNumber = serviceNumber.replace(/\s+/g, "").toLowerCase();
      // if ((normalizedServiceNumber.startsWith("6") || normalizedServiceNumber.startsWith("12")) && doneStatuses.includes(status)) {
      data.push(allData[i]);
      exsitingIds.add(serviceId);
      // }
    }

    // Sort collected records by Timestamp (ascending — oldest first)
    const sortedRecords = data.slice(1).sort((a, b) => {
      const dateA = new Date(a[timeCol]);
      const dateB = new Date(b[timeCol]);
      return dateA - dateB;
    });
    const sortedData = [data[0], ...sortedRecords]; // header + sorted rows

    // Write Service Log's header into History (row TARGET.HEADER_ROW_NUM)
    newData
      .getRange(
        SERVICE_LOG_CONFIG.TARGET.HEADER_ROW_NUM,
        targetSheetRng.getColumn(),
        1,
        data[0].length
      )
      .setValues([data[0]]);

    if (sortedData.length > 1) {
      // Append below the last filled row
      const lastRow = getLastDataRow(
        newData,
        targetSheetRng.getColumn(),
        header.length,
        SERVICE_LOG_CONFIG.TARGET.DATA_START_ROW_NUM
      );
      const startRow = Math.max(lastRow + 1, SERVICE_LOG_CONFIG.TARGET.DATA_START_ROW_NUM);

      const newDataRng = newData.getRange(
        startRow,
        targetSheetRng.getColumn(),
        sortedData.length - 1,
        sortedData[0].length
      );
      console.log("Data Have been send");
      newDataRng.setValues(sortedData.slice(1));
      // Ensure timestamp column displays date + time correctly
      const timeColInSelected = timeCol; // index within your row array
      newData
        .getRange(
          startRow,
          targetSheetRng.getColumn() + timeColInSelected,
          sortedData.length - 1,
          1
        )
        .setNumberFormat("dd/MM/yyyy HH:mm:ss");
    }
    console.log("Copied " + (sortedData.length - 1) + " record(s) to Service Log History. Service Log is unchanged.");
    return sortedData.length - 1; // number of records copied (shown by the menu button)
  } catch (err) {
    Logger.log("Error in moveRecordToHistory: " + err.message);
    throw err;
  }
}

// =============================================================
// ===== C. Action 1: copy to Confirm Service Log (by header name)
// =============================================================
// Kept from Move_Monthly_Record.js (old Service Portal project). The monthly move of
// Service Ticket / Service Status / Sales Log / Complaint Log stays in that project.

/**
 * Append rows from the source sheet to a target sheet in another spreadsheet.
 *   target = { id: <spreadsheet ID>, sheet: <sheet name> }
 *            (copyServiceLog passes confirmServiceLogTarget_())
 *   - The target is never cleared: old records stay, new rows go at the bottom
 *   - A header in the source that the target doesn't have is added to the target
 *     (same position; old rows move with their column) — see section E
 *   - A row whose Service ID is already in the target is skipped
 * Returns { name, added, skipped, newColumns, tsCol }
 */
function copyToHistorySheet_(source, rows, target, formats) {
  const historySS = SpreadsheetApp.openById(target.id);
  const name = target.sheet;
  const history =
    historySS.getSheetByName(name) ||
    createHistorySheet_(historySS, source, name);

  // Header: add the source's missing column(s) to the target
  const srcHeader = hsReadHeader_(source, 1);
  const sync = hsSyncColumns_(srcHeader, history, 1, false);
  const histHeader = sync.headers;
  const width = histHeader.length;

  // Service IDs already in the target
  const idCol = histHeader.map(hsKey_).indexOf(hsKey_(SERVICE_LOG_CONFIG.SERVICE_ID));
  const lastData = getLastDataRow(history, 1, width, 2);
  const ids = new Set();
  if (idCol !== -1 && lastData >= 2) {
    history
      .getRange(2, idCol + 1, lastData - 1, 1)
      .getValues()
      .forEach((r) => {
        const id = String(r[0]).trim();
        if (id) ids.add(id);
      });
  }

  // Place each value under the same header in the target, skip known IDs
  const colMap = hsColumnMap_(srcHeader, histHeader);
  const remapped = hsRemapRows_(
    rows.map((r) => r.slice(0, srcHeader.length)),
    colMap,
    width
  );
  const remappedFormats = hsRemapRows_(
    formats.map((r) => r.slice(0, srcHeader.length)),
    colMap,
    width,
    "General"
  );
  const toAdd = [];
  const addFormats = [];
  remapped.forEach((row, i) => {
    const id = idCol === -1 ? "" : String(row[idCol]).trim();
    if (id && ids.has(id)) return;
    if (id) ids.add(id);
    toAdd.push(row);
    addFormats.push(remappedFormats[i]);
  });

  // Timestamp column in the target — same header matching as the copy above
  const tsCol = histHeader.map(hsKey_).indexOf(hsKey_(SERVICE_LOG_CONFIG.TIMESTAMP));
  if (tsCol === -1) {
    Logger.log(
      '⚠ no "' +
        SERVICE_LOG_CONFIG.TIMESTAMP +
        '" column in ' +
        name +
        ". Headers: " +
        histHeader.join(" | ")
    );
  }

  if (toAdd.length) {
    const start = Math.max(lastData + 1, 2);
    hsEnsureRows_(history, start + toAdd.length - 1);
    const tsRange =
      tsCol === -1 ? null : history.getRange(start, tsCol + 1, toAdd.length, 1);
    const range = history.getRange(start, 1, toAdd.length, width);
    range.setNumberFormats(addFormats); // source formats (time stays time) ...
    if (tsRange) tsRange.setNumberFormat(SERVICE_LOG_CONFIG.TIMESTAMP_FORMAT); // before writing ...
    range.setValues(toAdd);
    if (tsRange) tsRange.setNumberFormat(SERVICE_LOG_CONFIG.TIMESTAMP_FORMAT); // ... and after, so it always wins
  }

  return {
    name: name,
    added: toAdd.length,
    skipped: rows.length - toAdd.length,
    newColumns: sync.added,
    tsCol: tsCol === -1 ? null : tsCol + 1,
  };
}

/**
 * Create the target sheet (it did not exist yet) with the source's header.
 * (copyTo doesn't work between spreadsheets, so the header is written as values.)
 */
function createHistorySheet_(historySS, source, name) {
  const sheet = historySS.insertSheet(name);
  const header = hsReadHeader_(source, 1);
  if (header.length) {
    ensureColumns_(sheet, header.length);
    sheet
      .getRange(1, 1, 1, header.length)
      .setValues([header])
      .setFontWeight("bold");
  }
  sheet.setFrozenRows(1);
  return sheet;
}

// Make sure a sheet has at least n columns
function ensureColumns_(sheet, n) {
  const max = sheet.getMaxColumns();
  if (max < n) sheet.insertColumnsAfter(max, n - max);
}

// =============================================================
// ===== D. Header by name
// =============================================================

// "  Customer Name " -> "customer name"
function normalizeHeader_(h) {
  return String(h).trim().toLowerCase();
}

/**
 * Column number (1-based) for a header name in row 1, or 0 if not found.
 *   findColumn_(sheet, 'Timestamp') -> 1
 * Uses the tracker's getHeaders_(sheet, headerRow) from core/Utils.js
 * (always pass the row: the tracker's version needs it).
 */
function findColumn_(sheet, headerName) {
  const want = normalizeHeader_(headerName);
  return getHeaders_(sheet, 1).findIndex((h) => normalizeHeader_(h) === want) + 1;
}

// =============================================================
// ===== E. Header sync (Confirm Service Log columns)
// =============================================================
// Keeps the target's header in step with Service Log:
//  - A column added ANYWHERE in Service Log is inserted at the same
//    position in the target. Old rows move with their column, so they
//    stay under the right header.
//  - Rows are then written BY HEADER NAME, never by position.
//  - Matching ignores upper/lower case and extra spaces.
//  - A column removed/renamed in Service Log is NOT deleted from the
//    target (old rows still have data there). A RENAMED column is
//    therefore added as a new column.
// Names start with "hs" (header sync) to keep them apart from other helpers.

// "  Customer   Name " -> "customer name"
function hsKey_(h) {
  return String(h).replace(/\s+/g, " ").trim().toLowerCase();
}

// Unique key per column so blank / repeated headers still match in order
//   ['Remark', '', 'Remark'] -> ['remark#1', '#1', 'remark#2']
function hsKeys_(headers) {
  const seen = {};
  return headers.map((h) => {
    const k = hsKey_(h);
    seen[k] = (seen[k] || 0) + 1;
    return k + "#" + seen[k];
  });
}

// Header row of a sheet, without the empty cells at the end
function hsReadHeader_(sheet, headerRow) {
  const lastCol = sheet.getLastColumn();
  if (!lastCol) return [];
  const headers = sheet.getRange(headerRow, 1, 1, lastCol).getValues()[0];
  while (headers.length && String(headers[headers.length - 1]).trim() === "")
    headers.pop();
  return headers;
}

/**
 * Insert every source header that the target is missing, at the same position:
 * right after the header that comes before it in the source.
 *
 *   source: Time | Name | NEW | Phone
 *   target: Time | Name | Phone        -> Time | Name | NEW | Phone
 *
 *   dryRun : true = only report, change nothing
 * Returns { added: ['NEW'], headers: [target header after the insert] }
 */
function hsSyncColumns_(srcHeaders, target, headerRow, dryRun) {
  const headers = hsReadHeader_(target, headerRow);
  const keys = hsKeys_(headers);
  const added = [];
  let prevPos = -1; // position in target of the previous source header

  hsKeys_(srcHeaders).forEach((key, i) => {
    const pos = keys.indexOf(key);
    if (pos !== -1) {
      prevPos = pos;
      return;
    }

    const insertAt = prevPos + 1; // 0-based
    if (!dryRun) {
      if (insertAt === 0) target.insertColumnBefore(1);
      else target.insertColumnAfter(insertAt); // new column = insertAt + 1 (1-based)
      target.getRange(headerRow, insertAt + 1).setValue(srcHeaders[i]);
    }
    keys.splice(insertAt, 0, key);
    headers.splice(insertAt, 0, srcHeaders[i]);
    added.push(String(srcHeaders[i]) || "(blank)");
    prevPos = insertAt;
  });

  return { added: added, headers: headers };
}

/**
 * For each source column: its index in the target (-1 = no such column).
 */
function hsColumnMap_(srcHeaders, tgtHeaders) {
  const tgtKeys = hsKeys_(tgtHeaders);
  return hsKeys_(srcHeaders).map((k) => tgtKeys.indexOf(k));
}

// Rearrange source rows into the target's column order
function hsRemapRows_(rows, colMap, width, fill) {
  return rows.map((row) => {
    const out = new Array(width).fill(fill === undefined ? "" : fill);
    row.forEach((value, i) => {
      if (colMap[i] !== -1) out[colMap[i]] = value;
    });
    return out;
  });
}

// Make sure a sheet has at least lastRow rows (so a write never falls off the bottom)
function hsEnsureRows_(sheet, lastRow) {
  const max = sheet.getMaxRows();
  if (lastRow > max) sheet.insertRowsAfter(max, lastRow - max);
}
