// DEV only: empties the test data in the DEV spreadsheet so the whole flow can be tested again.
//
// Clears the data rows of Service Schedule, Service Sync, Service Log and Return Form (headers,
// formatting, drop-downs and formulas stay), empties the rendered Redeem Filter List, and deletes
// the script-maintained properties in DEV_RESET_CONFIG.PROPERTIES. Nothing else is touched:
// no settings, tokens, triggers or Telegram messages.
//
// It must be the DEV project and never the PROD script (see assertDevResetAllowed_), and the user
// must type the confirm word.

function resetDevGoogleSheet() {
  const title = "Reset Sheet";
  runMenuAction_(title, function () {
    const spreadsheet = SpreadsheetApp.getActiveSpreadsheet();
    assertDevResetAllowed_(spreadsheet);

    const ui = SpreadsheetApp.getUi();
    const answer = ui.prompt(title, buildDevResetConfirmText_(), ui.ButtonSet.OK_CANCEL);
    if (answer.getSelectedButton() !== ui.Button.OK
        || answer.getResponseText().trim() !== DEV_RESET_CONFIG.CONFIRM_WORD) {
      return "Cancelled. Nothing was changed.";
    }

    return withDocumentLockRetry_(function () {
      assertDevResetAllowed_(spreadsheet); // checked again: the prompt may have waited a while
      return buildDevResetResultText_(applyDevReset_(spreadsheet));
    });
  });
}

// Throws unless this is the DEV project working on the DEV spreadsheet.
function assertDevResetAllowed_(spreadsheet) {
  const refuse = function (reason) {
    throw new Error("Reset Sheet refused: " + reason + " Nothing was changed.");
  };
  if (envLabel_() !== "DEV") {
    refuse("this is not the DEV project (environment: " + (envLabel_() || "unknown") + ").");
  }
  if (ScriptApp.getScriptId() === ENV_SCRIPT_IDS.PROD) {
    refuse("this is the PROD Apps Script project.");
  }
  // The script is bound to the DEV spreadsheet, so the menu only ever runs on it. When
  // EXPECTED_SPREADSHEET_ID is set it is checked too (throws on any other spreadsheet).
  assertEnvironment_(spreadsheet);
  const email = currentUserEmail_();
  if (!isDevResetAllowedUser_(email)) {
    refuse((email || "your account") + " is not in " + DEV_RESET_CONFIG.ALLOWED_EMAILS_PROPERTY
      + " (Script Properties).");
  }
}

// Emails allowed to use the reset: DEV_RESET_ALLOWED_EMAILS, comma-separated. Unset = nobody.
// Kept in Script Properties, not in code, so addresses never reach git.
function getDevResetAllowedEmails_() {
  return String(PropertiesService.getScriptProperties()
    .getProperty(DEV_RESET_CONFIG.ALLOWED_EMAILS_PROPERTY) || "")
    .split(/[,;\s]+/)
    .map(function (value) { return value.trim().toLowerCase(); })
    .filter(function (value) { return value; });
}

function isDevResetAllowedUser_(email) {
  const wanted = String(email || "").trim().toLowerCase();
  return Boolean(wanted) && getDevResetAllowedEmails_().indexOf(wanted) !== -1;
}

// Email of the person running the script. "" when Google does not give it (can happen in onOpen).
function currentUserEmail_() {
  try {
    return Session.getActiveUser().getEmail() || Session.getEffectiveUser().getEmail() || "";
  } catch (ignore) {
    return "";
  }
}

// For onOpen (DEV only). Google often gives no email while the sheet opens (common for
// @gmail.com), so the item is hidden only from a known email that is not on the list. The
// real block is assertDevResetAllowed_ on click, where the email is always available.
function shouldShowDevResetMenu_() {
  try {
    if (!getEnv_().isDev) return false;
    const email = Session.getActiveUser().getEmail();
    return !email || isDevResetAllowedUser_(email);
  } catch (ignore) {
    return getEnv_().isDev;
  }
}

function buildDevResetConfirmText_() {
  return [
    "This empties the DEV test data:",
    "",
    DEV_RESET_CONFIG.SHEETS.map(function (entry) {
      return "  - " + entry.name + " (row " + entry.firstDataRow + " down)";
    }).join("\n"),
    "  - " + REDEEM_CONFIG.SHEET_NAME + " (the printed list)",
    "  - Script Properties: " + DEV_RESET_CONFIG.PROPERTIES.join(", "),
    "",
    "Headers, formatting, drop-downs and formulas are kept. It cannot be undone",
    "(File > Version history can restore the sheets).",
    "",
    "Type " + DEV_RESET_CONFIG.CONFIRM_WORD + " to continue."
  ].join("\n");
}

function applyDevReset_(spreadsheet) {
  const result = { sheets: [], missing: [], properties: [] };

  DEV_RESET_CONFIG.SHEETS.forEach(function (entry) {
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
  DEV_RESET_CONFIG.PROPERTIES.forEach(function (name) {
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

function buildDevResetResultText_(result) {
  const lines = ["DEV test data reset.", "", "Sheets:"].concat(result.sheets.map(function (line) {
    return "  - " + line;
  }));
  if (result.missing.length) lines.push("", "Not found (skipped): " + result.missing.join(", "));
  lines.push("", "Script Properties deleted: " + (result.properties.length ? result.properties.join(", ") : "none were set"));
  lines.push("", "Service Log Candidates and Return Candidates empty themselves at the next 1-minute cycle.");
  return lines.join("\n");
}
