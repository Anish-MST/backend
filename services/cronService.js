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
  console.log(`⏰ Cron Job Active: Monitoring HR Uploads & Candidate Reminders.`);

  // 1. FAST CHECK (EVERY MINUTE) - CHECKS FOR HR DOCS & UPDATES STATUS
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

  // 2. HOURLY CHECK (REMINDERS ONLY)
  cron.schedule("0 * * * *", async () => {
    try {
      const now = new Date();
      const istDateString = now.toLocaleString("en-US", { timeZone: "Asia/Kolkata" });
      const istDate = new Date(istDateString);
      const currentHour = istDate.getHours();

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

  // 3. DAILY AUDIT REPORT
  cron.schedule("59 23 * * *", async () => {
    try {
      await performDailyFeatureAudit();
    } catch (err) { console.error("Report Error:", err); }
  });
};

// ------------------------------------------------------------------
// HELPER FUNCTIONS
// ------------------------------------------------------------------

/**
 * UPDATED: Checks for NDA + Beeline Excel + PF/HR Excel
 * and sends email with all 3 attachments.
 */
async function checkHRUpload(candidate) {
    // Fetches all files (assuming driveService.listFiles returns non-PDFs too)
    // If not, use drive.files.list via driveService to get everything
    const files = await driveService.listFiles(candidate.driveFolderId); 
    
    // 1. Find the 3 required documents
    const ndaFile = files.find(f => f.name.toLowerCase().includes("nda") && !f.name.toLowerCase().includes("signed"));
    const beelineFile = files.find(f => f.name.toLowerCase().includes("beeline") && (f.name.endsWith(".xlsx") || f.name.endsWith(".xls")));
    const pfFile = files.find(f => (f.name.toLowerCase().includes("pf") || f.name.toLowerCase().includes("hr")) && (f.name.endsWith(".xlsx") || f.name.endsWith(".xls")));
    
    // Only proceed if ALL 3 files are present
    if (ndaFile && beelineFile && pfFile) {
      console.log(`✅ All HR docs found for ${candidate.name}. Downloading & Sending...`);
      
      try {
        // Download files to buffer
        // Note: You may need to ensure `driveService.getFileBuffer` exists or implement it using google drive stream
        const ndaBuffer = await driveService.getFileBuffer(ndaFile.id);
        const beelineBuffer = await driveService.getFileBuffer(beelineFile.id);
        const pfBuffer = await driveService.getFileBuffer(pfFile.id);

        const attachments = [
          { name: ndaFile.name, buffer: ndaBuffer },
          { name: beelineFile.name, buffer: beelineBuffer },
          { name: pfFile.name, buffer: pfBuffer }
        ];

        // Initialize Doc Status
        const initialStatus = {};
        Object.keys(REQUIRED_DOCS_CONFIG).forEach(key => {
          initialStatus[key] = { name: REQUIRED_DOCS_CONFIG[key].name, uploaded: false, verified: false };
        });
        
        await firestoreService.updateCandidate(candidate.id, {
          status: "NDA & Docs Pending",
          docStatus: initialStatus,
          lastDocReminderAt: new Date().toISOString()
        });

        const emailBody = `
          <h3>Action Required: Onboarding Documents</h3>
          <p>Dear ${candidate.name},</p>
          <p>Please find attached the following documents required for your onboarding:</p>
          <ol>
            <li><strong>Non-Disclosure Agreement (NDA):</strong> Please sign and upload the scanned copy.</li>
            <li><strong>Beeline Details Sheet:</strong> Please fill in the Excel file and upload it.</li>
            <li><strong>PF & HR Format Sheet:</strong> Please fill in the Excel file and upload it.</li>
          </ol>
          <p>You can upload the signed NDA, filled Excel sheets, and other required documents (Aadhaar, PAN, etc.) to your secure folder here:</p>
          <p><a href="${candidate.driveFolderWebViewLink}" style="background-color: #007bff; color: white; padding: 10px 15px; text-decoration: none; border-radius: 5px;">Upload Documents</a></p>
          <p>Thank you,<br>HR Team</p>
        `;
        
        // Send email with all 3 attachments
        await gmailService.sendMailWithAttachments({
          to: candidate.email,
          subject: "Action Required: NDA & Onboarding Forms - Mainstreamtek",
          body: emailBody,
          attachments: attachments
        });
        
        await firestoreService.addLog(candidate.id, "Sent NDA, Beeline & PF sheets to candidate.");
      } catch (err) {
        console.error(`Error downloading/sending files for ${candidate.name}:`, err);
      }
    }
}

async function processCandidateVerification(candidate, sendReminder = false) {
  try {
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

    if (sendReminder && pendingCount > 0) {
       const lastReminder = candidate.lastDocReminderAt ? new Date(candidate.lastDocReminderAt) : new Date(0);
       const now = new Date();
       const diffMins = (now - lastReminder) / 1000 / 60;

       if (diffMins > 45) {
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
       }
    }
  } catch (err) {
    console.error(`Error in processCandidateVerification for ${candidate.name}:`, err);
  }
}