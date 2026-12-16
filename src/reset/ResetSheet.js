// "Reset Sheet": empties the data so the whole flow can start clean. Works in DEV and PROD.
//
// Clears the data rows of Service Schedule, Service Sync, Service Log and Return Form (headers,
// formatting, drop-downs and formulas stay), empties the rendered Redeem Filter List, and deletes
// the script-maintained properties in RESET_SHEET_CONFIG.PROPERTIES. Nothing else is touched:
// no settings, tokens, triggers or Telegram messages.
//
// Safety (assertResetSheetAllowed_): the project must be DEV or PROD and match its own script id,
// and the person must be in RESET_SHEET_ALLOWED_EMAILS (unset = nobody). In PROD the spreadsheet
// guard (EXPECTED_SPREADSHEET_ID) is required, the confirm word is "RESET PROD", and a full copy of
// the spreadsheet is saved to the backup Drive folder first; if that copy fails, nothing is cleared.

function resetSheet() {
  const title = "Reset Sheet";
  runMenuAction_(title, function () {
    const spreadsheet = SpreadsheetApp.getActiveSpreadsheet();
    const env = assertResetSheetAllowed_(spreadsheet);
    const confirmWord = RESET_SHEET_CONFIG.CONFIRM_WORD[env];

    const ui = SpreadsheetApp.getUi();
    const answer = ui.prompt(title, buildResetSheetConfirmText_(env, confirmWord), ui.ButtonSet.OK_CANCEL);
    if (answer.getSelectedButton() !== ui.Button.OK || answer.getResponseText().trim() !== confirmWord) {
      return "Cancelled. Nothing was changed.";
    }

    return withDocumentLockRetry_(function () {
      assertResetSheetAllowed_(spreadsheet); // checked again: the prompt may have waited a while
      const backup = env === "PROD" ? backupSpreadsheetBeforeReset_(spreadsheet) : null;
      return buildResetSheetResultText_(env, backup, applyResetSheet_(spreadsheet));
    });
  });
}

// Throws unless the reset may run here, by this person. Returns "DEV" or "PROD".
function assertResetSheetAllowed_(spreadsheet) {
  const refuse = function (reason) {
    throw new Error("Reset Sheet refused: " + reason + " Nothing was changed.");
  };
  const env = envLabel_();
  if (env !== "DEV" && env !== "PROD") {
    refuse("this project is neither DEV nor PROD (set ENV_NAME).");
  }
  const scriptId = ScriptApp.getScriptId();
  if (env === "DEV" && scriptId === ENV_SCRIPT_IDS.PROD) {
    refuse("ENV_NAME says DEV but this is the PROD Apps Script project.");
  }
  if (env === "PROD") {
    if (scriptId !== ENV_SCRIPT_IDS.PROD) refuse("ENV_NAME says PROD but this is not the PROD Apps Script project.");
    if (!getEnv_().expectedSpreadsheetId) {
      refuse("in PROD, EXPECTED_SPREADSHEET_ID must be set to the PROD spreadsheet ID first.");
    }
  }
  assertEnvironment_(spreadsheet); // throws when EXPECTED_SPREADSHEET_ID names another spreadsheet
  const email = currentUserEmail_();
  if (!isResetSheetAllowedUser_(email)) {
    refuse((email || "your account") + " is not in " + RESET_SHEET_CONFIG.ALLOWED_EMAILS_PROPERTY
      + " (Script Properties).");
  }
  return env;
}

// Emails allowed to use the reset, comma-separated. Unset = nobody. Kept in Script Properties,
// not in code, so addresses never reach git. The old DEV name is read as a fallback.
function getResetSheetAllowedEmails_() {
  const properties = PropertiesService.getScriptProperties();
  const raw = properties.getProperty(RESET_SHEET_CONFIG.ALLOWED_EMAILS_PROPERTY)
    || properties.getProperty(RESET_SHEET_CONFIG.LEGACY_ALLOWED_EMAILS_PROPERTY) || "";
  return String(raw).split(/[,;\s]+/)
    .map(function (value) { return value.trim().toLowerCase(); })
    .filter(function (value) { return value; });
}

function isResetSheetAllowedUser_(email) {
  const wanted = String(email || "").trim().toLowerCase();
  return Boolean(wanted) && getResetSheetAllowedEmails_().indexOf(wanted) !== -1;
}

// Email of the person running the script. "" when Google does not give it (can happen in onOpen).
function currentUserEmail_() {
  try {
    return Session.getActiveUser().getEmail() || Session.getEffectiveUser().getEmail() || "";
  } catch (ignore) {
    return "";
  }
}

// For onOpen. Google often gives no email while the sheet opens (common for @gmail.com), so the
// item is hidden only from a known email that is not on the list, and from everyone while the
// list is empty. The real block is assertResetSheetAllowed_ on click.
function shouldShowResetSheetMenu_() {
  try {
    const env = getEnv_();
    if (!env.isDev && !env.isProd) return false;
    if (!getResetSheetAllowedEmails_().length) return false;
    const email = Session.getActiveUser().getEmail();
    return !email || isResetSheetAllowedUser_(email);
  } catch (ignore) {
    return false;
  }
}

function buildResetSheetConfirmText_(env, confirmWord) {
  const lines = [
    env === "PROD"
      ? "⚠ PROD: this empties the LIVE data:"
      : "This empties the DEV test data:",
    "",
    RESET_SHEET_CONFIG.SHEETS.map(function (entry) {
      return "  - " + entry.name + " (row " + entry.firstDataRow + " down)";
    }).join("\n"),
    "  - " + REDEEM_CONFIG.SHEET_NAME + " (the printed list)",
    "  - Script Properties: " + RESET_SHEET_CONFIG.PROPERTIES.join(", "),
    "",
    "Headers, formatting, drop-downs and formulas are kept."
  ];
  if (env === "PROD") {
    lines.push("A full copy of this spreadsheet is saved to the backup Drive folder first.",
      "Redeem IDs restart at -0001 and already-sent messages may be sent again.");
  } else {
    lines.push("It cannot be undone (File > Version history can restore the sheets).");
  }
  lines.push("", "Type " + confirmWord + " to continue.");
  return lines.join("\n");
}

// PROD only. Copies the whole spreadsheet into the Service Schedule backup folder. Throws (so
// nothing is cleared) when the copy cannot be made.
function backupSpreadsheetBeforeReset_(spreadsheet) {
  try {
    const folder = getScheduleBackupFolder_();
    const stamp = Utilities.formatDate(new Date(),
      spreadsheet.getSpreadsheetTimeZone() || REDEEM_CONFIG.TIME_ZONE, "yyyy-MM-dd HH:mm");
    const name = envFilePrefix_() + RESET_SHEET_CONFIG.BACKUP_FILE_PREFIX + spreadsheet.getName() + " (" + stamp + ")";
    const copy = DriveApp.getFileById(spreadsheet.getId()).makeCopy(name, folder);
    return { name: name, url: copy.getUrl() };
  } catch (error) {
    throw new Error("Reset Sheet stopped: the backup copy could not be made, so nothing was cleared.\n"
      + error.message);
  }
}

function applyResetSheet_(spreadsheet) {
  const result = { sheets: [], missing: [], properties: [] };

  RESET_SHEET_CONFIG.SHEETS.forEach(function (entry) {
    const sheet = findSheetByName_(spreadsheet, entry.name);
    if (!sheet) {
      result.missing.push(entry.name);
      return;
    }
    result.sheets.push(entry.name + ": " + clearSheetDataRows_(sheet, entry.firstDataRow) + " row(s) cleared");
  });

  const redeemSheet = findSheetByName_(spreadsheet, REDEEM_CONFIG.SHEET_NAME);
  if (redeemSheet) {
    redeemSheet.getImages().forEach(function (image) { image.remove(); });
    redeemSheet.getDataRange().getMergedRanges().forEach(function (range) { range.breakApart(); });
    redeemSheet.clear();
    result.sheets.push(REDEEM_CONFIG.SHEET_NAME + ": emptied");
  }

  const properties = PropertiesService.getScriptProperties();
  RESET_SHEET_CONFIG.PROPERTIES.forEach(function (name) {
    if (properties.getProperty(name) === null) return;
    properties.deleteProperty(name);
    result.properties.push(name);
  });

  SpreadsheetApp.flush();
  return result;
}

// Empties every cell from firstDataRow to the last row, except cells holding a formula.
// Formatting and data validation are kept. Returns the number of rows cleared.
function clearSheetDataRows_(sheet, firstDataRow) {
  const lastRow = sheet.getLastRow();
  const lastColumn = sheet.getLastColumn();
  if (lastRow < firstDataRow || lastColumn < 1) return 0;
  const range = sheet.getRange(firstDataRow, 1, lastRow - firstDataRow + 1, lastColumn);
  const formulas = range.getFormulas();
  const hasFormula = formulas.some(function (row) { return row.some(function (cell) { return cell; }); });
  if (hasFormula) range.setFormulas(formulas); // formula cells are rewritten, every other cell becomes empty
  else range.clearContent();
  return lastRow - firstDataRow + 1;
}

function buildResetSheetResultText_(env, backup, result) {
  const lines = [env + " data reset.", ""];
  if (backup) lines.push("Backup copy: " + backup.name, backup.url, "");
  lines.push("Sheets:");
  result.sheets.forEach(function (line) { lines.push("  - " + line); });
  if (result.missing.length) lines.push("", "Not found (skipped): " + result.missing.join(", "));
  lines.push("", "Script Properties deleted: " + (result.properties.length ? result.properties.join(", ") : "none were set"));
  lines.push("", "Service Log Candidates and Return Candidates empty themselves at the next 1-minute cycle.");
  return lines.join("\n");
}
