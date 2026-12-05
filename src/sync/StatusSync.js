function enableAutomaticServiceStatusSync() {
  const spreadsheet = SpreadsheetApp.getActiveSpreadsheet();
  PropertiesService.getScriptProperties().setProperty(
    SERVICE_SYNC_CONFIG.TARGET_SPREADSHEET_PROPERTY,
    spreadsheet.getId()
  );
  removeServiceStatusSyncTriggers_();
  ScriptApp.newTrigger(SERVICE_SYNC_CONFIG.AUTOMATIC_HANDLER)
    .timeBased()
    .everyMinutes(1)
    .create();
  showScrollableMessage_(
    "Automatic Status Sync",
    "Enabled. Service statuses will be checked approximately every minute."
  );
}

function disableAutomaticServiceStatusSync() {
  const removed = removeServiceStatusSyncTriggers_();
  showScrollableMessage_(
    "Automatic Status Sync",
    removed ? "Disabled." : "No automatic status sync trigger was active."
  );
}

function runAutomaticServiceStatusSync() {
  try {
    if (isMaintenanceMode_()) return;
    assertEnvironment_();
    const result = syncServiceStatuses_(5000);
    Logger.log("Automatic service status sync: " + JSON.stringify(result));
  } catch (error) {
    if (String(error.message).indexOf("Lock timeout") !== -1) return;
    Logger.log("Automatic service status sync failed: " + error.stack);
    throw error;
  }
}

function removeServiceStatusSyncTriggers_() {
  let removed = false;
  ScriptApp.getProjectTriggers().forEach(function (trigger) {
    if (trigger.getHandlerFunction() !== SERVICE_SYNC_CONFIG.AUTOMATIC_HANDLER) return;
    ScriptApp.deleteTrigger(trigger);
    removed = true;
  });
  return removed;
}

function syncServiceStatuses_(lockTimeoutMs) {
  return withDocumentLock_(function () {
    const activeSpreadsheet = SpreadsheetApp.getActiveSpreadsheet();
    const targetSpreadsheetId = PropertiesService.getScriptProperties()
      .getProperty(SERVICE_SYNC_CONFIG.TARGET_SPREADSHEET_PROPERTY);
    const spreadsheet = activeSpreadsheet || (targetSpreadsheetId
      ? SpreadsheetApp.openById(targetSpreadsheetId)
      : null);
    if (!spreadsheet) throw new Error("Target spreadsheet is not configured. Enable Automatic Status Sync again.");
    const sheets = requireSyncSheets_(spreadsheet);
    const syncSheet = sheets.syncSheet;
    const scheduleSheet = sheets.scheduleSheet;

    const syncTable = getBackfilledSyncTable_(spreadsheet, syncSheet, scheduleSheet);
    const scheduleTable = readTableFromSheet_(
      scheduleSheet,
      REDEEM_CONFIG.SERVICE_HEADER_ROW,
      REDEEM_CONFIG.SERVICE_DATA_START_ROW
    );
    requireHeaders_(scheduleTable.headers, ["ID", "Client Name", "Service By", "Times of SV", "Status"]);

    const historySheet = findSheetByName_(spreadsheet, SERVICE_SYNC_CONFIG.HISTORY_SHEET_NAME);
    if (!historySheet) throw new Error('History sheet "' + SERVICE_SYNC_CONFIG.HISTORY_SHEET_NAME + '" was not found.');
    const historyTable = readTableFromSheet_(
      historySheet,
      SERVICE_SYNC_CONFIG.HISTORY_HEADER_ROW,
      SERVICE_SYNC_CONFIG.HISTORY_DATA_START_ROW
    );
    requireHeaders_(historyTable.headers, [
      "Timestamp", "Service ID", "#Customer Name", "#Number of Service", "#Submit By", "#Status"
    ]);
    const historyFilterColumns = getHistoryFilterColumns_(historyTable.headers);

    const statusColumn = scheduleTable.headers.indexOf("Status") + 1;
    const scheduleById = {};
    const duplicateScheduleIds = {};
    scheduleTable.rows.forEach(function (row) {
      const id = displayValue_(row.ID);
      if (!id) return;
      if (scheduleById[id]) duplicateScheduleIds[id] = true;
      else scheduleById[id] = row;
    });
    const historyIndex = buildHistoryIndex_(historyTable.rows);
    const now = new Date();
    let updated = 0;
    let waiting = 0;
    let errors = 0;
    const scheduleStatusUpdates = [];

    syncTable.rows.forEach(function (tracking) {
      if (!displayValue_(tracking["Tracking ID"]) && !displayValue_(tracking["Client Name"])) return;
      const scheduleId = displayValue_(tracking["Schedule ID"]);
      const scheduleRecord = scheduleById[scheduleId] || null;
      const scheduleRow = scheduleRecord ? scheduleRecord.__rowNumber : 0;
      const priorSyncError = displayValue_(tracking["Sync Error"]);
      const preserveReturnError = /^Return error:/
        .test(priorSyncError) && isPendingReturnRecord_(tracking);
      let syncError = "";
      let latest = null;

      if (!scheduleId) {
        syncError = "Missing Schedule ID";
      } else if (duplicateScheduleIds[scheduleId]) {
        syncError = "Duplicate Schedule ID: " + scheduleId;
      } else if (!scheduleRecord) {
        syncError = "Schedule ID was not found: " + scheduleId;
      } else if (normalizeClientName_(scheduleRecord["Client Name"]) !== normalizeClientName_(tracking["Client Name"])) {
        syncError = "Schedule ID no longer matches Client Name";
      } else {
        tracking["Schedule Row"] = scheduleRow;
        tracking["Area"] = scheduleRecord["Area"];
      }

      if (!syncError) {
        const match = findHistoryMatch_(tracking, historyIndex);
        latest = match.record;
        syncError = match.error;
      }

      if (syncError) {
        errors++;
      } else if (!latest) {
        const inferredResult = trackingResultForStatus_(tracking["Latest Status"]);
        if (inferredResult !== SERVICE_SYNC_RESULT.WAITING
            && [SERVICE_SYNC_RESULT.REALLOCATED, SERVICE_SYNC_RESULT.RETURNED]
              .map(normalizeText_).indexOf(normalizeText_(tracking["Tracking Result"])) === -1) {
          tracking["Tracking Result"] = inferredResult;
        }
        waiting++;
      } else {
        const latestStatus = displayValue_(latest["#Status"]);
        if (displayValue_(scheduleRecord.Status) !== latestStatus) {
          scheduleRecord.Status = latestStatus;
          scheduleStatusUpdates.push({ rowNumber: scheduleRow, value: latestStatus });
        }
        tracking["Latest Status"] = latestStatus;
        tracking["History Service ID"] = latest["Service ID"];
        tracking["History Timestamp"] = latest.Timestamp;
        const currentResult = normalizeText_(tracking["Tracking Result"]);
        const finalResults = [SERVICE_SYNC_RESULT.REALLOCATED, SERVICE_SYNC_RESULT.RETURNED].map(normalizeText_);
        if (finalResults.indexOf(currentResult) === -1) {
          let inferredResult = trackingResultForStatus_(latestStatus);
          const qtyValidation = compareModelQuantity_(tracking, latest);
          if (qtyValidation.error) {
            inferredResult = SERVICE_SYNC_RESULT.ACTION_REQUIRED;
            syncError = qtyValidation.error;
            errors++;
          }
          if (inferredResult === SERVICE_SYNC_RESULT.USED && !syncError) {
            const heldParse = readSyncSlotParse_(tracking);
            const filterValidation = heldParse.unknownTexts.length
              ? { error: "Invalid Service Sync filter slots: " + heldParse.unknownTexts.join(", ") }
              : compareHistoryFilters_(heldParse.items, latest, historyFilterColumns);
            if (filterValidation.error) {
              inferredResult = SERVICE_SYNC_RESULT.ACTION_REQUIRED;
              syncError = filterValidation.error;
              errors++;
            }
          }
          tracking["Tracking Result"] = inferredResult;
        }
        updated++;
      }

      tracking["Sync Error"] = preserveReturnError ? priorSyncError : syncError;
      tracking["Last Synced At"] = now;
    });

    writeRecordColumns_(syncSheet, syncTable.headers, syncTable.rows, [
      "Schedule Row", "Area", "Tracking Result", "Latest Status", "History Service ID",
      "History Timestamp", "Sync Error", "Last Synced At"
    ], SERVICE_SYNC_CONFIG.DATA_START_ROW);
    writeSparseColumnValues_(scheduleSheet, statusColumn, scheduleStatusUpdates);
    SpreadsheetApp.flush();
    return { updated: updated, waiting: waiting, errors: errors };
  }, lockTimeoutMs);
}

function getHistoryFilterColumns_(headers) {
  return headers.map(function (header) {
    const match = displayValue_(header).match(/^[#~]?\s*Change Filter\s*\[(.+)\]$/i);
    return match ? { header: header, code: normalizeFilterCode_(match[1]) } : null;
  }).filter(function (column) { return column; });
}

function filterQuantityMap_(items) {
  const quantities = {};
  items.forEach(function (item) {
    quantities[item.code] = (quantities[item.code] || 0) + item.qty;
  });
  return quantities;
}

function compareHistoryFilters_(expectedItems, historyRecord, historyFilterColumns) {
  const expected = filterQuantityMap_(expectedItems);
  const actual = {};
  const invalid = [];
  historyFilterColumns.forEach(function (column) {
    const rawQty = historyRecord[column.header];
    if (rawQty === "" || rawQty === null || rawQty === undefined || Number(rawQty) === 0) return;
    const qty = Number(rawQty);
    if (!FILTER_NAME_BY_CODE[column.code]) {
      invalid.push("unknown " + column.code);
    } else if (!Number.isInteger(qty) || qty <= 0) {
      invalid.push(column.code + "=" + displayValue_(rawQty));
    } else {
      actual[column.code] = (actual[column.code] || 0) + qty;
    }
  });

  const missing = [];
  const unexpected = [];
  Object.keys(expected).sort().forEach(function (code) {
    const qty = expected[code] - (actual[code] || 0);
    if (qty > 0) missing.push(formatFilterItem_({ code: code, qty: qty }));
  });
  Object.keys(actual).sort().forEach(function (code) {
    const qty = actual[code] - (expected[code] || 0);
    if (qty > 0) unexpected.push(formatFilterItem_({ code: code, qty: qty }));
  });

  const parts = [];
  if (missing.length) parts.push("missing " + missing.join(", "));
  if (unexpected.length) parts.push("unexpected " + unexpected.join(", "));
  if (invalid.length) parts.push("invalid History Qty/Code " + invalid.join(", "));
  return { error: parts.length ? "Filter mismatch: " + parts.join("; ") : "" };
}

function compareModelQuantity_(tracking, historyRecord) {
  if (!tracking || !historyRecord) return { error: "" };
  const expectedText = displayValue_(tracking["Model Qty"]);
  const historyText = displayValue_(historyRecord["#Quantity"]);
  if (!expectedText || !historyText) return { error: "" };
  const expected = Number(expectedText);
  const actual = Number(historyText);
  if (!Number.isInteger(expected) || !Number.isInteger(actual) || expected <= 0 || actual <= 0) return { error: "" };
  if (expected !== actual) {
    return { error: "Model qty mismatch: expected " + expected + ", history " + actual };
  }
  return { error: "" };
}

function buildHistoryIndex_(historyRows) {
  const byServiceId = {};
  const byMatchKey = {};
  const unmappedByClientService = {};
  historyRows.forEach(function (history) {
    const serviceId = displayValue_(history["Service ID"]);
    if (serviceId) {
      if (!byServiceId[serviceId]) byServiceId[serviceId] = [];
      byServiceId[serviceId].push(history);
    }
    const clientServiceKey = normalizeClientName_(history["#Customer Name"]) + "|"
      + normalizeServiceNumber_(history["#Number of Service"]);
    const historyName = normalizeScheduleTechnician_(history["#Submit By"]);
    const technician = SERVICE_HISTORY_TECHNICIAN_MAP[historyName];
    if (!technician) {
      if (!unmappedByClientService[clientServiceKey]) unmappedByClientService[clientServiceKey] = [];
      unmappedByClientService[clientServiceKey].push(history);
      return;
    }
    history.__model = normalizeModel_(history["#Product"]);
    const matchKey = clientServiceKey + "|" + technician;
    if (!byMatchKey[matchKey]) byMatchKey[matchKey] = [];
    byMatchKey[matchKey].push(history);
  });
  const sortNewestFirst = function (rows) {
    rows.sort(function (a, b) {
      const aTime = coerceDate_(a.Timestamp);
      const bTime = coerceDate_(b.Timestamp);
      return (bTime ? bTime.getTime() : 0) - (aTime ? aTime.getTime() : 0);
    });
  };
  Object.keys(byServiceId).forEach(function (key) { sortNewestFirst(byServiceId[key]); });
  Object.keys(byMatchKey).forEach(function (key) { sortNewestFirst(byMatchKey[key]); });
  return { byServiceId: byServiceId, byMatchKey: byMatchKey, unmappedByClientService: unmappedByClientService };
}

function findHistoryMatch_(tracking, historyIndex) {
  const lockedServiceId = displayValue_(tracking["History Service ID"]);
  if (lockedServiceId) {
    const lockedRecords = historyIndex.byServiceId[lockedServiceId] || [];
    if (!lockedRecords.length) {
      return { record: null, error: "History Service ID was not found: " + lockedServiceId };
    }
    return { record: lockedRecords[0], error: "" };
  }

  const generatedAt = coerceDate_(tracking["Generated At"]);
  const clientServiceKey = normalizeClientName_(tracking["Client Name"]) + "|"
    + normalizeServiceNumber_(tracking["Times of SV"]);
  const matchKey = clientServiceKey + "|" + normalizeScheduleTechnician_(tracking["Service By"]);
  const trackingModel = normalizeModel_(tracking["Model"]);
  const modelMatchesHistory = function (history) {
    if (!trackingModel) return true;
    const historyModel = history.__model || "";
    return !historyModel || historyModel === trackingModel;
  };
  const candidates = (historyIndex.byMatchKey[matchKey] || []).filter(function (history) {
    const historyTime = coerceDate_(history.Timestamp);
    return historyTime
      && (!generatedAt || historyTime.getTime() >= generatedAt.getTime())
      && modelMatchesHistory(history);
  });

  const serviceIds = {};
  candidates.forEach(function (history) {
    const id = displayValue_(history["Service ID"]);
    if (id) serviceIds[id] = true;
  });
  if (Object.keys(serviceIds).length > 1) return { record: null, error: "Multiple matching History Service IDs" };
  const unmappedNames = [];
  (historyIndex.unmappedByClientService[clientServiceKey] || []).forEach(function (history) {
    const historyTime = coerceDate_(history.Timestamp);
    const historyName = displayValue_(history["#Submit By"]).toUpperCase();
    if ((!historyTime || (generatedAt && historyTime.getTime() < generatedAt.getTime()))
        || unmappedNames.indexOf(historyName) !== -1) return;
    unmappedNames.push(historyName);
  });
  if (!candidates.length && unmappedNames.length) {
    return { record: null, error: "Technician mapping required: " + unmappedNames.join(", ") };
  }
  return { record: candidates[0] || null, error: "" };
}

function trackingResultForStatus_(status) {
  const normalized = normalizeStatus_(status);
  return SERVICE_SYNC_RESULT_BY_STATUS[normalized] || SERVICE_SYNC_RESULT.WAITING;
}

function setTrackingValue_(sheet, headers, rowNumber, header, value) {
  const column = headers.indexOf(header) + 1;
  if (column <= 0) throw new Error('Missing Service Sync column "' + header + '".');
  sheet.getRange(rowNumber, column).setValue(value);
}
