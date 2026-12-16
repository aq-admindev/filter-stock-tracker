/**
 * =============================================================
 *  SyncToServiceHistory.js  —  Edits in Service Log History -> Renewal
 * =============================================================
 *  syncToServiceHistory(e):
 *    when a row in Service Log History (this Tracker) is edited, the row with
 *    the same Service ID in Service history (Renewal) is overwritten with it.
 *    Rows not in Renewal are left alone (sending is done by the other files).
 *  Trigger: on edit of this Tracker. Install once with
 *  installSyncServiceHistoryTrigger. Edits on other tabs are ignored at once.
 *  Columns are compared and written BY POSITION.
 */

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
