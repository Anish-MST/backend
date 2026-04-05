import express from "express";
import * as driveService from "../services/driveService.js";
import * as firestoreService from "../services/firestoreService.js";
import * as gmailService from "../services/gmailService.js";
import { sendFormalOfferAndDocRequest } from "../services/workflowService.js";

const router = express.Router();

const INITIAL_DOC_STATUS = {
  aadhaar: { name: "Aadhaar Card", uploaded: false, verified: false, specialApproval: false },
  pan: { name: "PAN Card", uploaded: false, verified: false, specialApproval: false },
  education: { name: "Education Certificate", uploaded: false, verified: false, specialApproval: false },
  photo: { name: "Passport Photo", uploaded: false, verified: false, specialApproval: false }
};

/**
 * 📂 GET /files/:folderId
 * Lists PDF files in a specific Google Drive folder
 */
router.get("/files/:folderId", async (req, res) => {
  try {
    const { folderId } = req.params;
    if (!folderId) return res.status(400).json({ error: "Folder ID is required" });

    const files = await driveService.listPdfFiles(folderId);
    res.json({ success: true, files });
  } catch (err) {
    console.error("❌ List files error:", err.message);
    res.status(500).json({ error: "Failed to list files from Drive" });
  }
});

/**
 * ✅ POST /update-doc-status
 * Updates Firestore when HR toggles 'Verified' or 'Special Approval' manually
 */
router.post("/update-doc-status", async (req, res) => {
  const { candidateId, docKey, field, value } = req.body;

  if (!candidateId || !docKey || !field) {
    return res.status(400).json({ error: "Missing required fields" });
  }

  try {
    const candidate = await firestoreService.getCandidate(candidateId);
    if (!candidate) return res.status(404).json({ error: "Candidate not found" });

    const docStatus = candidate.docStatus || JSON.parse(JSON.stringify(INITIAL_DOC_STATUS));
    if (!docStatus[docKey]) return res.status(400).json({ error: "Invalid document key" });
    
    docStatus[docKey][field] = value;

    await firestoreService.updateCandidate(candidateId, { docStatus });
    await firestoreService.addLog(candidateId, `HR manually updated ${docKey} → ${field}: ${value}`);

    res.json({ success: true, docStatus });
  } catch (err) {
    console.error("❌ Update doc status error:", err.message);
    res.status(500).json({ error: "Failed to update status" });
  }
});

/**
 * 📧 POST /resend-mail
 * Manually trigger the email workflow stages
 */
router.post("/resend-mail", async (req, res) => {
  const { candidateId, mailType } = req.body; // Changed from mailNumber to mailType

  try {
    const candidate = await firestoreService.getCandidate(candidateId);
    if (!candidate) return res.status(404).json({ error: "Candidate not found" });

    if (mailType === 'provisional') {
      await gmailService.sendMail({
        to: candidate.email,
        subject: `Provisional Offer - Mainstreamtek`,
        html: buildProvisionalOfferEmail(candidate)
      });
      await firestoreService.addLog(candidateId, "Manual Email Triggered: Provisional Offer (Candidate)");

    } else if (mailType === 'hr_initial') {
      await sendFormalOfferAndDocRequest(candidateId, candidate);
      await firestoreService.addLog(candidateId, "Manual Email Triggered: HR Drive Folder Setup (HR)");

    } else if (mailType === 'hr_reminder') {
      const hrHtml = buildHRNotificationHtml(candidate);
      await gmailService.sendMail({
        to: "jamuna@mainstreamtek.com",
        subject: `REMINDER: Drop NDA & Excels for ${candidate.name}`,
        html: hrHtml,
        skipCc: true
      });
      await firestoreService.addLog(candidateId, "Manual Email Triggered: Reminder for Missing NDA (HR)");

    } else if (mailType === 'candidate_docs') {
      const htmlReminder = buildCandidateDashboardHtml(candidate, candidate.docStatus);
      await gmailService.sendMail({
        to: candidate.email,
        subject: "Reminder: Onboarding Documents - Mainstreamtek",
        html: htmlReminder,
        skipCc: true
      });
      await firestoreService.addLog(candidateId, "Manual Email Triggered: Reminder for Missing Documents (Candidate)");
    }

    res.json({ success: true, message: "Email triggered successfully" });
  } catch (err) {
    console.error("❌ Resend mail error:", err.message);
    res.status(500).json({ error: "Failed to trigger email manually" });
  }
});

/**
 * 🔄 POST /sync-drive-state
 * KEYWORD MATCHING WORKFLOW: Scans Drive folder, marks docs as uploaded & verified if keywords match.
 */
router.post("/sync-drive-state", async (req, res) => {
  const { candidateId } = req.body;
  try {
    const candidate = await firestoreService.getCandidate(candidateId);
    if (!candidate.driveFolderId) return res.status(400).json({ error: "No drive folder assigned" });

    const driveFiles = await driveService.listPdfFiles(candidate.driveFolderId);
    const docStatus = candidate.docStatus || JSON.parse(JSON.stringify(INITIAL_DOC_STATUS));
    
    // Keywords for matching files
    const DOC_KEYWORDS = {
      aadhaar: ["aadhaar", "adhar", "uid"],
      pan: ["pan", "pancard"],
      education: ["education", "degree", "mark", "certificate"],
      photo: ["photo", "passport", "selfie"]
    };

    let allDocsVerified = true;

    Object.keys(DOC_KEYWORDS).forEach(key => {
      // Check if any file name includes any of the keywords for this doc type
      const isMatched = driveFiles.some(file => 
        DOC_KEYWORDS[key].some(k => file.name.toLowerCase().includes(k))
      );
      
      if (isMatched) {
        docStatus[key].uploaded = true;
        docStatus[key].verified = true; // Automatically verify on keyword match
      }

      // If a document is neither verified nor has special approval, we aren't done yet
      if (!docStatus[key].verified && !docStatus[key].specialApproval) {
        allDocsVerified = false;
      }
    });

    const updates = { docStatus };
    
    // Optional: Auto-progress status if all documents are now verified
    if (allDocsVerified && candidate.status === "NDA & Docs Pending") {
      updates.status = "Documents Verified";
    }

    await firestoreService.updateCandidate(candidateId, updates);
    await firestoreService.addLog(candidateId, `Drive Sync: Keyword matched documents. All Verified: ${allDocsVerified}`);

    res.json({ success: true, docStatus, files: driveFiles, allDocsVerified });
  } catch (err) {
    console.error("❌ Sync drive error:", err);
    res.status(500).json({ error: "Failed to sync drive" });
  }
});

/**
 * 💌 POST /release-offer-letter
 * Scans drive for MST Offer Letter & Agreement and sends them to candidate.
 */
router.post("/release-offer-letter", async (req, res) => {
  const { candidateId } = req.body;
  try {
    const candidate = await firestoreService.getCandidate(candidateId);
    if (!candidate.driveFolderId) return res.status(400).json({ error: "No Drive folder assigned" });

    const files = await driveService.listPdfFiles(candidate.driveFolderId);
    
    const offerLetterFile = files.find(f => f.name.includes("_Offer_Letter_MST"));
    const agreementFile = files.find(f => f.name.includes("_EMPLOYMENT_AGREEMENT_MST"));

    if (!offerLetterFile) {
      return res.status(404).json({ error: "No offer letter found with MST naming convention." });
    }

    const attachments = [];
    const offerBuffer = await driveService.downloadFileAsBuffer(offerLetterFile.id);
    attachments.push({ name: offerLetterFile.name, buffer: offerBuffer });

    if (agreementFile) {
      const agreementBuffer = await driveService.downloadFileAsBuffer(agreementFile.id);
      attachments.push({ name: agreementFile.name, buffer: agreementBuffer });
    }

    await gmailService.sendMailWithAttachments({
      to: candidate.email,
      subject: `Official Offer Documents - ${candidate.name}`,
      body: `Dear ${candidate.name},\n\nPlease find your Official Offer Letter and Employment Agreement attached.`,
      attachments
    });

    await firestoreService.updateCandidate(candidateId, { status: "Offer Released" });
    await firestoreService.addLog(candidateId, "Official Offer & Agreement Released by HR");

    res.json({ success: true, message: "Offer letter and documents released successfully!" });
  } catch (err) {
    console.error("❌ Release error:", err);
    res.status(500).json({ error: "Failed to release offer documents." });
  }
});

/**
 * 🚀 POST /finalize-onboarding
 * Moves candidate to the final status
 */
router.post("/finalize-onboarding", async (req, res) => {
  const { candidateId } = req.body;
  try {
    await firestoreService.updateCandidate(candidateId, { 
      status: "Onboarded",
      updatedAt: new Date() 
    });
    await firestoreService.addLog(candidateId, "Workflow marked as COMPLETED by HR");
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: "Finalization failed" });
  }
});

router.post("/override-status", async (req, res) => {
  const { candidateId, newStatus } = req.body;
  try {
    await firestoreService.updateCandidate(candidateId, { status: newStatus });
    await firestoreService.addLog(candidateId, `MANUAL OVERRIDE: Status changed to ${newStatus}`);
    res.json({ success: true });
  } catch (err) { 
    res.status(500).json({ error: err.message }); 
  }
});

router.post("/update-reminders", async (req, res) => {
  const { candidateId, reminderTimes } = req.body; 
  try {
    await firestoreService.updateCandidate(candidateId, { reminderTimes });
    await firestoreService.addLog(candidateId, `Reminder schedule updated to: ${reminderTimes.join(", ")}:00`);
    res.json({ success: true });
  } catch (err) { 
    res.status(500).json({ error: err.message }); 
  }
});

export default router;