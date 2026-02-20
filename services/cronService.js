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
 * and sends email with all 3 attachments and detailed instructions.
 */
async function checkHRUpload(candidate) {
    // Fetches all files 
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
          <div style="font-family: Arial, sans-serif; color: #333; line-height: 1.6;">
            <h3>Action Required: Submission of Onboarding Documents</h3>
            <p>Dear ${candidate.name},</p>
            <p>Welcome to the onboarding process! To proceed with your verification, please complete the steps below.</p>
            
            <p style="background-color: #f8f9fa; padding: 10px; border-left: 4px solid #0056b3;">
              <strong>⚠️ Important:</strong> Please ensure all uploaded documents are in <strong>PDF format</strong>.
            </p>

            <h4>Step 1: Action Required on Attached Files</h4>
            <p>We have attached three files to this email. Please download and action them as follows:</p>
            <ul>
              <li><strong>Non-Disclosure Agreement (NDA):</strong> Print, Sign, Scan, and upload as a <strong>PDF</strong>.</li>
              <li><strong>Beeline Details Sheet:</strong> Fill in the required details and upload the file.</li>
              <li><strong>PF & HR Format Sheet:</strong> Fill in the required details and upload the file.</li>
            </ul>

            <h4>Step 2: Mandatory Documents to Upload</h4>
            <p>Please gather and upload clear copies of the following documents. These <strong>must be in PDF format</strong>:</p>
            <ul>
              <li><strong>Aadhaar Card</strong> (Front & Back combined in one PDF)</li>
              <li><strong>PAN Card</strong></li>
              <li><strong>Educational Certificates</strong> (Highest Degree / Consolidated Marksheet)</li>
              <li><strong>Passport Size Photograph</strong> (PDF or High-quality Image)</li>
            </ul>

            <h4>Step 3: Where to Upload</h4>
            <p>Please upload all the documents (Signed NDA, Filled Excels, and Personal Docs) to your secure folder link below:</p>
            
            <p style="margin: 20px 0;">
              <a href="${candidate.driveFolderWebViewLink}" style="background-color: #0056b3; color: white; padding: 12px 20px; text-decoration: none; border-radius: 4px; font-weight: bold;">
                📂 Upload Documents Here
              </a>
            </p>

            <p>Once all documents are uploaded, our HR team will review them and proceed with the final offer release.</p>
            <p>Best Regards,<br>HR Team | Mainstreamtek</p>
          </div>
        `;
        
        // Send email with all 3 attachments
        await gmailService.sendMailWithAttachments({
          to: candidate.email,
          subject: "Action Required: NDA & Onboarding Documents - Mainstreamtek",
          body: emailBody,
          attachments: attachments
        });
        
        await firestoreService.addLog(candidate.id, "Sent NDA, Beeline & PF sheets with detailed instructions.");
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
                html: `<h3>Candidate Document Submission Complete</h3><p>Review required for ${candidate.name}. All PDF documents have been uploaded.</p>`,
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