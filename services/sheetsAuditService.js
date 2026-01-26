import { google } from "googleapis";
import * as firestoreService from "./firestoreService.js";
import { getAuthClient } from "./driveService.js"; 

// 1. CONFIGURATION: Map Log Keywords to Columns
const FEATURE_MAP = [
  { 
    id: "HR_NDA", 
    header: "HR: Uploaded NDA", 
    keywords: ["hr uploaded nda", "hr nda"] 
  },
  { 
    id: "REMINDER", 
    header: "Sys: Reminder Sent", 
    keywords: ["sent scheduled reminder", "reminder: pending"] 
  },
  { 
    id: "DASHBOARD", 
    header: "Sys: Dashboard Init", 
    keywords: ["initialized candidate dashboard", "initial status"] 
  },
  { 
    id: "DOC_NDA", 
    header: "Cand: NDA Signed", 
    keywords: ["signed nda", "nda_signed"] 
  },
  { 
    id: "DOC_AADHAAR", 
    header: "Cand: Aadhaar", 
    keywords: ["aadhaar", "uid"] 
  },
  { 
    id: "DOC_PAN", 
    header: "Cand: PAN", 
    keywords: ["pan", "pancard"] 
  },
  { 
    id: "COMPLETED", 
    header: "Flow: Docs Complete", 
    keywords: ["all documents uploaded", "submission complete"] 
  },
  { 
    id: "NOTIFIED", 
    header: "Sys: Notified Team", 
    keywords: ["notified vidya", "notified day1ai"] 
  }
];

const SPREADSHEET_ID = "1gfGESbuR5Dvs2R-9CsC98LOaoDkL9DrtGLQEF46Eois"; // <--- PASTE ID HERE
const RANGE = "Sheet1!A:J"; // Adjust based on number of columns

export const performDailyFeatureAudit = async () => {
  console.log("📊 Starting Daily Feature Audit...");
  
  // 1. Get Today's Logs
  const todayStart = new Date();
  todayStart.setHours(0, 0, 0, 0);
  const logs = await firestoreService.getSystemLogs(todayStart);

  // 2. Initialize Counts to 0
  const stats = {};
  FEATURE_MAP.forEach(f => stats[f.id] = 0);

  // 3. Analyze Logs
  logs.forEach(log => {
    const eventMsg = (log.event || "").toLowerCase();
    
    FEATURE_MAP.forEach(feature => {
      // Check if log contains any keyword for this feature
      if (feature.keywords.some(k => eventMsg.includes(k))) {
        stats[feature.id]++;
      }
    });
  });

  // 4. Prepare Row Data
  const rowData = [
    new Date().toLocaleDateString(), // Col A: Date
    logs.length,                     // Col B: Total Logs
    ...FEATURE_MAP.map(f => stats[f.id]) // Col C+: Specific Features
  ];

  // 5. Write to Google Sheet
  try {
    const auth = getAuthClient(); 
    const sheets = google.sheets({ version: "v4", auth });

    await sheets.spreadsheets.values.append({
      spreadsheetId: SPREADSHEET_ID,
      range: RANGE,
      valueInputOption: "USER_ENTERED",
      resource: { values: [rowData] },
    });

    console.log("✅ Feature Audit saved to Google Sheets.");
    
    // Log unused features to console for quick check
    const unused = FEATURE_MAP.filter(f => stats[f.id] === 0).map(f => f.header);
    if(unused.length > 0) console.log("📉 Unused Features Today:", unused.join(", "));

  } catch (error) {
    console.error("❌ Google Sheet Audit Error:", error.message);
    console.error("👉 Hint: Did you add 'https://www.googleapis.com/auth/spreadsheets' to your scopes?");
  }
};