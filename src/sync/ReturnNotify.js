// Sends one Telegram message for each new row AppSheet adds to the Return Form.
//
// Runs inside the one-minute automatic cycle. It remembers the last row it handled in
// RETURN_NOTIFY_LAST_ROW, so every row is sent once. That works because Return Form is
// adds-only. On first run it starts from the current last row, so old rows are not sent.
// A failed send is retried on the next cycle. It never stops the rest of the cycle.

function notifyNewReturnRows_() {
  const properties = PropertiesService.getScriptProperties();
  const chatId = displayValue_(properties.getProperty(RETURN_NOTIFY_CONFIG.CHAT_ID_PROPERTY));
  if (!chatId) return { sent: 0, note: "off (" + RETURN_NOTIFY_CONFIG.CHAT_ID_PROPERTY + " not set)" };

  const spreadsheet = getProjectSpreadsheet_();
  const sheet = requireSheet_(spreadsheet, MAIN_STOCK_CONFIG.RETURN_SHEET);
  const lastRow = sheet.getLastRow();
  const stored = displayValue_(properties.getProperty(RETURN_NOTIFY_CONFIG.LAST_ROW_PROPERTY));

  if (!stored) {
    const start = Math.max(lastRow, MAIN_STOCK_CONFIG.RETURN_DATA_START_ROW - 1);
    properties.setProperty(RETURN_NOTIFY_CONFIG.LAST_ROW_PROPERTY, String(start));
    return { sent: 0, note: "started; new rows after row " + start + " will be sent" };
  }

  let mark = Number(stored);
  if (!(mark >= 0)) throw new Error(RETURN_NOTIFY_CONFIG.LAST_ROW_PROPERTY + " is not a row number: " + stored);
  if (lastRow <= mark) return { sent: 0 };

  const table = normalizeReturnFormTable_(readTableFromSheet_(
    sheet, MAIN_STOCK_CONFIG.RETURN_HEADER_ROW, MAIN_STOCK_CONFIG.RETURN_DATA_START_ROW
  ));
  const filterHeaders = table.headers.filter(function (header) {
    return /^Return Filters \[.+\]$/i.test(header);
  });
  const timeZone = spreadsheet.getSpreadsheetTimeZone() || REDEEM_CONFIG.TIME_ZONE;
  const threadId = Number(displayValue_(properties.getProperty(RETURN_NOTIFY_CONFIG.TOPIC_ID_PROPERTY))) || null;
  const newRows = table.rows.filter(function (row) { return row.__rowNumber > mark; });

  let sent = 0;
  let error = "";
  for (let i = 0; i < newRows.length && sent < RETURN_NOTIFY_CONFIG.MAX_PER_CYCLE; i++) {
    const row = newRows[i];
    if (!isReturnRowFilled_(row)) {
      mark = row.__rowNumber;
      continue;
    }
    const result = sendTelegramReply_(chatId, threadId, null, buildReturnTelegramMessage_(row, filterHeaders, timeZone));
    if (!result.sent) {
      error = "Return Form row " + row.__rowNumber + ": " + result.error;
      break;
    }
    mark = row.__rowNumber;
    properties.setProperty(RETURN_NOTIFY_CONFIG.LAST_ROW_PROPERTY, String(mark));
    sent++;
  }
  // Blank rows are only skipped when nothing failed, so a failed row is retried.
  if (!error) properties.setProperty(RETURN_NOTIFY_CONFIG.LAST_ROW_PROPERTY, String(mark));
  return error ? { sent: sent, error: error } : { sent: sent };
}

function isReturnRowFilled_(row) {
  return Boolean(displayValue_(row.ID) || displayValue_(row["Return From"]) || displayValue_(row["Client Name"]));
}

// 💧 Filter Report for Date: 07/12/2026
// Filter ID: FIL-20261207-0018
// ~ Take From: KHEMARA
// ~  Category: Service
// ~  Stock Type: OUT
// ~  Filters: [U-AC] 1, [U-NO] 1, [L-SD] 3
function buildReturnTelegramMessage_(row, filterHeaders, timeZone) {
  const date = coerceDate_(row["Return Date"]);
  const dateText = date
    ? Utilities.formatDate(date, timeZone, RETURN_NOTIFY_CONFIG.DATE_FORMAT)
    : displayValue_(row["Return Date"]);

  const filters = [];
  filterHeaders.forEach(function (header) {
    const qty = row[header];
    if (qty === "" || qty === null || qty === undefined || Number(qty) === 0) return;
    const match = header.match(/^Return Filters \[(.+)\]$/i);
    if (match) filters.push("[" + normalizeFilterCode_(match[1]) + "] " + displayValue_(qty));
  });

  return [
    "💧 Filter Report for Date: " + dateText,
    "Filter ID: " + displayValue_(row.ID),
    "~ Take From: " + displayValue_(row["Return From"]),
    "~  Category: " + displayValue_(row["Return Category"]),
    "~  Stock Type: " + displayValue_(row["Stock Type"]),
    "~  Filters: " + (filters.length ? filters.join(", ") : "-")
  ].join("\n");
}
