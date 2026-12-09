function requireSyncSheets_(spreadsheet) {
  return {
    syncSheet: requireSheet_(spreadsheet, SERVICE_SYNC_CONFIG.SHEET_NAME),
    scheduleSheet: requireSheet_(spreadsheet, REDEEM_CONFIG.SERVICE_SHEET)
  };
}

function getBackfilledSyncTable_(spreadsheet, syncSheet, scheduleSheet) {
  const table = getServiceSyncTable_(syncSheet);
  backfillServiceSyncScheduleIds_(spreadsheet, syncSheet, table, scheduleSheet);
  return getServiceSyncTable_(syncSheet);
}

function getRedeemedScheduleIds_() {
  const spreadsheet = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = findSheetByName_(spreadsheet, SERVICE_SYNC_CONFIG.SHEET_NAME);
  if (!sheet) return {};
  const table = getServiceSyncTable_(sheet);
  const redeemed = {};
  table.rows.forEach(function (row) {
    const scheduleId = displayValue_(row["Schedule ID"]);
    if (scheduleId) redeemed[scheduleId] = true;
    const mergedMatch = displayValue_(row["Generate Note"]).match(/Combined from:\s*(.+?)(?:;|$)/i);
    if (mergedMatch) {
      mergedMatch[1].split(",").forEach(function (id) {
        const trimmed = displayValue_(id);
        if (trimmed) redeemed[trimmed] = true;
      });
    }
  });
  return redeemed;
}

function registerRedeemTracking_(rows, groups, serviceDate, listType, timeZone) {
  if (!rows.length) return 0;
  const spreadsheet = SpreadsheetApp.getActiveSpreadsheet();
  const sheets = requireSyncSheets_(spreadsheet);
  const sheet = sheets.syncSheet;
  const table = getBackfilledSyncTable_(spreadsheet, sheet, sheets.scheduleSheet);
  const headers = table.headers;

  const existing = {};
  table.rows.forEach(function (record) {
    const id = displayValue_(record["Schedule ID"]);
    if (id) existing[id] = true;
  });

  const generatedAt = new Date();
  const redeemIdsByTechnician = {};
  groups.forEach(function (group, index) {
    redeemIdsByTechnician[technicianKeyOf_(group.serviceBy)] = group.redeemId
      || buildRedeemId_(serviceDate, timeZone, index + 1);
  });

  const dedupedRows = mergeIdenticalRows_(rows, timeZone);
  const newRows = [];
  dedupedRows.forEach(function (row) {
    const scheduleId = displayValue_(row.ID);
    if (existing[scheduleId]) return;
    const trackingId = "TRACK|" + scheduleId;
    const redeemId = redeemIdsByTechnician[technicianKeyOf_(row["Service By"])] || "";
    const fullSetItems = row.__filters && row.__filters.length ? row.__filters : parseFilters_(row.Filter).items;
    const slotTexts = buildSlotTexts_(fullSetItems);
    const warehouseItems = combineFilterItems_(row.__warehouseItems || []);
    const mergedSourceIds = row.__dupSourceIds && row.__dupSourceIds.length
      ? row.__dupSourceIds
      : [];
    const modelQty = row.__modelQty || (mergedSourceIds.length ? mergedSourceIds.length + 1 : 1);
    const values = {
      "Tracking ID": trackingId,
      "Schedule ID": scheduleId,
      "Redeem ID": redeemId,
      "List Type": listType,
      "Generated At": generatedAt,
      "Service Date": serviceDate,
      "Schedule Row": row.__rowNumber,
      "Client Name": row["Client Name"],
      "Service By": row["Service By"],
      "Times of SV": row["Times of SV"],
      "Area": row["Area"],
      "Model": row["Model"],
      "Model Qty": modelQty,
      "Original Status": row.Status,
      "Latest Status": row.Status,
      // A job just dispatched is not done yet, whatever its schedule status says (e.g.
      // "Service Form + Invoice" is what to bring, not a result). Only an AppSheet submission
      // moves it off Waiting, so it can still be reset and appears in the AppSheet drop-down.
      "Tracking Result": SERVICE_SYNC_RESULT.WAITING,
      "Last Synced At": generatedAt,
      "Source Hash": buildScheduleRowHash_(row, timeZone)
    };
    SERVICE_SYNC_FILTER_SLOTS.forEach(function (header, index) {
      values[header] = slotTexts[index] || "";
    });
    values["Warehouse Filters"] = warehouseItems.length ? formatFilterItemsText_(warehouseItems) : "";
    const generateNote = displayValue_(row.__generateNote);
    values["Generate Note"] = mergedSourceIds.length
      ? (generateNote ? generateNote + "; " : "") + "Combined from: " + mergedSourceIds.join(", ")
      : generateNote;
    newRows.push(mapValuesToHeaders_(headers, values));
    existing[scheduleId] = true;
    mergedSourceIds.forEach(function (sourceId) { existing[sourceId] = true; });
  });

  if (newRows.length) {
    const startRow = Math.max(sheet.getLastRow() + 1, SERVICE_SYNC_CONFIG.DATA_START_ROW);
    sheet.getRange(startRow, 1, newRows.length, headers.length).setValues(newRows);
  }
  return newRows.length;
}

function buildScheduleRowHash_(row, timeZone) {
  const filters = combineFilterItems_(parseFilters_(row.Filter).items)
    .map(function (item) { return item.code + "x" + item.qty; })
    .sort();
  const content = {
    date: dateToKey_(row.Date, timeZone),
    area: displayValue_(row.Area),
    serviceBy: displayValue_(row["Service By"]),
    clientName: displayValue_(row["Client Name"]),
    model: displayValue_(row.Model),
    timesOfSv: displayValue_(row["Times of SV"]),
    status: displayValue_(row.Status),
    phone: displayValue_(row.Phone),
    address: displayValue_(row.Address),
    locationPin: displayValue_(row["Location Pin"]),
    remark: displayValue_(row.Remark),
    filters: filters
  };
  // Added only when set, so rows without a time keep the hash they were generated with.
  const time = displayValue_(row[REDEEM_CONFIG.SERVICE_TIME_HEADER]);
  if (time) content.time = time;
  return sha256Hex_(JSON.stringify(content));
}

function getServiceSyncTable_(sheet) {
  let headers = getHeaders_(sheet, SERVICE_SYNC_CONFIG.HEADER_ROW);
  const legacyColumns = SERVICE_SYNC_LEGACY_MANUAL_COLUMNS.map(function (header) {
    return headers.indexOf(header) + 1;
  }).filter(function (column) { return column > 0; }).sort(function (a, b) { return b - a; });
  legacyColumns.forEach(function (column) { sheet.deleteColumn(column); });
  if (legacyColumns.length) headers = getHeaders_(sheet, SERVICE_SYNC_CONFIG.HEADER_ROW);
  ["Schedule ID"].concat(SERVICE_SYNC_AUTO_COLUMNS, ["Model", "Model Qty"]).forEach(function (columnId) {
    if (headers.indexOf(columnId) !== -1) return;
    sheet.getRange(SERVICE_SYNC_CONFIG.HEADER_ROW, headers.length + 1).setValue(columnId);
    headers = getHeaders_(sheet, SERVICE_SYNC_CONFIG.HEADER_ROW);
  });
  requireHeaders_(headers, SERVICE_SYNC_REQUIRED_HEADERS);
  return readTableFromSheet_(sheet, SERVICE_SYNC_CONFIG.HEADER_ROW, SERVICE_SYNC_CONFIG.DATA_START_ROW);
}

function backfillServiceSyncScheduleIds_(spreadsheet, syncSheet, syncTable, scheduleSheet) {
  const scheduleTable = readTableFromSheet_(
    scheduleSheet,
    REDEEM_CONFIG.SERVICE_HEADER_ROW,
    REDEEM_CONFIG.SERVICE_DATA_START_ROW
  );
  requireHeaders_(scheduleTable.headers, ["ID", "Client Name"]);
  const timeZone = spreadsheet.getSpreadsheetTimeZone() || REDEEM_CONFIG.TIME_ZONE;
  const pending = [];
  const scheduleByRow = {};
  scheduleTable.rows.forEach(function (row) { scheduleByRow[row.__rowNumber] = row; });
  syncTable.rows.forEach(function (tracking) {
    const trackingScheduleId = displayValue_(tracking["Schedule ID"]);
    if (trackingScheduleId && isValidScheduleId_(trackingScheduleId)) return;
    const rowNumber = Number(tracking["Schedule Row"]);
    const scheduleRow = scheduleByRow[rowNumber];
    if (!scheduleRow || normalizeClientName_(scheduleRow["Client Name"]) !== normalizeClientName_(tracking["Client Name"])) return;
    pending.push({ tracking: tracking, schedule: scheduleRow });
  });
  ensureServiceScheduleIds_(spreadsheet, scheduleTable.headers, pending.map(function (item) { return item.schedule; }), timeZone);
  pending.forEach(function (item) {
    setTrackingValue_(syncSheet, syncTable.headers, item.tracking.__rowNumber, "Schedule ID", item.schedule.ID);
  });
  SpreadsheetApp.flush();
}
