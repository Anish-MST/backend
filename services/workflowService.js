import * as firestoreService from './firestoreService.js';
import * as gmailService from './gmailService.js';
import * as driveService from './driveService.js';
import { 
  buildProvisionalOfferEmail, 
  buildHRNotificationHtml, 
  buildCandidateDashboardHtml 
} from './provisionalOfferBuilder.js';
import * as pdfService from './pdfService.js';
import dotenv from 'dotenv';
dotenv.config();

export const ensureValidAccessToken = async () => { return true; };

export const startOnboardingWorkflow = async (candidateData) => {
  const candidateId = await firestoreService.createCandidate(candidateData);
  await firestoreService.addLog(candidateId, "Candidate record created.");
  await sendProvisionalOffer(candidateId, candidateData);
  return { candidateId };
};

export const sendProvisionalOffer = async (candidateId, candidate) => {
  try {
    await ensureValidAccessToken();
    const htmlBody = buildProvisionalOfferEmail(candidate);
    
    await firestoreService.addLog(candidateId, "Preparing to send Provisional Offer...");
    
    await gmailService.sendMail({
      to: candidate.email,
      subject: `Provisional Offer: ${candidate.role} - ${candidate.name}`,
      html: htmlBody
    });

    await firestoreService.updateCandidate(candidateId, { status: "Provisional Offer Sent" });
    await firestoreService.addLog(candidateId, "Provisional Offer Sent successfully.");
  } catch (err) {
    console.error("❌ Provisional email failed:", err);
    await firestoreService.addLog(candidateId, `ERROR: Provisional email failed: ${err.message}`);
  }
};

export const requestCandidateDocuments = async (candidateId, candidate) => {
  await sendFormalOfferAndDocRequest(candidateId, candidate);
};

export const sendFormalOfferAndDocRequest = async (candidateId, candidate) => {
  try {
    await ensureValidAccessToken();

    let webViewLink = candidate.driveFolderWebViewLink;
    let folderId = candidate.driveFolderId;

    if (!webViewLink) {
      try {
        await firestoreService.addLog(candidateId, "Generating secure Drive Folder...");
        const folder = await driveService.createCandidateFolder(
          candidateId, 
          candidate.name, 
          "System_Admin", 
          candidate.email
        );
        folderId = folder.id;
        webViewLink = folder.webViewLink;
      } catch (folderErr) {
        console.error(`❌ Drive Folder generation failed for ${candidate.name}:`, folderErr.message);
        throw new Error("Folder Creation Failed");
      }
    }

    await firestoreService.updateCandidate(candidateId, {
      driveFolderId: folderId,
      driveFolderWebViewLink: webViewLink,
      status: "Waiting for HR NDA"
    });

    const hrHtml = buildHRNotificationHtml({
      ...candidate,
      driveFolderWebViewLink: webViewLink
    });

    await firestoreService.addLog(candidateId, "Notifying Jamuna to upload NDAs...");
    
    await gmailService.sendMail({
      to: "jamuna@mainstreamtek.com",
      subject: `Action Required: Upload NDA & Excels for ${candidate.name}`,
      html: hrHtml,
      skipCc: true 
    });

    await firestoreService.addLog(candidateId, "HR Notification sent successfully.");

  } catch (error) {
    console.error("❌ Error in HR notification workflow:", error);
    await firestoreService.addLog(candidateId, `Workflow Error: ${error.message}`);
  }
};

export const resendMail = async (candidateId, mailNumber) => {
  const candidate = await firestoreService.getCandidate(candidateId);
  if (!candidate) return { success: false, message: "Candidate not found" };

  try {
    await ensureValidAccessToken();
    switch (mailNumber) {
      case 1:
        await firestoreService.addLog(candidateId, "Manual Resend Triggered: Provisional Offer");
        await gmailService.sendMail({ 
          to: candidate.email, 
          subject: `Provisional Offer: ${candidate.role} - ${candidate.name}`, 
          html: buildProvisionalOfferEmail(candidate)
        });
        break;

      case 2:
        if (candidate.status === "Waiting for HR NDA") {
           await firestoreService.addLog(candidateId, "Manual Resend Triggered: HR Upload Reminder");
           const hrHtml = buildHRNotificationHtml(candidate);
           await gmailService.sendMail({
             to: "jamuna@mainstreamtek.com",
             subject: `REMINDER: Drop NDA & Excels for ${candidate.name}`,
             html: hrHtml,
             skipCc: true
           });
        } else if (candidate.status === "NDA & Docs Pending") {
          await firestoreService.addLog(candidateId, "Manual Resend Triggered: Candidate Doc Reminder");
          const htmlReminder = buildCandidateDashboardHtml(candidate, candidate.docStatus);
          await gmailService.sendMail({ 
            to: candidate.email, 
            subject: `Reminder: Onboarding Documents - ${candidate.name}`, 
            html: htmlReminder,
            skipCc: true
          });
        }
        break;

      case 3:
        await firestoreService.addLog(candidateId, "Manual Resend Triggered: Final Offer Letter");
        const pdf = await pdfService.generateFinalOffer(candidate);
        await gmailService.sendMailWithAttachments({
          to: candidate.email,
          subject: `Official Offer Documents - ${candidate.name}`,
          body: `Dear ${candidate.name},\n\nPlease find attached your final offer.`,
          attachments: [{ name: `offer_${candidate.name.replace(/\s+/g, '_')}.pdf`, buffer: pdf }]
        });
        break;
    }
    await firestoreService.addLog(candidateId, `Successfully resent Mail ${mailNumber}.`);
    return { success: true };
  } catch (err) {
    console.error("❌ Resend failed:", err);
    await firestoreService.addLog(candidateId, `Failed manual resend: ${err.message}`);
    return { success: false, message: err.message };
  }
};