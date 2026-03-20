import { google } from "googleapis";
import { googleAuth } from "../config/googleAuth.js";
import * as firestoreService from "./firestoreService.js";
import { sendFormalOfferAndDocRequest } from "./workflowService.js";
import { TEXT_SIGNATURE } from "./provisionalOfferBuilder.js";

const gmail = google.gmail({ version: "v1", auth: googleAuth });

const CC_EMAILS = "jamuna@mainstreamtek.com, akshata@mainstreamtek.com, suresh@mainstreamtek.com, vidya.rajesh@mainstreamtek.com, careers@mainstreamtek.com";
const BCC_EMAIL = "anish@mainstreamtek.com";
const ACCEPTANCE_KEYWORDS = ["i accept", "i agree", "i confirm", "joining", "yes, i accept", "proceed"];

function extractEmailAddress(raw) {
  if (!raw) return "";
  const match = raw.match(/<([^>]+)>/);
  return match ? match[1].trim().toLowerCase() : raw.trim().toLowerCase();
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

const processedMsgIds = new Set();
let isScanning = false;

export async function autoReplyToNewMails() {
  if (isScanning) return; 
  isScanning = true;

  try {
    const res = await gmail.users.messages.list({ userId: "me", labelIds: ["INBOX", "UNREAD"], q: "is:unread" });
    if (!res.data.messages) return;

    for (const msg of res.data.messages) {
      if (processedMsgIds.has(msg.id)) continue;
      processedMsgIds.add(msg.id);

      try {
        await gmail.users.messages.modify({ userId: "me", id: msg.id, requestBody: { removeLabelIds: ["UNREAD"] } });

        const full = await gmail.users.messages.get({ userId: "me", id: msg.id });
        const fromEmail = extractEmailAddress(full.data.payload.headers.find(h => h.name === "From")?.value);
        const emailBody = (getEmailBody(full.data.payload) || full.data.snippet).toLowerCase();
        
        const candidates = await firestoreService.findCandidatesByEmail(fromEmail);

        if (candidates.length > 0) {
          if (candidates.length > 1) {
            console.warn(`⚠️ Multiple candidates share the email ${fromEmail}. Grabbing the first pending one.`);
          }

          const pendingCandidate = candidates.find(c => c.offerReplyStatus === "pending" || c.status === "Provisional Offer Sent");
          
          if (pendingCandidate) {
            const hasAccepted = ACCEPTANCE_KEYWORDS.some(k => emailBody.includes(k));

            if (hasAccepted) {
              await firestoreService.addLog(pendingCandidate.id, "Candidate acceptance detected via email.");
              await firestoreService.updateCandidate(pendingCandidate.id, { 
                offerReplyStatus: "accepted", 
                status: "Accepted Provisional Offer"
              });
              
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