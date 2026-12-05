function normalizeReturnFormTable_(table) {
  const normalizedHeaders = table.headers.map(normalizeReturnFormHeader_);
  const normalizedRows = table.rows.map(function (row) {
    const normalized = { __rowNumber: row.__rowNumber };
    table.headers.forEach(function (header, index) {
      normalized[normalizedHeaders[index]] = row[header];
    });
    return normalized;
  });
  return { headers: normalizedHeaders, rows: normalizedRows };
}

function normalizeReturnFormHeader_(header) {
  return displayValue_(header).replace(/^~\s*/, "");
}

function parseReturnedFilters_(returnRow, returnFilterHeaders) {
  const items = [];
  const errors = [];
  returnFilterHeaders.forEach(function (header) {
    const rawQty = returnRow[header];
    if (rawQty === "" || rawQty === null || rawQty === undefined || Number(rawQty) === 0) return;
    const match = header.match(/^Return Filters \[(.+)\]$/i);
    if (!match) return;
    const code = normalizeFilterCode_(match[1]);
    const qty = Number(rawQty);
    if (!FILTER_NAME_BY_CODE[code]) {
      errors.push("unknown Filter Code " + code);
    } else if (!Number.isInteger(qty) || qty <= 0) {
      errors.push("invalid Qty " + code + "=" + displayValue_(rawQty));
    } else {
      items.push({ code: code, name: FILTER_NAME_BY_CODE[code], qty: qty });
    }
  });
  const combined = combineFilterItems_(items);
  if (!combined.length && !errors.length) errors.push("no returned filter quantity");
  return { items: combined, errors: errors };
}

function buildStockRequestId_(prefix, date, rowNumber, timeZone) {
  return prefix + "-" + Utilities.formatDate(coerceDate_(date), timeZone, "yyyyMMdd")
    + "-R" + String(rowNumber).padStart(4, "0");
}

function appendReturnId_(currentValue, returnId) {
  const ids = displayValue_(currentValue).split(",").map(function (value) {
    return value.trim();
  }).filter(function (value) { return value; });
  if (ids.indexOf(returnId) === -1) ids.push(returnId);
  return ids.join(", ");
}

function isPendingReturnRecord_(record) {
  var trackingResult = normalizeText_(record["Tracking Result"]);
  var finalResults = [
    normalizeText_(SERVICE_SYNC_RESULT.REALLOCATED),
    normalizeText_(SERVICE_SYNC_RESULT.RETURNED)
  ];
  if (finalResults.indexOf(trackingResult) !== -1) return false;

  var actionRequiredResults = [
    normalizeText_(SERVICE_SYNC_RESULT.ACTION_REQUIRED),
    "actions required"
  ];
  var latestStatus = normalizeStatus_(record["Latest Status"]);
  var statusResult = trackingResultForStatus_(latestStatus);
  var isDelayOrCancelStatus = /delay|cancel|cancle/.test(latestStatus);
  var requiresAction = actionRequiredResults.indexOf(trackingResult) !== -1
    || normalizeText_(statusResult) === normalizeText_(SERVICE_SYNC_RESULT.ACTION_REQUIRED)
    || isDelayOrCancelStatus;
  if (!requiresAction) return false;

  return SERVICE_SYNC_FILTER_SLOTS.some(function(header) {
    return Boolean(displayValue_(record[header]));
  });
}

function syncReturnToServiceSync_(spreadsheet, returnTable, returnFilterHeaders, timeZone) {
  const syncSheet = findSheetByName_(spreadsheet, SERVICE_SYNC_CONFIG.SHEET_NAME);
  if (!syncSheet) return { synced: 0, errors: [] };

  const syncTable = getServiceSyncTable_(syncSheet);
  const syncHeaders = syncTable.headers;
  const scheduleSheet = requireSheet_(spreadsheet, REDEEM_CONFIG.SERVICE_SHEET);
  const scheduleTable = readTableFromSheet_(
    scheduleSheet,
    REDEEM_CONFIG.SERVICE_HEADER_ROW,
    REDEEM_CONFIG.SERVICE_DATA_START_ROW
  );
  requireHeaders_(scheduleTable.headers, ["ID", "Filter"]);
  const scheduleById = {};
  scheduleTable.rows.forEach(function (record) {
    const scheduleId = displayValue_(record.ID);
    if (scheduleId) scheduleById[scheduleId] = record;
  });
  const results = { synced: 0, syncedRows: [], errors: [] };
  const syncErrorWrites = [];
  const syncRowsByClientTechnician = {};
  const completedReturnIds = {};
  syncTable.rows.forEach(function (record) {
    displayValue_(record["Return ID"]).split(",").forEach(function (value) {
      const returnId = value.trim();
      if (returnId) completedReturnIds[returnId] = true;
    });
    if (!isPendingReturnRecord_(record)) return;
    const key = normalizeClientName_(record["Client Name"]) + "|"
      + normalizeScheduleTechnician_(record["Service By"]);
    if (!syncRowsByClientTechnician[key]) syncRowsByClientTechnician[key] = [];
    syncRowsByClientTechnician[key].push(record);
  });

  returnTable.rows.forEach(function (returnRow) {
    if (!displayValue_(returnRow["Client Name"])) return;
    const rowLabel = "Return Form row " + returnRow.__rowNumber;
    const returnDate = coerceDate_(returnRow["Return Date"]);
    if (!returnDate) {
      results.errors.push(rowLabel + " (missing or invalid Return Date)");
      return;
    }
    const returnId = buildStockRequestId_("RET", returnDate, returnRow.__rowNumber, timeZone);
    if (completedReturnIds[returnId]) {
      results.syncedRows.push({ rowNumber: returnRow.__rowNumber, returnDate: returnDate });
      return;
    }

    const returnedParse = parseReturnedFilters_(returnRow, returnFilterHeaders);
    if (returnedParse.errors.length) {
      results.errors.push(rowLabel + " (" + returnedParse.errors.join("; ") + ")");
      return;
    }
    const returnedFilters = returnedParse.items;

    const returnFrom = displayValue_(returnRow["Return From"]);
    const clientName = displayValue_(returnRow["Client Name"]);
    if (!returnFrom || !displayValue_(returnRow["Return Category"])) {
      results.errors.push(rowLabel + " (missing Return From or Return Category)");
      return;
    }
    if (normalizeText_(returnRow["Stock Type"]) !== "in") {
      results.errors.push(rowLabel + " (Stock Type must be IN)");
      return;
    }
    const techKey = normalizeScheduleTechnician_(returnFrom);

    const matchKey = normalizeClientName_(clientName) + "|" + techKey;
    const matches = syncRowsByClientTechnician[matchKey] || [];

    if (matches.length === 0) {
      results.errors.push(rowLabel + " (no pending Service Sync row for \"" + clientName + "\")");
      return;
    }
    if (matches.length > 1) {
      results.errors.push(rowLabel + " (multiple Service Sync rows match \"" + clientName + "\")");
      return;
    }

    const syncRecord = matches[0];
    const scheduleId = displayValue_(syncRecord["Schedule ID"]);
    const scheduleRecord = scheduleById[scheduleId];
    if (!scheduleRecord) {
      results.errors.push(rowLabel + " (Schedule ID was not found: " + scheduleId + ")");
      syncErrorWrites.push({ rowNumber: syncRecord.__rowNumber, message: "Return error: Schedule ID was not found: " + scheduleId });
      return;
    }
    const originalParse = parseFilters_(scheduleRecord.Filter);
    if (originalParse.unknown.length || !originalParse.items.length) {
      const originalError = "Return error: invalid original Service Schedule Filter: "
        + (originalParse.unknown.length ? originalParse.unknown.join(", ") : "empty");
      results.errors.push(rowLabel + " (invalid original Service Schedule Filter: "
        + (originalParse.unknown.length ? originalParse.unknown.join(", ") : "empty") + ")");
      syncErrorWrites.push({ rowNumber: syncRecord.__rowNumber, message: originalError });
      return;
    }
    const originalFilters = combineFilterItems_(originalParse.items);
    const heldParse = readSyncSlotParse_(syncRecord);
    if (heldParse.unknownTexts.length) {
      results.errors.push(rowLabel + " (unknown Filter Code in Service Sync slots: " + heldParse.unknownTexts.join(", ") + ")");
      syncErrorWrites.push({ rowNumber: syncRecord.__rowNumber, message: "Return error: unknown Filter Code in Service Sync slots: " + heldParse.unknownTexts.join(", ") });
      return;
    }
    const held = heldParse.items;
    if (!held.length) {
      results.errors.push(rowLabel + " (no held filters on Service Sync row for \"" + clientName + "\")");
      syncErrorWrites.push({ rowNumber: syncRecord.__rowNumber, message: "Return error: no held filters on Service Sync row" });
      return;
    }

    const originalErrors = [];
    returnedFilters.forEach(function (want) {
      const originallyAssigned = originalFilters.filter(function (item) { return item.code === want.code; })
        .reduce(function (total, item) { return total + item.qty; }, 0);
      if (want.qty > originallyAssigned) {
        originalErrors.push(want.code + " returned " + want.qty + ", originally assigned " + originallyAssigned);
      }
    });
    held.forEach(function (item) {
      const originallyAssigned = originalFilters.filter(function (original) { return original.code === item.code; })
        .reduce(function (total, original) { return total + original.qty; }, 0);
      if (item.qty > originallyAssigned) {
        originalErrors.push(item.code + " held " + item.qty + ", originally assigned " + originallyAssigned);
      }
    });
    if (originalErrors.length) {
      results.errors.push(rowLabel + " (original filter mismatch: " + originalErrors.join("; ") + ")");
      syncErrorWrites.push({ rowNumber: syncRecord.__rowNumber, message: "Return error: original filter mismatch: " + originalErrors.join("; ") });
      return;
    }

    const shortages = [];
    returnedFilters.forEach(function (want) {
      const available = held.filter(function (item) { return item.code === want.code; })
        .reduce(function (total, item) { return total + item.qty; }, 0);
      if (want.qty > available) shortages.push(want.code + " needs " + want.qty + ", held " + available);
    });
    if (shortages.length) {
      results.errors.push(rowLabel + " (not enough held quantity: " + shortages.join("; ") + ")");
      syncErrorWrites.push({ rowNumber: syncRecord.__rowNumber, message: "Return error: not enough held quantity: " + shortages.join("; ") });
      return;
    }

    deductSyncSlots_(syncSheet, syncHeaders, syncRecord.__rowNumber, syncRecord, returnedFilters);

    const remaining = subtractItemLists_(held, returnedFilters);
    const returnIds = appendReturnId_(syncRecord["Return ID"], returnId);
    if (remaining.length) {
      setTrackingValue_(syncSheet, syncHeaders, syncRecord.__rowNumber, "Return ID", returnIds);
      syncRecord["Return ID"] = returnIds;
      setTrackingValue_(syncSheet, syncHeaders, syncRecord.__rowNumber, "Sync Error", "");
    } else {
      resolveTrackingRecord_(syncSheet, syncHeaders, syncRecord.__rowNumber, SERVICE_SYNC_RESULT.RETURNED, returnIds);
      syncRecord["Return ID"] = returnIds;
      syncRecord["Tracking Result"] = SERVICE_SYNC_RESULT.RETURNED;
      syncRowsByClientTechnician[matchKey] = matches.filter(function (record) { return record !== syncRecord; });
    }

    results.synced++;
    completedReturnIds[returnId] = true;
    results.syncedRows.push({ rowNumber: returnRow.__rowNumber, returnDate: returnRow["Return Date"] });
  });

  syncErrorWrites.forEach(function (write) {
    setTrackingValue_(syncSheet, syncHeaders, write.rowNumber, "Sync Error", write.message);
  });
  if (results.synced || syncErrorWrites.length) SpreadsheetApp.flush();
  return results;
}

function syncReturnFormToServiceSync(lockTimeoutMs) {
  return withDocumentLock_(function () {
    const spreadsheet = getProjectSpreadsheet_();
    const timeZone = spreadsheet.getSpreadsheetTimeZone() || REDEEM_CONFIG.TIME_ZONE;
    const returnSheet = requireSheet_(spreadsheet, MAIN_STOCK_CONFIG.RETURN_SHEET);
    const returnTable = normalizeReturnFormTable_(readTableFromSheet_(returnSheet, MAIN_STOCK_CONFIG.RETURN_HEADER_ROW, MAIN_STOCK_CONFIG.RETURN_DATA_START_ROW));
    requireHeaders_(returnTable.headers, RETURN_REQUIRED_HEADERS);

    const returnFilterHeaders = returnTable.headers.filter(function (header) {
      return /^Return Filters \[.+\]$/i.test(header);
    });
    if (!returnFilterHeaders.length) throw new Error("No Return Filters [CODE] columns were found in Return Form.");

    const result = syncReturnToServiceSync_(spreadsheet, returnTable, returnFilterHeaders, timeZone);

    var lines = [];
    lines.push("Return Form rows synced: " + result.synced + ".");
    if (result.errors.length) lines.push("", "Errors:", result.errors.join("\n"));
    return lines.join("\n");
  }, lockTimeoutMs);
}
