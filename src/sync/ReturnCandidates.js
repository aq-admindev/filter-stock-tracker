function refreshReturnCandidates_() {
  const spreadsheet = getProjectSpreadsheet_();
  const syncSheet = findSheetByName_(spreadsheet, SERVICE_SYNC_CONFIG.SHEET_NAME);
  if (!syncSheet) return 0;
  const syncTable = getServiceSyncTable_(syncSheet);

  const timeZone = spreadsheet.getSpreadsheetTimeZone() || REDEEM_CONFIG.TIME_ZONE;
  const updatedAt = new Date();
  const seen = {};
  const rows = [];

  syncTable.rows.forEach(function (record) {
    if (!isPendingReturnRecord_(record)) return;
    const clientName = displayValue_(record["Client Name"]);
    const technician = normalizeScheduleTechnician_(record["Service By"]);
    if (!clientName || !technician) return;
    const key = normalizeClientName_(clientName) + "|" + technician;
    if (seen[key]) return;
    seen[key] = true;
    const held = readSyncSlotParse_(record).items.slice()
      .sort(function (a, b) { return a.code.localeCompare(b.code); });
    rows.push({
      "Return From": technician,
      "Client Name": clientName,
      "Service By": displayValue_(record["Service By"]),
      "Schedule ID": displayValue_(record["Schedule ID"]),
      "Filter 1": displayValue_(record["Filter 1"]),
      "Filter 2": displayValue_(record["Filter 2"]),
      "Filter 3": displayValue_(record["Filter 3"]),
      "Filter 4": displayValue_(record["Filter 4"]),
      "Filter 5": displayValue_(record["Filter 5"]),
      "Held Filters": formatFilterItemsText_(held),
      "Filter Codes": held.map(function (item) { return item.code; }).join(", "),
      "Service Date": dateToKey_(record["Service Date"], timeZone),
      "Last Updated": updatedAt
    });
  });

  rows.sort(function (a, b) {
    const byTechnician = String(a["Return From"]).localeCompare(String(b["Return From"]));
    return byTechnician || String(a["Client Name"]).localeCompare(String(b["Client Name"]));
  });

  writeReturnCandidates_(spreadsheet, rows);
  return rows.length;
}

function writeReturnCandidates_(spreadsheet, rows) {
  let sheet = findSheetByName_(spreadsheet, RETURN_CANDIDATES_CONFIG.SHEET_NAME);
  if (!sheet) sheet = spreadsheet.insertSheet(RETURN_CANDIDATES_CONFIG.SHEET_NAME);

  const headers = RETURN_CANDIDATES_CONFIG.REQUIRED_HEADERS;
  sheet.getRange(RETURN_CANDIDATES_CONFIG.HEADER_ROW, 1, 1, headers.length)
    .setValues([headers]);

  const dataStart = RETURN_CANDIDATES_CONFIG.DATA_START_ROW;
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

function runReturnCandidatesNow() {
  runMenuAction_("Return Candidates", function () {
    const count = refreshReturnCandidates_();
    return count
      ? count + " candidate(s) written to " + RETURN_CANDIDATES_CONFIG.SHEET_NAME + "."
      : "No pending returns found - " + RETURN_CANDIDATES_CONFIG.SHEET_NAME + " cleared.";
  });
}
