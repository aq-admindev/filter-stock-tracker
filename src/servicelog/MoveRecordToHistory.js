/** Copy all records in Service Log to Service Log History (rows stay in Service Log) */
function moveAllRecordToHistory() {
  console.log("Hello trigger");
  console.log("Triggered at: " + new Date());
  moveRecordToHistory(
    SERVICE_LOG_CONFIG.SOURCE.SHEET,
    SERVICE_LOG_CONFIG.SOURCE.CELL_RANGE,
    SERVICE_LOG_CONFIG.TARGET.SHEET
  );
}
/** Use for Move all Record From Service Log To Service Log History */

function moveRecordToHistory(sourceSheetName, sourceRange, targetRangeStart) {
  const copied = moveRecordByDate(sourceSheetName, sourceRange, targetRangeStart); // source code in helper function
  console.log("Copied records to Service Log History");
  return copied;
}

/** Menu button: Refresh -> "Copy Service Log to Service Log History" (redeem/Redeem.js onOpen) */
function runMoveRecordToHistoryNow() {
  runMenuAction_("Copy to Service Log History", function () {
    const copied = moveRecordToHistory(
      SERVICE_LOG_CONFIG.SOURCE.SHEET,
      SERVICE_LOG_CONFIG.SOURCE.CELL_RANGE,
      SERVICE_LOG_CONFIG.TARGET.SHEET
    );
    return "Copied " + copied + " new record(s) to Service Log History.\n"
      + "Records already there were skipped. Service Log is unchanged.";
  });
}
/** Trigger: copy all records to Service Log History — 1st of the month ~01:30 (install once, from the editor) */
function installMoveAllRecordHistoryTrigger() {
  requireServiceLogEnv_();
  serviceLogSpreadsheetId_(SERVICE_LOG_CONFIG.TARGET.ID, "Service Log History"); // stop if none set
  try {
    // Remove existing trigger for moveAllRecordHistory (no duplicates)
    ScriptApp.getProjectTriggers().forEach((trigger) => {
      if (trigger.getHandlerFunction() === "moveAllRecordToHistory") {
        ScriptApp.deleteTrigger(trigger);
      }
    });

    // Monthly trigger: 1st of the month at ~01:30 (±15 min)
    const newTrigger = ScriptApp.newTrigger("moveAllRecordToHistory")
      .timeBased()
      .onMonthDay(1)
      .atHour(1)
      .nearMinute(30)
      .inTimezone(Session.getScriptTimeZone())
      .create();

    Logger.log(
      "Move all record history trigger created: " + newTrigger.getUniqueId()
    );
  } catch (err) {
    Logger.log(
      "Failed to create move all record history trigger: " + err.message
    );
    throw err;
  }
}

/** Remove the trigger (if you ever need to stop it) */
function removeMoveAllRecordHistoryTrigger() {
  ScriptApp.getProjectTriggers().forEach((trigger) => {
    if (trigger.getHandlerFunction() === "moveAllRecordToHistory") {
      ScriptApp.deleteTrigger(trigger);
    }
  });
  Logger.log("Move all record history trigger removed.");
}
