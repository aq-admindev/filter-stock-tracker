function parseFilters_(value) {
  const items = [];
  const unknown = [];
  String(value || "").split(",").forEach(function (part) {
    const original = part.trim().toUpperCase();
    if (!original) return;
    const match = original.match(/\s*X\s*(\d+)\s*$/i);
    const enteredCode = match ? original.slice(0, match.index).trim() : original;
    const code = normalizeFilterCode_(enteredCode);
    const qty = match ? Number(match[1]) : 1;
    if (!FILTER_NAME_BY_CODE[code]) unknown.push(original);
    else items.push({ code: code, name: FILTER_NAME_BY_CODE[code], qty: qty });
  });
  return { items: items, unknown: unknown };
}

function normalizeFilterCode_(value) {
  const code = displayValue_(value).toUpperCase();
  if (code === "CERAMIC CANDLE") return "Ceramic Candle";
  return code.replace(/^PVDF\s+(?=\d+$)/, "PVDF");
}

function formatFilterItem_(item) { return item.qty > 1 ? item.code + "x" + item.qty : item.code; }
function formatFilterItemsText_(items) { return items.map(function (item) { return formatFilterItem_(item); }).join(", "); }

function combineFilterItems_(items) {
  const combined = new Map();
  items.forEach(function (filter) {
    const current = combined.get(filter.code);
    if (current) current.qty += filter.qty;
    else combined.set(filter.code, { code: filter.code, name: filter.name, qty: filter.qty });
  });
  return Array.from(combined.values());
}

function subtractItemLists_(left, right) {
  const remain = left.map(function (item) { return { code: item.code, name: item.name, qty: item.qty }; });
  right.forEach(function (take) {
    let need = take.qty;
    for (let index = 0; index < remain.length && need > 0; index++) {
      if (remain[index].code !== take.code) continue;
      const cut = Math.min(need, remain[index].qty);
      remain[index].qty -= cut;
      need -= cut;
    }
  });
  return remain.filter(function (item) { return item.qty > 0; });
}

function serviceRowKey_(row, timeZone) {
  const filterCodes = (row.__filters || []).map(function (item) { return item.code; }).slice().sort().join("|");
  return [
    normalizeClientName_(row["Client Name"]),
    normalizeClientName_(row["Model"]),
    dateToKey_(row.Date, timeZone),
    technicianKeyOf_(row["Service By"]),
    normalizeServiceNumber_(row["Times of SV"]),
    filterCodes
  ].join("::");
}

function mergeIdenticalRows_(rows, timeZone) {
  const merged = [];
  rows.forEach(function (row) {
    const key = serviceRowKey_(row, timeZone);
    const existing = merged.filter(function (m) { return m.__dupKey === key; })[0];
    if (!existing) {
      const clone = Object.assign({}, row);
      clone.__dupKey = key;
      clone.__dupSourceIds = [];
      clone.__modelQty = 1;
      // Own copies, so merging never changes the original schedule rows.
      clone.__filters = (row.__filters || []).slice();
      clone.__warehouseItems = (row.__warehouseItems || []).slice();
      clone.__onHandItems = (row.__onHandItems || []).slice();
      clone.__receivedFrom = (row.__receivedFrom || []).slice();
      merged.push(clone);
    } else {
      existing.__dupSourceIds.push(displayValue_(row.ID));
      existing.__modelQty += 1;
      (row.__filters || []).forEach(function (item) { existing.__filters.push(item); });
      (row.__warehouseItems || []).forEach(function (item) { existing.__warehouseItems.push(item); });
      (row.__onHandItems || []).forEach(function (item) { existing.__onHandItems.push(item); });
      (row.__receivedFrom || []).forEach(function (name) {
        if (existing.__receivedFrom.indexOf(name) === -1) existing.__receivedFrom.push(name);
      });
    }
  });
  merged.forEach(function (m) {
    delete m.__dupKey;
    // The note of a combined row covers every merged row, not just the first one.
    if (m.__dupSourceIds.length && m.__generateNote !== undefined) {
      m.__generateNote = buildGenerateNote_(m.__onHandItems, m.__warehouseItems, m.__receivedFrom);
    }
  });
  return merged;
}
