import { google } from "googleapis";
import { googleAuth } from "../config/googleAuth.js";
import * as firestoreService from "./firestoreService.js";
import { sendFormalOfferAndDocRequest } from "./workflowService.js";
import { TEXT_SIGNATURE } from "./provisionalOfferBuilder.js";

const gmail = google.gmail({ version: "v1", auth: googleAuth });

const CC_EMAILS = "jamuna@mainstreamtek.com, akshata@mainstreamtek.com, suresh@mainstreamtek.com, vidya.rajesh@mainstreamtek.com, careers@mainstreamtek.com";
const BCC_EMAIL = "anish@mainstreamtek.com";
const ACCEPTANCE_KEYWORDS = [
  "i accept",
  "i accept the offer",
  "i accept the provisional offer",
  "i agree",
  "i confirm",
  "i confirm my acceptance",
  "i confirm my joining",
  "yes i accept",
  "yes i agree",
  "yes i confirm",
  "offer accepted",
  "accepted",
  "happy to accept",
  "pleased to accept",
  "glad to accept",
  "consider this as my acceptance",
  "please consider this as my acceptance",
  "i will join",
  "i will be joining",
  "looking forward to joining",
  "happy to join",
  "excited to join"
];
function extractEmailAddress(raw) {
  const match = raw?.match(/<(.+)>/);
  return match ? match[1] : raw;
}

function getEmailBody(payload) {
  if (!payload) return "";
  if (payload.body?.data) return Buffer.from(payload.body.data, "base64").toString("utf-8");
  if (payload.parts) {
    for (const part of payload.parts) {
      if (part.mimeType === "text/plain" && part.body?.data) return Buffer.from(part.body.data, "base64").toString("utf-8");
      const nested = getEmailBody(part);
      if (nested) return nested;
    }
  }
  return "";
}

export async function sendMail({ to, subject, text, html, skipCc = false }) {
  const finalContent = html ? html : `${text}${TEXT_SIGNATURE}`;
  const contentType = html ? 'text/html' : 'text/plain';
  
  // Clean subject to prevent header injection crashes
  const safeSubject = subject.replace(/\r?\n|\r/g, " ");

  const messageParts = [
    `To: ${to}`,
    ...(!skipCc ? [`Cc: ${CC_EMAILS}`] : []),
    `Bcc: ${BCC_EMAIL}`,
    `Subject: ${safeSubject}`,
    "MIME-Version: 1.0",
    `Content-Type: ${contentType}; charset="UTF-8"`,
    "",
    finalContent
  ];

  const raw = Buffer.from(messageParts.join("\n")).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  await gmail.users.messages.send({ userId: "me", requestBody: { raw } });
}

export async function sendMailWithAttachments({ to, subject, body, attachments, skipCc = false }) {
  const boundary = "foo_bar_baz";
  const bodyWithSig = body + TEXT_SIGNATURE;
  const safeSubject = subject.replace(/\r?\n|\r/g, " ");

  let messageParts = [
    `To: ${to}`, 
    ...(!skipCc ? [`Cc: ${CC_EMAILS}`] : []), 
    `Bcc: ${BCC_EMAIL}`, 
    `Subject: ${safeSubject}`,
    "MIME-Version: 1.0", 
    `Content-Type: multipart/mixed; boundary="${boundary}"`,
    "", 
    `--${boundary}`, 
    'Content-Type: text/html; charset="UTF-8"', 
    "", 
    bodyWithSig, 
    ""
  ];

  attachments.forEach(att => {
    let mimeType = "application/pdf";
    if (att.name.endsWith(".xlsx") || att.name.endsWith(".xls")) {
      mimeType = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
    }

    messageParts.push(
      `--${boundary}`, 
      `Content-Type: ${mimeType}; name="${att.name}"`, 
      "Content-Transfer-Encoding: base64", 
      `Content-Disposition: attachment; filename="${att.name}"`, 
      "", 
      att.buffer.toString("base64"), 
      ""
    );
  });

  messageParts.push(`--${boundary}--`);
  const raw = Buffer.from(messageParts.join("\n")).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  await gmail.users.messages.send({ userId: "me", requestBody: { raw } });
}

// Memory tracking and locks to prevent duplicate reading overlapping loops
const processedMsgIds = new Set();
let isScanning = false;

export async function autoReplyToNewMails() {
  if (isScanning) return; // Prevent duplicate scanning
  isScanning = true;

  try {
    const res = await gmail.users.messages.list({ userId: "me", labelIds: ["INBOX", "UNREAD"], q: "is:unread" });
    if (!res.data.messages) return;

    for (const msg of res.data.messages) {
      if (processedMsgIds.has(msg.id)) continue;
      processedMsgIds.add(msg.id);

      try {
        // IMPORTANT: Unmark immediately to prevent eternal loops if workflow fails halfway
        await gmail.users.messages.modify({ userId: "me", id: msg.id, requestBody: { removeLabelIds: ["UNREAD"] } });

        const full = await gmail.users.messages.get({ userId: "me", id: msg.id });
        const fromEmail = extractEmailAddress(full.data.payload.headers.find(h => h.name === "From")?.value);
const emailBody = (getEmailBody(full.data.payload) || full.data.snippet)
  .toLowerCase()
  .replace(/[^\w\s]/g, " ");        
        const candidates = await firestoreService.findCandidatesByEmail(fromEmail);

        if (candidates.length > 0) {
          const pendingCandidate = candidates.find(c => c.offerReplyStatus === "pending" || c.status === "Provisional Offer Sent");
          
          if (pendingCandidate) {
const hasAccepted = ACCEPTANCE_KEYWORDS.some(keyword => {
  const regex = new RegExp(`\\b${keyword}\\b`, "i");
  return regex.test(emailBody);
});
            if (hasAccepted) {
              console.log(`✅ Detected acceptance keyword for ${pendingCandidate.name}. Moving to Formal Offer.`);
              
              await firestoreService.updateCandidate(pendingCandidate.id, { 
                offerReplyStatus: "accepted", 
                status: "Accepted Provisional Offer"
              });
              await firestoreService.addLog(pendingCandidate.id, "Candidate accepted provisional offer via email keyword match.");
              
              await sendFormalOfferAndDocRequest(pendingCandidate.id, pendingCandidate);
            }
          }
        }
      } catch (err) { 
        console.error(`❌ Mail processing error for ${msg.id}:`, err.message); 
      }
    }
  } catch (error) {
    console.error("❌ Gmail connection error:", error.message);
  } finally {
    isScanning = false;
  }
}

export function startAutoReplyLoop() {
  autoReplyToNewMails();
  setInterval(autoReplyToNewMails, 60_000); 
}