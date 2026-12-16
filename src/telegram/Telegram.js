function getTelegramSettings_(properties) {
  properties = properties || PropertiesService.getScriptProperties();
  return {
    properties: properties,
    token: displayValue_(properties.getProperty(REDEEM_CONFIG.TELEGRAM_TOKEN_PROPERTY)),
    chatId: displayValue_(properties.getProperty(REDEEM_CONFIG.TELEGRAM_CHAT_ID_PROPERTY)),
    fileChatId: displayValue_(properties.getProperty(REDEEM_CONFIG.TELEGRAM_FILE_CHAT_ID_PROPERTY)),
    // Optional topic for the redeem Excel file. 0 = no topic (the group's main chat).
    fileTopicId: Number(displayValue_(properties.getProperty(REDEEM_CONFIG.TELEGRAM_FILE_TOPIC_ID_PROPERTY))) || 0
    // PROVINCE DISABLED: provinceFileChatId: displayValue_(properties.getProperty(SEND_TO_PROVINCE_CONFIG.DEST_CHAT_PROPERTY))
  };
}

function assertTelegramOk_(response) {
  const statusCode = response.getResponseCode();
  let result = null;
  try { result = JSON.parse(response.getContentText()); } catch (ignore) {}
  if (statusCode < 200 || statusCode >= 300 || !result || result.ok !== true) {
    throw new Error(result && result.description ? result.description : "Telegram HTTP " + statusCode);
  }
  return result;
}

function newTelegramRetryState_() {
  return { deadline: Date.now() + REDEEM_CONFIG.TELEGRAM_RETRY_BUDGET_MS };
}

// One Telegram call, retried when Telegram says "Too Many Requests" (429, waiting the
// retry_after it gives), on a server error (5xx), or when the request itself fails.
// Anything else (wrong chat, missing topic, ...) fails at once: retrying would not help.
// All retries of one run share retryState, so the waiting together stays within the budget.
function fetchTelegramWithRetry_(url, options, retryState) {
  retryState = retryState || newTelegramRetryState_();
  let lastError = null;
  for (let attempt = 1; attempt <= REDEEM_CONFIG.TELEGRAM_MAX_ATTEMPTS; attempt++) {
    let waitMs = 2000 * attempt;
    let response = null;
    try {
      response = UrlFetchApp.fetch(url, options);
    } catch (error) {
      lastError = error; // network trouble or timeout: try again
    }
    if (response) {
      const status = response.getResponseCode();
      let body = null;
      try { body = JSON.parse(response.getContentText()); } catch (ignore) {}
      if (status >= 200 && status < 300 && body && body.ok === true) return body;
      lastError = new Error(body && body.description ? body.description : "Telegram HTTP " + status);
      if (status === 429) {
        const retryAfter = body && body.parameters ? Number(body.parameters.retry_after) || 0 : 0;
        waitMs = (retryAfter || 3) * 1000 + 500;
      } else if (status < 500) {
        throw lastError;
      }
    }
    if (attempt === REDEEM_CONFIG.TELEGRAM_MAX_ATTEMPTS) break;
    if (Date.now() + waitMs > retryState.deadline) {
      throw new Error(lastError.message + " (gave up: Telegram kept asking to wait)");
    }
    Utilities.sleep(waitMs);
  }
  throw new Error(lastError.message + " (after " + REDEEM_CONFIG.TELEGRAM_MAX_ATTEMPTS + " tries)");
}

function loadSentMap_(properties, propertyKey) {
  try { return JSON.parse(properties.getProperty(propertyKey) || "{}"); } catch (ignore) { return {}; }
}

function pruneSentMap_(sentMap, retainedDateKeys) {
  Object.keys(sentMap).forEach(function (key) {
    if (retainedDateKeys.indexOf(key.split("|", 1)[0]) === -1) delete sentMap[key];
  });
  return sentMap;
}

function saveSentMap_(properties, propertyKey, sentMap) {
  properties.setProperty(propertyKey, JSON.stringify(sentMap));
}

function sendClientTelegramMessages_(rows, todayKey, timeZone) {
  if (!rows.length) return { sent: 0, skipped: 0, failed: [], failedRows: new Map() };
  const settings = getTelegramSettings_();
  if (!settings.token || !settings.chatId) throw new Error("Telegram is not configured. Add TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID in Script Properties.");
  const token = settings.token;
  const chatId = settings.chatId;

  const sentKeys = pruneSentMap_(loadSentMap_(settings.properties, REDEEM_CONFIG.TELEGRAM_SENT_PROPERTY), getActiveDateKeys_(timeZone));
  let sent = 0;
  let skipped = 0;
  const failed = [];
  const groups = new Map();

  rows.forEach(function (row) {
    const key = telegramKey_(row, todayKey);
    if (sentKeys[key]) { skipped++; return; }
    const serviceBy = displayValue_(row["Service By"]);
    const groupKey = normalizeText_(serviceBy);
    if (!groups.has(groupKey)) groups.set(groupKey, { serviceBy: serviceBy, rows: [] });
    groups.get(groupKey).rows.push(row);
  });

  const groupList = [];
  groups.forEach(function (group) {
    const topic = getTelegramTopic_(group.serviceBy, settings.properties);
    let numbered = 0;
    chunkTelegramRows_(group.rows, timeZone).forEach(function (chunkRows) {
      const payload = { chat_id: chatId, text: buildTelegramMessage_(chunkRows, timeZone, numbered) };
      if (topic.id) payload.message_thread_id = topic.id;
      groupList.push({
        serviceBy: group.serviceBy,
        rows: chunkRows,
        httpOptions: {
          method: "post", contentType: "application/json",
          payload: JSON.stringify(payload), muteHttpExceptions: true
        }
      });
      numbered += chunkRows.length;
    });
  });

  // One message at a time: sending them all at once made Telegram refuse some of them.
  // Each success is saved straight away, so if the run is cut short nothing is sent twice.
  const url = "https://api.telegram.org/bot" + token + "/sendMessage";
  const retryState = newTelegramRetryState_();
  const failedRows = new Map();
  groupList.forEach(function (entry, index) {
    if (index > 0) Utilities.sleep(REDEEM_CONFIG.TELEGRAM_SEND_GAP_MS);
    try {
      const body = fetchTelegramWithRetry_(url, entry.httpOptions, retryState);
      const messageId = body && body.result ? Number(body.result.message_id) || 0 : 0;
      entry.rows.forEach(function (row) {
        sentKeys[telegramKey_(row, todayKey)] = messageId || true;
      });
      saveSentMap_(settings.properties, REDEEM_CONFIG.TELEGRAM_SENT_PROPERTY, sentKeys);
      sent += entry.rows.length;
    } catch (error) {
      failed.push(entry.serviceBy + " (" + error.message + ")");
      entry.rows.forEach(function (row) {
        failedRows.set(row.__rowNumber, "Telegram message not sent: " + error.message
          + ". Click Generate again to resend.");
      });
    }
  });
  saveSentMap_(settings.properties, REDEEM_CONFIG.TELEGRAM_SENT_PROPERTY, sentKeys);
  return { sent: sent, skipped: skipped, failed: failed, failedRows: failedRows };
}

function chunkTelegramRows_(rows, timeZone) {
  const maxChars = REDEEM_CONFIG.TELEGRAM_MESSAGE_MAX_CHARS;
  const chunks = [];
  let current = [];
  rows.forEach(function (row) {
    if (current.length && buildTelegramMessage_(current.concat([row]), timeZone, 0).length > maxChars) {
      chunks.push(current);
      current = [];
    }
    current.push(row);
  });
  if (current.length) chunks.push(current);
  return chunks;
}

function getTelegramDeliveryErrors_(messageRows, redeemRows) {
  const errors = new Map();
  if (!messageRows.length && !redeemRows.length) return errors;
  const settings = getTelegramSettings_();
  const properties = settings.properties;
  const token = settings.token;
  const messageChatId = settings.chatId;
  if (messageRows.length && (!token || !messageChatId)) {
    messageRows.forEach(function (row) {
      errors.set(row.__rowNumber, "Missing TELEGRAM_BOT_TOKEN or " + REDEEM_CONFIG.TELEGRAM_CHAT_ID_PROPERTY);
    });
  }

  messageRows.forEach(function (row) {
    const serviceBy = displayValue_(row["Service By"]);
    try {
      getTelegramTopic_(serviceBy, properties);
    } catch (error) {
      const current = errors.get(row.__rowNumber);
      errors.set(row.__rowNumber, current ? current + "; " + error.message : error.message);
    }
  });

  const fileChatId = settings.fileChatId;
  if (redeemRows.length && (!token || !fileChatId)) {
    redeemRows.forEach(function (row) {
      const fileError = "Missing TELEGRAM_BOT_TOKEN or " + REDEEM_CONFIG.TELEGRAM_FILE_CHAT_ID_PROPERTY;
      const current = errors.get(row.__rowNumber);
      errors.set(row.__rowNumber, current ? current + "; " + fileError : fileError);
    });
  }
  return errors;
}

function telegramKey_(row, todayKey) {
  return todayKey + "|" + (displayValue_(row.ID) || ("row" + row.__rowNumber));
}

function getTelegramTopic_(serviceBy, properties) {
  const normalizedServiceBy = displayValue_(serviceBy).toUpperCase();
  const matchesName = function (name) {
    return new RegExp("(^|[^A-Z])" + name + "([^A-Z]|$)").test(normalizedServiceBy);
  };
  const retired = RETIRED_TECHNICIANS.filter(matchesName)[0];
  if (retired) {
    throw new Error(retired + ' no longer works here. Assign another technician to "' + serviceBy + '"');
  }
  const technician = Object.keys(TELEGRAM_TOPIC_PROPERTY_BY_TECHNICIAN).find(function (name) {
    return new RegExp("(^|[^A-Z])" + name + "([^A-Z]|$)").test(normalizedServiceBy);
  });
  if (!technician) throw new Error('No Telegram topic mapping for Service By "' + serviceBy + '"');

  const propertyName = TELEGRAM_TOPIC_PROPERTY_BY_TECHNICIAN[technician];
  const topicId = displayValue_(properties.getProperty(propertyName));
  if (!/^\d+$/.test(topicId) || Number(topicId) <= 0) {
    throw new Error("Missing or invalid Script Property " + propertyName);
  }
  return { technician: technician, id: Number(topicId) };
}

function sendRedeemListExcel_(serviceDate, serviceDateKey, timeZone, groups) {
  if (!groups.length) return { sent: 0, skipped: 0, empty: true, failed: "" };
  const settings = getTelegramSettings_();
  const properties = settings.properties;
  if (!settings.token || !settings.fileChatId) {
    return {
      sent: 0,
      skipped: 0,
      empty: false,
      failed: "Missing TELEGRAM_BOT_TOKEN or " + REDEEM_CONFIG.TELEGRAM_FILE_CHAT_ID_PROPERTY
    };
  }

  const sentDates = pruneSentMap_(loadSentMap_(properties, REDEEM_CONFIG.TELEGRAM_FILE_SENT_PROPERTY), getActiveDateKeys_(timeZone));

  const displayDate = Utilities.formatDate(serviceDate, timeZone, "dd-MMM-yy").toUpperCase();
  const batches = [groups];
  let sent = 0;
  let skipped = 0;
  const failed = [];

  batches.forEach(function (batch) {
    const technicianLabel = batch.map(function (group) { return group.technician; }).join(", ");
    const fileKey = serviceDateKey + "|" + batch.map(function (group) {
      return normalizeText_(group.serviceBy);
    }).join("+");
    const contentHash = buildRedeemListHash_(batch);
    const previous = readFileSentEntry_(sentDates[fileKey]);
    const previousHash = previous.hash;
    if (previousHash === contentHash) {
      skipped++;
      return;
    }

    const fileName = "(Service) Redeem Filter List - " + displayDate + ".xlsx";
    const caption = (previousHash ? "UPDATED - " : "") + "(Service) Redeem Filter List - " + displayDate
      + "\nTechnicians: " + technicianLabel;
    try {
      const messageId = exportAndSendViaTelegram_(fileName, caption, REDEEM_CONFIG.SHEET_NAME, function (temporarySheet) {
        renderRedeemLists_(temporarySheet, batch, serviceDate, timeZone);
      });
      sentDates[fileKey] = { hash: contentHash, messageId: messageId || 0 };
      saveSentMap_(properties, REDEEM_CONFIG.TELEGRAM_FILE_SENT_PROPERTY, sentDates);
      sent++;
    } catch (error) {
      failed.push(technicianLabel + " (" + error.message + ")" + describePermissionHint_(error));
    }
  });

  return { sent: sent, skipped: skipped, empty: false, failed: failed.join("\n") };
}

// The Excel is built as a temporary file in the Google Drive of whoever clicked. When that
// account's storage is full (or Drive access was refused), Google answers with a
// "permission" error even though nothing is wrong with the Tracker's sharing.
function describePermissionHint_(error) {
  if (!/permission|HTTP 40[13]/i.test(String(error && error.message))) return "";
  return "\nThe Excel is made in the Google Drive of the person who clicked. Check that their"
    + " Google storage is not full (one.google.com/storage) and that they allowed Google Drive"
    + " access. Then click Generate again: messages already sent are not sent twice.";
}

function safeSheetName_(name) {
  const safe = displayValue_(name).replace(/[\\\/\?\*\[\]:]/g, "-").slice(0, 100);
  return safe || REDEEM_CONFIG.SHEET_NAME;
}

function readFileSentEntry_(value) {
  if (value && typeof value === "object") {
    return { hash: displayValue_(value.hash), messageId: Number(value.messageId) || 0 };
  }
  return { hash: displayValue_(value), messageId: 0 };
}

function sendTelegramReply_(chatId, threadId, replyToMessageId, text) {
  const settings = getTelegramSettings_();
  if (!settings.token || !chatId) {
    return { sent: false, error: "Missing " + REDEEM_CONFIG.TELEGRAM_TOKEN_PROPERTY + " or chat id" };
  }
  const payload = { chat_id: String(chatId), text: text };
  if (threadId) payload.message_thread_id = threadId;
  if (replyToMessageId) {
    payload.reply_parameters = { message_id: replyToMessageId, allow_sending_without_reply: true };
  }
  try {
    assertTelegramOk_(UrlFetchApp.fetch(
      "https://api.telegram.org/bot" + settings.token + "/sendMessage",
      {
        method: "post",
        contentType: "application/json",
        payload: JSON.stringify(payload),
        muteHttpExceptions: true
      }
    ));
    return { sent: true, error: "" };
  } catch (error) {
    return { sent: false, error: error.message };
  }
}

function deleteTelegramMessages_(chatId, messageIds) {
  const result = { deleted: 0, failed: [] };
  if (!chatId || !messageIds.length) return result;
  const settings = getTelegramSettings_();
  if (!settings.token) {
    result.failed.push("Missing " + REDEEM_CONFIG.TELEGRAM_TOKEN_PROPERTY);
    return result;
  }
  messageIds.forEach(function (messageId) {
    if (!messageId) return;
    try {
      assertTelegramOk_(UrlFetchApp.fetch(
        "https://api.telegram.org/bot" + settings.token + "/deleteMessage",
        {
          method: "post",
          contentType: "application/json",
          payload: JSON.stringify({ chat_id: String(chatId), message_id: messageId }),
          muteHttpExceptions: true
        }
      ));
      result.deleted++;
    } catch (error) {
      result.failed.push(messageId + " (" + error.message + ")");
    }
  });
  return result;
}

function buildRedeemListHash_(groups) {
  const summarize = function (map) {
    return Array.from(map.values()).map(function (filter) {
      return { code: filter.code, name: filter.name, qty: filter.qty };
    }).sort(function (a, b) { return a.code.localeCompare(b.code); });
  };
  const content = groups.map(function (group) {
    return {
      serviceBy: normalizeText_(group.serviceBy),
      redeemId: displayValue_(group.redeemId),
      warehouse: summarize(group.filters),
      onHand: summarize(group.onHand || new Map())
    };
  }).sort(function (a, b) { return a.serviceBy.localeCompare(b.serviceBy); });
  return sha256Hex_(JSON.stringify(content));
}

function exportAndSendViaTelegram_(fileName, caption, sheetName, renderCallback, chatIdOverride) {
  const settings = getTelegramSettings_();
  const token = settings.token;
  const chatId = chatIdOverride || settings.fileChatId;
  // The topic belongs to the redeem file chat, so it is not used when another chat is given.
  const threadId = chatIdOverride ? 0 : settings.fileTopicId;
  let temporarySpreadsheetId = "";
  try {
    const temporarySpreadsheet = SpreadsheetApp.create("Temporary " + fileName);
    temporarySpreadsheetId = temporarySpreadsheet.getId();
    const temporarySheet = temporarySpreadsheet.getSheets()[0];
    temporarySheet.setName(safeSheetName_(sheetName));
    renderCallback(temporarySheet);
    SpreadsheetApp.flush();

    const exportResponse = UrlFetchApp.fetch(
      "https://docs.google.com/spreadsheets/d/" + temporarySpreadsheetId + "/export?format=xlsx",
      {
        headers: { Authorization: "Bearer " + ScriptApp.getOAuthToken() },
        muteHttpExceptions: true
      }
    );
    const exportStatus = exportResponse.getResponseCode();
    if (exportStatus < 200 || exportStatus >= 300) throw new Error("Excel export HTTP " + exportStatus);

    return sendTelegramDocument_(token, chatId, exportResponse.getBlob().setName(fileName), caption, threadId);
  } finally {
    if (temporarySpreadsheetId) {
      try { DriveApp.getFileById(temporarySpreadsheetId).setTrashed(true); } catch (cleanupError) {
        Logger.log("Temporary Excel cleanup failed: " + cleanupError.message);
      }
    }
  }
}

function sendTelegramDocument_(token, chatId, document, caption, threadId) {
  const payload = { chat_id: String(chatId), caption: caption, document: document };
  if (threadId) payload.message_thread_id = String(threadId);
  const body = fetchTelegramWithRetry_("https://api.telegram.org/bot" + token + "/sendDocument", {
    method: "post",
    payload: payload,
    muteHttpExceptions: true
  });
  return body && body.result ? Number(body.result.message_id) || 0 : 0;
}

function buildTelegramMessage_(services, timeZone, startIndex) {
  if (!services.length) return "";
  const numberFrom = startIndex || 0;
  const first = services[0];
  const header = [
    Utilities.formatDate(coerceDate_(first.Date), timeZone, "dd-MMM-yy").toUpperCase(),
    displayValue_(first.Area),
    displayValue_(first["Service By"])
  ].filter(function (value) { return value; }).join("/");

  const entries = services.map(function (service, index) {
    const details = [displayValue_(service.Model), displayValue_(service["Times of SV"])]
      .filter(function (value) { return value; }).join(",");
    const clientLine = (numberFrom + index + 1) + ".  " + displayValue_(service["Client Name"])
      + (details ? " (" + details + ")" : "")
      + (displayValue_(service.Status) ? " " + displayValue_(service.Status) : "");

    const remark = displayValue_(service.Remark);
    const time = displayValue_(service[REDEEM_CONFIG.SERVICE_TIME_HEADER]);
    // The time line is left out entirely when the row has no time.
    return [clientLine]
      .concat(time ? ["Time: " + time] : [])
      .concat([
        displayValue_(service.Phone),
        displayValue_(service.Address),
        displayValue_(service["Location Pin"]),
        remark,
        displayValue_(service.Filter),
        "━━━━━━━━━━━━━━━━━"
      ]).join("\n");
  });

  return header + "\n\n" + entries.join("\n");
}
