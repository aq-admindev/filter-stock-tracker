// Environment identity and safety guards.
//
// The same code runs in DEV and PROD. What makes them different lives only in each
// project's Script Properties (Project Settings -> Script Properties):
//
//   ENV_NAME                 "DEV" or "PROD"
//   EXPECTED_SPREADSHEET_ID  the ID of the spreadsheet this project must work on
//   MAINTENANCE_MODE         "true" during a release: the cycle and menus stand still
//
// Backward compatible: while EXPECTED_SPREADSHEET_ID is unset the guard does not block,
// so deploying this file before the properties exist changes nothing. Run
// checkEnvironment() from the editor to see what is missing.

const ENV_PROPERTIES = Object.freeze({
  NAME: "ENV_NAME",
  EXPECTED_SPREADSHEET_ID: "EXPECTED_SPREADSHEET_ID",
  MAINTENANCE_MODE: "MAINTENANCE_MODE"
});

const ENV_NAMES = Object.freeze(["DEV", "PROD"]);

// Apps Script project ids, the same as environments/<env>.clasp.json. Used to tell DEV from PROD
// when ENV_NAME is not set (see envLabel_).
const ENV_SCRIPT_IDS = Object.freeze({
  DEV: "1CuWhxoazGMhsQeKdNa13rqE4Sd4_IoE-0ApSlREw6aHbSMztu_oQjICT",
  PROD: "1E2D0Q7D33R3BHLcCSfjG6j5SSKmS-HD7wdCjOiBa4cJZcF_SrNsAz-6Y"
});

function getEnv_() {
  const properties = PropertiesService.getScriptProperties();
  const name = String(properties.getProperty(ENV_PROPERTIES.NAME) || "").trim().toUpperCase();
  return {
    name: name,
    isDev: name === "DEV",
    isProd: name === "PROD",
    expectedSpreadsheetId: String(properties.getProperty(ENV_PROPERTIES.EXPECTED_SPREADSHEET_ID) || "").trim(),
    maintenance: String(properties.getProperty(ENV_PROPERTIES.MAINTENANCE_MODE) || "").trim().toLowerCase() === "true"
  };
}

// "DEV" or "PROD": ENV_NAME when set, otherwise worked out from this project's script id.
// "" when neither says.
function envLabel_() {
  const name = getEnv_().name;
  if (name) return name;
  const scriptId = ScriptApp.getScriptId();
  const match = Object.keys(ENV_SCRIPT_IDS).filter(function (key) { return ENV_SCRIPT_IDS[key] === scriptId; })[0];
  return match || "";
}

function isMaintenanceMode_() {
  return getEnv_().maintenance;
}

// Throws when this project is about to work on a spreadsheet other than its own.
function assertEnvironment_(spreadsheet) {
  const env = getEnv_();
  if (!env.expectedSpreadsheetId) return env;
  const target = spreadsheet || getProjectSpreadsheet_();
  const actualId = target.getId();
  if (actualId !== env.expectedSpreadsheetId) {
    throw new Error(
      "Environment guard: this " + (env.name || "unnamed") + " project is configured for spreadsheet …"
      + env.expectedSpreadsheetId.slice(-6) + " but is running against …" + actualId.slice(-6)
      + ". Nothing was changed. Check EXPECTED_SPREADSHEET_ID and SERVICE_SYNC_TARGET_SPREADSHEET_ID."
    );
  }
  return env;
}

// Throws while a release is in progress.
function assertNotInMaintenance_() {
  if (isMaintenanceMode_()) {
    throw new Error("Maintenance mode is on (a release is in progress). Try again when it is finished.");
  }
}

// "[DEV] " in DEV so the two spreadsheets cannot be confused. PROD menus keep their names.
function envMenuPrefix_() {
  const env = getEnv_();
  return env.isProd || !env.name ? "" : "[" + env.name + "] ";
}

function getRequiredPropertyNames_() {
  const names = [
    ENV_PROPERTIES.NAME,
    ENV_PROPERTIES.EXPECTED_SPREADSHEET_ID,
    REDEEM_CONFIG.TELEGRAM_TOKEN_PROPERTY,
    REDEEM_CONFIG.TELEGRAM_CHAT_ID_PROPERTY,
    REDEEM_CONFIG.TELEGRAM_FILE_CHAT_ID_PROPERTY
  ];
  Object.keys(TELEGRAM_TOPIC_PROPERTY_BY_TECHNICIAN).forEach(function (technician) {
    names.push(TELEGRAM_TOPIC_PROPERTY_BY_TECHNICIAN[technician]);
  });
  return names;
}

// Run from the Apps Script editor. Reports property NAMES only, never values.
function checkEnvironment() {
  const env = getEnv_();
  const properties = PropertiesService.getScriptProperties().getProperties();
  const missing = getRequiredPropertyNames_().filter(function (name) {
    return !String(properties[name] || "").trim();
  });
  const lines = [];
  lines.push("Environment: " + (env.name || "(ENV_NAME not set)"));
  if (env.name && ENV_NAMES.indexOf(env.name) === -1) {
    lines.push("PROBLEM: ENV_NAME must be one of " + ENV_NAMES.join(", ") + ".");
  }
  lines.push("Maintenance mode: " + (env.maintenance ? "ON" : "off"));

  let spreadsheet = null;
  try { spreadsheet = getProjectSpreadsheet_(); } catch (error) { lines.push("PROBLEM: " + error.message); }
  if (!env.expectedSpreadsheetId) {
    lines.push("Spreadsheet guard: NOT ACTIVE (set EXPECTED_SPREADSHEET_ID)");
  } else if (spreadsheet) {
    try {
      assertEnvironment_(spreadsheet);
      lines.push("Spreadsheet guard: OK (…" + spreadsheet.getId().slice(-6) + ")");
    } catch (error) {
      lines.push("PROBLEM: " + error.message);
    }
  }

  lines.push(missing.length
    ? "Missing properties (" + missing.length + "): " + missing.join(", ")
    : "All required properties are set.");

  const report = lines.join("\n");
  Logger.log(report);
  return report;
}
