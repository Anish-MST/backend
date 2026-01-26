import cron from "node-cron";
import * as firestoreService from "./firestoreService.js";
import * as driveService from "./driveService.js";
import * as gmailService from "./gmailService.js";
import { buildCandidateDashboardHtml } from "./provisionalOfferBuilder.js";
import { performDailyFeatureAudit } from "./sheetsAuditService.js"; // <--- IMPORT THIS

const REQUIRED_DOCS_CONFIG = {
  nda: { name: "Signed NDA", keys: ["signed nda", "signed_nda", "nda_signed"] },
  aadhaar: { name: "Aadhaar Card", keys: ["aadhaar", "adhar", "uid"] },
  pan: { name: "PAN Card", keys: ["pan", "pancard"] },
  education: { name: "Education Certificate", keys: ["education", "degree", "mark", "certificate"] },
  photo: { name: "Passport Photo", keys: ["photo", "passport", "selfie"] }
};

export const initDocumentReminderCron = () => {
  console.log(`⏰ Cron Job Active: Monitoring NDA uploads (Every Minute) & Reminders (10am/2pm).`);

  // ------------------------------------------------------------------
  // 1. FAST CHECK (EVERY MINUTE)
  // ------------------------------------------------------------------
  cron.schedule("* * * * *", async () => {
    try {
      const candidates = await firestoreService.getAllCandidates();
      
      for (const candidate of candidates) {
        if (!candidate.driveFolderId || candidate.status === "Onboarded") continue;

        if (candidate.status === "Waiting for HR NDA") {
           await checkHRUpload(candidate);
        } else if (candidate.status === "NDA & Docs Pending" || candidate.status === "Docs Partially Uploaded") {
           await processCandidateVerification(candidate, false); 
        }
      }
    } catch (error) { console.error("❌ Minute Cron Error:", error.message); }
  });

  // ------------------------------------------------------------------
  // 2. HOURLY CHECK (REMINDERS ONLY)
  // ------------------------------------------------------------------
  cron.schedule("0 * * * *", async () => {
    const currentHour = new Date().getHours(); 
    try {
      const candidates = await firestoreService.getAllCandidates();
      for (const candidate of candidates) {
        if (!candidate.driveFolderId || candidate.status === "Onboarded") continue;

        const schedule = candidate.reminderTimes || [10, 14];
        if (schedule.includes(currentHour)) {
          if (candidate.status === "NDA & Docs Pending" || candidate.status === "Docs Partially Uploaded") {
             await processCandidateVerification(candidate, true); 
          }
        }
      }
    } catch (error) { console.error("❌ Hourly Reminder Cron Error:", error.message); }
  });

  // ------------------------------------------------------------------
  // 3. DAILY AUDIT REPORT (UPDATED - NO EMAIL)
  // ------------------------------------------------------------------
  cron.schedule("59 23 * * *", async () => {
    try {
      // Instead of emailing Anish, we log usage to Google Sheets
      await performDailyFeatureAudit();
    } catch (err) { console.error("Report Error:", err); }
  });
};

// ------------------------------------------------------------------
// HELPER FUNCTIONS (Unchanged)
// ------------------------------------------------------------------

async function checkHRUpload(candidate) {
    const files = await driveService.listPdfFiles(candidate.driveFolderId);
    const ndaFromHR = files.find(f => f.name.toLowerCase().includes("nda") && !f.name.toLowerCase().includes("signed"));
    
    if (ndaFromHR) {
      console.log(`✅ NDA Template found for ${candidate.name}.`);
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
      // This log is crucial for the audit service to detect usage:
      await firestoreService.addLog(candidate.id, "HR uploaded NDA. Initialized candidate dashboard.");
    }
}

async function processCandidateVerification(candidate, sendReminder = false) {
  const files = await driveService.listPdfFiles(candidate.driveFolderId);
  let docStatus = JSON.parse(JSON.stringify(candidate.docStatus || {}));
  let pendingCount = 0;
  let totalDocs = Object.keys(REQUIRED_DOCS_CONFIG).length;
  let uploadedCount = 0;

  for (const [key, config] of Object.entries(REQUIRED_DOCS_CONFIG)) {
    if (!docStatus[key]) docStatus[key] = { name: config.name, uploaded: false, verified: false };
    const found = files.some(f => config.keys.some(k => f.name.toLowerCase().includes(k)));
    docStatus[key].uploaded = found;
    if (found) uploadedCount++;
    if (!found) pendingCount++;
  }

  await firestoreService.updateCandidate(candidate.id, { docStatus });

  if (uploadedCount === totalDocs && pendingCount === 0) {
      if (!candidate.docsSubmissionNotified) {
          console.log(`🚀 All docs uploaded for ${candidate.name}.`);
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
          // Audit Log Trigger:
          await firestoreService.addLog(candidate.id, "All documents uploaded. Notified Vidya & Day1AI.");
      }
      return; 
  }

  if (sendReminder && pendingCount > 0) {
     const lastReminder = candidate.lastDocReminderAt ? new Date(candidate.lastDocReminderAt) : new Date(0);
     const diffMins = (new Date() - lastReminder) / 1000 / 60;

     if (diffMins > 60) {
        console.log(`⏳ Sending reminder to ${candidate.name}.`);
        await gmailService.sendMail({
            to: candidate.email,
            subject: "Reminder: Pending Onboarding Documents",
            html: buildCandidateDashboardHtml(candidate, docStatus),
            skipCc: true
        });
        await firestoreService.updateCandidate(candidate.id, { 
            status: "Docs Partially Uploaded",
            lastDocReminderAt: new Date().toISOString() 
        });
        // Audit Log Trigger:
        await firestoreService.addLog(candidate.id, `Sent scheduled reminder (${pendingCount} docs pending)`);
     }
  }
}