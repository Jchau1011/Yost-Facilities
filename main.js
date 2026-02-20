import { APP_CONFIG } from "./config.js";

const STORAGE_KEYS = {
  session: "yost-dashboard-session",
};

/** @type {HTMLElement | null} */
const rootEl = document.getElementById("app-root");

// App state
let appState = {
  isAuthenticated: false,
  lastRefresh: null,
  loading: false,
  error: null,
  // Map<logId, array of rows>
  dataByLog: {},
  // Current selected month (YYYY-MM format, or null for current month)
  selectedMonth: null,
  // Detail view state
  viewingLogId: null, // When set, shows detail view for this log
};

// Helper: Get current month in YYYY-MM format
function getCurrentMonth() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
}

// Helper: Get start and end dates for a month
function getMonthRange(monthStr) {
  const [year, month] = monthStr.split("-").map(Number);
  const start = new Date(year, month - 1, 1);
  const end = new Date(year, month, 0, 23, 59, 59, 999);
  return { start, end };
}

// Helper: Filter rows by month
function filterByMonth(rows, monthStr) {
  if (!monthStr) monthStr = getCurrentMonth();
  const { start, end } = getMonthRange(monthStr);
  return rows.filter((row) => {
    if (!row.timestamp) return false;
    const date = new Date(row.timestamp);
    return date >= start && date <= end;
  });
}

// Helper: Generate month options (last 18 months)
function getMonthOptions() {
  const options = [];
  const now = new Date();
  for (let i = 0; i < 18; i++) {
    const date = new Date(now.getFullYear(), now.getMonth() - i, 1);
    const value = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
    const label = date.toLocaleString("default", { month: "short", year: "numeric" });
    options.push({ value, label });
  }
  return options;
}

function loadSession() {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEYS.session);
    if (!raw) return;
    const parsed = JSON.parse(raw);
    if (parsed?.authenticated === true) {
      appState.isAuthenticated = true;
    }
    if (parsed?.selectedMonth) {
      appState.selectedMonth = parsed.selectedMonth;
    }
  } catch {
    // ignore
  }
}

function saveSession() {
  try {
    window.localStorage.setItem(
      STORAGE_KEYS.session,
      JSON.stringify({
        authenticated: appState.isAuthenticated,
        selectedMonth: appState.selectedMonth,
      })
    );
  } catch {
    // ignore
  }
}

function setState(partial) {
  appState = { ...appState, ...partial };
  saveSession();
  renderApp();
}

function handleLoginSubmit(event) {
  event.preventDefault();
  const form = event.target;
  const input = form.querySelector("input[type='password']");
  const errorEl = form.querySelector("[data-error]");
  if (!input) return;

  const value = input.value.trim();
  if (value === APP_CONFIG.loginPassword) {
    appState.isAuthenticated = true;
    appState.error = null;
    saveSession();
    renderApp();
    refreshAllData();
    ensureAutoRefresh();
  } else {
    if (errorEl) {
      errorEl.textContent = "Incorrect password. Please try again.";
    }
  }
}

function handleLogout() {
  stopAutoRefresh();
  appState.isAuthenticated = false;
  appState.dataByLog = {};
  appState.lastRefresh = null;
  appState.loading = false;
  appState.error = null;
  appState.viewingLogId = null;
  saveSession();
  renderApp();
}

function formatTimestamp(isoOrValue) {
  if (!isoOrValue) return "—";
  const date = new Date(isoOrValue);
  if (Number.isNaN(date.getTime())) return String(isoOrValue);
  return date.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function formatNumber(value, decimals) {
  if (value == null || value === "") return "—";
  const num = Number(value);
  if (Number.isNaN(num)) return String(value);
  return num.toFixed(decimals ?? 0);
}

function coerceSheetRow(rawRow, columns) {
  const result = {};
  for (const [key, columnLabel] of Object.entries(columns)) {
    result[key] = rawRow[columnLabel] ?? rawRow[key] ?? null;
  }
  return result;
}

function normalizeSheetData(json) {
  if (Array.isArray(json)) {
    if (json.length > 0 && Array.isArray(json[0])) {
      const [headers, ...dataRows] = json;
      return dataRows.map((row) => {
        const obj = {};
        headers.forEach((header, idx) => {
          if (header != null && header !== "") {
            obj[String(header).trim()] = row[idx] ?? null;
          }
        });
        return obj;
      });
    }
    return json;
  }

  if (json && typeof json === "object") {
    if (Array.isArray(json.rows)) {
      return json.rows;
    }
    if (Array.isArray(json.values)) {
      const [headers, ...dataRows] = json.values;
      if (!headers || !Array.isArray(headers)) {
        return [];
      }
      return dataRows.map((row) => {
        const obj = {};
        headers.forEach((header, idx) => {
          if (header != null && header !== "") {
            obj[String(header).trim()] = row?.[idx] ?? null;
          }
        });
        return obj;
      });
    }
    if (Array.isArray(json.data)) {
      return json.data;
    }
  }

  return [];
}

// Deterministic "random" number generator based on seed
function seededRandom(seed) {
  const x = Math.sin(seed) * 10000;
  return x - Math.floor(x);
}

async function fetchLog(logConfig) {
  if (!logConfig.sheetJsonUrl) {
    // Generate deterministic mock data for this month (consistent across refreshes)
    // This simulates manual tracking records - data only changes when source changes
    const month = appState.selectedMonth || getCurrentMonth();
    const { start } = getMonthRange(month);
    const mockRows = [];
    const daysInMonth = new Date(start.getFullYear(), start.getMonth() + 1, 0).getDate();
    
    // Create a seed based on log ID and month for consistency
    const logSeed = logConfig.id.split('').reduce((acc, char) => acc + char.charCodeAt(0), 0);
    const monthSeed = parseInt(month.replace('-', ''), 10);
    const baseSeed = logSeed + monthSeed;
    
    for (let i = 0; i < Math.min(15, daysInMonth); i++) {
      const date = new Date(start);
      date.setDate(start.getDate() + i);
      // Consistent time based on day
      date.setHours(8 + (i % 8), (i * 7) % 60);
      
      const row = { timestamp: date.toISOString() };
      
      // Use seeded random for consistent values per day
      const daySeed = baseSeed + i;
      
      if (logConfig.id.includes("therapy-pool")) {
        const tempSeed = seededRandom(daySeed);
        const sanitizerSeed = seededRandom(daySeed + 100);
        const pHSeed = seededRandom(daySeed + 200);
        row.temperature = (98 + tempSeed * 6).toFixed(1);
        row.sanitizer = (1.5 + sanitizerSeed * 1.5).toFixed(2);
        row.pH = (7.2 + pHSeed * 0.6).toFixed(2);
      } else if (logConfig.id.includes("ice-quality")) {
        const tempSeed = seededRandom(daySeed);
        const ratingSeed = seededRandom(daySeed + 100);
        const issueSeed = seededRandom(daySeed + 200);
        row.iceTemp = (20 + tempSeed * 4).toFixed(1);
        row.hardness = "Good";
        row.surfaceRating = Math.floor(3 + ratingSeed * 2);
        row.issues = issueSeed > 0.8 ? "Minor chipping" : "";
      } else if (logConfig.id.includes("ice-depth")) {
        const depthSeed = seededRandom(daySeed);
        const varianceSeed = seededRandom(daySeed + 100);
        row.minDepth = (1.0 + depthSeed * 0.2).toFixed(2);
        row.maxDepth = (1.1 + varianceSeed * 0.2).toFixed(2);
        row.avgDepth = ((parseFloat(row.minDepth) + parseFloat(row.maxDepth)) / 2).toFixed(2);
      } else if (logConfig.id.includes("maintenance") || logConfig.id.includes("turf")) {
        const taskSeed = seededRandom(daySeed);
        const statusSeed = seededRandom(daySeed + 100);
        const conditionSeed = seededRandom(daySeed + 200);
        const tasks = ["Routine Check", "Cleaning", "Inspection", "Repair"];
        const conditions = ["Good", "Fair", "Excellent"];
        row.taskType = tasks[Math.floor(taskSeed * tasks.length)];
        row.status = statusSeed > 0.2 ? "Completed" : "Pending";
        row.condition = conditions[Math.floor(conditionSeed * conditions.length)];
      }
      
      mockRows.push(row);
    }
    
    return mockRows;
  }

  let resp;
  try {
    resp = await fetch(logConfig.sheetJsonUrl, {
      method: "GET",
      mode: "cors",
      cache: "no-cache",
    });
  } catch (err) {
    throw new Error(
      `Failed to fetch data from Google Sheets. ${err.message}. Make sure your Apps Script is deployed with "Anyone" access.`
    );
  }

  if (!resp.ok) {
    throw new Error(`Failed to load data (HTTP ${resp.status})`);
  }

  let json;
  try {
    json = await resp.json();
  } catch (err) {
    throw new Error(`Invalid JSON response: ${err.message}`);
  }

  const normalizedRows = normalizeSheetData(json);
  const mappedRows = normalizedRows.map((row) => coerceSheetRow(row, logConfig.columns));

  if (mappedRows.length > 0 && mappedRows[0].timestamp) {
    mappedRows.sort((a, b) => {
      const timeA = new Date(a.timestamp).getTime();
      const timeB = new Date(b.timestamp).getTime();
      return timeB - timeA;
    });
  }

  return mappedRows;
}

async function refreshAllData() {
  if (!appState.isAuthenticated) return;
  setState({ loading: true, error: null });
  const results = {};
  try {
    for (const log of APP_CONFIG.logs) {
      try {
        const rows = await fetchLog(log);
        results[log.id] = rows;
      } catch (err) {
        console.error(`Error fetching ${log.id}:`, err);
        results[log.id] = [];
      }
    }
    setState({
      dataByLog: results,
      lastRefresh: new Date().toISOString(),
      loading: false,
      error: null,
    });
  } catch (err) {
    console.error(err);
    setState({
      loading: false,
      error: err && typeof err.message === "string" ? err.message : "Unable to load data.",
    });
  }
}

let refreshTimerId = null;

function ensureAutoRefresh() {
  if (refreshTimerId != null) {
    clearInterval(refreshTimerId);
  }
  refreshTimerId = window.setInterval(refreshAllData, APP_CONFIG.refreshIntervalMs);
}

function stopAutoRefresh() {
  if (refreshTimerId != null) {
    clearInterval(refreshTimerId);
    refreshTimerId = null;
  }
}

// Calculate status for a log based on its rules
function calculateLogStatus(logConfig, monthRows) {
  if (!Array.isArray(monthRows) || monthRows.length === 0) {
    return { status: "warning", label: "No Data", reason: "No logs found for this month" };
  }

  const rules = logConfig.statusRules || {};
  const onTrackThreshold = rules.onTrackThreshold || 0.90;
  const warningThreshold = rules.warningThreshold || 0.75;

  // Therapy Pool status calculation
  if (logConfig.id.includes("therapy-pool")) {
    const tempRange = rules.temperatureRange || { min: 98, max: 104 };
    const sanitizerRange = rules.sanitizerRange || { min: 1, max: 3 };
    const pHRange = rules.pHRange || { min: 7.2, max: 7.8 };

    let inRangeCount = 0;
    let totalCount = 0;

    monthRows.forEach((row) => {
      if (row.temperature && row.sanitizer && row.pH) {
        totalCount++;
        const temp = Number(row.temperature);
        const sanitizer = Number(row.sanitizer);
        const pH = Number(row.pH);
        if (
          temp >= tempRange.min &&
          temp <= tempRange.max &&
          sanitizer >= sanitizerRange.min &&
          sanitizer <= sanitizerRange.max &&
          pH >= pHRange.min &&
          pH <= pHRange.max
        ) {
          inRangeCount++;
        }
      }
    });

    if (totalCount === 0) {
      return { status: "warning", label: "No Data", reason: "No valid readings" };
    }

    const inRangePercent = inRangeCount / totalCount;
    if (inRangePercent >= onTrackThreshold) {
      return { status: "on-track", label: "On Track", reason: `${Math.round(inRangePercent * 100)}% in range` };
    } else if (inRangePercent >= warningThreshold) {
      return { status: "warning", label: "Warning", reason: `${Math.round(inRangePercent * 100)}% in range` };
    } else {
      return { status: "action-needed", label: "Action Needed", reason: `${Math.round(inRangePercent * 100)}% in range` };
    }
  }

  // Ice Quality status calculation
  if (logConfig.id.includes("ice-quality")) {
    const tempRange = rules.iceTempRange || { min: 20, max: 24 };
    let passCount = 0;
    let totalCount = 0;
    let issueCount = 0;

    monthRows.forEach((row) => {
      if (row.iceTemp) {
        totalCount++;
        const temp = Number(row.iceTemp);
        if (temp >= tempRange.min && temp <= tempRange.max && (!row.issues || row.issues === "")) {
          passCount++;
        }
        if (row.issues && row.issues !== "") {
          issueCount++;
        }
      }
    });

    if (totalCount === 0) {
      return { status: "warning", label: "No Data", reason: "No reports found" };
    }

    const passPercent = passCount / totalCount;
    if (passPercent >= onTrackThreshold && issueCount === 0) {
      return { status: "on-track", label: "On Track", reason: `${Math.round(passPercent * 100)}% pass, no issues` };
    } else if (passPercent >= warningThreshold && issueCount <= 1) {
      return { status: "warning", label: "Warning", reason: `${Math.round(passPercent * 100)}% pass, ${issueCount} issues` };
    } else {
      return { status: "action-needed", label: "Action Needed", reason: `${Math.round(passPercent * 100)}% pass, ${issueCount} issues` };
    }
  }

  // Ice Depth status calculation
  if (logConfig.id.includes("ice-depth")) {
    const depthRange = rules.depthRange || { min: 1.0, max: 1.25 };
    let inRangeCount = 0;
    let totalCount = 0;

    monthRows.forEach((row) => {
      if (row.avgDepth) {
        totalCount++;
        const depth = Number(row.avgDepth);
        if (depth >= depthRange.min && depth <= depthRange.max) {
          inRangeCount++;
        }
      }
    });

    if (totalCount === 0) {
      return { status: "warning", label: "No Data", reason: "No checks found" };
    }

    const inRangePercent = inRangeCount / totalCount;
    if (inRangePercent >= onTrackThreshold) {
      return { status: "on-track", label: "On Track", reason: `${Math.round(inRangePercent * 100)}% in range` };
    } else if (inRangePercent >= warningThreshold) {
      return { status: "warning", label: "Warning", reason: `${Math.round(inRangePercent * 100)}% in range` };
    } else {
      return { status: "action-needed", label: "Action Needed", reason: `${Math.round(inRangePercent * 100)}% in range` };
    }
  }

  // Maintenance/Turf status calculation
  if (logConfig.id.includes("maintenance") || logConfig.id.includes("turf")) {
    let completedCount = 0;
    let pendingCount = 0;
    let totalCount = monthRows.length;

    monthRows.forEach((row) => {
      if (row.status) {
        if (String(row.status).toLowerCase().includes("complete") || String(row.status).toLowerCase().includes("done")) {
          completedCount++;
        } else {
          pendingCount++;
        }
      }
    });

    if (totalCount === 0) {
      return { status: "warning", label: "No Data", reason: "No maintenance logs" };
    }

    const completionPercent = completedCount / totalCount;
    if (completionPercent >= onTrackThreshold && pendingCount === 0) {
      return { status: "on-track", label: "On Track", reason: `${completedCount} completed, ${pendingCount} pending` };
    } else if (completionPercent >= warningThreshold && pendingCount <= 2) {
      return { status: "warning", label: "Warning", reason: `${completedCount} completed, ${pendingCount} pending` };
    } else {
      return { status: "action-needed", label: "Action Needed", reason: `${completedCount} completed, ${pendingCount} pending` };
    }
  }

  // Default status
  return { status: "warning", label: "Unknown", reason: "Status calculation not implemented" };
}

// Calculate KPIs for a log card - Operational metrics per spec
function calculateLogKPIs(logConfig, monthRows) {
  const kpis = [];

  // Therapy Pool Logs (Fisher & Softball)
  if (logConfig.id.includes("therapy-pool")) {
    const tempRange = logConfig.statusRules?.temperatureRange || { min: 98, max: 104 };
    const sanitizerRange = logConfig.statusRules?.sanitizerRange || { min: 1, max: 3 };
    const pHRange = logConfig.statusRules?.pHRange || { min: 7.2, max: 7.8 };
    const expectedChecksPerDay = logConfig.statusRules?.expectedChecksPerDay || 2;

    let inTempRange = 0;
    let inPHRange = 0;
    let inSanitizerRange = 0;
    let totalWithTemp = 0;
    let totalWithPH = 0;
    let totalWithSanitizer = 0;

    monthRows.forEach((row) => {
      // Water temperature in range
      if (row.temperature) {
        totalWithTemp++;
        const temp = Number(row.temperature);
        if (temp >= tempRange.min && temp <= tempRange.max) {
          inTempRange++;
        }
      }

      // pH in range
      if (row.pH) {
        totalWithPH++;
        const pH = Number(row.pH);
        if (pH >= pHRange.min && pH <= pHRange.max) {
          inPHRange++;
        }
      }

      // Sanitizer/ORP in range
      if (row.sanitizer) {
        totalWithSanitizer++;
        const sanitizer = Number(row.sanitizer);
        if (sanitizer >= sanitizerRange.min && sanitizer <= sanitizerRange.max) {
          inSanitizerRange++;
        }
      }
    });

    // Calculate expected checks for the month
    const month = appState.selectedMonth || getCurrentMonth();
    const { start, end } = getMonthRange(month);
    const daysInMonth = Math.ceil((end - start) / (1000 * 60 * 60 * 24));
    const expectedChecks = daysInMonth * expectedChecksPerDay;
    const actualChecks = monthRows.length;

    if (totalWithTemp > 0) {
      kpis.push({ label: "Temp in Range", value: `${Math.round((inTempRange / totalWithTemp) * 100)}`, unit: "%" });
    }
    if (totalWithPH > 0) {
      kpis.push({ label: "pH in Range", value: `${Math.round((inPHRange / totalWithPH) * 100)}`, unit: "%" });
    }
    if (totalWithSanitizer > 0) {
      kpis.push({ label: "Sanitizer in Range", value: `${Math.round((inSanitizerRange / totalWithSanitizer) * 100)}`, unit: "%" });
    }
    if (expectedChecks > 0) {
      kpis.push({ label: "Checks vs Expected", value: `${Math.round((actualChecks / expectedChecks) * 100)}`, unit: "%" });
    }

  // Game Ice Quality Report
  } else if (logConfig.id.includes("game-ice-quality")) {
    const tempRange = logConfig.statusRules?.iceTempRange || { min: 19, max: 23 }; // 23°F to 19°F (converted from -5°C to -7°C)
    const thicknessRange = logConfig.statusRules?.thicknessRange || { min: 1.0, max: 1.25 };

    let passCount = 0;
    let totalReports = 0;
    let inTempRange = 0;
    let inThicknessRange = 0;
    let totalWithTemp = 0;
    let totalWithThickness = 0;
    let sumTemp = 0;
    let issueCount = 0;

    monthRows.forEach((row) => {
      if (row.timestamp) {
        totalReports++;
        let passes = true;

        // Check temperature
        if (row.iceTemp) {
          totalWithTemp++;
          const temp = Number(row.iceTemp);
          sumTemp += temp;
          if (temp >= tempRange.min && temp <= tempRange.max) {
            inTempRange++;
          } else {
            passes = false;
          }
        }

        // Check thickness
        if (row.iceDepth || row.thickness) {
          totalWithThickness++;
          const thickness = Number(row.iceDepth || row.thickness);
          if (thickness >= thicknessRange.min && thickness <= thicknessRange.max) {
            inThicknessRange++;
          } else {
            passes = false;
          }
        }

        // Check for issues
        if (row.issues && String(row.issues).trim() !== "") {
          issueCount++;
          passes = false;
        }

        // Check surface rating (if available, assume 3+ is "good")
        if (row.surfaceRating) {
          const rating = Number(row.surfaceRating);
          if (rating < 3) {
            passes = false;
          }
        }

        if (passes) {
          passCount++;
        }
      }
    });

    kpis.push({ label: "Pass Rate", value: `${totalReports > 0 ? Math.round((passCount / totalReports) * 100) : 0}`, unit: "%" });
    if (totalWithTemp > 0) {
      const avgTemp = sumTemp / totalWithTemp;
      kpis.push({ label: "Avg Temp", value: avgTemp.toFixed(1), unit: "°F" });
      kpis.push({ label: "Temp in Range", value: `${Math.round((inTempRange / totalWithTemp) * 100)}`, unit: "%" });
    }
    if (totalWithThickness > 0) {
      kpis.push({ label: "Thickness in Range", value: `${Math.round((inThicknessRange / totalWithThickness) * 100)}`, unit: "%" });
    }
    if (issueCount > 0) {
      kpis.push({ label: "Games with Issues", value: `${issueCount}`, unit: "" });
    }

  // Practice Ice Quality Report
  } else if (logConfig.id.includes("practice-ice-quality")) {
    const tempRange = logConfig.statusRules?.iceTempRange || { min: 19, max: 23 };
    const month = appState.selectedMonth || getCurrentMonth();
    const { start, end } = getMonthRange(month);
    const daysInMonth = Math.ceil((end - start) / (1000 * 60 * 60 * 24));

    // Daily quality coverage
    const uniqueDates = new Set();
    let inTempRange = 0;
    let totalWithTemp = 0;
    let sumRating = 0;
    let ratingCount = 0;
    let goodRatingCount = 0;
    let issueCount = 0;

    monthRows.forEach((row) => {
      if (row.timestamp) {
        const date = new Date(row.timestamp);
        const dateStr = date.toISOString().split("T")[0];
        uniqueDates.add(dateStr);

        // Temperature in range
        if (row.iceTemp) {
          totalWithTemp++;
          const temp = Number(row.iceTemp);
          if (temp >= tempRange.min && temp <= tempRange.max) {
            inTempRange++;
          }
        }

        // Quality rating
        if (row.surfaceRating || row.quality) {
          let rating = 0;
          const ratingStr = String(row.surfaceRating || row.quality).toLowerCase();
          if (ratingStr.includes("excellent") || ratingStr.includes("5") || ratingStr.includes("good")) {
            rating = ratingStr.includes("excellent") || ratingStr.includes("5") ? 5 : 3;
            goodRatingCount++;
          } else if (ratingStr.includes("fair") || ratingStr.includes("3") || ratingStr.includes("2")) {
            rating = ratingStr.includes("fair") ? 3 : 2;
          } else if (ratingStr.includes("poor") || ratingStr.includes("1")) {
            rating = 1;
          } else {
            rating = Number(row.surfaceRating || row.quality) || 0;
            if (rating >= 3) goodRatingCount++;
          }
          if (rating > 0) {
            ratingCount++;
            sumRating += rating;
          }
        }

        // Issues
        if (row.issues && String(row.issues).trim() !== "") {
          issueCount++;
        }
      }
    });

    kpis.push({ label: "Daily Coverage", value: `${Math.round((uniqueDates.size / daysInMonth) * 100)}`, unit: "%" });
    if (totalWithTemp > 0) {
      kpis.push({ label: "Temp in Range", value: `${Math.round((inTempRange / totalWithTemp) * 100)}`, unit: "%" });
    }
    if (ratingCount > 0) {
      kpis.push({ label: "Good Rating", value: `${Math.round((goodRatingCount / ratingCount) * 100)}`, unit: "%" });
    }
    if (issueCount > 0) {
      kpis.push({ label: "Issues Recorded", value: `${issueCount}`, unit: "" });
    }

  // Yost Ice Depth Checks
  } else if (logConfig.id.includes("yost-ice-depth")) {
    const depthRange = logConfig.statusRules?.depthRange || { min: 1.0, max: 1.25 };
    const expectedChecksPerWeek = logConfig.statusRules?.expectedChecksPerWeek || 1;

    let inRange = 0;
    let totalMeasurements = 0;
    let sumDepth = 0;
    const checkSessions = new Map(); // Group by timestamp for variance calculation
    let maxVariance = 0;

    monthRows.forEach((row) => {
      if (row.avgDepth || (row.minDepth && row.maxDepth)) {
        const depth = row.avgDepth ? Number(row.avgDepth) : (Number(row.minDepth) + Number(row.maxDepth)) / 2;
        totalMeasurements++;
        sumDepth += depth;

        if (depth >= depthRange.min && depth <= depthRange.max) {
          inRange++;
        }

        // Track variance per check session
        if (row.timestamp) {
          const sessionKey = new Date(row.timestamp).toISOString().split("T")[0];
          if (!checkSessions.has(sessionKey)) {
            checkSessions.set(sessionKey, []);
          }
          checkSessions.get(sessionKey).push(depth);
        }

        // Calculate variance for this row if min/max available
        if (row.minDepth && row.maxDepth) {
          const variance = Number(row.maxDepth) - Number(row.minDepth);
          maxVariance = Math.max(maxVariance, variance);
        }
      }
    });

    // Calculate average variance per check session
    let avgVariance = 0;
    if (checkSessions.size > 0) {
      let totalVariance = 0;
      checkSessions.forEach((depths) => {
        if (depths.length > 1) {
          const min = Math.min(...depths);
          const max = Math.max(...depths);
          totalVariance += max - min;
        }
      });
      avgVariance = totalVariance / checkSessions.size;
    }

    const month = appState.selectedMonth || getCurrentMonth();
    const { start, end } = getMonthRange(month);
    const weeksInMonth = Math.ceil((end - start) / (1000 * 60 * 60 * 24 * 7));
    const expectedSessions = weeksInMonth * expectedChecksPerWeek;
    const actualSessions = checkSessions.size;

    kpis.push({ label: "Depth in Range", value: `${totalMeasurements > 0 ? Math.round((inRange / totalMeasurements) * 100) : 0}`, unit: "%" });
    if (totalMeasurements > 0) {
      kpis.push({ label: "Avg Depth", value: (sumDepth / totalMeasurements).toFixed(2), unit: "in" });
    }
    if (maxVariance > 0) {
      kpis.push({ label: "Max Variance", value: maxVariance.toFixed(2), unit: "in" });
    }
    if (expectedSessions > 0) {
      kpis.push({ label: "Checks vs Expected", value: `${Math.round((actualSessions / expectedSessions) * 100)}`, unit: "%" });
    }

  // Zamboni Maintenance
  } else if (logConfig.id.includes("zamboni-maintenance")) {
    let scheduledCompleted = 0;
    let scheduledTotal = 0;
    let openIssues = 0;
    const resolvedIssues = [];
    let compliantCircleChecks = 0;
    let totalCircleChecks = 0;

    monthRows.forEach((row) => {
      // Scheduled maintenance completion
      if (row.taskType) {
        const taskType = String(row.taskType).toLowerCase();
        if (taskType.includes("daily") || taskType.includes("weekly") || taskType.includes("monthly") || taskType.includes("scheduled")) {
          scheduledTotal++;
          if (row.status && (String(row.status).toLowerCase().includes("complete") || String(row.status).toLowerCase().includes("done"))) {
            scheduledCompleted++;
          }
        }
      }

      // Open issues
      if (row.issueFlag && (String(row.issueFlag).toLowerCase() === "true" || String(row.issueFlag).toLowerCase() === "yes" || row.issueFlag === true)) {
        if (!row.status || !String(row.status).toLowerCase().includes("resolve")) {
          openIssues++;
        } else {
          // Track resolved issues for time calculation
          if (row.timestamp && row.status && String(row.status).toLowerCase().includes("resolve")) {
            resolvedIssues.push({ resolvedAt: new Date(row.timestamp) });
          }
        }
      }

      // Circle check compliance (assuming fields like "lights", "blade", "water" etc.)
      const hasCircleCheckFields = row.lights !== undefined || row.blade !== undefined || row.water !== undefined;
      if (hasCircleCheckFields) {
        totalCircleChecks++;
        let allOK = true;
        if (row.lights && String(row.lights).toLowerCase() !== "ok") allOK = false;
        if (row.blade && String(row.blade).toLowerCase() !== "ok") allOK = false;
        if (row.water && String(row.water).toLowerCase() !== "ok") allOK = false;
        if (allOK) compliantCircleChecks++;
      }
    });

    // Calculate average time to resolve (simplified - would need open/resolved timestamps)
    let avgResolutionTime = 0;
    if (resolvedIssues.length > 0) {
      // This is simplified - ideally we'd track open date vs resolved date
      avgResolutionTime = resolvedIssues.length; // Placeholder
    }

    if (scheduledTotal > 0) {
      kpis.push({ label: "Maintenance Complete", value: `${Math.round((scheduledCompleted / scheduledTotal) * 100)}`, unit: "%" });
    }
    kpis.push({ label: "Open Issues", value: `${openIssues}`, unit: "" });
    if (totalCircleChecks > 0) {
      kpis.push({ label: "Circle Check OK", value: `${Math.round((compliantCircleChecks / totalCircleChecks) * 100)}`, unit: "%" });
    }

  // Turf Maintenance (Fisher & Alumni)
  } else if (logConfig.id.includes("turf")) {
    const expectedTasksPerWeek = logConfig.statusRules?.expectedTasksPerWeek || 2;
    const month = appState.selectedMonth || getCurrentMonth();
    const { start, end } = getMonthRange(month);
    const weeksInMonth = Math.ceil((end - start) / (1000 * 60 * 60 * 24 * 7));
    const expectedTasks = weeksInMonth * expectedTasksPerWeek;

    let completedTasks = 0;
    let issueCount = 0;
    let lastMaintenanceDate = null;
    let sumHardness = 0;
    let hardnessCount = 0;

    monthRows.forEach((row) => {
      if (row.timestamp) {
        const date = new Date(row.timestamp);
        if (!lastMaintenanceDate || date > lastMaintenanceDate) {
          lastMaintenanceDate = date;
        }
      }

      // Task completion
      if (row.taskType && row.status) {
        if (String(row.status).toLowerCase().includes("complete") || String(row.status).toLowerCase().includes("done")) {
          completedTasks++;
        }
      }

      // Issues
      if (row.condition) {
        const condition = String(row.condition).toLowerCase();
        if (condition.includes("issue") || condition.includes("problem") || condition.includes("damage") || condition.includes("compaction")) {
          issueCount++;
        }
      }
      if (row.notes) {
        const notes = String(row.notes).toLowerCase();
        if (notes.includes("issue") || notes.includes("problem") || notes.includes("damage") || notes.includes("compaction")) {
          issueCount++;
        }
      }

      // Hardness tests (G-max)
      if (row.hardness || row.gmax || row.gMax) {
        const hardness = Number(row.hardness || row.gmax || row.gMax);
        if (!isNaN(hardness) && hardness > 0) {
          hardnessCount++;
          sumHardness += hardness;
        }
      }
    });

    const daysSinceLast = lastMaintenanceDate
      ? Math.floor((new Date() - lastMaintenanceDate) / (1000 * 60 * 60 * 24))
      : null;

    if (expectedTasks > 0) {
      kpis.push({ label: "Tasks Complete", value: `${Math.round((completedTasks / expectedTasks) * 100)}`, unit: "%" });
    }
    if (daysSinceLast !== null) {
      kpis.push({ label: "Days Since Last", value: `${daysSinceLast}`, unit: "" });
    }
    if (issueCount > 0) {
      kpis.push({ label: "Issue Events", value: `${issueCount}`, unit: "" });
    }
    if (hardnessCount > 0) {
      const avgHardness = sumHardness / hardnessCount;
      kpis.push({ label: "Avg G-max", value: avgHardness.toFixed(0), unit: "" });
    }

  // Default fallback
  } else {
    kpis.push({ label: "Logs", value: `${monthRows.length}`, unit: "" });
  }

  return kpis;
}

// Calculate summary card KPIs
function calculateSummaryKPIs() {
  const month = appState.selectedMonth || getCurrentMonth();
  let totalLogs = 0;
  let warningCount = 0;
  let actionNeededCount = 0;
  let onTrackCount = 0;

  APP_CONFIG.logs.forEach((log) => {
    const allRows = appState.dataByLog[log.id] || [];
    const monthRows = filterByMonth(allRows, month);
    totalLogs += monthRows.length;
    const status = calculateLogStatus(log, monthRows);
    if (status.status === "warning") warningCount++;
    else if (status.status === "action-needed") actionNeededCount++;
    else if (status.status === "on-track") onTrackCount++;
  });

  return {
    totalLogs,
    onTrackCount,
    warningCount,
    actionNeededCount,
    totalSystems: APP_CONFIG.logs.length,
  };
}

function renderLogin() {
  if (!rootEl) return;
  rootEl.innerHTML = `
    <div class="app-shell">
      <div class="app-container">
        <div class="login-wrapper">
          <div class="brand-mark">Y</div>
          <div class="login-title">Yost Facilities</div>
          <div class="login-subtitle">Operations Dashboard</div>

          <form id="login-form">
            <div class="form-field">
              <label class="form-label" for="password-input">
                Access Password
              </label>
              <input
                id="password-input"
                class="text-input"
                type="password"
                autocomplete="current-password"
                placeholder="Enter shared staff password"
                required
              />
              <div class="error-text" data-error></div>
            </div>

            <button type="submit" class="primary-button">
              <span>Enter Dashboard</span>
            </button>
          </form>

          <div class="login-footnote">
            For Yost Facilities staff use only.
          </div>
        </div>
      </div>
    </div>
  `;

  const form = document.getElementById("login-form");
  if (form) {
    form.addEventListener("submit", handleLoginSubmit);
  }
}

function renderDashboard() {
  if (!rootEl) return;

  const month = appState.selectedMonth || getCurrentMonth();
  const monthOptions = getMonthOptions();
  const currentMonthLabel = monthOptions.find((opt) => opt.value === month)?.label || "Current Month";

  const actionsHtml = `
    <div class="header-meta">
      <div class="month-selector-wrapper">
        <select id="month-selector" class="month-selector">
          ${monthOptions
            .map(
              (opt) =>
                `<option value="${opt.value}" ${opt.value === month ? "selected" : ""}>${opt.label}</option>`
            )
            .join("")}
        </select>
      </div>
      <div class="flex-row">
        <button class="secondary-button" data-action="manual-refresh">
          Refresh
        </button>
        <button class="secondary-button" data-action="logout">
          Log out
        </button>
      </div>
    </div>
  `;

  // Render log cards
  const logCardsHtml = APP_CONFIG.logs
    .map((log) => {
      const allRows = appState.dataByLog[log.id] || [];
      const monthRows = filterByMonth(allRows, month);
      const status = calculateLogStatus(log, monthRows);
      const kpis = calculateLogKPIs(log, monthRows);

      const statusClass = `status-pill status-${status.status}`;
      // Show only 2-3 most important KPIs on cards
      const topKPIs = kpis.slice(0, 3);
      const kpiHtml = topKPIs
        .map(
          (kpi) => `
        <div class="card-kpi">
          <div class="card-kpi-label">${kpi.label}</div>
          <div class="card-kpi-value">${kpi.value}${kpi.unit ? ` <span class="card-kpi-unit">${kpi.unit}</span>` : ""}</div>
        </div>
      `
        )
        .join("");

      return `
        <div class="log-card" data-log-id="${log.id}">
          <div class="log-card-header">
            <div class="log-card-title">
              ${log.label}
            </div>
            <span class="${statusClass}">${status.label}</span>
          </div>
          <div class="log-card-kpis">${kpiHtml}</div>
          <div class="log-card-actions">
            <button class="card-action-button" data-action="view-details" data-log-id="${log.id}">
              Details
            </button>
          </div>
        </div>
      `;
    })
    .join("");

  // Summary card
  const summary = calculateSummaryKPIs();
  const summaryStatus =
    summary.actionNeededCount > 0
      ? "action-needed"
      : summary.warningCount > 0
      ? "warning"
      : "on-track";
  const summaryStatusLabel =
    summary.actionNeededCount > 0
      ? "Action Needed"
      : summary.warningCount > 0
      ? "Warning"
      : "On Track";

  const summaryCardHtml = `
    <div class="log-card summary-card">
      <div class="log-card-header">
        <div class="log-card-title">
          All Logs – ${currentMonthLabel}
        </div>
        <span class="status-pill status-${summaryStatus}">${summaryStatusLabel}</span>
      </div>
      <div class="log-card-kpis">
        <div class="card-kpi">
          <div class="card-kpi-label">Total Logs</div>
          <div class="card-kpi-value">${summary.totalLogs}</div>
        </div>
        <div class="card-kpi">
          <div class="card-kpi-label">On Track</div>
          <div class="card-kpi-value">${summary.onTrackCount}</div>
        </div>
        <div class="card-kpi">
          <div class="card-kpi-label">Needs Attention</div>
          <div class="card-kpi-value">${summary.warningCount + summary.actionNeededCount}</div>
        </div>
      </div>
    </div>
  `;

  // Recent logs table (all logs from selected month)
  const recentLogs = [];
  APP_CONFIG.logs.forEach((log) => {
    const allRows = appState.dataByLog[log.id] || [];
    const monthRows = filterByMonth(allRows, month);
    monthRows.slice(0, 5).forEach((row) => {
      recentLogs.push({
        logLabel: log.label,
        logId: log.id,
        timestamp: row.timestamp,
        keyFields: getKeyFieldsForLog(log, row),
        status: calculateLogStatus(log, [row]).status,
      });
    });
  });

  recentLogs.sort((a, b) => {
    const timeA = new Date(a.timestamp || 0).getTime();
    const timeB = new Date(b.timestamp || 0).getTime();
    return timeB - timeA;
  });

  const recentLogsHtml =
    recentLogs.length === 0
      ? `<tr><td colspan="4" class="logs-empty">No logs found for ${currentMonthLabel}.</td></tr>`
      : recentLogs
          .slice(0, 25)
          .map(
            (log) => `
        <tr>
          <td>${formatTimestamp(log.timestamp)}</td>
          <td>${log.logLabel}</td>
          <td>${log.keyFields}</td>
          <td><span class="status-pill status-${log.status}">${log.status === "on-track" ? "OK" : log.status === "warning" ? "Warning" : "Issue"}</span></td>
        </tr>
      `
          )
          .join("");

  const errorBanner = appState.error
    ? `<div class="error-banner">
         <strong>⚠️ Error loading data:</strong><br>
         ${appState.error}
       </div>`
    : "";

  rootEl.innerHTML = `
    <div class="app-shell">
      <div class="app-container">
        <header class="dashboard-header">
          <div class="header-left">
            <div class="header-title-group">
              <div class="header-title">Yost Facilities Dashboard</div>
              <div class="header-subtitle">
                Key facility metrics – ${currentMonthLabel}
              </div>
            </div>
          </div>
          ${actionsHtml}
        </header>

        <main class="dashboard-body">
          ${errorBanner}
          
          <section class="cards-section">
            <div class="log-cards-grid">
              ${logCardsHtml}
              ${summaryCardHtml}
            </div>
          </section>

          <section class="recent-logs-section">
            <div class="section-header">
              <div>
                <div class="section-title">Recent Activity – ${currentMonthLabel}</div>
              </div>
            </div>
            <div class="table-container">
              <table class="logs-table">
                <thead>
                  <tr>
                    <th>Date/Time</th>
                    <th>System</th>
                    <th>Key Fields</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  ${recentLogsHtml}
                </tbody>
              </table>
            </div>
          </section>
        </main>
      </div>
    </div>
  `;

  // Event listeners
  const monthSelector = rootEl.querySelector("#month-selector");
  if (monthSelector) {
    monthSelector.addEventListener("change", (e) => {
      setState({ selectedMonth: e.target.value });
    });
  }

  rootEl.querySelectorAll("[data-action='view-details']").forEach((btn) => {
    btn.addEventListener("click", () => {
      const logId = btn.getAttribute("data-log-id");
      setState({ viewingLogId: logId });
    });
  });

  const logoutBtn = rootEl.querySelector("[data-action='logout']");
  if (logoutBtn) {
    logoutBtn.addEventListener("click", handleLogout);
  }

  const refreshBtn = rootEl.querySelector("[data-action='manual-refresh']");
  if (refreshBtn) {
    refreshBtn.addEventListener("click", () => {
      refreshAllData();
    });
  }
}

function getKeyFieldsForLog(log, row) {
  if (log.id.includes("therapy-pool")) {
    return `Temp: ${row.temperature || "—"}°F, pH: ${row.pH || "—"}`;
  } else if (log.id.includes("ice-quality")) {
    return `Temp: ${row.iceTemp || "—"}°F, Rating: ${row.surfaceRating || "—"}`;
  } else if (log.id.includes("ice-depth")) {
    return `Avg: ${row.avgDepth || "—"}in`;
  } else if (log.id.includes("maintenance") || log.id.includes("turf")) {
    return `${row.taskType || "—"}: ${row.status || "—"}`;
  }
  return "—";
}

function renderLogDetail() {
  if (!rootEl) return;

  const log = APP_CONFIG.logs.find((l) => l.id === appState.viewingLogId);
  if (!log) {
    setState({ viewingLogId: null });
    return;
  }

  const month = appState.selectedMonth || getCurrentMonth();
  const monthOptions = getMonthOptions();
  const currentMonthLabel = monthOptions.find((opt) => opt.value === month)?.label || "Current Month";

  const allRows = appState.dataByLog[log.id] || [];
  const monthRows = filterByMonth(allRows, month);
  const status = calculateLogStatus(log, monthRows);
  const kpis = calculateLogKPIs(log, monthRows);

  const statusClass = `status-pill status-${status.status}`;

  const kpiTilesHtml = kpis
    .map(
      (kpi) => `
    <div class="detail-kpi-tile">
      <div class="detail-kpi-label">${kpi.label}</div>
      <div class="detail-kpi-value">${kpi.value}${kpi.unit ? ` <span class="detail-kpi-unit">${kpi.unit}</span>` : ""}</div>
    </div>
  `
    )
    .join("");

  const recentLogsHtml =
    monthRows.length === 0
      ? `<tr><td colspan="99" class="logs-empty">No logs found for ${currentMonthLabel}.</td></tr>`
      : monthRows
          .slice(0, 10)
          .map((row) => {
            const cells = Object.entries(log.columns)
              .filter(([key]) => key !== "timestamp")
              .slice(0, 5)
              .map(([key, label]) => {
                let value = row[key];
                if (value == null || value === "") value = "—";
                return `<td>${value}</td>`;
              })
              .join("");
            return `
          <tr>
            <td>${formatTimestamp(row.timestamp)}</td>
            ${cells}
          </tr>
        `;
          })
          .join("");

  const tableHeaders = `
    <th>Date/Time</th>
    ${Object.entries(log.columns)
      .filter(([key]) => key !== "timestamp")
      .slice(0, 5)
      .map(([key, label]) => `<th>${label}</th>`)
      .join("")}
  `;

  rootEl.innerHTML = `
    <div class="app-shell">
      <div class="app-container">
        <header class="dashboard-header">
          <div class="header-left">
            <div class="header-title-group">
              <div class="header-title">${log.label} – ${currentMonthLabel}</div>
              <div class="header-subtitle">
                Detailed metrics and logs
              </div>
            </div>
          </div>
          <div class="header-meta">
            <div class="month-selector-wrapper">
              <select id="detail-month-selector" class="month-selector">
                ${monthOptions
                  .map(
                    (opt) =>
                      `<option value="${opt.value}" ${opt.value === month ? "selected" : ""}>${opt.label}</option>`
                  )
                  .join("")}
              </select>
            </div>
            <div class="flex-row">
              <button class="secondary-button" data-action="back-to-dashboard">
                Back
              </button>
              <button class="secondary-button" data-action="logout">
                Log out
              </button>
            </div>
          </div>
        </header>

        <main class="dashboard-body">
          <section>
            <div class="section-header">
              <div>
                <div class="section-title">Status: <span class="${statusClass}">${status.label}</span></div>
              </div>
              ${log.sheetUrl ? `<a href="${log.sheetUrl}" target="_blank" class="secondary-button">Open Sheet</a>` : ""}
            </div>
            
            <div class="detail-kpi-tiles">
              ${kpiTilesHtml}
            </div>
          </section>

          <section>
            <div class="section-header">
              <div>
                <div class="section-title">Recent Logs</div>
              </div>
            </div>
            <div class="table-container">
              <table class="logs-table">
                <thead>
                  <tr>
                    ${tableHeaders}
                  </tr>
                </thead>
                <tbody>
                  ${recentLogsHtml}
                </tbody>
              </table>
            </div>
          </section>
        </main>
      </div>
    </div>
  `;

  // Event listeners
  const monthSelector = rootEl.querySelector("#detail-month-selector");
  if (monthSelector) {
    monthSelector.addEventListener("change", (e) => {
      setState({ selectedMonth: e.target.value });
    });
  }

  const backBtn = rootEl.querySelector("[data-action='back-to-dashboard']");
  if (backBtn) {
    backBtn.addEventListener("click", () => {
      setState({ viewingLogId: null });
    });
  }

  const logoutBtn = rootEl.querySelector("[data-action='logout']");
  if (logoutBtn) {
    logoutBtn.addEventListener("click", handleLogout);
  }
}

function renderApp() {
  if (!appState.isAuthenticated) {
    renderLogin();
  } else if (appState.viewingLogId) {
    renderLogDetail();
  } else {
    renderDashboard();
  }
}

function bootstrap() {
  loadSession();
  renderApp();
  if (appState.isAuthenticated) {
    refreshAllData();
    ensureAutoRefresh();
  }
}

window.addEventListener("DOMContentLoaded", bootstrap);
