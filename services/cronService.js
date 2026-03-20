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

let isMinuteCronRunning = false;
let isHourlyCronRunning = false;

export const initDocumentReminderCron = () => {
  console.log(`⏰ Cron Job Active: Monitoring HR Uploads & Candidate Reminders.`);

  cron.schedule("* * * * *", async () => {
    if (isMinuteCronRunning) return; 
    isMinuteCronRunning = true;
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
    } catch (error) { 
      console.error("❌ Minute Cron Error:", error.message); 
    } finally {
      isMinuteCronRunning = false;
    }
  });

  cron.schedule("0 * * * *", async () => {
    if (isHourlyCronRunning) return; 
    isHourlyCronRunning = true;
    try {
      const now = new Date();
      const currentHour = new Date(now.toLocaleString("en-US", { timeZone: "Asia/Kolkata" })).getHours();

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
    } catch (error) { 
      console.error("❌ Hourly Reminder Cron Error:", error.message); 
    } finally {
      isHourlyCronRunning = false;
    }
  });

  cron.schedule("59 23 * * *", async () => {
    try { await performDailyFeatureAudit(); } catch (err) { console.error("Report Error:", err); }
  });
};

async function checkHRUpload(candidate) {
    const files = await driveService.listFiles(candidate.driveFolderId); 
    
    const ndaFile = files.find(f => f.name.toLowerCase().includes("nda") && !f.name.toLowerCase().includes("signed"));
    const beelineFile = files.find(f => f.name.toLowerCase().includes("beeline") && (f.name.endsWith(".xlsx") || f.name.endsWith(".xls")));
    const pfFile = files.find(f => (f.name.toLowerCase().includes("pf") || f.name.toLowerCase().includes("hr")) && (f.name.endsWith(".xlsx") || f.name.endsWith(".xls")));
    
    if (ndaFile && beelineFile && pfFile) {
      console.log(`✅ All HR docs found for ${candidate.name}. Downloading & Sending...`);
      
      // 1. Lock the candidate status immediately to prevent cron overlaps
      await firestoreService.updateCandidate(candidate.id, { status: "Processing HR Docs" });
      await firestoreService.addLog(candidate.id, "HR docs detected. Preparing attachments...");
      
      try {
        const ndaBuffer = await driveService.getFileBuffer(ndaFile.id);
        const beelineBuffer = await driveService.getFileBuffer(beelineFile.id);
        const pfBuffer = await driveService.getFileBuffer(pfFile.id);

        const attachments = [
          { name: ndaFile.name, buffer: ndaBuffer },
          { name: beelineFile.name, buffer: beelineBuffer },
          { name: pfFile.name, buffer: pfBuffer }
        ];

        const initialStatus = {};
        Object.keys(REQUIRED_DOCS_CONFIG).forEach(key => {
          initialStatus[key] = { name: REQUIRED_DOCS_CONFIG[key].name, uploaded: false, verified: false };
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
          </div>
        `;
        
        // Ensure subject contains name to prevent Gmail Threading Confusion
        const subjectLine = `Action Required: Onboarding Documents - ${candidate.name}`;
        
        await gmailService.sendMailWithAttachments({
          to: candidate.email,
          subject: subjectLine,
          body: emailBody,
          attachments: attachments
        });
        
        // 2. ONLY update status if email fully succeeds
        await firestoreService.updateCandidate(candidate.id, {
          status: "NDA & Docs Pending",
          docStatus: initialStatus,
          lastDocReminderAt: new Date().toISOString()
        });
        await firestoreService.addLog(candidate.id, "Successfully sent NDA & Excels with instructions.");

      } catch (err) {
        console.error(`Error sending files for ${candidate.name}:`, err.message);
        await firestoreService.addLog(candidate.id, `ERROR sending NDA mail: ${err.message}. Will retry.`);
        // 3. Rollback so cron retries on the next minute
        await firestoreService.updateCandidate(candidate.id, { status: "Waiting for HR NDA" });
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
            await firestoreService.addLog(candidate.id, "All documents uploaded. Notified HR.");
        }
        return; 
    }

    if (sendReminder && pendingCount > 0) {
       const lastReminder = candidate.lastDocReminderAt ? new Date(candidate.lastDocReminderAt) : new Date(0);
       const now = new Date();
       const diffMins = (now - lastReminder) / 1000 / 60;

       if (diffMins > 45) {
          await firestoreService.addLog(candidate.id, "Preparing to send reminder email...");
          await gmailService.sendMail({
              to: candidate.email,
              subject: `Reminder: Pending Onboarding Documents - ${candidate.name}`,
              html: buildCandidateDashboardHtml(candidate, docStatus),
              skipCc: true
          });

          await firestoreService.updateCandidate(candidate.id, { 
              status: "Docs Partially Uploaded",
              lastDocReminderAt: now.toISOString() 
          });
          await firestoreService.addLog(candidate.id, `Successfully sent reminder (${pendingCount} docs pending).`);
       }
    }
  } catch (err) {
    console.error(`Error in processCandidateVerification for ${candidate.name}:`, err);
  }
}