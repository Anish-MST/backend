import cron from "node-cron";
import * as firestoreService from "./firestoreService.js";
import * as driveService from "./driveService.js";
import * as gmailService from "./gmailService.js";
import { buildCandidateDashboardHtml } from "./provisionalOfferBuilder.js";
import { performDailyFeatureAudit } from "./sheetsAuditService.js";

const REQUIRED_DOCS_CONFIG = {
  nda: { name: "Signed NDA", keys: ["signed nda", "signed_nda", "nda_signed"] },
  aadhaar: { name: "Aadhaar Card", keys: ["aadhaar", "adhar", "uid"] },
  pan: { name: "PAN Card", keys: ["pan", "pancard"] },
  education: { name: "Education Certificate", keys: ["education", "degree", "mark", "certificate"] },
  photo: { name: "Passport Photo", keys: ["photo", "passport", "selfie"] }
};

export const initDocumentReminderCron = () => {
  console.log(`⏰ Cron Job Active: Monitoring NDA uploads (Every Minute) & Reminders (10am/2pm IST).`);

  // ------------------------------------------------------------------
  // 1. FAST CHECK (EVERY MINUTE) - UPDATES STATUS ONLY
  // ------------------------------------------------------------------
  cron.schedule("* * * * *", async () => {
    try {
      const candidates = await firestoreService.getAllCandidates();
      
      for (const candidate of candidates) {
        if (!candidate.driveFolderId || candidate.status === "Onboarded") continue;

        if (candidate.status === "Waiting for HR NDA") {
           await checkHRUpload(candidate);
        } else if (candidate.status === "NDA & Docs Pending" || candidate.status === "Docs Partially Uploaded") {
           // 'false' means: Check for files, update DB, but DO NOT send email
           await processCandidateVerification(candidate, false); 
        }
      }
    } catch (error) { console.error("❌ Minute Cron Error:", error.message); }
  });

  // ------------------------------------------------------------------
  // 2. HOURLY CHECK (REMINDERS ONLY) - SENDS EMAILS
  // ------------------------------------------------------------------
  cron.schedule("0 * * * *", async () => {
    try {
      // 1. FORCE CONVERSION TO IST (Asia/Kolkata)
      // This ensures 10 AM is 10 AM, even if your server is in the US or UK.
      const now = new Date();
      const istDateString = now.toLocaleString("en-US", { timeZone: "Asia/Kolkata" });
      const istDate = new Date(istDateString);
      const currentHour = istDate.getHours();

      console.log(`⏳ Hourly Cron Triggered. Server Time: ${now.toISOString()} | IST Hour: ${currentHour}`);

      const candidates = await firestoreService.getAllCandidates();
      
      for (const candidate of candidates) {
        // Skip if onboarded or no folder
        if (!candidate.driveFolderId || candidate.status === "Onboarded") continue;

        const schedule = candidate.reminderTimes || [10, 14]; // Default 10 AM and 2 PM

        // 2. CHECK SCHEDULE MATCH
        if (schedule.includes(currentHour)) {
          console.log(`👉 Schedule matched for ${candidate.name} (Hour: ${currentHour}). Checking status...`);

          if (candidate.status === "NDA & Docs Pending" || candidate.status === "Docs Partially Uploaded") {
             // 'true' means: Send the email if docs are missing
             await processCandidateVerification(candidate, true); 
          } else {
             console.log(`   Skipped ${candidate.name}: Status is '${candidate.status}' (Not pending).`);
          }
        } else {
            // Uncomment this line if you want to see why it skipped in logs:
            // console.log(`   Skipped ${candidate.name}: Current IST hour ${currentHour} not in [${schedule}]`);
        }
      }
    } catch (error) { console.error("❌ Hourly Reminder Cron Error:", error.message); }
  });

  // ------------------------------------------------------------------
  // 3. DAILY AUDIT REPORT
  // ------------------------------------------------------------------
  cron.schedule("59 23 * * *", async () => {
    try {
      await performDailyFeatureAudit();
    } catch (err) { console.error("Report Error:", err); }
  });
};

// ------------------------------------------------------------------
// HELPER FUNCTIONS
// ------------------------------------------------------------------

async function checkHRUpload(candidate) {
    const files = await driveService.listPdfFiles(candidate.driveFolderId);
    // Look for a file with "nda" but NOT "signed"
    const ndaFromHR = files.find(f => f.name.toLowerCase().includes("nda") && !f.name.toLowerCase().includes("signed"));
    
    if (ndaFromHR) {
      console.log(`✅ NDA Template found for ${candidate.name}. Initializing Dashboard.`);
      const initialStatus = {};
      Object.keys(REQUIRED_DOCS_CONFIG).forEach(key => {
        initialStatus[key] = { name: REQUIRED_DOCS_CONFIG[key].name, uploaded: false, verified: false };
      });
      
      await firestoreService.updateCandidate(candidate.id, {
        status: "NDA & Docs Pending",
        docStatus: initialStatus,
        lastDocReminderAt: new Date().toISOString()
      });
      
      await gmailService.sendMail({
        to: candidate.email,
        subject: "Action Required: NDA & Document Submission - Mainstreamtek",
        html: buildCandidateDashboardHtml(candidate, initialStatus)
      });
      
      await firestoreService.addLog(candidate.id, "HR uploaded NDA. Initialized candidate dashboard.");
    }
}

async function processCandidateVerification(candidate, sendReminder = false) {
  try {
    const files = await driveService.listPdfFiles(candidate.driveFolderId);
    let docStatus = JSON.parse(JSON.stringify(candidate.docStatus || {}));
    let pendingCount = 0;
    let totalDocs = Object.keys(REQUIRED_DOCS_CONFIG).length;
    let uploadedCount = 0;

    // Check files
    for (const [key, config] of Object.entries(REQUIRED_DOCS_CONFIG)) {
      if (!docStatus[key]) docStatus[key] = { name: config.name, uploaded: false, verified: false };
      const found = files.some(f => config.keys.some(k => f.name.toLowerCase().includes(k)));
      docStatus[key].uploaded = found;
      if (found) uploadedCount++;
      if (!found) pendingCount++;
    }

    // Always update DB with latest file status
    await firestoreService.updateCandidate(candidate.id, { docStatus });

    // 1. COMPLETION CHECK
    if (uploadedCount === totalDocs && pendingCount === 0) {
        if (!candidate.docsSubmissionNotified) {
            console.log(`🚀 All docs uploaded for ${candidate.name}. Notifying HR.`);
            await gmailService.sendMail({
                to: "vidya.rajesh@mainstreamtek.com, day1ai@mainstreamtek.com",
                subject: `ACTION: Documents Submitted by ${candidate.name}`,
                html: `<h3>Candidate Document Submission Complete</h3><p>Review required.</p>`,
                skipCc: true
            });
            await firestoreService.updateCandidate(candidate.id, { 
                docsSubmissionNotified: true,
                status: "Verification Pending"
            });
            await firestoreService.addLog(candidate.id, "All documents uploaded. Notified Vidya & Day1AI.");
        }
        return; 
    }

    // 2. REMINDER EMAIL LOGIC
    if (sendReminder && pendingCount > 0) {
       const lastReminder = candidate.lastDocReminderAt ? new Date(candidate.lastDocReminderAt) : new Date(0);
       const now = new Date();
       const diffMins = (now - lastReminder) / 1000 / 60;

       // Ensure we don't spam. Only send if > 45 mins since last email.
       if (diffMins > 45) {
          console.log(`📧 Sending Reminder to ${candidate.name} (Pending: ${pendingCount})`);
          
          await gmailService.sendMail({
              to: candidate.email,
              subject: "Reminder: Pending Onboarding Documents",
              html: buildCandidateDashboardHtml(candidate, docStatus),
              skipCc: true
          });

          await firestoreService.updateCandidate(candidate.id, { 
              status: "Docs Partially Uploaded",
              lastDocReminderAt: now.toISOString() 
          });
          
          await firestoreService.addLog(candidate.id, `Sent scheduled reminder (${pendingCount} docs pending)`);
       } else {
          console.log(`⏳ Skipped email for ${candidate.name}: Last email sent ${Math.round(diffMins)} mins ago.`);
       }
    }
  } catch (err) {
    console.error(`Error in processCandidateVerification for ${candidate.name}:`, err);
  }
}