/**
 * =============================================================
 *  SendPreviousMonth.js  —  Send LAST MONTH's records to Renewal
 * =============================================================
 *  sendPreviousMonth():
 *    6th / 12th done services in Service Log History whose Timestamp is in
 *    the previous month (e.g. run in October -> September). Nothing is removed.
 *  Trigger: 1st of the month ~02:05, after the Service Log History copy (~01:30).
 *  Install once with installSendPreviousMonthTrigger.
 *  Helpers: RenewalHelper.js.
 */

function sendPreviousMonth() {
  if (isMaintenanceMode_()) {
    Logger.log("Send previous month skipped: maintenance mode is on.");
    return { sent: 0, removed: [] };
  }
  const range = previousMonthRange_(new Date());
  Logger.log("Sending previous month: " + range.start + " -> " + range.end);
  return sendRecordByDate(range.start, range.end);
}

/** Menu button: Refresh -> "Send Last Month to Renewal" (redeem/Redeem.js onOpen) */
function runSendPreviousMonthNow() {
  runMenuAction_("Send Last Month to Renewal", function () {
    return renewalResultMessage_(sendPreviousMonth());
  });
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
