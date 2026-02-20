import { google } from "googleapis";
import { googleAuth } from "../config/googleAuth.js";

const drive = google.drive({
  version: "v3",
  auth: googleAuth
});

/**
 * 📄 List ALL files in a folder (PDFs + Excel + Images etc)
 * Used by CronService to check for HR uploads (NDA + Excels)
 */
export async function listFiles(folderId) {
  try {
    const res = await drive.files.list({
      q: `'${folderId}' in parents and trashed=false`,
      fields: "files(id, name, mimeType, webViewLink)",
      pageSize: 100,
      supportsAllDrives: true,
      includeItemsFromAllDrives: true
    });
    return res.data.files || [];
  } catch (error) {
    console.error(`❌ Error listing all files for folder ${folderId}:`, error.message);
    return [];
  }
}

/**
 * 📄 List only PDF files in a folder
 * Used by WorkflowService/CronService to check candidate uploads
 */
export async function listPdfFiles(folderId) {
  try {
    // Fetch the list of PDF files
    const res = await drive.files.list({
      q: `'${folderId}' in parents and mimeType='application/pdf' and trashed=false`,
      fields: "files(id, name, webViewLink)",
      pageSize: 100,
      supportsAllDrives: true,
      includeItemsFromAllDrives: true
    });

    return res.data.files || [];
  } catch (error) {
    console.error(`❌ Error listing PDF files for folder ${folderId}:`, error.message);
    return [];
  }
}

/**
 * Fetch file content as buffer to send via Gmail
 */
export async function downloadFileAsBuffer(fileId) {
  try {
    const res = await drive.files.get(
      { fileId, alt: 'media' },
      { responseType: 'arraybuffer' }
    );
    return Buffer.from(res.data);
  } catch (err) {
    console.error(`❌ Error downloading file ${fileId}:`, err.message);
    throw err;
  }
}

// Alias for consistency with other services
export const getFileBuffer = downloadFileAsBuffer;

/**
 * 📂 Create Candidate Folder & Grant Access
 */
export async function createCandidateFolder(candidateId, candidateName, adminUser, candidateEmail) {
  try {
    // 1. Create the Folder
    const folderMetadata = {
      name: `Onboarding - ${candidateName}`,
      mimeType: "application/vnd.google-apps.folder",
    };

    const folder = await drive.files.create({
      resource: folderMetadata,
      fields: "id, webViewLink",
    });

    const folderId = folder.data.id;

    // 2. Grant Edit Access to HR (Jamuna)
    await grantFolderAccess(folderId, "jamuna@mainstreamtek.com");

    // 3. Grant Edit Access to Candidate
    if (candidateEmail) {
      await grantFolderAccess(folderId, candidateEmail);
    }

    // 4. Grant Edit Access to Service Account
    await grantFolderAccess(folderId, "onboard@onboard-6e9e6.iam.gserviceaccount.com");

    return { id: folderId, webViewLink: folder.data.webViewLink };

  } catch (error) {
    console.error("❌ Error creating candidate folder:", error);
    throw error;
  }
}

/**
 * 🔐 Grant 'writer' permission to a specific email
 */
async function grantFolderAccess(fileId, email) {
  try {
    if (!email) return;
    
    await drive.permissions.create({
      fileId: fileId,
      requestBody: {
        role: "writer", 
        type: "user",
        emailAddress: email.trim().toLowerCase()
      }
    });
    console.log(`✅ Drive access granted for: ${email}`);
  } catch (err) {
    const error = err?.response?.data?.error?.errors?.[0];
    
    // Ignore error if the person already has access
    if (error?.reason === "duplicate" || error?.reason === "alreadyExists") {
      return;
    }
    
    console.error(`❌ Failed to grant Drive access to ${email}:`, error?.message || err.message);
  }
}

export const getAuthClient = () => {
  return googleAuth;
};