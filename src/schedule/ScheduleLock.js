// Locks the ID cell of every generated Service Schedule row, so staff can still EDIT the row
// (fix a mistake, then Reset Changed Rows) but cannot DELETE it: Google Sheets refuses to delete
// a row that holds a cell the person may not edit.
//
//   generated = the row's ID is in Service Sync (Generate put it there, Reset takes it out)
//   may delete = the spreadsheet owner + emails in RESET_SHEET_ALLOWED_EMAILS
//
// Runs in the 1-minute cycle. Only the owner (or an allowed email) creates locks: whoever
// creates a lock can always get past it, so a staff member's "Run System Cycle" skips this step.
// When a row stops being generated (Reset Changed Rows), its lock is removed and its ID turns red.

function syncScheduleRowLocks_(spreadsheet) {
  const ss = spreadsheet || getProjectSpreadsheet_();
  const runner = String(Session.getEffectiveUser().getEmail() || "").trim().toLowerCase();
  const owner = scheduleLockOwnerEmail_(ss);
  const allowed = getResetSheetAllowedEmails_();
  if (!runner || (runner !== owner && allowed.indexOf(runner) === -1)) {
    return { skipped: "only the owner or an allowed email can lock rows" };
  }
  const editors = [runner, owner].concat(allowed)
    .filter(function (email, index, list) { return email && list.indexOf(email) === index; });
  const description = SCHEDULE_LOCK_CONFIG.DESCRIPTION + " [" + scheduleLockSignature_(editors) + "]";

  const sheet = requireSheet_(ss, REDEEM_CONFIG.SERVICE_SHEET);
  const headers = getHeaders_(sheet, REDEEM_CONFIG.SERVICE_HEADER_ROW);
  const idColumn = headers.indexOf("ID") + 1;
  if (idColumn <= 0) throw new Error('Service Schedule has no "ID" column.');

  // Rows that should be locked: their ID is in Service Sync.
  const generatedIds = {};
  const syncSheet = findSheetByName_(ss, SERVICE_SYNC_CONFIG.SHEET_NAME);
  if (syncSheet) {
    readTableFromSheet_(syncSheet, SERVICE_SYNC_CONFIG.HEADER_ROW, SERVICE_SYNC_CONFIG.DATA_START_ROW)
      .rows.forEach(function (row) {
        const id = displayValue_(row["Schedule ID"]);
        if (id) generatedIds[id] = true;
      });
  }
  const first = REDEEM_CONFIG.SERVICE_DATA_START_ROW;
  const idByRow = {};
  const wanted = {};
  if (sheet.getLastRow() >= first) {
    sheet.getRange(first, idColumn, sheet.getLastRow() - first + 1, 1).getDisplayValues()
      .forEach(function (values, index) {
        const id = displayValue_(values[0]);
        if (!id) return;
        idByRow[first + index] = id;
        if (generatedIds[id]) wanted[first + index] = true;
      });
  }

  // Our existing locks. One that no longer fits (old editor list, other column, a row that
  // should not be locked) is removed; the rows it still should cover are locked again below.
  const locked = {};
  const unlockedRows = [];
  let removed = 0;
  sheet.getProtections(SpreadsheetApp.ProtectionType.RANGE).forEach(function (protection) {
    if (protection.getDescription().indexOf(SCHEDULE_LOCK_CONFIG.DESCRIPTION) !== 0) return;
    const range = protection.getRange();
    const rows = [];
    for (let r = range.getRow(); r <= range.getLastRow(); r++) rows.push(r);
    const fits = protection.getDescription() === description
      && range.getColumn() === idColumn && range.getNumColumns() === 1
      && rows.every(function (r) { return wanted[r]; });
    if (fits) {
      rows.forEach(function (r) { locked[r] = true; });
      return;
    }
    protection.remove();
    removed++;
    rows.forEach(function (r) { if (!wanted[r] && idByRow[r]) unlockedRows.push(r); });
  });

  // Lock what is missing, side-by-side rows as one lock. Capped so one cycle stays short;
  // the rest is done next minute.
  const missing = Object.keys(wanted).map(Number).filter(function (r) { return !locked[r]; })
    .sort(function (a, b) { return a - b; });
  let created = 0;
  let lockedRows = 0;
  for (let i = 0; i < missing.length && created < SCHEDULE_LOCK_CONFIG.MAX_NEW_LOCKS_PER_CYCLE;) {
    let n = 1;
    while (i + n < missing.length && missing[i + n] === missing[i] + n) n++;
    lockScheduleRange_(sheet.getRange(missing[i], idColumn, n, 1), description, editors);
    created++;
    lockedRows += n;
    i += n;
  }

  // Rows that were reset: show the ID in red, as Reset Changed Rows does.
  const marked = setScheduleIdFontColor_(ss, headers, unlockedRows, REDEEM_CONFIG.ID_COLOR_RESET);
  return {
    lockedRows: lockedRows, unlockedRows: unlockedRows.length, removedLocks: removed,
    pendingRows: missing.length - lockedRows, marked: marked
  };
}

function lockScheduleRange_(range, description, editors) {
  const protection = range.protect().setDescription(description);
  protection.addEditors(editors);
  const others = protection.getEditors()
    .map(function (user) { return String(user.getEmail() || "").toLowerCase(); })
    .filter(function (email) { return email && editors.indexOf(email) === -1; });
  if (others.length) protection.removeEditors(others);
  if (protection.canDomainEdit()) protection.setDomainEdit(false);
  return protection;
}

function scheduleLockOwnerEmail_(spreadsheet) {
  try {
    const owner = spreadsheet.getOwner();
    return owner ? String(owner.getEmail() || "").trim().toLowerCase() : "";
  } catch (error) {
    return "";
  }
}

// Short fingerprint of who may delete. When the email list changes, every lock is rebuilt.
function scheduleLockSignature_(editors) {
  const digest = Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, editors.slice().sort().join(","));
  return digest.slice(0, 4).map(function (b) { return ((b + 256) % 256).toString(16).padStart(2, "0"); }).join("");
}

// Lock trouble must never stop the status / return sync.
function runScheduleLockSafely_(spreadsheet) {
  try {
    return syncScheduleRowLocks_(spreadsheet);
  } catch (error) {
    Logger.log("Service Schedule row lock failed: " + error.stack);
    return { error: error.message };
  }
}

function describeScheduleLock_(result) {
  if (!result) return "";
  if (result.skipped) return "Row locks: skipped (" + result.skipped + ")";
  if (result.error) return "Row lock error: " + result.error;
  return "Row locks: " + result.lockedRows + " row(s) locked, " + result.unlockedRows + " unlocked"
    + (result.pendingRows ? ", " + result.pendingRows + " left for next minute" : "");
}
