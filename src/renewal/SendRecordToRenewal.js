/**
 * =============================================================
 *  SendRecordToRenewal.js  —  Send ALL records to Renewal
 * =============================================================
 *  moveAllRecordToServiceHistory():
 *    every 6th / 12th done service in Service Log History that is not in
 *    Service history (Renewal) yet. Renewal rows whose Service ID is no longer
 *    in Service Log History are REMOVED (RENEWAL_CONFIG.REMOVE_MISSING).
 *  Run it from the menu: Refresh -> "Send All to Renewal".
 *  Helpers: RenewalHelper.js.
 */

/** SEND ALL SERVICE (6th & 12th, done) TO SERVICE HISTORY AT RENEWAL */
function moveAllRecordToServiceHistory() {
  console.log("Triggered at: " + new Date());
  return sendRecord();
}

/** Same as above (name kept from the old project) */
function sendRecord() {
  return sendRecordByDate(); // no dates = all months
}

/** Menu button: Refresh -> "Send All to Renewal" (redeem/Redeem.js onOpen) */
function runSendAllToRenewalNow() {
  runMenuAction_("Send All to Renewal", function () {
    return renewalResultMessage_(moveAllRecordToServiceHistory());
  });
}
