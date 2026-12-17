/**
 * =============================================================
 *  CopyReturnForm.js  —  Copy Return Form -> Return Form History
 * =============================================================
 *  Copies every Return Form row to the "Return Form History" tab of this
 *  Tracker. COPY ONLY: Return Form is never changed, because
 *    - sync/ReturnSync.js builds each return id from its ROW NUMBER, and
 *    - sync/ReturnNotify.js remembers the last row it sent,
 *  so deleting rows there would re-deduct filters and stop the messages.
 *
 *  History has the same columns as Return Form. Duplicates are checked with
 *  Return Form's own "ID" column (AppSheet key): a row whose ID is already in
 *  History is skipped, so running it again never makes duplicates. A row with
 *  an empty ID is not copied (it can't be checked). Old History rows are
 *  never overwritten: new rows go below the last filled row.
 *
 *  Columns are matched BY HEADER NAME (case and extra spaces ignored). A new
 *  Return Form column is added to History by itself.
 *
 *  Formatting: each new History row gets the look of its Return Form row
 *  (font, size, bold, colour, fill, border, alignment, wrap, number format).
 *  Drop-downs and conditional formatting are NOT copied (see copyReturnFormats_).
 *
 *  What to run
 *    Menu  Refresh -> "Copy Return Form to History"  runReturnFormHistoryNow
 *    Editor, once: installReturnFormHistoryTrigger   (1st of the month ~01:45)
 *  Settings: RETURN_HISTORY_CONFIG at the end of src/config/Config.js.
 *  Uses from servicelog/HelperFunction.js: getLastDataRow, hsReadHeader_,
 *  hsSyncColumns_, hsColumnMap_, hsRemapRows_, hsEnsureRows_, hsKey_, ensureColumns_.
 */

// =============================================================
// ===== Copy
// =============================================================

/**
 * Copy new Return Form rows to Return Form History.
 * Returns { added, skipped, noId, newColumns, created }.
 */
function copyReturnFormToHistory() {
  assertEnvironment_();
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const source = ss.getSheetByName(RETURN_HISTORY_CONFIG.SOURCE_SHEET);
  if (!source) throw new Error('Sheet "' + RETURN_HISTORY_CONFIG.SOURCE_SHEET + '" not found');
  const srcHeader = hsReadHeader_(source, MAIN_STOCK_CONFIG.RETURN_HEADER_ROW);
  const srcIdCol = srcHeader.map(hsKey_).indexOf(hsKey_(RETURN_HISTORY_CONFIG.ID_HEADER));
  if (srcIdCol === -1)
    throw new Error('"' + RETURN_HISTORY_CONFIG.ID_HEADER + '" column not found in ' + source.getName());

  // Return Form rows that have an ID (values + number formats + row number)
  const first = MAIN_STOCK_CONFIG.RETURN_DATA_START_ROW;
  const lastRow = getLastDataRow(source, 1, srcHeader.length, first);
  const rows = [];
  const formats = [];
  const srcRowNums = []; // Return Form row of each entry in rows
  let noId = 0; // filled rows without an ID (not copied)
  if (lastRow >= first) {
    const range = source.getRange(first, 1, lastRow - first + 1, srcHeader.length);
    const values = range.getValues();
    const numberFormats = range.getNumberFormats();
    values.forEach((row, i) => {
      if (!String(row[srcIdCol]).trim()) {
        if (row.some((v) => v !== "" && v !== null)) noId++; // filled but no ID
        return;
      }
      rows.push(row);
      formats.push(numberFormats[i]);
      srcRowNums.push(first + i);
    });
  }
  if (!rows.length) return { added: 0, skipped: 0, noId: noId, newColumns: [], created: false };

  const lock = LockService.getScriptLock();
  lock.waitLock(RETURN_HISTORY_CONFIG.LOCK_TIMEOUT);
  try {
    // History tab (created with Return Form's header when missing)
    const fullHeader = srcHeader;
    let history = ss.getSheetByName(RETURN_HISTORY_CONFIG.HISTORY_SHEET);
    const created = !history;
    if (!history) {
      history = ss.insertSheet(RETURN_HISTORY_CONFIG.HISTORY_SHEET);
      ensureColumns_(history, fullHeader.length);
      history.getRange(1, 1, 1, fullHeader.length).setValues([fullHeader]).setFontWeight("bold");
      // Header look from Return Form (same column order)
      copyReturnFormats_(source, history, [MAIN_STOCK_CONFIG.RETURN_HEADER_ROW], 1,
        fullHeader.map((h, j) => j));
      history.setFrozenRows(1);
    }

    // Add Return Form columns that History doesn't have yet
    const sync = hsSyncColumns_(fullHeader, history, 1, false);
    const histHeader = sync.headers;
    const width = histHeader.length;
    const idCol = histHeader.map(hsKey_).indexOf(hsKey_(RETURN_HISTORY_CONFIG.ID_HEADER));

    // IDs already in History
    const lastData = getLastDataRow(history, 1, width, 2);
    const ids = new Set();
    if (lastData >= 2) {
      history.getRange(2, idCol + 1, lastData - 1, 1).getValues()
        .forEach((r) => { const id = String(r[0]).trim(); if (id) ids.add(id); });
    }

    // Put each value under the same header in History, skip known ids
    const colMap = hsColumnMap_(fullHeader, histHeader);
    const remapped = hsRemapRows_(rows, colMap, width);
    const remappedFormats = hsRemapRows_(formats, colMap, width, "General");
    const toAdd = [];
    const addFormats = [];
    const addSrcRows = [];
    remapped.forEach((row, i) => {
      const id = String(row[idCol]).trim();
      if (ids.has(id)) return;
      ids.add(id);
      toAdd.push(row);
      addFormats.push(remappedFormats[i]);
      addSrcRows.push(srcRowNums[i]);
    });

    if (toAdd.length) {
      const start = Math.max(lastData + 1, 2);
      hsEnsureRows_(history, start + toAdd.length - 1);
      const range = history.getRange(start, 1, toAdd.length, width);
      range.setNumberFormats(addFormats); // Return Form's formats (dates stay dates)
      range.setValues(toAdd);
      // Look of each Return Form row: font, size, bold, colour, fill, border, alignment, wrap
      copyReturnFormats_(source, history, addSrcRows, start, colMap);
      const histDateCol = histHeader.map(hsKey_).indexOf(hsKey_(RETURN_HISTORY_CONFIG.DATE_HEADER));
      if (histDateCol !== -1)
        history.getRange(start, histDateCol + 1, toAdd.length, 1)
          .setNumberFormat(RETURN_HISTORY_CONFIG.DATE_FORMAT);
    }
    SpreadsheetApp.flush();
    const result = { added: toAdd.length, skipped: rows.length - toAdd.length, noId: noId,
      newColumns: sync.added, created: created };
    Logger.log("Return Form History: " + JSON.stringify(result));
    return result;
  } finally {
    lock.releaseLock();
  }
}

/**
 * Copy the look of Return Form rows onto History rows (Google's "paste format only":
 * font, size, bold, colour, fill, border, alignment, wrap and number format).
 *   srcRows  : Return Form row numbers, in order
 *   destRow  : History row of srcRows[0]; the next ones follow below
 *   colMap   : colMap[j] = History column index (0-based) of Return Form column j+1
 *              (-1 = not in History)
 * Drop-downs are removed and History's conditional formatting rules are put back,
 * so only the plain formatting comes across.
 */
function copyReturnFormats_(source, history, srcRows, destRow, colMap) {
  if (!srcRows.length) return;
  const rules = history.getConditionalFormatRules();

  // Runs of Return Form columns that sit side by side in History too
  const colRuns = [];
  for (let j = 0; j < colMap.length; j++) {
    if (colMap[j] === -1) continue;
    const last = colRuns[colRuns.length - 1];
    if (last && j + 1 === last.src + last.n && colMap[j] === last.dest + last.n) last.n++;
    else colRuns.push({ src: j + 1, dest: colMap[j], n: 1 }); // src: 1-based column
  }

  // Runs of Return Form rows that follow each other (usually one run)
  let i = 0;
  while (i < srcRows.length) {
    let n = 1;
    while (i + n < srcRows.length && srcRows[i + n] === srcRows[i] + n) n++;
    colRuns.forEach((c) => {
      source.getRange(srcRows[i], c.src, n, c.n).copyTo(
        history.getRange(destRow + i, c.dest + 1, n, c.n),
        SpreadsheetApp.CopyPasteType.PASTE_FORMAT,
        false
      );
    });
    i += n;
  }

  const width = history.getLastColumn();
  history.getRange(destRow, 1, srcRows.length, width).clearDataValidations(); // no drop-downs
  history.setConditionalFormatRules(rules); // History's own colour rules only
}

// =============================================================
// ===== Menu button (redeem/Redeem.js onOpen, Refresh menu)
// =============================================================

function runReturnFormHistoryNow() {
  runMenuAction_("Copy Return Form to History", function () {
    const r = copyReturnFormToHistory();
    return "Copied " + r.added + " new row(s) to " + RETURN_HISTORY_CONFIG.HISTORY_SHEET + ".\n"
      + r.skipped + " row(s) were already there and skipped."
      + (r.created ? "\nThe " + RETURN_HISTORY_CONFIG.HISTORY_SHEET + " tab was created." : "")
      + (r.noId ? "\n" + r.noId + " row(s) have no ID and were not copied." : "")
      + (r.newColumns.length ? "\nNew column(s) added: " + r.newColumns.join(", ") : "")
      + "\nReturn Form is unchanged.";
  });
}

// =============================================================
// ===== Trigger: 1st of the month ~01:45
// =============================================================

function runReturnFormHistoryCopy() {
  if (isMaintenanceMode_()) {
    Logger.log("Return Form History copy skipped: maintenance mode is on.");
    return;
  }
  copyReturnFormToHistory();
}

/** Run once from the editor. Safe to run again: the old trigger is removed first. */
function installReturnFormHistoryTrigger() {
  assertEnvironment_();
  removeReturnFormHistoryTrigger();
  const trigger = ScriptApp.newTrigger(RETURN_HISTORY_CONFIG.TRIGGER_HANDLER)
    .timeBased()
    .onMonthDay(RETURN_HISTORY_CONFIG.TRIGGER_DAY)
    .atHour(RETURN_HISTORY_CONFIG.TRIGGER_HOUR)
    .nearMinute(RETURN_HISTORY_CONFIG.TRIGGER_MINUTE)
    .inTimezone(Session.getScriptTimeZone())
    .create();
  Logger.log("Return Form History trigger created: " + trigger.getUniqueId());
}

function removeReturnFormHistoryTrigger() {
  ScriptApp.getProjectTriggers()
    .filter((t) => t.getHandlerFunction() === RETURN_HISTORY_CONFIG.TRIGGER_HANDLER)
    .forEach((t) => ScriptApp.deleteTrigger(t));
}
