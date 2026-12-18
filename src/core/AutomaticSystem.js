function setupAutomaticSystem() {
  try {
    const spreadsheet = rememberActiveSpreadsheet_();
    if (!spreadsheet) throw new Error("Open the Tracker spreadsheet before running setup.");
    assertEnvironment_(spreadsheet);

    removeAutomaticSystemTriggers_();
    runAutomaticSystemCycle_();

    ScriptApp.newTrigger(AUTOMATIC_SYSTEM_CONFIG.HANDLER)
      .timeBased()
      .everyMinutes(1)
      .create();
    showScrollableMessage_(
      "Automatic System",
      "Setup complete. Statuses, returns and both AppSheet lookup tabs will update automatically every minute."
    );
  } catch (error) {
    Logger.log("Automatic system setup failed: " + error.stack);
    showScrollableMessage_("Automatic System Error", error.message);
  }
}

function runAutomaticSystemCycle() {
  try {
    return runAutomaticSystemCycle_();
  } catch (error) {
    Logger.log("Automatic system cycle failed: " + error.stack);
    throw error;
  }
}

function runAutomaticSystemCycle_() {
  if (isMaintenanceMode_()) {
    Logger.log("Automatic system cycle skipped: maintenance mode is on.");
    return { status: null, returnSyncSummary: "Skipped (maintenance mode is on)", skipped: true };
  }
  assertEnvironment_();
  const guard = LockService.getScriptLock();
  if (!guard.tryLock(1000)) {
    Logger.log("Automatic system cycle skipped: a previous cycle is still running.");
    return { status: null, returnSyncSummary: "Skipped (a previous cycle is still running)", skipped: true };
  }
  try {
    const lockTimeoutMs = AUTOMATIC_SYSTEM_CONFIG.LOCK_TIMEOUT_MS;
    const statusResult = syncServiceStatuses_(lockTimeoutMs);
    refreshServiceLogCandidates_();
    const returnSyncSummary = syncReturnFormToServiceSync(lockTimeoutMs);
    refreshReturnCandidates_();
    const returnNotify = runReturnNotifySafely_();
    const scheduleLock = runScheduleLockSafely_();

    const result = {
      status: statusResult,
      returnSyncSummary: returnSyncSummary,
      returnNotify: returnNotify,
      scheduleLock: scheduleLock
    };
    Logger.log("Automatic system cycle complete: " + JSON.stringify(result));
    return result;
  } finally {
    guard.releaseLock();
  }
}

function runSystemCycleNow() {
  runMenuAction_("Run System Cycle", function() {
    const result = runAutomaticSystemCycle_();
    if (result.skipped) {
      return "The automatic system is already running. Skipped this manual run to avoid overlap.\n\n" + result.returnSyncSummary;
    }
    return "Cycle complete.\n\nStatus rows updated: " + result.status.updated
      + "\n" + result.returnSyncSummary
      + "\n" + describeReturnNotify_(result.returnNotify)
      + "\n" + describeScheduleLock_(result.scheduleLock);
  });
}

// Telegram trouble must never stop the status / return sync, so errors are logged, not thrown.
function runReturnNotifySafely_() {
  try {
    return notifyNewReturnRows_();
  } catch (error) {
    Logger.log("Return Telegram notification failed: " + error.stack);
    return { sent: 0, error: error.message };
  }
}

function describeReturnNotify_(result) {
  if (!result) return "";
  let text = "Return messages sent to Telegram: " + result.sent;
  if (result.note) text += " (" + result.note + ")";
  if (result.error) text += "\nReturn message error: " + result.error;
  return text;
}

function removeAutomaticSystemTriggers_() {
  const handlerNames = [AUTOMATIC_SYSTEM_CONFIG.HANDLER, SERVICE_SYNC_CONFIG.AUTOMATIC_HANDLER]
    .concat(LEGACY_TRIGGER_HANDLERS);
  let removed = 0;

  ScriptApp.getProjectTriggers().forEach(function(trigger) {
    if (handlerNames.indexOf(trigger.getHandlerFunction()) === -1) return;
    ScriptApp.deleteTrigger(trigger);
    removed++;
  });
  return removed;
}
