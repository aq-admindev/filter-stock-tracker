function onOpen() {
  rememberActiveSpreadsheet_();
  const ui = SpreadsheetApp.getUi();
  const prefix = envMenuPrefix_();
  const redeemMenu = ui.createMenu(prefix + "Redeem Filter List")
    .addItem("Generate Today's Redeem List", "sendTodaysStockRequests")
    .addItem("Generate Tomorrow's Redeem List", "sendTomorrowsStockRequests")
    .addSeparator()
    .addItem("Reset Changed Rows", "resetChangedRows");
  // Only for emails in RESET_SHEET_ALLOWED_EMAILS. resetSheet checks everything again on click.
  if (shouldShowResetSheetMenu_()) {
    redeemMenu.addSeparator().addItem("Reset Sheet", "resetSheet");
  }
  redeemMenu.addToUi();
  ui.createMenu(prefix + "Refresh")
    .addItem("Run System Cycle", "runSystemCycleNow")
    .addItem("Refresh Service Log Candidates", "runServiceLogCandidatesNow")
    .addItem("Refresh Return Candidates", "runReturnCandidatesNow")
    .addSeparator()
    .addItem("Copy Service Log to Confirm Service Log", "runCopyServiceLogNow")
    .addItem("Copy Service Log to Service Log History", "runMoveRecordToHistoryNow")
    .addSeparator()
    .addItem("Send Last Month to Renewal", "runSendPreviousMonthNow")
    .addItem("Send All to Renewal", "runSendAllToRenewalNow")
    .addSeparator()
    .addItem("Copy Return Form to History", "runReturnFormHistoryNow")
    .addToUi();
  onOpenBackupMenu_(ui, prefix);
}

function sendTodaysStockRequests() {
  sendRedeemListsForDate_(generateTodaysRedeemLists_);
}

function sendTomorrowsStockRequests() {
  sendRedeemListsForDate_(generateTomorrowsRedeemLists_);
}

function sendRedeemListsForDate_(generator) {
  runMenuAction_("Redeem Filter List", function () {
    return buildRedeemResultMessage_(generator());
  });
}

function generateTodaysRedeemLists_() {
  return generateRedeemListsForDate_(new Date(), "today");
}

function generateTomorrowsRedeemLists_() {
  const tomorrow = new Date();
  tomorrow.setDate(tomorrow.getDate() + 1);
  return generateRedeemListsForDate_(tomorrow, "tomorrow");
}

function generateRedeemListsForDate_(targetDate, dateLabel) {
  return withDocumentLockRetry_(function () {
    const spreadsheet = SpreadsheetApp.getActiveSpreadsheet();
    const timeZone = spreadsheet.getSpreadsheetTimeZone() || REDEEM_CONFIG.TIME_ZONE;
    const targetDateKey = dateToKey_(targetDate, timeZone);
    const table = readServiceScheduleTable_(requireSheet_(spreadsheet, REDEEM_CONFIG.SERVICE_SHEET));
    requireHeaders_(table.headers, REDEEM_REQUIRED_HEADERS.concat(["ID"]));

    const targetRows = table.rows.filter(function (row) { return dateToKey_(row.Date, timeZone) === targetDateKey; });
    ensureServiceScheduleIds_(spreadsheet, table.headers, targetRows, timeZone);
    const excluded = [];
    const incomplete = [];
    const alreadyRedeemed = [];
    const valid = [];
    const errorColumn = table.headers.indexOf("Error") + 1;
    const rowErrors = new Map();

    targetRows.forEach(function (row) {
      const label = displayValue_(row["Client Name"]) || "Service sheet row " + row.__rowNumber;
      if (REDEEM_EXCLUDED_STATUSES.indexOf(normalizeStatus_(row.Status)) !== -1) {
        excluded.push(label + " (" + displayValue_(row.Status) + ")");
        return;
      }
      const missing = REDEEM_REQUIRED_HEADERS.slice(0, 8).filter(function (field) {
        return field !== "Filter" && !displayValue_(row[field]);
      });
      if (missing.length) {
        const error = "Missing: " + missing.join(", ");
        incomplete.push(label + " (" + error + ")");
        rowErrors.set(row.__rowNumber, error);
        return;
      }
      const filters = parseFilters_(row.Filter);
      if (filters.unknown.length) {
        const error = "Unknown Filter Code: " + filters.unknown.join(", ");
        incomplete.push(label + " (" + error + ")");
        rowErrors.set(row.__rowNumber, error);
        return;
      }
      row.__filters = filters.items;
      valid.push(row);
    });

    const redeemedScheduleIds = getRedeemedScheduleIds_();
    const redeemRows = valid.filter(function (row) {
      return row.__filters.length > 0 && !redeemedScheduleIds[displayValue_(row.ID)];
    });
    valid.forEach(function (row) {
      if (redeemedScheduleIds[displayValue_(row.ID)]) {
        const label = displayValue_(row["Client Name"]) || "Service sheet row " + row.__rowNumber;
        alreadyRedeemed.push(label);
      }
    });
    let heldPlan = { updates: [], closures: [], reminders: [], moves: [], moveSummary: [], noteUpdates: [], hasWork: false, headers: [] };
    const syncSheet = findSheetByName_(spreadsheet, SERVICE_SYNC_CONFIG.SHEET_NAME);
    const syncTable = syncSheet ? getServiceSyncTable_(syncSheet) : null;
    if (syncTable) {
      heldPlan = planHeldFilterUse_(syncTable, redeemRows);
    }
    const groups = groupRedeemLists_(redeemRows);
    const deliveryErrors = getTelegramDeliveryErrors_(valid, redeemRows);
    valid.forEach(function (row) {
      const error = deliveryErrors.get(row.__rowNumber);
      if (!error) return;
      const label = displayValue_(row["Client Name"]) || "Service sheet row " + row.__rowNumber;
      rowErrors.set(row.__rowNumber, error);
      incomplete.push(label + " (" + error + ")");
    });

    writeRedeemRowErrors_(spreadsheet, targetRows, errorColumn, rowErrors);

    if (incomplete.length) {
      return {
        found: targetRows.length,
        dateLabel: dateLabel,
        technicians: 0,
        clients: 0,
        excluded: excluded,
        incomplete: incomplete,
        alreadyRedeemed: alreadyRedeemed,
        validationBlocked: true,
        telegramSent: 0,
        telegramSkipped: 0,
        telegramFailed: [],
        redeemFileSent: 0,
        redeemFileSkipped: 0,
        redeemFileEmpty: false,
        redeemFileFailed: "",
        excelSkipped: [],
        heldReminders: []
      };
    }

    // Reserved only after validation passes, so a blocked run does not use up numbers.
    const redeemIds = reserveRedeemIds_(targetDate, timeZone, groups.length, syncTable ? syncTable.rows : []);
    const replacements = loadRedeemReplacements_(timeZone);
    groups.forEach(function (group, index) {
      group.redeemId = redeemIds[index];
      group.replaces = replacements.pending[redeemPairKey_(targetDateKey, group.serviceBy)] || [];
    });

    const redeemSheet = getOrRenameRedeemSheet_(spreadsheet);
    const qrMissing = groups.length > 0 && !renderRedeemLists_(redeemSheet, groups, targetDate, timeZone);
    const messageableRows = valid;
    const telegram = sendClientTelegramMessages_(messageableRows, targetDateKey, timeZone);
    const excelSkipped = groups.filter(function (group) { return group.filters.size === 0; })
      .map(function (group) { return group.technician; });
    const redeemFile = sendRedeemListExcel_(targetDate, targetDateKey, timeZone,
      groups.filter(function (group) { return group.filters.size > 0; }));
    writeSendErrors_(spreadsheet, targetRows, errorColumn, telegram.failedRows,
      redeemFile.failed ? redeemRows : [], redeemFile.failed);
    // Held filters are taken off the earlier jobs only once the Excel is out, together with
    // registering the new jobs. If the Excel fails, Service Sync is left untouched, so the
    // next Generate plans the same held filters again instead of finding them already gone
    // and sending the warehouse to issue them a second time.
    if (!redeemFile.failed) {
      if (syncSheet && heldPlan.hasWork) applyHeldFilterUse_(syncSheet, heldPlan);
      registerRedeemTracking_(redeemRows, groups, targetDate, dateLabel, timeZone);
      settleRedeemReplacements_(replacements, groups, targetDateKey);
      setScheduleIdFontColor_(spreadsheet, table.headers,
        redeemRows.map(function (row) { return row.__rowNumber; }),
        REDEEM_CONFIG.ID_COLOR_GENERATED);
    }

    return {
      found: targetRows.length,
      dateLabel: dateLabel,
      technicians: groups.length,
      clients: redeemRows.length,
      excluded: excluded,
      incomplete: incomplete,
      alreadyRedeemed: alreadyRedeemed,
      telegramSent: telegram.sent,
      telegramSkipped: telegram.skipped,
      telegramFailed: telegram.failed,
      redeemFileSent: redeemFile.sent,
      redeemFileSkipped: redeemFile.skipped,
      redeemFileEmpty: redeemFile.empty,
      redeemFileFailed: redeemFile.failed,
      excelSkipped: excelSkipped,
      heldReminders: heldPlan.reminders,
      autoMoves: heldPlan.moveSummary || [],
      qrMissing: qrMissing
    };
  });
}

// After sending: a row whose Telegram message (or the redeem Excel) still failed after the
// retries gets the reason in the Error column. The next Generate clears it and sends again.
function writeSendErrors_(spreadsheet, targetRows, errorColumn, telegramFailedRows, excelRows, excelError) {
  const rowErrors = new Map(telegramFailedRows || []);
  (excelRows || []).forEach(function (row) {
    const excelText = "Redeem Excel not sent: " + displayValue_(excelError).split("\n")[0]
      + ". Click Generate again to resend.";
    const current = rowErrors.get(row.__rowNumber);
    rowErrors.set(row.__rowNumber, current ? current + "; " + excelText : excelText);
  });
  if (!rowErrors.size) return;
  writeRedeemRowErrors_(spreadsheet, targetRows, errorColumn, rowErrors);
}

function buildRedeemResultMessage_(result) {
  if (!result.found) return "No service records found for " + (result.dateLabel || "today") + ".";
  if (result.validationBlocked) {
    return [
      "Nothing was generated or sent because some records contain errors.",
      "Fix the records marked in the Error column, then run again.",
      "",
      result.incomplete.join("\n")
    ].join("\n");
  }
  const lines = [
    result.technicians + " technician redeem list(s) generated for " + result.clients + " client(s).",
    "Telegram sent: " + result.telegramSent + "; already sent: " + result.telegramSkipped + "."
  ];
  if (result.redeemFileEmpty) lines.push("Redeem Excel: not sent because there are no redeem filters.");
  else if (result.redeemFileFailed) lines.push("Redeem Excel failed and will retry: " + result.redeemFileFailed);
  else lines.push("Redeem Excel sent: " + result.redeemFileSent + "; already sent: " + result.redeemFileSkipped + ".");
  if (result.qrMissing) {
    lines.push("QR code: not added - too many technicians for one QR. The list itself is complete.");
  }
  if (result.excelSkipped && result.excelSkipped.length) {
    lines.push("No Excel (nothing to claim from warehouse): " + result.excelSkipped.join(", "));
  }
  if (result.alreadyRedeemed && result.alreadyRedeemed.length) {
    lines.push("", "Already processed — skipped (no re-send):", result.alreadyRedeemed.join("\n"));
  }
  if (result.excluded.length) lines.push("", "Excluded by status:", result.excluded.join("\n"));
  if (result.incomplete.length) lines.push("", "Incomplete records—please check:", result.incomplete.join("\n"));
  if (result.telegramFailed.length) lines.push("", "Telegram failed and will retry:", result.telegramFailed.join("\n"));
  if (result.autoMoves && result.autoMoves.length) {
    lines.push("", "Auto-used held filters:", result.autoMoves.join("\n"));
  }
  if (result.heldReminders && result.heldReminders.length) {
    lines.push("", "Technicians still holding filters (no matching client):", result.heldReminders.join("\n"));
  }
  return lines.join("\n");
}

function groupRedeemLists_(rows) {
  const groups = new Map();
  const addItem = function (map, filter) {
    const current = map.get(filter.code);
    if (current) current.qty += filter.qty;
    else map.set(filter.code, { code: filter.code, name: filter.name, qty: filter.qty });
  };
  rows.forEach(function (row) {
    const fullServiceBy = displayValue_(row["Service By"]);
    const technician = getTechnicianName_(fullServiceBy);
    const key = technicianKeyOf_(fullServiceBy);
    if (!groups.has(key)) {
      groups.set(key, { technician: technician, serviceBy: fullServiceBy, filters: new Map(), onHand: new Map() });
    }
    (row.__warehouseItems || []).forEach(function (filter) { addItem(groups.get(key).filters, filter); });
    (row.__onHandItems || []).forEach(function (filter) { addItem(groups.get(key).onHand, filter); });
  });
  return Array.from(groups.values()).sort(function (a, b) { return a.technician.localeCompare(b.technician); });
}

function buildRedeemId_(date, timeZone, groupNumber) {
  return "RFL-" + Utilities.formatDate(date, timeZone, "yyyyMMdd") + "-" + String(groupNumber).padStart(4, "0");
}

// Redeem IDs are unique per service date across every run that day: each run continues from
// the highest number already used for that date. The counter lives in a Script Property so a
// reset (which deletes Service Sync rows) never frees a number for reuse; existing Service Sync
// Redeem IDs are also checked so IDs issued before the counter existed are not repeated.
// Callers must hold the document lock.
function reserveRedeemIds_(date, timeZone, count, syncRows) {
  if (!count) return [];
  const dateKey = dateToKey_(date, timeZone);
  const prefix = "RFL-" + Utilities.formatDate(date, timeZone, "yyyyMMdd") + "-";
  const properties = PropertiesService.getScriptProperties();
  const counters = loadSentMap_(properties, REDEEM_CONFIG.REDEEM_ID_COUNTER_PROPERTY);

  let last = Number(counters[dateKey]) || 0;
  (syncRows || []).forEach(function (record) {
    const id = displayValue_(record["Redeem ID"]);
    if (id.indexOf(prefix) !== 0) return;
    const number = Number(id.slice(prefix.length));
    if (Number.isInteger(number) && number > last) last = number;
  });

  const ids = [];
  for (let index = 1; index <= count; index++) {
    ids.push(buildRedeemId_(date, timeZone, last + index));
  }

  counters[dateKey] = last + count;
  const todayKey = dateToKey_(new Date(), timeZone);
  Object.keys(counters).forEach(function (key) {
    if (key < todayKey) delete counters[key];
  });
  saveSentMap_(properties, REDEEM_CONFIG.REDEEM_ID_COUNTER_PROPERTY, counters);
  return ids;
}

// One QR covers every technician list in the file. Filters are written as "L-SDx2, L-PC"
// (the same text the sheets use) to keep the QR small enough to scan.
function buildRedeemQrPayload_(groups, date, timeZone) {
  const items = function (map) {
    return formatFilterItemsText_(Array.from((map || new Map()).values())
      .sort(function (a, b) { return a.code.localeCompare(b.code); }));
  };
  return ({
    v: 2,
    type: "service",
    date: dateToKey_(date, timeZone),
    lists: groups.map(function (group, index) {
      const list = {
        id: group.redeemId || buildRedeemId_(date, timeZone, index + 1),
        technician: group.technician,
        warehouse: items(group.filters),
        onHand: items(group.onHand)
      };
      // Only present when this list is a corrected copy of earlier list(s) that were reset.
      if (group.replaces && group.replaces.length) list.replaces = group.replaces;
      return list;
    })
  });
}

// Replacement links between Redeem IDs, kept in one Script Property:
//   pending["yyyy-MM-dd|TECH"] = IDs reset for that technician/date, waiting for a new list.
//   chain["RFL-…"]            = IDs a generated list replaced, so a second reset carries them on.
// A new list "replaces" every earlier ID in its chain (0003 → 0006 → 0009 gives 0009 both),
// so the scan system can link it even if it never saw the middle list.
function redeemPairKey_(dateKey, serviceBy) {
  return dateKey + "|" + technicianKeyOf_(serviceBy);
}

function loadRedeemReplacements_(timeZone) {
  const properties = PropertiesService.getScriptProperties();
  const stored = loadSentMap_(properties, REDEEM_CONFIG.REDEEM_REPLACED_PROPERTY);
  const state = {
    properties: properties,
    pending: stored.pending || {},
    chain: stored.chain || {}
  };
  const todayKey = dateToKey_(new Date(), timeZone);
  const todayStamp = todayKey.replace(/-/g, "");
  Object.keys(state.pending).forEach(function (key) {
    if (key.split("|", 1)[0] < todayKey) delete state.pending[key];
  });
  Object.keys(state.chain).forEach(function (id) {
    const match = id.match(/^RFL-(\d{8})-/);
    if (!match || match[1] < todayStamp) delete state.chain[id];
  });
  return state;
}

function saveRedeemReplacements_(state) {
  saveSentMap_(state.properties, REDEEM_CONFIG.REDEEM_REPLACED_PROPERTY,
    { pending: state.pending, chain: state.chain });
}

// Called after a successful generate: each new list takes over its technician's pending IDs.
function settleRedeemReplacements_(state, groups, dateKey) {
  let changed = false;
  groups.forEach(function (group) {
    if (!group.replaces || !group.replaces.length) return;
    state.chain[group.redeemId] = group.replaces.slice();
    delete state.pending[redeemPairKey_(dateKey, group.serviceBy)];
    changed = true;
  });
  if (changed) saveRedeemReplacements_(state);
}

// Called by reset: the technician's current IDs (and whatever they replaced) wait for a new list.
function markRedeemIdsReplaced_(state, dateKey, serviceBy, redeemIds) {
  const key = redeemPairKey_(dateKey, serviceBy);
  const ids = state.pending[key] || [];
  redeemIds.forEach(function (id) {
    (state.chain[id] || []).concat([id]).forEach(function (previous) {
      if (previous && ids.indexOf(previous) === -1) ids.push(previous);
    });
  });
  if (ids.length) state.pending[key] = ids;
}

// `payload` is an object, written as compact one-line JSON: pretty-printing made the QR about
// 25% bigger for the same data. Shown at QR_PX_PER_MODULE pixels per QR square, within
// QR_MIN_SIZE_PX..QR_MAX_SIZE_PX. Returns the size shown, or 0 when no QR could be made
// (too much data for a QR code).
function insertRedeemQr_(sheet, row, column, payload) {
  try {
    const qr = buildQrPng_(JSON.stringify(payload), 4);
    const modules = qr.width / 4; // buildQrPng_ draws 4 PNG pixels per square, quiet zone included
    const displaySize = Math.min(REDEEM_CONFIG.QR_MAX_SIZE_PX,
      Math.max(REDEEM_CONFIG.QR_MIN_SIZE_PX, Math.round(modules * REDEEM_CONFIG.QR_PX_PER_MODULE)));
    sheet.insertImage(qr.blob, column, row, 4, 4).setWidth(displaySize).setHeight(displaySize);
    sheet.setRowHeight(row, displaySize + 8);
    return displaySize;
  } catch (error) {
    Logger.log("Redeem QR skipped: " + error.message);
    return 0;
  }
}

function renderRedeemLists_(sheet, groups, date, timeZone) {
  sheet.getImages().forEach(function (image) { image.remove(); });
  sheet.getDataRange().getMergedRanges().forEach(function (range) {
    range.breakApart();
  });
  sheet.clear();
  sheet.setHiddenGridlines(true);
  sheet.setColumnWidth(1, 180);
  sheet.setColumnWidth(2, 30);
  sheet.setColumnWidth(3, 210);
  sheet.setColumnWidth(4, 140);
  sheet.setColumnWidth(5, 120);
  sheet.setRowHeights(1, sheet.getMaxRows(), 21);
  sheet.getRange(1, 1, sheet.getMaxRows(), 5)
    .setFontFamily("Arial")
    .setFontSize(10)
    .setWrap(true);
  let row = 1;

  if (!groups.length) {
    sheet.getRange("A1:E1").merge().setValue("No redeem filter records found for today.")
      .setHorizontalAlignment("center").setFontWeight("bold");
    return;
  }

  groups.forEach(function (group, index) {
    const id = group.redeemId || buildRedeemId_(date, timeZone, index + 1);
    const warehouseRows = Array.from(group.filters.values()).sort(function (a, b) { return a.code.localeCompare(b.code); });
    const onHandRows = Array.from((group.onHand || new Map()).values()).sort(function (a, b) { return a.code.localeCompare(b.code); });
    const startRow = row;

    sheet.getRange(row, 1, 1, 5).merge().setValue("REDEEM FILTER LIST")
      .setBackground("#1f4e78").setFontColor("#ffffff").setFontWeight("bold")
      .setFontSize(16).setHorizontalAlignment("center");
    sheet.setRowHeight(row, REDEEM_CONFIG.TITLE_ROW_HEIGHT_PX);
    row++;
    sheet.getRange(row, 1, 1, 3).merge()
      .setValue("Request By : " + group.technician).setFontWeight("bold");
    sheet.getRange(row, 4).setValue("Request Date:").setFontWeight("bold");
    sheet.getRange(row, 5).setValue(date).setNumberFormat("dd-mmm-yy");
    row++;
    sheet.getRange(row, 1, 1, 3).merge().setValue("ID : " + id).setFontWeight("bold");
    if (group.replaces && group.replaces.length) {
      row++;
      sheet.getRange(row, 1, 1, 5).merge()
        .setValue("UPDATED LIST - replaces " + group.replaces.join(", ") + " (old QR no longer valid)")
        .setFontWeight("bold").setFontColor("#C00000");
    }
    row += 2;

    if (warehouseRows.length || !onHandRows.length) {
      sheet.getRange(row, 1, 1, 5).merge().setValue("TAKE FROM WAREHOUSE").setFontWeight("bold")
        .setBackground("#d9e2f3");
      row++;
      row = drawFilterSection_(sheet, row, warehouseRows, false);
    }
    if (onHandRows.length) {
      sheet.getRange(row, 1, 1, 5).merge().setValue("ALREADY ON HAND (NO PACKING NEEDED)").setFontWeight("bold")
        .setBackground("#e2efda");
      row++;
      row = drawFilterSection_(sheet, row, onHandRows, true);
    }
    row += 1;
    sheet.getRange(row, 1).setValue("Prepared By:").setFontWeight("bold");
    sheet.getRange(row, 4).setValue("Take By:").setFontWeight("bold");
    row += 2; // one blank row between the two signature lines, room to sign
    sheet.getRange(row, 1).setValue("Packed By:").setFontWeight("bold");
    sheet.getRange(startRow, 1, row - startRow + 1, 5).setVerticalAlignment("middle");
    row += 3;
  });
  return insertRedeemQr_(sheet, row - 2, REDEEM_CONFIG.QR_COLUMN, buildRedeemQrPayload_(groups, date, timeZone));
}

function drawFilterSection_(sheet, row, filterRows, alreadyChecked) {
  sheet.getRange(row, 1, 1, 5).setValues([["Filter Code", "", "Filter Name", "Qty", "Checked"]])
    .setBackground("#bdd7ee").setFontWeight("bold").setBorder(true, true, true, true, true, true);
  row++;
  if (filterRows.length) {
    const checkedSymbol = alreadyChecked ? "✔" : "☐";
    const values = filterRows.map(function (filter) {
      return [filter.code, "", filter.name, filter.qty, checkedSymbol];
    });
    sheet.getRange(row, 1, values.length, 5).setValues(values)
      .setBorder(true, true, true, true, true, true);
    sheet.getRange(row, 4, values.length, 1).setHorizontalAlignment("center");
    sheet.getRange(row, 5, values.length, 1).setHorizontalAlignment("center");
    row += values.length;
  } else {
    sheet.getRange(row, 1, 1, 5).merge().setValue("Nothing to take - all filters are already on hand.")
      .setHorizontalAlignment("center").setBorder(true, true, true, true, true, true);
    row++;
  }
  return row;
}

function getOrRenameRedeemSheet_(spreadsheet) {
  let sheet = findSheetByName_(spreadsheet, REDEEM_CONFIG.SHEET_NAME);
  if (!sheet) sheet = spreadsheet.insertSheet(REDEEM_CONFIG.SHEET_NAME);
  return sheet;
}
