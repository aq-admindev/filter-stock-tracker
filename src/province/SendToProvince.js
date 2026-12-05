// ===== PROVINCE DISABLED (temporarily) while reviewing Redeem Filter. =====
// To re-enable: uncomment this file, SEND_TO_PROVINCE_* in config/Config.js,
// and provinceFileChatId in telegram/Telegram.js.
// function handleFormSubmit(e) {
//   if (!e || !e.range) {
//     throw new Error("handleFormSubmit requires a valid form-submit event object with e.range.");
//   }
//
//   var sheet = e.range.getSheet();
//   var row = e.range.getRow();
//
//   Logger.log("handleFormSubmit - sheet: " + sheet.getName() + ", row: " + row);
//
//   if (sheet.getName() !== SEND_TO_PROVINCE_CONFIG.SHEET_NAME) {
//     Logger.log("handleFormSubmit - ignored (sheet is not '" + SEND_TO_PROVINCE_CONFIG.SHEET_NAME + "')");
//     return;
//   }
//
//   if (row < 2) {
//     Logger.log("handleFormSubmit - skipped header row");
//     return;
//   }
//
//   try {
//     processSubmissionRow_(sheet, row);
//   } catch (error) {
//     Logger.log("handleFormSubmit - tracking field init failed (continuing): " + (error.stack || error.message)
//       + " - headers: " + JSON.stringify(Object.keys(getHeaderMap_(sheet))));
//   }
//
//   try {
//     Logger.log("handleFormSubmit - calling sendProvinceExcelForRow_ for row " + row);
//     const outcome = sendProvinceExcelForRow_(sheet, row);
//     Logger.log("handleFormSubmit - sendProvinceExcelForRow_ result: " + JSON.stringify(outcome));
//   } catch (error) {
//     Logger.log("handleFormSubmit - province Excel send failed: " + error.message);
//   }
// }
//
// function sendProvinceForAllRows() {
//   return withDocumentLockRetry_(function () {
//     const spreadsheet = getProjectSpreadsheet_();
//     const sheet = findSheetByName_(spreadsheet, SEND_TO_PROVINCE_CONFIG.SHEET_NAME);
//     if (!sheet) throw new Error("Sheet '" + SEND_TO_PROVINCE_CONFIG.SHEET_NAME + "' not found.");
//     const headerMap = getHeaderMap_(sheet);
//     const requestIdCol = findHeaderColumn_(headerMap, ["RequestID"]);
//     if (!requestIdCol) throw new Error("Missing RequestID column on '" + SEND_TO_PROVINCE_CONFIG.SHEET_NAME + "'.");
//     const lastRow = sheet.getLastRow();
//     const results = { sent: 0, skipped: 0, failed: [] };
//     for (let row = SEND_TO_PROVINCE_CONFIG.DATA_START_ROW; row <= lastRow; row++) {
//       const requestId = displayValue_(sheet.getRange(row, requestIdCol).getValue());
//       if (!requestId) continue;
//       try {
//         const outcome = sendProvinceExcelForRow_(sheet, row);
//         if (outcome.sent) results.sent++;
//         else results.skipped++;
//       } catch (error) {
//         results.failed.push(row + ": " + error.message);
//       }
//     }
//     return results;
//   });
// }
//
// function sendProvinceExcelForRow_(sheet, row) {
//   const headerMap = getHeaderMap_(sheet);
//   Logger.log("sendProvinceExcelForRow_ - headers: " + JSON.stringify(Object.keys(headerMap)));
//
//   const clientColumn = findHeaderColumn_(headerMap, ["Client Name", "Client", "Customer Name", "Customer"]);
//   const clientName = clientColumn ? displayValue_(sheet.getRange(row, clientColumn).getValue()) : "";
//   if (!clientName) {
//     Logger.log("sendProvinceExcelForRow_ - row " + row + " has no Client Name; sending skipped");
//     return { sent: false, skipped: true };
//   }
//
//   const requestIdColumn = findHeaderColumn_(headerMap, ["RequestID"]);
//   let requestId = requestIdColumn ? displayValue_(sheet.getRange(row, requestIdColumn).getValue()) : "";
//   if (!requestId) {
//     requestId = generateRequestId_();
//     sheet.getRange(row, requestIdColumn).setValue(requestId);
//     Logger.log("sendProvinceExcelForRow_ - generated and saved RequestID for row " + row + ": " + requestId);
//   }
//
//   const timeZone = SEND_TO_PROVINCE_CONFIG.TIME_ZONE;
//   const requestDate = headerValue_(sheet, row, headerMap, "Date");
//   const parsedDate = coerceDate_(requestDate);
//   const dateKey = parsedDate ? dateToKey_(parsedDate, timeZone) : "";
//   const fileNameDate = parsedDate
//     ? Utilities.formatDate(parsedDate, timeZone, "dd-MMM-yy").toUpperCase()
//     : "NODATE";
//   const rowKey = [dateKey || "nodate", normalizeText_(clientName), requestId].join("|");
//
//   const properties = getTelegramSettings_().properties;
//   const sentMap = loadSentMap_(properties, SEND_TO_PROVINCE_CONFIG.FILE_SENT_PROPERTY);
//   if (sentMap[rowKey]) {
//     Logger.log("sendProvinceExcelForRow_ - already sent row " + row + " (" + rowKey + ")");
//     return { sent: false, skipped: true };
//   }
//
//   const settings = getTelegramSettings_();
//   const token = settings.token;
//   const chatId = settings.provinceFileChatId;
//   if (!token || !chatId) {
//     throw new Error("Missing TELEGRAM_BOT_TOKEN or " + SEND_TO_PROVINCE_CONFIG.DEST_CHAT_PROPERTY);
//   }
//
//   const items = readProvinceFilters_(sheet, row, headerMap);
//   if (!items.length) {
//     Logger.log("sendProvinceExcelForRow_ - row " + row + " has no filter quantities; nothing to send");
//     sentMap[rowKey] = true;
//     saveSentMap_(properties, SEND_TO_PROVINCE_CONFIG.FILE_SENT_PROPERTY, sentMap);
//     return { sent: false, skipped: true };
//   }
//
//   const province = {
//     requestId: requestId,
//     clientName: clientName,
//     requestBy: headerValue_(sheet, row, headerMap, "Request By"),
//     requestDate: parsedDate,
//     delivery: headerValue_(sheet, row, headerMap, "Need Delivery Service?"),
//     address: headerValue_(sheet, row, headerMap, "If \"Yes\", please fill up full address"),
//     tel: headerValue_(sheet, row, headerMap, "TEL:"),
//     pricing: headerValue_(sheet, row, headerMap, "Pricing"),
//     remark: headerValue_(sheet, row, headerMap, "Remark"),
//     items: items
//   };
//
//   const spreadsheet = getProjectSpreadsheet_();
//   const outSheet = getOrRenameProvinceSheet_(spreadsheet);
//   renderProvinceSheet_(outSheet, province, timeZone);
//
//   const fileName = "Send To Province filter list - " + fileNameDate + " - " + safeSheetName_(clientName) + ".xlsx";
//   const caption = buildProvinceCaption_(province);
//
//   exportAndSendViaTelegram_(fileName, caption, clientName, function (temporarySheet) {
//     renderProvinceSheet_(temporarySheet, province, timeZone);
//   }, chatId);
//
//   sentMap[rowKey] = true;
//   saveSentMap_(properties, SEND_TO_PROVINCE_CONFIG.FILE_SENT_PROPERTY, sentMap);
//   Logger.log("sendProvinceExcelForRow_ - sent province Excel for row " + row + " (" + clientName + ")");
//   return { sent: true, skipped: false };
// }
//
// function testLatestFormSubmission() {
//   var spreadsheet = getProjectSpreadsheet_();
//   var sheet = findSheetByName_(spreadsheet, SEND_TO_PROVINCE_CONFIG.SHEET_NAME);
//   if (!sheet) {
//     throw new Error("Sheet '" + SEND_TO_PROVINCE_CONFIG.SHEET_NAME + "' not found.");
//   }
//
//   var lastRow = sheet.getLastRow();
//   if (lastRow < 2) {
//     Logger.log("testLatestFormSubmission - no submission rows found");
//     return;
//   }
//
//   Logger.log("testLatestFormSubmission - processing row " + lastRow);
//   processSubmissionRow_(sheet, lastRow);
// }
//
// function processSubmissionRow_(sheet, row) {
//   var sheetName = sheet.getName();
//   var headerMap = getHeaderMap_(sheet);
//
//   var missing = SEND_TO_PROVINCE_REQUIRED_HEADERS.filter(function (header) {
//     return !findHeaderColumn_(headerMap, [header]);
//   });
//   if (missing.indexOf("RequestID") !== -1) {
//     throw new Error("Sheet '" + sheetName + "' is missing required tracking column 'RequestID'.");
//   }
//   if (missing.length) {
//     Logger.log("processSubmissionRow_ - missing column(s) skipped (best-effort): " + missing.join(", "));
//   }
//
//   var requestIdCol = findHeaderColumn_(headerMap, ["RequestID"]);
//   var currentRequestID = sheet.getRange(row, requestIdCol).getValue();
//
//   var writes = [];
//   var requestIdGenerated = false;
//
//   if (!currentRequestID) {
//     var newId = generateRequestId_();
//     writes.push({ column: requestIdCol, value: newId });
//     requestIdGenerated = true;
//     Logger.log("Generated RequestID: " + newId);
//   } else {
//     Logger.log("RequestID already exists: " + currentRequestID);
//   }
//
//   var defaultValues = {
//     "Status": "Waiting for Stock",
//     "StockReceived": "No",
//     "PackingStatus": false,
//     "Redeemed": false,
//     "Sent to Delivery yet?": false,
//     "Problem": false,
//     "LastUpdated": new Date()
//   };
//
//   Object.keys(defaultValues).forEach(function (header) {
//     var column = findHeaderColumn_(headerMap, [header]);
//     if (!column) return;
//     if (!sheet.getRange(row, column).getValue()) {
//       writes.push({ column: column, value: defaultValues[header] });
//     }
//   });
//
//   var customerStatusCol = findHeaderColumn_(headerMap, ["CustomerStatus"]);
//   var deliveryCol = findHeaderColumn_(headerMap, ["Need Delivery Service?"]);
//   if (customerStatusCol && deliveryCol) {
//     var deliveryText = normalizeText_(sheet.getRange(row, deliveryCol).getValue());
//     var customerStatus = null;
//     if (deliveryText.indexOf("yes") === 0) customerStatus = "On Delivery";
//     else if (deliveryText.indexOf("no") === 0) customerStatus = "Waiting to Pick Up";
//     if (customerStatus && !sheet.getRange(row, customerStatusCol).getValue()) {
//       writes.push({ column: customerStatusCol, value: customerStatus });
//     }
//   }
//
//   if (writes.length === 0) {
//     Logger.log("Row " + row + " already initialized - no changes (sheet: " + sheetName + ")");
//     return;
//   }
//
//   writes.forEach(function (write) {
//     sheet.getRange(row, write.column).setValue(write.value);
//   });
//
//   var finalRequestID = requestIdGenerated
//     ? sheet.getRange(row, requestIdCol).getValue()
//     : currentRequestID;
//
//   Logger.log(
//     "Processed row " + row + " (sheet: " + sheetName + ")" +
//     " - RequestID: " + finalRequestID +
//     ", fields initialized: " + writes.length
//   );
// }
//
// function generateRequestId_() {
//   var datePart = Utilities.formatDate(
//     new Date(),
//     SEND_TO_PROVINCE_CONFIG.TIME_ZONE,
//     "yyyyMMdd"
//   );
//   var suffix = Utilities.getUuid().replace(/-/g, "").substring(0, 6).toUpperCase();
//   return "REQ-" + datePart + "-" + suffix;
// }
//
// function readProvinceFilters_(sheet, row, headerMap) {
//   const results = [];
//   Object.keys(headerMap).forEach(function (header) {
//     const normalized = normalizeHeaderName_(header);
//     if (normalized.indexOf("filters [") !== 0) return;
//     const match = String(header).match(/\[([^\]]*)\]/);
//     if (!match) return;
//     const code = match[1].trim();
//     if (!code) return;
//     const qty = Number(sheet.getRange(row, headerMap[header]).getValue()) || 0;
//     if (qty <= 0) return;
//     results.push({
//       code: code,
//       name: FILTER_NAME_BY_CODE[code] || code,
//       qty: qty
//     });
//   });
//   results.sort(function (a, b) { return a.code.localeCompare(b.code); });
//   return results;
// }
//
//
