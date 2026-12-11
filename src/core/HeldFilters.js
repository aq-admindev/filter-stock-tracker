function readSyncSlotParse_(record) {
  const items = [];
  const unknownTexts = [];
  SERVICE_SYNC_FILTER_SLOTS.forEach(function (header) {
    const text = displayValue_(record[header]);
    if (!text) return;
    const parsed = parseFilters_(text);
    parsed.items.forEach(function (item) { items.push(item); });
    parsed.unknown.forEach(function (raw) { unknownTexts.push(raw); });
  });
  return { items: combineFilterItems_(items), unknownTexts: unknownTexts };
}

function buildSlotTexts_(items) {
  const texts = SERVICE_SYNC_FILTER_SLOTS.map(function () { return ""; });
  combineFilterItems_(items).slice(0, SERVICE_SYNC_FILTER_SLOTS.length).forEach(function (item, index) {
    texts[index] = formatFilterItem_(item);
  });
  return texts;
}

function writeSyncSlotRow_(sheet, headers, rowNumber, texts) {
  const first = headers.indexOf(SERVICE_SYNC_FILTER_SLOTS[0]);
  const contiguous = first >= 0 && SERVICE_SYNC_FILTER_SLOTS.every(function (header, index) {
    return headers.indexOf(header) === first + index;
  });
  if (contiguous) {
    sheet.getRange(rowNumber, first + 1, 1, SERVICE_SYNC_FILTER_SLOTS.length).setValues([texts]);
    return;
  }
  SERVICE_SYNC_FILTER_SLOTS.forEach(function (header, index) {
    setTrackingValue_(sheet, headers, rowNumber, header, texts[index] || "");
  });
}

function deductSyncSlots_(sheet, headers, rowNumber, record, wantedItems) {
  const slotStates = SERVICE_SYNC_FILTER_SLOTS.map(function (header) {
    const text = displayValue_(record[header]);
    const parsed = text ? parseFilters_(text) : { items: [], unknown: [] };
    return {
      items: parsed.items.map(function (item) { return { code: item.code, name: item.name, qty: item.qty }; }),
      unknown: parsed.unknown.slice()
    };
  });
  wantedItems.forEach(function (want) {
    let remaining = want.qty;
    for (let stateIndex = 0; stateIndex < slotStates.length && remaining > 0; stateIndex++) {
      const state = slotStates[stateIndex];
      for (let itemIndex = 0; itemIndex < state.items.length && remaining > 0; itemIndex++) {
        const item = state.items[itemIndex];
        if (item.code !== want.code) continue;
        const take = Math.min(remaining, item.qty);
        item.qty -= take;
        remaining -= take;
      }
      state.items = state.items.filter(function (item) { return item.qty > 0; });
    }
  });
  const texts = slotStates.map(function (state) {
    return state.items.map(function (item) { return formatFilterItem_(item); }).concat(state.unknown).join(", ");
  });
  writeSyncSlotRow_(sheet, headers, rowNumber, texts);
  SERVICE_SYNC_FILTER_SLOTS.forEach(function (header, index) {
    record[header] = texts[index];
  });
  return {
    texts: texts,
    remainingItems: combineFilterItems_(slotStates.reduce(function (items, state) {
      return items.concat(state.items);
    }, [])),
    unknownTexts: slotStates.reduce(function (texts, state) { return texts.concat(state.unknown); }, [])
  };
}

function planHeldFilterUse_(syncTable, redeemRows) {
  const plan = { headers: syncTable.headers, updates: [], closures: [], reminders: [], moves: [], moveSummary: [], noteUpdates: [], hasWork: false };
  const statesByRow = new Map();
  const queues = new Map();

  syncTable.rows.forEach(function (record) {
    if (normalizeText_(record["Tracking Result"]) !== normalizeText_(SERVICE_SYNC_RESULT.ACTION_REQUIRED)) return;
    const states = SERVICE_SYNC_FILTER_SLOTS.map(function (header) {
      const text = displayValue_(record[header]);
      const parsed = text ? parseFilters_(text) : { items: [], unknown: [] };
      return {
        originalText: text,
        items: parsed.items.map(function (item) { return { code: item.code, name: item.name, qty: item.qty }; }),
        unknown: parsed.unknown.slice()
      };
    });
    if (!states.some(function (state) { return state.originalText; })) return;
    statesByRow.set(record.__rowNumber, states);
    const techKey = technicianKeyOf_(record["Service By"]);
    if (!queues.has(techKey)) queues.set(techKey, []);
    const queue = queues.get(techKey);
    states.forEach(function (state) {
      state.items.forEach(function (item) {
        queue.push({ code: item.code, ref: item, from: displayValue_(record["Client Name"]), fromRow: record.__rowNumber });
      });
    });
  });

  redeemRows.forEach(function (row) {
    const queue = queues.get(technicianKeyOf_(row["Service By"])) || [];
    const needed = combineFilterItems_(row.__filters || []).map(function (item) {
      return { code: item.code, name: item.name, qty: item.qty };
    });
    const onHand = [];
    const receivedFrom = [];
    needed.forEach(function (need) {
      let remaining = need.qty;
      while (remaining > 0) {
        const index = queue.findIndex(function (entry) { return entry.code === need.code; });
        if (index === -1) break;
        const entry = queue[index];
        const take = Math.min(remaining, entry.ref.qty);
        entry.ref.qty -= take;
        remaining -= take;
        plan.moves.push({ code: need.code, qty: take, from: entry.from, fromRow: entry.fromRow, to: displayValue_(row["Client Name"]) });
        if (receivedFrom.indexOf(entry.from) === -1) receivedFrom.push(entry.from);
        const existing = onHand.filter(function (item) { return item.code === need.code; })[0];
        if (existing) existing.qty += take;
        else onHand.push({ code: need.code, name: need.name, qty: take });
        if (entry.ref.qty === 0) queue.splice(index, 1);
      }
      need.qty = remaining;
    });
    row.__onHandItems = onHand;
    row.__warehouseItems = needed.filter(function (need) { return need.qty > 0; });
    row.__receivedFrom = receivedFrom;
    row.__generateNote = buildGenerateNote_(onHand, row.__warehouseItems, receivedFrom);
  });

  statesByRow.forEach(function (states, rowNumber) {
    const texts = states.map(function (state) {
      return state.items.filter(function (item) { return item.qty > 0; })
        .map(function (item) { return formatFilterItem_(item); })
        .concat(state.unknown)
        .join(", ");
    });
    const changed = texts.some(function (text, index) { return text !== states[index].originalText; });
    if (!changed) return;
    plan.hasWork = true;
    if (texts.every(function (text) { return !text; })) plan.closures.push(rowNumber);
    else plan.updates.push({ rowNumber: rowNumber, texts: texts });
  });

  const movesByRow = new Map();
  plan.moves.forEach(function (move) {
    if (!movesByRow.has(move.fromRow)) movesByRow.set(move.fromRow, []);
    movesByRow.get(move.fromRow).push(move);
  });
  movesByRow.forEach(function (moves, rowNumber) {
    const byTarget = {};
    moves.forEach(function (move) {
      if (!byTarget[move.to]) byTarget[move.to] = {};
      byTarget[move.to][move.code] = (byTarget[move.to][move.code] || 0) + move.qty;
    });
    const parts = Object.keys(byTarget).map(function (target) {
      const codes = Object.keys(byTarget[target]).sort().map(function (code) {
        return formatFilterItem_({ code: code, qty: byTarget[target][code] });
      }).join(", ");
      return "Auto-used to " + target + ": " + codes;
    });
    const states = statesByRow.get(rowNumber);
    const remainingItems = [];
    (states || []).forEach(function (slotState) {
      slotState.items.forEach(function (item) { if (item.qty > 0) remainingItems.push(item); });
    });
    const remaining = remainingItems.map(function (item) { return formatFilterItem_(item); }).join(", ");
    if (remaining) parts.push("Still holds: " + remaining);
    plan.noteUpdates.push({ rowNumber: rowNumber, text: parts.join("; ") });
  });

  const moveTotals = {};
  plan.moves.forEach(function (move) {
    const key = move.from + " → " + move.to;
    if (!moveTotals[key]) moveTotals[key] = {};
    moveTotals[key][move.code] = (moveTotals[key][move.code] || 0) + move.qty;
  });
  plan.moveSummary = Object.keys(moveTotals).map(function (key) {
    return key + ": " + Object.keys(moveTotals[key]).sort().map(function (code) {
      return formatFilterItem_({ code: code, qty: moveTotals[key][code] });
    }).join(", ");
  });

  queues.forEach(function (queue, techKey) {
    if (!queue.length) return;
    const totals = {};
    queue.forEach(function (entry) {
      totals[entry.code] = (totals[entry.code] || 0) + entry.ref.qty;
    });
    const summary = Object.keys(totals).sort().map(function (code) {
      return formatFilterItem_({ code: code, qty: totals[code] });
    }).join(", ");
    plan.reminders.push(techKey + " still holds: " + summary);
  });

  return plan;
}

// "Used on hand: … (from …); Claim from warehouse: …" for the Service Sync Generate Note.
function buildGenerateNote_(onHandItems, warehouseItems, receivedFrom) {
  const onHand = combineFilterItems_(onHandItems || []);
  const warehouse = combineFilterItems_(warehouseItems || []);
  const from = receivedFrom || [];
  const noteParts = [];
  if (onHand.length) {
    noteParts.push("Used on hand: " + formatFilterItemsText_(onHand)
      + (from.length ? " (from " + from.join(", ") + ")" : ""));
  }
  if (warehouse.length) {
    noteParts.push("Claim from warehouse: " + formatFilterItemsText_(warehouse));
  }
  return noteParts.join("; ");
}

function applyHeldFilterUse_(syncSheet, plan) {
  if (!plan.hasWork) return 0;
  plan.updates.forEach(function (update) {
    writeSyncSlotRow_(syncSheet, plan.headers, update.rowNumber, update.texts);
  });
  plan.closures.forEach(function (rowNumber) {
    writeSyncSlotRow_(syncSheet, plan.headers, rowNumber, ["", "", "", "", ""]);
    resolveTrackingRecord_(syncSheet, plan.headers, rowNumber, SERVICE_SYNC_RESULT.REALLOCATED, "");
  });
  plan.noteUpdates.forEach(function (noteUpdate) {
    setTrackingValue_(syncSheet, plan.headers, noteUpdate.rowNumber, "Generate Note", noteUpdate.text);
  });
  SpreadsheetApp.flush();
  return plan.updates.length + plan.closures.length;
}

function resolveTrackingRecord_(sheet, headers, rowNumber, result, returnId) {
  const user = Session.getActiveUser().getEmail() || "Admin";
  setTrackingValue_(sheet, headers, rowNumber, "Tracking Result", result);
  setTrackingValue_(sheet, headers, rowNumber, "Resolved By", user);
  setTrackingValue_(sheet, headers, rowNumber, "Resolved At", new Date());
  if (returnId) setTrackingValue_(sheet, headers, rowNumber, "Return ID", returnId);
  setTrackingValue_(sheet, headers, rowNumber, "Sync Error", "");
}
