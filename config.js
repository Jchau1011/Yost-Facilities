// Configuration for Yost Facilities Dashboard
// Supports 8 log types plus a summary card, with month-based filtering

export const APP_CONFIG = {
  // Hardcoded shared password for the simple login gate.
  loginPassword: "yost-ice-2025",

  // How often to refresh data (in milliseconds)
  refreshIntervalMs: 3 * 60 * 1000, // 3 minutes

  // List of log types that drive the dashboard
  logs: [
    {
      id: "fisher-therapy-pool",
      label: "Fisher Therapy Pool",
      icon: "💧",
      sheetJsonUrl: null, // Set to your Google Apps Script URL
      sheetUrl: null, // Set to your Google Sheet URL
      // Column mappings: keys used by the dashboard -> column header in the Sheet
      columns: {
        timestamp: "Timestamp",
        temperature: "Temperature",
        sanitizer: "Sanitizer Level",
        pH: "pH",
        notes: "Notes",
      },
      // Status calculation rules
      statusRules: {
        temperatureRange: { min: 98, max: 104 }, // °F
        sanitizerRange: { min: 1, max: 3 }, // ORP 650-750 mV or equivalent chlorine ppm
        pHRange: { min: 7.2, max: 7.8 },
        expectedChecksPerDay: 2, // Expected checks per day
        onTrackThreshold: 0.90, // 90% in range
        warningThreshold: 0.75, // 75% in range
      },
    },
    {
      id: "softball-therapy-pool",
      label: "Softball Therapy Pool",
      icon: "💧",
      sheetJsonUrl: null,
      sheetUrl: null,
      columns: {
        timestamp: "Timestamp",
        temperature: "Temperature",
        sanitizer: "Sanitizer Level",
        pH: "pH",
        notes: "Notes",
      },
      statusRules: {
        temperatureRange: { min: 98, max: 104 },
        sanitizerRange: { min: 1, max: 3 },
        pHRange: { min: 7.2, max: 7.8 },
        expectedChecksPerDay: 2,
        onTrackThreshold: 0.90,
        warningThreshold: 0.75,
      },
    },
    {
      id: "game-ice-quality",
      label: "Game Ice Quality",
      icon: "❄️",
      sheetJsonUrl: null,
      sheetUrl: null,
      columns: {
        timestamp: "Timestamp",
        iceTemp: "Ice Temperature",
        iceDepth: "Ice Depth",
        thickness: "Thickness",
        hardness: "Hardness",
        surfaceRating: "Surface Rating",
        quality: "Quality",
        issues: "Issues",
        notes: "Notes",
      },
      statusRules: {
        iceTempRange: { min: 19, max: 23 }, // °F (23°F to 19°F, equivalent to -5°C to -7°C)
        thicknessRange: { min: 1.0, max: 1.25 }, // inches
        onTrackThreshold: 0.90,
        warningThreshold: 0.80,
      },
    },
    {
      id: "practice-ice-quality",
      label: "Practice Ice Quality",
      icon: "❄️",
      sheetJsonUrl: null,
      sheetUrl: null,
      columns: {
        timestamp: "Timestamp",
        iceTemp: "Ice Temperature",
        hardness: "Hardness",
        surfaceRating: "Surface Rating",
        quality: "Quality",
        issues: "Issues",
        notes: "Notes",
      },
      statusRules: {
        iceTempRange: { min: 19, max: 23 }, // °F
        onTrackThreshold: 0.90,
        warningThreshold: 0.80,
      },
    },
    {
      id: "yost-ice-depth",
      label: "Yost Ice Depth",
      icon: "📏",
      sheetJsonUrl: null,
      sheetUrl: null,
      columns: {
        timestamp: "Timestamp",
        minDepth: "Min Depth",
        maxDepth: "Max Depth",
        avgDepth: "Average Depth",
        location: "Location",
        notes: "Notes",
      },
      statusRules: {
        depthRange: { min: 1.0, max: 1.25 }, // inches
        expectedChecksPerWeek: 1, // Expected depth checks per week
        onTrackThreshold: 0.95,
        warningThreshold: 0.80,
      },
    },
    {
      id: "zamboni-maintenance",
      label: "Zamboni Maintenance",
      icon: "🔧",
      sheetJsonUrl: null,
      sheetUrl: null,
      columns: {
        timestamp: "Timestamp",
        taskType: "Task Type",
        status: "Status",
        notes: "Notes",
        issueFlag: "Issue Flag",
        lights: "Lights",
        blade: "Blade",
        water: "Water",
      },
      statusRules: {
        onTrackThreshold: 0.90,
        warningThreshold: 0.75,
      },
    },
    {
      id: "fisher-turf",
      label: "Fisher Artificial Turf",
      icon: "🌱",
      sheetJsonUrl: null,
      sheetUrl: null,
      columns: {
        timestamp: "Timestamp",
        taskType: "Task Type",
        status: "Status",
        condition: "Condition",
        notes: "Notes",
        hardness: "Hardness",
        gmax: "G-max",
        gMax: "G-Max",
      },
      statusRules: {
        expectedTasksPerWeek: 2, // Expected maintenance tasks per week
        onTrackThreshold: 0.90,
        warningThreshold: 0.75,
      },
    },
    {
      id: "alumni-turf",
      label: "Alumni Artificial Turf",
      icon: "🌱",
      sheetJsonUrl: null,
      sheetUrl: null,
      columns: {
        timestamp: "Timestamp",
        taskType: "Task Type",
        status: "Status",
        condition: "Condition",
        notes: "Notes",
        hardness: "Hardness",
        gmax: "G-max",
        gMax: "G-Max",
      },
      statusRules: {
        expectedTasksPerWeek: 2, // Expected maintenance tasks per week
        onTrackThreshold: 0.90,
        warningThreshold: 0.75,
      },
    },
  ],
};

