function resetChangedRows() {
  const title = "Reset Changed Rows";
  runMenuAction_(title, function () {
    const spreadsheet = SpreadsheetApp.getActiveSpreadsheet();
    const timeZone = spreadsheet.getSpreadsheetTimeZone() || REDEEM_CONFIG.TIME_ZONE;
    const preview = planRedeemReset_(spreadsheet, timeZone);

    if (!preview.pairs.length) return buildNothingToResetMessage_(preview);

    const ui = SpreadsheetApp.getUi();
    if (ui.alert(title, buildResetConfirmText_(preview), ui.ButtonSet.YES_NO) !== ui.Button.YES) {
      return "Cancelled. Nothing was changed.";
    }

    return withDocumentLockRetry_(function () {
      const plan = planRedeemReset_(spreadsheet, timeZone);
      return buildResetResultMessage_(plan, applyRedeemReset_(plan));
    });
  });
}

function planRedeemReset_(spreadsheet, timeZone) {
  const syncSheet = requireSheet_(spreadsheet, SERVICE_SYNC_CONFIG.SHEET_NAME);
  const syncTable = getServiceSyncTable_(syncSheet);
  const scheduleSheet = requireSheet_(spreadsheet, REDEEM_CONFIG.SERVICE_SHEET);
  const scheduleTable = readServiceScheduleTable_(scheduleSheet);
  const scheduleById = {};
  scheduleTable.rows.forEach(function (row) {
    const id = displayValue_(row.ID);
    if (id) scheduleById[id] = row;
  });

  const plan = {
    spreadsheet: spreadsheet,
    timeZone: timeZone,
    syncSheet: syncSheet,
    headers: syncTable.headers,
    scheduleHeaders: scheduleTable.headers,
    checked: 0,
    pairs: [],
    changes: [],
    skipped: []
  };

  const activeDateKeys = getActiveDateKeys_(timeZone);
  const waitingRows = syncTable.rows.filter(function (record) {
    return normalizeText_(record["Tracking Result"]) === normalizeText_(SERVICE_SYNC_RESULT.WAITING);
  });

  const changedPairKeys = {};
  waitingRows.forEach(function (record) {
    plan.checked++;
    const label = displayValue_(record["Client Name"]) || ("Service Sync row " + record.__rowNumber);
    const scheduleId = displayValue_(record["Schedule ID"]);
    const scheduleRow = scheduleById[scheduleId];
    if (!scheduleRow) {
      plan.skipped.push(label + " - Schedule ID was not found on Service Schedule: " + scheduleId);
      return;
    }
    const difference = describeRowChange_(record, scheduleRow, timeZone);
    if (!difference) return;

    const dateKey = dateToKey_(record["Service Date"], timeZone);
    if (activeDateKeys.indexOf(dateKey) === -1) {
      plan.skipped.push(label + " - changed, but dated " + dateKey
        + ". Only today and tomorrow can be regenerated, so it was left alone.");
      return;
    }
    const pairKey = dateKey + "|" + technicianKeyOf_(record["Service By"]);
    changedPairKeys[pairKey] = true;
    plan.changes.push({ pairKey: pairKey, label: label, detail: difference });
  });

  Object.keys(changedPairKeys).forEach(function (pairKey) {
    const pair = buildResetPair_(pairKey, syncTable, scheduleById, scheduleRowById_(scheduleTable), timeZone);
    if (pair.refusal) plan.skipped.push(pair.refusal);
    else plan.pairs.push(pair);
  });

  plan.changes = plan.changes.filter(function (change) {
    return plan.pairs.some(function (pair) { return pair.pairKey === change.pairKey; });
  });
  return plan;
}

function scheduleRowById_(scheduleTable) {
  const rowNumbers = {};
  scheduleTable.rows.forEach(function (row) {
    const id = displayValue_(row.ID);
    if (id) rowNumbers[id] = row.__rowNumber;
  });
  return rowNumbers;
}

function buildResetPair_(pairKey, syncTable, scheduleById, scheduleRowNumbers, timeZone) {
  const parts = pairKey.split("|");
  const dateKey = parts[0];
  const technician = parts[1];
  const pair = {
    pairKey: pairKey,
    dateKey: dateKey,
    technician: technician,
    serviceBy: "",
    rows: [],
    restores: [],
    messageIds: [],
    refusal: ""
  };

  const members = syncTable.rows.filter(function (record) {
    return dateToKey_(record["Service Date"], timeZone) === dateKey
      && technicianKeyOf_(record["Service By"]) === technician;
  });

  const blocked = [];
  members.forEach(function (record) {
    const label = displayValue_(record["Client Name"]) || ("Service Sync row " + record.__rowNumber);
    const result = displayValue_(record["Tracking Result"]);
    if (normalizeText_(result) !== normalizeText_(SERVICE_SYNC_RESULT.WAITING)) {
      blocked.push(label + " is already " + (result || "not Waiting"));
      return;
    }
    const syncError = displayValue_(record["Sync Error"]);
    if (syncError) {
      blocked.push(label + " has a Sync Error (" + syncError + ")");
      return;
    }
    const takenFromHeld = onHandTakenByRow_(record);
    if (takenFromHeld.length) {
      const sources = findAutoUsedSources_(syncTable.rows, record["Client Name"]);
      const recorded = combineFilterItems_(sources.reduce(function (items, source) {
        return items.concat(source.items);
      }, []));
      if (!sameFilterQuantities_(takenFromHeld, recorded)) {
        blocked.push(label + " took " + formatFilterItemsText_(takenFromHeld)
          + " from held stock but the source rows record "
          + (recorded.length ? formatFilterItemsText_(recorded) : "nothing"));
        return;
      }
      sources.forEach(function (source) { pair.restores.push(source); });
    }
    if (!pair.serviceBy) pair.serviceBy = displayValue_(record["Service By"]);
    const scheduleId = displayValue_(record["Schedule ID"]);
    pair.rows.push({
      rowNumber: record.__rowNumber,
      redeemId: displayValue_(record["Redeem ID"]),
      scheduleId: scheduleId,
      scheduleRowNumber: scheduleRowNumbers[scheduleId] || 0,
      label: label
    });
  });

  if (blocked.length) {
    pair.refusal = technician + " on " + dateKey + " - nothing reset because "
      + blocked.join("; ") + ". The whole technician must reset together, "
      + "because one Telegram message covers all of their jobs that day.";
    return pair;
  }
  if (!pair.rows.length) {
    pair.refusal = technician + " on " + dateKey + " - no Waiting rows left to reset.";
  }
  return pair;
}

function describeRowChange_(record, scheduleRow, timeZone) {
  const details = [];
  const assigned = combineFilterItems_(readSyncSlotParse_(record).items);
  const current = combineFilterItems_(parseFilters_(scheduleRow.Filter).items);
  if (!sameFilterQuantities_(assigned, current)) {
    details.push("Filter was " + (assigned.length ? formatFilterItemsText_(assigned) : "(empty)")
      + ", now " + (current.length ? formatFilterItemsText_(current) : "(empty)"));
  }
  [
    ["Client Name", "Client Name"],
    ["Model", "Model"],
    ["Times of SV", "Times of SV"],
    ["Area", "Area"],
    ["Service By", "Service By"]
  ].forEach(function (pair) {
    const before = displayValue_(record[pair[0]]);
    const after = displayValue_(scheduleRow[pair[1]]);
    if (before !== after) details.push(pair[0] + " was " + (before || "(empty)") + ", now " + (after || "(empty)"));
  });

  const storedHash = displayValue_(record["Source Hash"]);
  if (!storedHash) return details.length ? details.join("; ") : "";
  if (storedHash === buildScheduleRowHash_(scheduleRow, timeZone)) return "";
  if (!details.length) return "other message details changed (address, phone, pin, remark or time)";
  return details.join("; ");
}

function onHandTakenByRow_(record) {
  const assigned = readSyncSlotParse_(record).items;
  const claimed = parseFilters_(displayValue_(record["Warehouse Filters"])).items;
  return subtractItemLists_(combineFilterItems_(assigned), combineFilterItems_(claimed));
}

function findAutoUsedSources_(rows, clientName) {
  const wanted = normalizeClientName_(clientName);
  if (!wanted) return [];
  const sources = [];
  rows.forEach(function (record) {
    displayValue_(record["Generate Note"]).split(";").forEach(function (clause) {
      const match = clause.match(/^\s*Auto-used to\s+(.+?)\s*:\s*(.+?)\s*$/i);
      if (!match || normalizeClientName_(match[1]) !== wanted) return;
      const parsed = parseFilters_(match[2]);
      if (parsed.unknown.length || !parsed.items.length) return;
      sources.push({
        rowNumber: record.__rowNumber,
        record: record,
        clause: clause.trim(),
        items: combineFilterItems_(parsed.items)
      });
    });
  });
  return sources;
}

function sameFilterQuantities_(left, right) {
  const leftMap = filterQuantityMap_(left);
  const rightMap = filterQuantityMap_(right);
  return Object.keys(leftMap).concat(Object.keys(rightMap)).every(function (code) {
    return (leftMap[code] || 0) === (rightMap[code] || 0);
  });
}

function buildResetNoticeText_(kind, technician, dateKey) {
  const head = "⚠️ " + technician + " - " + dateKey + ": ";
  if (kind === "warehouse-partial") {
    return head + "this section of the picking list is being corrected."
      + " 🛑 Do not pack " + technician + "'s filters from this file. ✅ A new file for "
      + technician + " will be sent shortly. Other technicians in this file are not affected.";
  }
  if (kind === "warehouse") {
    return head + "this picking list has been removed and is being corrected."
      + " 🛑 Do not pack from it. ✅ A new file will be sent shortly.";
  }
  return head + "this service list has been removed and is being corrected."
    + " 🛑 Please ignore it. ✅ A new list will be sent shortly.";
}

function applyRedeemReset_(plan) {
  const applied = {
    restored: [], deleted: 0, marked: 0,
    noticesSent: 0, messagesDeleted: 0, filesDeleted: 0, telegramFailed: []
  };
  const properties = PropertiesService.getScriptProperties();
  const settings = getTelegramSettings_();
  const messageMap = loadSentMap_(properties, REDEEM_CONFIG.TELEGRAM_SENT_PROPERTY);
  const fileMap = loadSentMap_(properties, REDEEM_CONFIG.TELEGRAM_FILE_SENT_PROPERTY);
  const deleteRows = [];
  const markRows = [];
  const replacements = loadRedeemReplacements_(plan.timeZone);

  plan.pairs.forEach(function (pair) {
    markRedeemIdsReplaced_(replacements, pair.dateKey, pair.serviceBy,
      pair.rows.map(function (row) { return row.redeemId; }));

    pair.restores.forEach(function (restore) {
      restoreHeldFilterSource_(plan, restore);
      applied.restored.push(displayValue_(restore.record["Client Name"])
        || ("Service Sync row " + restore.rowNumber));
    });

    const messageIds = [];
    pair.rows.forEach(function (row) {
      deleteRows.push(row.rowNumber);
      markRows.push(row.scheduleRowNumber);
      const key = pair.dateKey + "|" + row.scheduleId;
      const stored = Number(messageMap[key]);
      if (stored && messageIds.indexOf(stored) === -1) messageIds.push(stored);
      delete messageMap[key];
    });
    messageIds.sort(function (a, b) { return a - b; });

    let topicId = 0;
    try {
      topicId = getTelegramTopic_(pair.serviceBy, properties).id;
    } catch (error) {
      applied.telegramFailed.push(pair.technician + " topic - " + error.message);
    }
    const notice = sendTelegramReply_(settings.chatId, topicId, messageIds[0] || 0,
      buildResetNoticeText_("technician", pair.technician, pair.dateKey));
    if (notice.sent) applied.noticesSent++;
    else applied.telegramFailed.push(pair.technician + " warning - " + notice.error);

    const messageResult = deleteTelegramMessages_(settings.chatId, messageIds);
    applied.messagesDeleted += messageResult.deleted;
    messageResult.failed.forEach(function (failure) {
      applied.telegramFailed.push(pair.technician + " message " + failure);
    });

  });

  resetRedeemExcelFiles_(plan, applied, settings, fileMap);

  deleteRows.sort(function (a, b) { return b - a; }).forEach(function (rowNumber) {
    plan.syncSheet.deleteRow(rowNumber);
    applied.deleted++;
  });

  applied.marked = setScheduleIdFontColor_(plan.spreadsheet, plan.scheduleHeaders, markRows,
    REDEEM_CONFIG.ID_COLOR_RESET);

  saveSentMap_(properties, REDEEM_CONFIG.TELEGRAM_SENT_PROPERTY, messageMap);
  saveSentMap_(properties, REDEEM_CONFIG.TELEGRAM_FILE_SENT_PROPERTY, fileMap);
  saveRedeemReplacements_(replacements);
  SpreadsheetApp.flush();
  return applied;
}

// One redeem Excel covers every technician generated in the same run (file key
// "date|serviceByA+serviceByB+..."). The file is deleted only when every technician in it is
// being reset; otherwise it stays for the others and the warehouse is told which sections to skip.
function resetRedeemExcelFiles_(plan, applied, settings, fileMap) {
  const resetByFile = {};
  plan.pairs.forEach(function (pair) {
    const serviceByKey = normalizeText_(pair.serviceBy);
    Object.keys(fileMap).forEach(function (fileKey) {
      const separator = fileKey.indexOf("|");
      if (fileKey.slice(0, separator) !== pair.dateKey) return;
      if (fileKey.slice(separator + 1).split("+").indexOf(serviceByKey) === -1) return;
      if (!resetByFile[fileKey]) resetByFile[fileKey] = [];
      resetByFile[fileKey].push(pair);
    });
  });

  Object.keys(resetByFile).forEach(function (fileKey) {
    const pairs = resetByFile[fileKey];
    const dateKey = pairs[0].dateKey;
    const technicians = pairs.map(function (pair) { return pair.technician; }).join(", ");
    const fileServiceBys = fileKey.slice(fileKey.indexOf("|") + 1).split("+");
    const wholeFile = fileServiceBys.every(function (serviceByKey) {
      return pairs.some(function (pair) { return normalizeText_(pair.serviceBy) === serviceByKey; });
    });
    const fileEntry = readFileSentEntry_(fileMap[fileKey]);

    const fileNotice = sendTelegramReply_(settings.fileChatId, settings.fileTopicId, fileEntry.messageId,
      buildResetNoticeText_(wholeFile ? "warehouse" : "warehouse-partial", technicians, dateKey));
    if (fileNotice.sent) applied.noticesSent++;
    else applied.telegramFailed.push(technicians + " Excel warning - " + fileNotice.error);

    if (!wholeFile) return;
    if (fileEntry.messageId) {
      const fileResult = deleteTelegramMessages_(settings.fileChatId, [fileEntry.messageId]);
      applied.filesDeleted += fileResult.deleted;
      fileResult.failed.forEach(function (failure) {
        applied.telegramFailed.push(technicians + " Excel " + failure);
      });
    } else {
      applied.telegramFailed.push(technicians + " Excel - no message id stored, delete it by hand");
    }
    delete fileMap[fileKey];
  });
}

function restoreHeldFilterSource_(plan, restore) {
  const record = restore.record;
  const combined = combineFilterItems_(readSyncSlotParse_(record).items.concat(restore.items));
  const texts = buildSlotTexts_(combined);
  writeSyncSlotRow_(plan.syncSheet, plan.headers, restore.rowNumber, texts);
  SERVICE_SYNC_FILTER_SLOTS.forEach(function (header, index) { record[header] = texts[index] || ""; });

  const kept = displayValue_(record["Generate Note"]).split(";").map(function (clause) {
    return clause.trim();
  }).filter(function (clause) {
    return clause && clause !== restore.clause && !/^Still holds\s*:/i.test(clause);
  });
  if (combined.length) kept.push("Still holds: " + formatFilterItemsText_(combined));
  const note = kept.join("; ");
  setTrackingValue_(plan.syncSheet, plan.headers, restore.rowNumber, "Generate Note", note);
  record["Generate Note"] = note;

  if (normalizeText_(record["Tracking Result"]) === normalizeText_(SERVICE_SYNC_RESULT.REALLOCATED)) {
    setTrackingValue_(plan.syncSheet, plan.headers, restore.rowNumber, "Tracking Result", SERVICE_SYNC_RESULT.ACTION_REQUIRED);
    setTrackingValue_(plan.syncSheet, plan.headers, restore.rowNumber, "Resolved By", "");
    setTrackingValue_(plan.syncSheet, plan.headers, restore.rowNumber, "Resolved At", "");
    record["Tracking Result"] = SERVICE_SYNC_RESULT.ACTION_REQUIRED;
  }
}

function buildNothingToResetMessage_(plan) {
  const lines = ["No changed rows found."];
  lines.push("", plan.checked + " Waiting row(s) checked against Service Schedule; none differ.");
  if (plan.skipped.length) lines.push("", "Left alone:", plan.skipped.join("\n"));
  return lines.join("\n");
}

function buildResetConfirmText_(plan) {
  const rowCount = plan.pairs.reduce(function (total, pair) { return total + pair.rows.length; }, 0);
  const lines = ["Changes found:", ""];
  plan.changes.forEach(function (change) {
    lines.push(change.label + " - " + change.detail);
  });
  lines.push("", plan.pairs.map(function (pair) {
    return pair.technician + " on " + pair.dateKey + " (" + pair.rows.length + " row(s))";
  }).join("\n"));
  lines.push("", rowCount + " Service Sync row(s) will be deleted, and each technician's"
    + " Telegram message for that date will be deleted.");
  lines.push("The redeem Excel is deleted only if every technician in it is reset;"
    + " otherwise it stays and the warehouse is told which technician's section to ignore.");
  lines.push("A technician resets as a whole day, because one message covers all of their jobs.");
  if (plan.skipped.length) lines.push("", plan.skipped.length + " item(s) will be left alone.");
  lines.push("", "This cannot be undone. Continue?");
  return lines.join("\n");
}

function buildResetResultMessage_(plan, applied) {
  const lines = [
    "Reset complete.",
    "",
    "Service Sync rows deleted: " + applied.deleted + ".",
    "Service Schedule IDs marked red: " + applied.marked + "."
      + (applied.marked < applied.deleted
        ? " (Locked IDs are unlocked and turned red by the system within 1 minute.)" : ""),
    "Telegram warnings posted: " + applied.noticesSent + ".",
    "Telegram messages deleted: " + applied.messagesDeleted + ".",
    "Telegram Excel files deleted: " + applied.filesDeleted + "."
  ];
  lines.push("", "Reset:", plan.pairs.map(function (pair) {
    return pair.technician + " on " + pair.dateKey + " (" + pair.rows.length + " row(s))";
  }).join("\n"));
  if (applied.restored.length) {
    lines.push("", "Held filters restored to:", applied.restored.join("\n"));
  }
  if (applied.telegramFailed.length) {
    lines.push("", "Could not delete from Telegram - remove these by hand:",
      applied.telegramFailed.join("\n"),
      "(Telegram refuses to delete anything sent more than 48 hours ago.)");
  }
  if (plan.skipped.length) {
    lines.push("", "Left alone:", plan.skipped.join("\n"));
  }
  lines.push("",
    "Next step: click Generate Today's or Tomorrow's Redeem List to send the corrected"
    + " message and Excel.",
    "",
    "The Redeem Filter List sheet still shows the previous run until you generate again.");
  return lines.join("\n");
}
