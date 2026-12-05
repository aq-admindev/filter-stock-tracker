function refreshServiceLogCandidates_() {
  const spreadsheet = getProjectSpreadsheet_();
  const syncSheet = findSheetByName_(spreadsheet, SERVICE_SYNC_CONFIG.SHEET_NAME);
  if (!syncSheet) return 0;
  const syncTable = getServiceSyncTable_(syncSheet);

  const timeZone = spreadsheet.getSpreadsheetTimeZone() || REDEEM_CONFIG.TIME_ZONE;
  const seen = {};
  const rows = [];

  syncTable.rows.forEach(function (record) {
    if (normalizeText_(record["Tracking Result"]) !== normalizeText_(SERVICE_SYNC_RESULT.WAITING)) return;
    const clientName = displayValue_(record["Client Name"]);
    const timesOfSv = displayValue_(record["Times of SV"]);
    if (!clientName || !timesOfSv) return;
    const key = [
      normalizeClientName_(clientName),
      normalizeServiceNumber_(timesOfSv),
      normalizeScheduleTechnician_(record["Service By"])
    ].join("|");
    if (seen[key]) return;
    seen[key] = true;
    rows.push({
      "Service By": normalizeScheduleTechnician_(record["Service By"]),
      "Client Name": clientName,
      "Times of SV": timesOfSv,
      "Area": displayValue_(record["Area"]),
      "Model": displayValue_(record["Model"]),
      "Model Qty": displayValue_(record["Model Qty"]),
      "Filter 1": displayValue_(record["Filter 1"]),
      "Filter 2": displayValue_(record["Filter 2"]),
      "Filter 3": displayValue_(record["Filter 3"]),
      "Filter 4": displayValue_(record["Filter 4"]),
      "Filter 5": displayValue_(record["Filter 5"]),
      "Warehouse Filters": displayValue_(record["Warehouse Filters"]),
      "Filter Codes": combineFilterItems_(
        parseFilters_(displayValue_(record["Warehouse Filters"])).items
      ).map(function (item) { return item.code; }).sort().join(", "),
      "Service Date": dateToKey_(record["Service Date"], timeZone),
      "Schedule ID": displayValue_(record["Schedule ID"]),
      "Tracking Result": displayValue_(record["Tracking Result"]),
      "Last Updated": new Date()
    });
  });

  rows.sort(function (a, b) {
    const byTech = String(a["Service By"]).localeCompare(String(b["Service By"]));
    return byTech || String(a["Client Name"]).localeCompare(String(b["Client Name"]));
  });

  writeServiceLogCandidates_(spreadsheet, rows);
  return rows.length;
}

function writeServiceLogCandidates_(spreadsheet, rows) {
  let sheet = findSheetByName_(spreadsheet, SERVICE_LOG_CANDIDATES_CONFIG.SHEET_NAME);
  if (!sheet) sheet = spreadsheet.insertSheet(SERVICE_LOG_CANDIDATES_CONFIG.SHEET_NAME);

  const headers = SERVICE_LOG_CANDIDATES_CONFIG.REQUIRED_HEADERS;
  sheet.getRange(SERVICE_LOG_CANDIDATES_CONFIG.HEADER_ROW, 1, 1, headers.length)
    .setValues([headers]);

  const dataStart = SERVICE_LOG_CANDIDATES_CONFIG.DATA_START_ROW;
  const lastRow = sheet.getLastRow();
  if (lastRow >= dataStart) {
    sheet.getRange(dataStart, 1, lastRow - dataStart + 1, headers.length).clearContent();
  }
  if (rows.length) {
    sheet.getRange(dataStart, 1, rows.length, headers.length)
      .setValues(rows.map(function (row) { return mapValuesToHeaders_(headers, row); }));
  }
  SpreadsheetApp.flush();
}

function runServiceLogCandidatesNow() {
  runMenuAction_("Service Log Candidates", function () {
    const count = refreshServiceLogCandidates_();
    return count
      ? count + " candidate(s) written to " + SERVICE_LOG_CANDIDATES_CONFIG.SHEET_NAME + "."
      : "No Waiting records found - " + SERVICE_LOG_CANDIDATES_CONFIG.SHEET_NAME + " cleared.";
  });
}
