// ===== PROVINCE DISABLED (temporarily) while reviewing Redeem Filter. =====
// To re-enable: uncomment this file, SEND_TO_PROVINCE_* in config/Config.js,
// and provinceFileChatId in telegram/Telegram.js.
// function getOrRenameProvinceSheet_(spreadsheet) {
//   let sheet = findSheetByName_(spreadsheet, SEND_TO_PROVINCE_CONFIG.OUTPUT_SHEET_NAME);
//   if (!sheet) sheet = spreadsheet.insertSheet(SEND_TO_PROVINCE_CONFIG.OUTPUT_SHEET_NAME);
//   return sheet;
// }
//
// function renderProvinceSheet_(sheet, province, timeZone) {
//   sheet.getImages().forEach(function (image) { image.remove(); });
//   sheet.getDataRange().getMergedRanges().forEach(function (range) { range.breakApart(); });
//   sheet.clear();
//   sheet.setHiddenGridlines(true);
//   sheet.setColumnWidth(1, 180);
//   sheet.setColumnWidth(2, 30);
//   sheet.setColumnWidth(3, 210);
//   sheet.setColumnWidth(4, 140);
//   sheet.setColumnWidth(5, 120);
//   sheet.setRowHeights(1, sheet.getMaxRows(), 21);
//   sheet.getRange(1, 1, sheet.getMaxRows(), 5)
//     .setFontFamily("Arial")
//     .setFontSize(10)
//     .setWrap(true);
//   let row = 1;
//
//   sheet.getRange(row, 1, 1, 5).merge().setValue("SEND TO PROVINCE FILTER LIST")
//     .setBackground("#1f4e78").setFontColor("#ffffff").setFontWeight("bold")
//     .setFontSize(16).setHorizontalAlignment("center");
//   sheet.setRowHeight(row, REDEEM_CONFIG.TITLE_ROW_HEIGHT_PX);
//   row++;
//   sheet.getRange(row, 1, 1, 3).merge()
//     .setValue("Request By : " + (province.requestBy || "")).setFontWeight("bold");
//   sheet.getRange(row, 4).setValue("Request Date:").setFontWeight("bold");
//   sheet.getRange(row, 5).setValue(province.requestDate).setNumberFormat("dd-mmm-yy");
//   row++;
//   sheet.getRange(row, 1, 1, 3).merge().setValue("ID : " + province.requestId).setFontWeight("bold");
//   sheet.getRange(row, 4).setValue("Client Name:").setFontWeight("bold");
//   sheet.getRange(row, 5).setValue(province.clientName).setFontWeight("bold");
//   row += 2;
//
//   sheet.getRange(row, 1, 1, 5).merge().setValue("TAKE FROM WAREHOUSE").setFontWeight("bold")
//     .setBackground("#d9e2f3");
//   row++;
//   sheet.getRange(row, 1, 1, 5).setValues([["Filter Code", "", "Filter Name", "Qty", "Checked"]])
//     .setBackground("#bdd7ee").setFontWeight("bold").setBorder(true, true, true, true, true, true);
//   row++;
//   if (province.items.length) {
//     const values = province.items.map(function (item) {
//       return [item.code, "", item.name, item.qty, "☐"];
//     });
//     sheet.getRange(row, 1, values.length, 5).setValues(values)
//       .setBorder(true, true, true, true, true, true);
//     sheet.getRange(row, 4, values.length, 1).setHorizontalAlignment("center");
//     sheet.getRange(row, 5, values.length, 1).setHorizontalAlignment("center");
//     row += values.length;
//   } else {
//     sheet.getRange(row, 1, 1, 5).merge().setValue("Nothing to take.")
//       .setHorizontalAlignment("center").setBorder(true, true, true, true, true, true);
//     row++;
//   }
//
//   row += 1;
//   sheet.getRange(row, 1).setValue("Prepared By:").setFontWeight("bold");
//   sheet.getRange(row, 4).setValue("Take By:").setFontWeight("bold");
//   row++;
//   sheet.getRange(row, 1).setValue("Packed By:").setFontWeight("bold");
//   sheet.getRange(1, 1, row, 5).setVerticalAlignment("middle");
//   insertRedeemQr_(sheet, row + 1, REDEEM_CONFIG.QR_COLUMN, buildProvinceQrPayload_(province, timeZone));
// }
//
// function buildProvinceQrPayload_(province, timeZone) {
//   return ({
//     v: 1,
//     type: "province",
//     id: province.requestId,
//     date: province.requestDate ? dateToKey_(province.requestDate, timeZone) : "",
//     client: displayValue_(province.clientName),
//     requestBy: displayValue_(province.requestBy),
//     items: province.items.map(function (item) { return { code: item.code, qty: item.qty }; })
//   });
// }
//
// function buildProvinceCaption_(province) {
//   const lines = [
//     "🥤 SEND TO PROVINCE FORM",
//     "PROV ID: " + province.requestId,
//     "- By (Sales): " + province.requestBy,
//     "- Client Full Name: " + province.clientName
//   ];
//
//   const tel = formatProvinceTel_(province.tel);
//   if (tel) lines.push("- TEL: " + tel);
//   if (province.delivery) lines.push("- Need Delivery Service?: " + province.delivery);
//   if (province.address) lines.push("- Address: " + province.address);
//
//   lines.push("———————————");
//
//   if (province.items.length) {
//     province.items.forEach(function (item, index) {
//       lines.push("- " + item.name + " (" + item.code + ")  x" + item.qty);
//     });
//   } else {
//     lines.push("- No filter items");
//   }
//
//   const pricing = formatProvincePricing_(province.pricing);
//   if (pricing) lines.push("- Pricing: " + pricing);
//   if (province.remark) lines.push("- Remark: " + province.remark);
//
//   lines.push("** ចុចស្តាំ ហើយឆ្លើយតបជាមួយឯកសារពាក់ព័ន្ធនៅទីនេះ។");
//   return lines.join("\n");
// }
//
// function formatProvinceTel_(value) {
//   const digits = displayValue_(value).replace(/\D+/g, "");
//   if (!digits) return "";
//   const cleaned = digits.charAt(0) === "0" ? digits.slice(1) : digits;
//   return "(+855)" + cleaned;
// }
//
// function formatProvincePricing_(value) {
//   const text = displayValue_(value);
//   if (!text) return "";
//   return text.indexOf("$") === -1 ? "$" + text : text;
// }
