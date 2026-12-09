function readSheetTable_(sheetName, headerRow, dataStartRow) {
  const sheet = requireSheet_(SpreadsheetApp.getActiveSpreadsheet(), sheetName);
  return readTableFromSheet_(sheet, headerRow, dataStartRow);
}

function rememberActiveSpreadsheet_() {
  const spreadsheet = SpreadsheetApp.getActiveSpreadsheet();
  if (!spreadsheet) return null;
  PropertiesService.getScriptProperties().setProperty(
    SERVICE_SYNC_CONFIG.TARGET_SPREADSHEET_PROPERTY,
    spreadsheet.getId()
  );
  return spreadsheet;
}

function getProjectSpreadsheet_() {
  const activeSpreadsheet = SpreadsheetApp.getActiveSpreadsheet();
  if (activeSpreadsheet) return activeSpreadsheet;
  const spreadsheetId = PropertiesService.getScriptProperties()
    .getProperty(SERVICE_SYNC_CONFIG.TARGET_SPREADSHEET_PROPERTY);
  if (!spreadsheetId) {
    throw new Error("Target spreadsheet is not configured. Open the Tracker spreadsheet once to configure it.");
  }
  return SpreadsheetApp.openById(spreadsheetId);
}

function readTableFromSheet_(sheet, headerRow, dataStartRow) {
  const headers = getHeaders_(sheet, headerRow);
  const lastRow = sheet.getLastRow();
  if (lastRow < dataStartRow) return { headers: headers, rows: [] };
  const values = sheet.getRange(dataStartRow, 1, lastRow - dataStartRow + 1, headers.length).getValues();
  return { headers: headers, rows: values.map(function (valuesRow, index) {
    const record = { __rowNumber: dataStartRow + index };
    headers.forEach(function (header, column) { record[header] = valuesRow[column]; });
    return record;
  }) };
}

// Replaces one column's values with the text the sheet shows (e.g. "9:00 AM" instead of a
// 1899 Date object for a time cell). Does nothing when the column is missing.
function useDisplayValuesForColumn_(sheet, table, header, dataStartRow) {
  const column = table.headers.indexOf(header);
  if (column === -1 || !table.rows.length) return;
  const values = sheet.getRange(dataStartRow, column + 1, table.rows.length, 1).getDisplayValues();
  table.rows.forEach(function (row, index) { row[header] = String(values[index][0]).trim(); });
}

// Service Schedule, with the Time column (Q) read as the text shown in the sheet.
function readServiceScheduleTable_(sheet) {
  const table = readTableFromSheet_(sheet, REDEEM_CONFIG.SERVICE_HEADER_ROW, REDEEM_CONFIG.SERVICE_DATA_START_ROW);
  useDisplayValuesForColumn_(sheet, table, REDEEM_CONFIG.SERVICE_TIME_HEADER, REDEEM_CONFIG.SERVICE_DATA_START_ROW);
  return table;
}

function findSheetByName_(spreadsheet, name) {
  const wanted = normalizeText_(name);
  return spreadsheet.getSheets().find(function (sheet) { return normalizeText_(sheet.getName()) === wanted; }) || null;
}

function getHeaders_(sheet, headerRow) {
  return sheet.getRange(headerRow, 1, 1, sheet.getLastColumn()).getDisplayValues()[0].map(function (value) { return String(value).trim(); });
}

function requireHeaders_(headers, required) {
  const missing = required.filter(function (header) { return headers.indexOf(header) === -1; });
  if (missing.length) throw new Error("Missing column(s): " + missing.join(", "));
}

function requireSheet_(spreadsheet, name) {
  const sheet = findSheetByName_(spreadsheet, name);
  if (!sheet) throw new Error('Sheet "' + name + '" was not found.');
  return sheet;
}

function runMenuAction_(title, action) {
  // Menus run as the person who clicks. If they unticked a permission on Google's consent
  // screen (often Google Drive, needed for the redeem Excel), this shows the consent prompt
  // again before anything is sent, instead of sending the texts and failing on the Excel.
  // It must stay outside the try: catching it would swallow the prompt.
  ScriptApp.requireAllScopes(ScriptApp.AuthMode.FULL);
  try {
    assertNotInMaintenance_();
    assertEnvironment_(SpreadsheetApp.getActiveSpreadsheet());
    showScrollableMessage_(title, action());
  } catch (error) {
    Logger.log(title + " error: " + error.stack);
    showScrollableMessage_(title + " Error", error.message);
  }
}

function showScrollableMessage_(title, message) {
  const text = String(message === null || message === undefined ? "" : message);
  const escaped = text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
  const height = Math.min(520, Math.max(150, text.split("\n").length * 19 + 96));
  const html = HtmlService.createHtmlOutput(
    '<style>'
    + 'html,body{height:100%;margin:0;}'
    + 'body{font-family:Arial,Helvetica,sans-serif;font-size:13px;color:#1f2933;}'
    + '.wrap{display:flex;flex-direction:column;height:100%;}'
    + '.body{flex:1;overflow-y:auto;padding:14px 16px;}'
    + 'pre{margin:0;white-space:pre-wrap;word-wrap:break-word;font-family:inherit;line-height:1.5;}'
    + '.foot{padding:10px 16px;text-align:right;border-top:1px solid #e0e6e8;}'
    + 'button{font-family:inherit;font-size:13px;padding:6px 20px;cursor:pointer;}'
    + '</style>'
    + '<div class="wrap">'
    + '<div class="body"><pre>' + escaped + '</pre></div>'
    + '<div class="foot"><button onclick="google.script.host.close()">OK</button></div>'
    + '</div>'
  ).setWidth(580).setHeight(height);
  SpreadsheetApp.getUi().showModalDialog(html, title);
}

function withDocumentLock_(action, timeoutMs) {
  const lock = LockService.getDocumentLock();
  const waitMs = timeoutMs === undefined ? 120000 : timeoutMs;
  if (!lock.tryLock(waitMs)) {
    throw new Error(waitMs >= 100000
      ? "Lock timeout after " + waitMs + " ms"
      : "The system is busy (automatic sync is running). Please wait a moment and try again.");
  }
  try {
    return action();
  } finally {
    lock.releaseLock();
  }
}

function withDocumentLockRetry_(action, attempts, perTryMs) {
  const lock = LockService.getDocumentLock();
  const maxAttempts = attempts === undefined ? 8 : attempts;
  const waitMs = perTryMs === undefined ? 5000 : perTryMs;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    if (lock.tryLock(waitMs)) {
      try {
        return action();
      } finally {
        lock.releaseLock();
      }
    }
    Utilities.sleep(1500);
  }
  throw new Error("The system is busy (automatic sync is running). Please wait a moment and try again.");
}

function mapValuesToHeaders_(headers, values) {
  return headers.map(function (header) {
    return Object.prototype.hasOwnProperty.call(values, header) ? values[header] : "";
  });
}

function writeRecordColumns_(sheet, headers, records, columnNames, dataStartRow) {
  if (!records.length) return;
  columnNames.forEach(function (header) {
    const column = headers.indexOf(header) + 1;
    if (column <= 0) throw new Error('Missing column "' + header + '".');
    sheet.getRange(dataStartRow, column, records.length, 1).setValues(records.map(function (record) {
      return [record[header] === undefined ? "" : record[header]];
    }));
  });
}

function writeSparseColumnValues_(sheet, column, updates) {
  if (!updates.length) return;
  updates.sort(function (a, b) { return a.rowNumber - b.rowNumber; });
  let start = 0;
  for (let index = 1; index <= updates.length; index++) {
    if (index < updates.length && updates[index].rowNumber === updates[index - 1].rowNumber + 1) continue;
    const group = updates.slice(start, index);
    sheet.getRange(group[0].rowNumber, column, group.length, 1)
      .setValues(group.map(function (update) { return [update.value]; }));
    start = index;
  }
}

function sha256Hex_(text) {
  return Utilities.computeDigest(
    Utilities.DigestAlgorithm.SHA_256,
    String(text === null || text === undefined ? "" : text),
    Utilities.Charset.UTF_8
  ).map(function (byte) {
    return (byte + 256).toString(16).slice(-2);
  }).join("");
}

function getTechnicianName_(serviceBy) { return String(serviceBy || "").split(":", 1)[0].trim(); }
function getActiveDateKeys_(timeZone) {
  const currentDate = new Date();
  const nextDate = new Date(currentDate.getTime());
  nextDate.setDate(nextDate.getDate() + 1);
  return [dateToKey_(currentDate, timeZone), dateToKey_(nextDate, timeZone)];
}
function normalizeScheduleTechnician_(value) {
  return displayValue_(value).split(":", 1)[0]
    .replace(/\s*\(SERVICE\)\s*/i, "")
    .replace(/[\s_]+SERVICE\s*$/i, "")
    .trim()
    .toUpperCase();
}
function normalizeServiceNumber_(value) { return normalizeText_(value).replace(/\s+/g, ""); }
function normalizeStatus_(value) { return normalizeText_(value).replace(/\s*\+\s*/g, " + "); }
function normalizeClientName_(value) {
  return displayValue_(value)
    .normalize("NFKC")
    .replace(/[\u200B-\u200D\u2060\uFEFF]/g, "")
    .replace(/[_\s]+/g, "")
    .toLowerCase();
}
function normalizeModel_(value) { return normalizeClientName_(value); }
function technicianKeyOf_(serviceBy) { return normalizeScheduleTechnician_(serviceBy); }

function dateToKey_(value, timeZone) { const date = coerceDate_(value); return date ? Utilities.formatDate(date, timeZone, "yyyy-MM-dd") : ""; }
function coerceDate_(value) { if (Object.prototype.toString.call(value) === "[object Date]" && !isNaN(value.getTime())) return value; if (!value) return null; const parsed = new Date(value); return isNaN(parsed.getTime()) ? null : parsed; }
function normalizeText_(value) { return String(value || "").trim().replace(/\s+/g, " ").toLowerCase(); }
function displayValue_(value) { return value === null || value === undefined ? "" : String(value).trim(); }

function getHeaderMap_(sheet) {
  var headers = getHeaders_(sheet, 1);
  var map = {};
  headers.forEach(function(header, index) {
    if (header) {
      map[String(header).trim()] = index + 1;
    }
  });
  return map;
}

function normalizeHeaderName_(value) {
  return String(value || "").replace(/^\s*~\s*/, "").replace(/[\s\u00A0]+/g, " ").trim().toLowerCase();
}

function findHeaderColumn_(headerMap, candidates) {
  const normalizedMap = {};
  Object.keys(headerMap).forEach(function (key) { normalizedMap[normalizeHeaderName_(key)] = headerMap[key]; });
  for (let index = 0; index < candidates.length; index++) {
    const matched = normalizedMap[normalizeHeaderName_(candidates[index])];
    if (matched) return matched;
  }
  return null;
}

function headerValue_(sheet, row, headerMap, header) {
  const column = findHeaderColumn_(headerMap, [header]);
  if (!column) return "";
  return sheet.getRange(row, column).getValue();
}
