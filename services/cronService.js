import cron from "node-cron";
import * as firestoreService from "./firestoreService.js";
import * as driveService from "./driveService.js";
import * as gmailService from "./gmailService.js";
import { buildCandidateDashboardHtml } from "./provisionalOfferBuilder.js";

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
  // Checks for HR NDA Uploads & Candidate Document Completion
  // ------------------------------------------------------------------
  cron.schedule("* * * * *", async () => {
    try {
      const candidates = await firestoreService.getAllCandidates();
      
      for (const candidate of candidates) {
        // Skip if onboarded or no folder
        if (!candidate.driveFolderId || candidate.status === "Onboarded") continue;

        // A. If waiting for HR to upload the NDA Template
        if (candidate.status === "Waiting for HR NDA") {
           await checkHRUpload(candidate);
        } 
        
        // B. If waiting for Candidate to upload docs (Check for completion, NO REMINDERS here)
        else if (candidate.status === "NDA & Docs Pending" || candidate.status === "Docs Partially Uploaded") {
           await processCandidateVerification(candidate, false); // false = Do not send reminder
        }
      }
    } catch (error) { console.error("❌ Minute Cron Error:", error.message); }
  });

  // ------------------------------------------------------------------
  // 2. HOURLY CHECK (REMINDERS ONLY)
  // Sends email reminders at 10 AM and 2 PM
  // ------------------------------------------------------------------
  cron.schedule("0 * * * *", async () => {
    const currentHour = new Date().getHours(); 
    try {
      const candidates = await firestoreService.getAllCandidates();
      for (const candidate of candidates) {
        if (!candidate.driveFolderId || candidate.status === "Onboarded") continue;

        const schedule = candidate.reminderTimes || [10, 14];
        
        // If it is reminder time, check status and send mail if needed
        if (schedule.includes(currentHour)) {
          if (candidate.status === "NDA & Docs Pending" || candidate.status === "Docs Partially Uploaded") {
             await processCandidateVerification(candidate, true); // true = Send reminder if incomplete
          }
        }
      }
    } catch (error) { console.error("❌ Hourly Reminder Cron Error:", error.message); }
  });

  // ------------------------------------------------------------------
  // 3. DAILY 24h SUMMARY REPORT TO ANISH
  // ------------------------------------------------------------------
  cron.schedule("59 23 * * *", async () => {
    try {
      const todayStart = new Date();
      todayStart.setHours(0,0,0,0);
      
      const allLogs = await firestoreService.getSystemLogs(todayStart);
      const candidates = await firestoreService.getAllCandidates();

      // Metrics
      const emailsSent = allLogs.filter(l => l.event.toLowerCase().includes("sent") || l.event.toLowerCase().includes("mail")).length;
      const docsUploaded = allLogs.filter(l => l.event.toLowerCase().includes("upload")).length;
      const statusChanges = allLogs.filter(l => l.event.includes("Status changed")).length;

      let reportHtml = `
        <div style="font-family: Arial;">
        <h2>Daily Onboarding Activity Report</h2>
        <p><b>Date:</b> ${new Date().toLocaleDateString()}</p>
        
        <div style="background:#e8f0fe; padding:15px; border-radius:5px; margin-bottom:20px;">
            <h3 style="color:#1967d2; margin-top:0;">Feature Usage Summary (Today)</h3>
            <ul>
                <li><b>Emails/Reminders Sent:</b> ${emailsSent}</li>
                <li><b>Documents Detected/Uploaded:</b> ${docsUploaded}</li>
                <li><b>Workflow Status Changes:</b> ${statusChanges}</li>
                <li><b>Active Candidates Monitored:</b> ${candidates.filter(c => c.status !== 'Onboarded').length}</li>
            </ul>
        </div>

        <h3>Candidate Status Snapshot</h3>
        <table border="1" style="border-collapse:collapse; width:100%;">
        <tr style="background:#f2f2f2;"><th>Candidate</th><th>Status</th><th>Last Activity (Today)</th></tr>`;

      candidates.forEach(c => {
        const lastLog = c.log ? c.log[c.log.length - 1] : { event: "No activity", timestamp: "" };
        if(c.status !== "Onboarded" || new Date(lastLog.timestamp) > todayStart) {
            reportHtml += `<tr>
            <td>${c.name}</td>
            <td>${c.status}</td>
            <td>${lastLog.event}</td>
            </tr>`;
        }
      });
      reportHtml += `</table></div>`;

      await gmailService.sendMail({
        to: "anish@mainstreamtek.com",
        subject: `Daily Feature Usage Log - ${new Date().toLocaleDateString()}`,
        html: reportHtml,
        skipCc: true
      });
    } catch (err) { console.error("Report Error:", err); }
  });
};

// ------------------------------------------------------------------
// HELPER FUNCTIONS
// ------------------------------------------------------------------

async function checkHRUpload(candidate) {
    const files = await driveService.listPdfFiles(candidate.driveFolderId);
    // Look for NDA (case insensitive) but ignore "signed" ones
    const ndaFromHR = files.find(f => f.name.toLowerCase().includes("nda") && !f.name.toLowerCase().includes("signed"));
    
    if (ndaFromHR) {
      console.log(`✅ NDA Template found for ${candidate.name}. Advancing status.`);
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
  const files = await driveService.listPdfFiles(candidate.driveFolderId);
  let docStatus = JSON.parse(JSON.stringify(candidate.docStatus || {}));
  let pendingCount = 0;
  let totalDocs = Object.keys(REQUIRED_DOCS_CONFIG).length;
  let uploadedCount = 0;

  // 1. Sync Drive State with DB
  for (const [key, config] of Object.entries(REQUIRED_DOCS_CONFIG)) {
    if (!docStatus[key]) docStatus[key] = { name: config.name, uploaded: false, verified: false };
    
    const found = files.some(f => config.keys.some(k => f.name.toLowerCase().includes(k)));
    docStatus[key].uploaded = found;
    
    if (found) uploadedCount++;
    if (!found) pendingCount++;
  }

  await firestoreService.updateCandidate(candidate.id, { docStatus });

  // 2. CHECK FOR COMPLETION (Triggers immediately in Minute Cron)
  if (uploadedCount === totalDocs && pendingCount === 0) {
      if (!candidate.docsSubmissionNotified) {
          console.log(`🚀 All docs uploaded for ${candidate.name}. Notifying Vidya & Day1AI.`);
          
          await gmailService.sendMail({
              to: "vidya.rajesh@mainstreamtek.com, day1ai@mainstreamtek.com",
              subject: `ACTION: Documents Submitted by ${candidate.name}`,
              html: `
                <h3>Candidate Document Submission Complete</h3>
                <p><b>Candidate:</b> ${candidate.name}</p>
                <p><b>Status:</b> All required documents have been detected in the Drive folder.</p>
                <p>Please review and verify the documents.</p>
                <p><a href="${candidate.driveFolderWebViewLink}">Open Drive Folder</a></p>
              `,
              skipCc: true
          });

          await firestoreService.updateCandidate(candidate.id, { 
              docsSubmissionNotified: true,
              status: "Verification Pending"
          });
          await firestoreService.addLog(candidate.id, "All documents uploaded. Notified Vidya & Day1AI.");
      }
      return; // Stop here
  }

  // 3. SEND REMINDER (Only triggers if sendReminder flag is true - Hourly Cron)
  if (sendReminder && pendingCount > 0) {
     const lastReminder = candidate.lastDocReminderAt ? new Date(candidate.lastDocReminderAt) : new Date(0);
     const diffMins = (new Date() - lastReminder) / 1000 / 60;

     // Debounce: Ensure we don't spam if cron triggers twice
     if (diffMins > 60) {
        console.log(`⏳ Sending reminder to ${candidate.name} (${pendingCount} pending).`);
        await gmailService.sendMail({
            to: candidate.email,
            subject: "Reminder: Pending Onboarding Documents - Mainstreamtek",
            html: buildCandidateDashboardHtml(candidate, docStatus),
            skipCc: true
        });
        await firestoreService.updateCandidate(candidate.id, { 
            status: "Docs Partially Uploaded",
            lastDocReminderAt: new Date().toISOString() 
        });
        await firestoreService.addLog(candidate.id, `Sent scheduled reminder (${pendingCount} docs pending)`);
     }
  }
}