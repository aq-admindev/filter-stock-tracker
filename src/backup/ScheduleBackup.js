// Service Schedule backup to Google Drive.
//
// Every backup is a NEW spreadsheet in the Drive folder set in SCHEDULE_BACKUP_CONFIG.FOLDER_ID,
// holding one tab, a copy of the whole Service Schedule sheet, named after the month:
//
//   file  "PROD - Service Schedule Backup - December 2026"                     (monthly auto)
//   file  "PROD - Service Schedule Backup - December 2026 (manual 14-12 15:30)" (manual)
//   ("DEV - …" when run from the DEV project)
//   tab   "December 2026"
//
// Formatting, column widths and merges are kept. Formulas are saved as the values they showed,
// so the copy still reads correctly without the other Tracker tabs.
//
// Manual:  menu Backup -> Back Up Service Schedule Now
// Auto:    menu Backup -> Turn On Monthly Auto Backup. A daily trigger runs at about 22:00 and
//          backs up on the last day of each month only. A month that was missed (error,
//          maintenance mode) is made up in the first CATCH_UP_DAYS days of the next month.

function onOpenBackupMenu_(ui, prefix) {
  ui.createMenu(prefix + "Backup")
    .addItem("Back Up Service Schedule Now", "backupServiceScheduleNow")
    .addSeparator()
    .addItem("Turn On Monthly Auto Backup", "enableMonthlyScheduleBackup")
    .addItem("Turn Off Monthly Auto Backup", "disableMonthlyScheduleBackup")
    .addToUi();
}

// ---------- Manual ----------

function backupServiceScheduleNow() {
  runMenuAction_("Service Schedule Backup", function () {
    const now = new Date();
    const stamp = Utilities.formatDate(now, REDEEM_CONFIG.TIME_ZONE, "dd-MM HH:mm");
    const result = backupServiceSchedule_(now, " (manual " + stamp + ")");
    return "Backup complete.\n\n"
      + "File: " + result.fileName + "\n"
      + "Tab: " + result.tabName + "\n"
      + "Rows copied: " + result.rows + "\n\n"
      + "Open the backup:\n" + result.url + "\n\n"
      + "Backup folder:\n" + result.folderUrl
      + describeAutoBackupState_();
  });
}

// ---------- Auto (end of month) ----------

function enableMonthlyScheduleBackup() {
  runMenuAction_("Monthly Auto Backup", function () {
    rememberActiveSpreadsheet_();
    removeScheduleBackupTriggers_();
    ScriptApp.newTrigger(SCHEDULE_BACKUP_CONFIG.HANDLER)
      .timeBased()
      .everyDays(1)
      .atHour(SCHEDULE_BACKUP_CONFIG.TRIGGER_HOUR)
      .inTimezone(REDEEM_CONFIG.TIME_ZONE)
      .create();

    // Start counting from now: turning this on mid-month must not back up last month at once.
    const properties = PropertiesService.getScriptProperties();
    if (!properties.getProperty(SCHEDULE_BACKUP_CONFIG.LAST_AUTO_MONTH_PROPERTY)) {
      const lastMonth = new Date();
      lastMonth.setDate(1);
      lastMonth.setMonth(lastMonth.getMonth() - 1);
      properties.setProperty(SCHEDULE_BACKUP_CONFIG.LAST_AUTO_MONTH_PROPERTY, monthKey_(lastMonth));
    }

    const folder = getScheduleBackupFolder_();
    return "Monthly auto backup is ON.\n\n"
      + "On the last day of every month at about "
      + SCHEDULE_BACKUP_CONFIG.TRIGGER_HOUR + ":00 the whole Service Schedule sheet is copied to a new "
      + "spreadsheet named \"" + SCHEDULE_BACKUP_CONFIG.FILE_PREFIX
      + Utilities.formatDate(new Date(), REDEEM_CONFIG.TIME_ZONE, SCHEDULE_BACKUP_CONFIG.TAB_FORMAT) + "\".\n\n"
      + "Backups are saved in the Google Drive of the person who turned this on:\n"
      + folder.getUrl();
  });
}

function disableMonthlyScheduleBackup() {
  runMenuAction_("Monthly Auto Backup", function () {
    const removed = removeScheduleBackupTriggers_();
    return removed
      ? "Monthly auto backup is OFF. Existing backups in Drive are kept."
      : "Monthly auto backup was not on.";
  });
}

// Time-trigger handler. Throws on failure so Google emails the trigger owner.
function runMonthlyScheduleBackup() {
  if (isMaintenanceMode_()) {
    Logger.log("Monthly backup skipped: maintenance mode is on. It will be made up later.");
    return;
  }
  assertEnvironment_();

  const now = new Date();
  const monthToBackUp = dueBackupMonth_(now);
  if (!monthToBackUp) {
    Logger.log("Monthly backup: nothing due today.");
    return;
  }

  try {
    const result = backupServiceSchedule_(monthToBackUp, "");
    PropertiesService.getScriptProperties()
      .setProperty(SCHEDULE_BACKUP_CONFIG.LAST_AUTO_MONTH_PROPERTY, monthKey_(monthToBackUp));
    Logger.log("Monthly backup complete: " + result.fileName + " " + result.url);
  } catch (error) {
    Logger.log("Monthly backup failed: " + error.stack);
    throw error;
  }
}

// The month (as a Date inside it) whose end-of-month backup is due now, or null.
//  - last day of the month, not yet done      -> this month
//  - first CATCH_UP_DAYS days, last month missed -> last month
function dueBackupMonth_(now) {
  const timeZone = REDEEM_CONFIG.TIME_ZONE;
  const lastDone = String(PropertiesService.getScriptProperties()
    .getProperty(SCHEDULE_BACKUP_CONFIG.LAST_AUTO_MONTH_PROPERTY) || "");
  const today = Number(Utilities.formatDate(now, timeZone, "d"));
  const tomorrow = new Date(now.getTime() + 24 * 60 * 60 * 1000);
  const isLastDay = Utilities.formatDate(tomorrow, timeZone, "MM") !== Utilities.formatDate(now, timeZone, "MM");

  if (isLastDay) {
    return monthKey_(now) === lastDone ? null : now;
  }
  if (today <= SCHEDULE_BACKUP_CONFIG.CATCH_UP_DAYS) {
    const lastMonth = new Date(now.getTime() - today * 24 * 60 * 60 * 1000);
    return monthKey_(lastMonth) <= lastDone ? null : lastMonth;
  }
  return null;
}

function monthKey_(date) {
  return Utilities.formatDate(date, REDEEM_CONFIG.TIME_ZONE, "yyyy-MM");
}

function removeScheduleBackupTriggers_() {
  let removed = 0;
  ScriptApp.getProjectTriggers().forEach(function (trigger) {
    if (trigger.getHandlerFunction() !== SCHEDULE_BACKUP_CONFIG.HANDLER) return;
    ScriptApp.deleteTrigger(trigger);
    removed++;
  });
  return removed;
}

function describeAutoBackupState_() {
  const on = ScriptApp.getProjectTriggers().some(function (trigger) {
    return trigger.getHandlerFunction() === SCHEDULE_BACKUP_CONFIG.HANDLER;
  });
  return "\n\nMonthly auto backup: " + (on ? "ON" : "OFF (Backup -> Turn On Monthly Auto Backup)");
}

// ---------- The copy ----------

// Copies the whole Service Schedule sheet into a new spreadsheet in the backup folder.
// monthDate picks the month in the names; fileSuffix tells manual copies apart.
function backupServiceSchedule_(monthDate, fileSuffix) {
  const source = requireSheet_(getProjectSpreadsheet_(), REDEEM_CONFIG.SERVICE_SHEET);
  const tabName = Utilities.formatDate(monthDate, REDEEM_CONFIG.TIME_ZONE, SCHEDULE_BACKUP_CONFIG.TAB_FORMAT);
  const fileName = envFilePrefix_() + SCHEDULE_BACKUP_CONFIG.FILE_PREFIX + tabName + (fileSuffix || "");
  const folder = getScheduleBackupFolder_();

  const backup = SpreadsheetApp.create(fileName);
  try {
    const copy = source.copyTo(backup);
    freezeFormulasAsValues_(source, copy);
    backup.getSheets().forEach(function (sheet) {
      if (sheet.getSheetId() !== copy.getSheetId()) backup.deleteSheet(sheet);
    });
    copy.setName(tabName);
    SpreadsheetApp.flush();
    DriveApp.getFileById(backup.getId()).moveTo(folder);
  } catch (error) {
    // Never leave a half-made backup lying around looking like a good one.
    try { DriveApp.getFileById(backup.getId()).setTrashed(true); } catch (ignored) {}
    throw new Error("Backup failed, nothing was saved: " + error.message);
  }

  return {
    fileName: fileName,
    tabName: tabName,
    rows: Math.max(0, source.getLastRow() - REDEEM_CONFIG.SERVICE_DATA_START_ROW + 1),
    url: backup.getUrl(),
    folderUrl: folder.getUrl()
  };
}

// copyTo keeps formulas, and formulas that point at other Tracker tabs break in a new file.
// Replace each run of formula cells with the values the source shows. Other cells are left as
// copied, so their formatting and links stay.
function freezeFormulasAsValues_(source, copy) {
  const lastRow = source.getLastRow();
  const lastColumn = source.getLastColumn();
  if (!lastRow || !lastColumn) return;
  const formulas = source.getRange(1, 1, lastRow, lastColumn).getFormulas();
  let values = null;

  for (let column = 0; column < lastColumn; column++) {
    let runStart = -1;
    for (let row = 0; row <= lastRow; row++) {
      const isFormula = row < lastRow && formulas[row][column] !== "";
      if (isFormula && runStart === -1) runStart = row;
      if (!isFormula && runStart !== -1) {
        if (!values) values = source.getRange(1, 1, lastRow, lastColumn).getValues();
        const run = [];
        for (let r = runStart; r < row; r++) run.push([values[r][column]]);
        copy.getRange(runStart + 1, column + 1, run.length, 1).setValues(run);
        runStart = -1;
      }
    }
  }
}

// The Drive folder for backups. In order:
//  1. SCHEDULE_BACKUP_CONFIG.FOLDER_ID in config/Config.js (an id or a full folder link)
//  2. the SCHEDULE_BACKUP_FOLDER_ID Script Property (an id or a full folder link)
//  3. a "Service Schedule Backups" folder found or created in the running user's My Drive
// When 1 or 2 is set but the folder cannot be opened, the backup stops with an error:
// silently saving somewhere else would hide the backups from the people expecting them.
function getScheduleBackupFolder_() {
  const properties = PropertiesService.getScriptProperties();
  const property = SCHEDULE_BACKUP_CONFIG.FOLDER_ID_PROPERTY;
  const configured = String(SCHEDULE_BACKUP_CONFIG.FOLDER_ID || "").trim();
  const source = configured ? "SCHEDULE_BACKUP_CONFIG.FOLDER_ID in config/Config.js" : "Script Property " + property;
  const rawValue = configured || String(properties.getProperty(property) || "").trim();
  if (rawValue) {
    const folderId = parseDriveFolderId_(rawValue);
    let folder;
    try {
      folder = DriveApp.getFolderById(folderId);
      folder.getName();
    } catch (error) {
      throw new Error("Cannot open the backup folder in " + source + " (\"" + folderId + "\").\n"
        + "Check that the id or link is right and that the account running the backup has "
        + "Editor access to the folder. Nothing was saved.");
    }
    if (folder.isTrashed()) {
      throw new Error("The backup folder in " + source + " is in the trash. "
        + "Restore it, or put another folder there. Nothing was saved.");
    }
    return folder;
  }
  const name = envFilePrefix_() + SCHEDULE_BACKUP_CONFIG.FOLDER_NAME;
  const existing = DriveApp.getRootFolder().getFoldersByName(name);
  const folder = existing.hasNext() ? existing.next() : DriveApp.createFolder(name);
  properties.setProperty(property, folder.getId());
  return folder;
}

// "DEV - " / "PROD - " in front of every backup name, so DEV and PROD copies in a shared folder
// can be told apart.
function envFilePrefix_() {
  const label = envLabel_();
  return label ? label + " - " : "";
}

// Accepts "1AbC…" or "https://drive.google.com/drive/folders/1AbC…?usp=sharing"
// (also ".../drive/u/0/folders/…" and "...open?id=…").
function parseDriveFolderId_(value) {
  const text = String(value || "").trim();
  const match = text.match(/\/folders\/([A-Za-z0-9_-]+)/) || text.match(/[?&]id=([A-Za-z0-9_-]+)/);
  return match ? match[1] : text;
}
