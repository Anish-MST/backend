import { google } from "googleapis";
import { googleAuth } from "../config/googleAuth.js";
import { geminiGenerateReply } from "./geminiService.js"; // Only used for JSON extraction now
import * as firestoreService from "./firestoreService.js";
import { requestCandidateDocuments, sendFormalOfferAndDocRequest } from "./workflowService.js";
import { TEXT_SIGNATURE } from "./provisionalOfferBuilder.js";

const gmail = google.gmail({ version: "v1", auth: googleAuth });

// The specific list of people to CC on all automated emails
const CC_EMAILS = "anish@mainstreamtek.com, jamuna@mainstreamtek.com, akshata@mainstreamtek.com, suresh@mainstreamtek.com, vidya.rajesh@mainstreamtek.com, careers@mainstreamtek.com";

// Keywords to detect simple acceptance if JSON extraction fails
const ACCEPTANCE_KEYWORDS = ["i accept", "i agree", "i confirm", "joining", "yes, i accept", "proceed"];

/**
 * Helper: Extract clean email address from "Name <email@domain.com>" format
 */
function extractEmailAddress(raw) {
  const match = raw?.match(/<(.+)>/);
  return match ? match[1] : raw;
}

/**
 * Helper: specific logic to get clean text body from Gmail payload
 */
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

/**
 * Send a standard email (Text or HTML)
 */
export async function sendMail({ to, subject, text, html, skipCc = false }) {
  // If HTML is provided, we assume the signature is inside the HTML.
  // If Text is provided, we append the text signature.
  const finalContent = html ? html : `${text}${TEXT_SIGNATURE}`;
  const contentType = html ? 'text/html' : 'text/plain';

  const messageParts = [
    `To: ${to}`,
    ...(!skipCc ? [`Cc: ${CC_EMAILS}`] : []),
    `Subject: ${subject}`,
    "MIME-Version: 1.0",
    `Content-Type: ${contentType}; charset="UTF-8"`,
    "",
    finalContent
  ];

  const raw = Buffer.from(messageParts.join("\n")).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  await gmail.users.messages.send({ userId: "me", requestBody: { raw } });
}

/**
 * Send an email with PDF attachments
 */
export async function sendMailWithAttachments({ to, subject, body, attachments }) {
  const boundary = "foo_bar_baz";
  const bodyWithSig = body + TEXT_SIGNATURE;

  let messageParts = [
    `To: ${to}`, 
    `Cc: ${CC_EMAILS}`, 
    `Subject: ${subject}`,
    "MIME-Version: 1.0", 
    `Content-Type: multipart/mixed; boundary="${boundary}"`,
    "", 
    `--${boundary}`, 
    'Content-Type: text/plain; charset="UTF-8"', 
    "", 
    bodyWithSig, 
    ""
  ];

  attachments.forEach(att => {
    messageParts.push(
      `--${boundary}`, 
      `Content-Type: application/pdf; name="${att.name}"`, 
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

/**
 * Helper to reply to a thread (Used internally if needed, though auto-reply is off)
 */
async function replyToMail(mail, body) {
  const to = extractEmailAddress(mail.from);
  const subject = mail.subject.startsWith("Re:") ? mail.subject : `Re: ${mail.subject}`;
  const messageParts = [
    `To: ${to}`, 
    `Cc: ${CC_EMAILS}`, 
    `Subject: ${subject}`, 
    "MIME-Version: 1.0", 
    "Content-Type: text/plain; charset=utf-8", 
    "", 
    body + TEXT_SIGNATURE
  ];
  const raw = Buffer.from(messageParts.join("\n")).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  await gmail.users.messages.send({ userId: "me", requestBody: { raw, threadId: mail.threadId } });
}

/**
 * Uses Gemini to extract specific JSON data from the email body
 * Used when a candidate replies with "Name: X, Location: Y..."
 */
async function extractCandidateDetailsAI(emailBody) {
  const prompt = `Extract JSON: name, location, address, dateOfJoining, noticePeriod\nEmail: "${emailBody}"`;
  const aiResponse = await geminiGenerateReply("system", "extract_json", prompt);
  try {
    const jsonMatch = aiResponse.match(/\{[\s\S]*\}/);
    return jsonMatch ? JSON.parse(jsonMatch[0]) : null;
  } catch { return null; }
}

/**
 * 🔄 MAIN LOOP: Process Unread Mails
 * - Checks for Candidate Responses
 * - Parses Acceptance / Details
 * - Triggers Workflow Steps
 * - DOES NOT Auto-Reply to general queries
 */
export async function autoReplyToNewMails() {
  const res = await gmail.users.messages.list({ userId: "me", labelIds: ["INBOX"], q: "is:unread" });
  if (!res.data.messages) return;

  for (const msg of res.data.messages) {
    try {
      const full = await gmail.users.messages.get({ userId: "me", id: msg.id });
      const fromEmail = extractEmailAddress(full.data.payload.headers.find(h => h.name === "From")?.value);
      const emailBody = getEmailBody(full.data.payload) || full.data.snippet;
      
      // 1. Find if this email belongs to an existing candidate
      const candidates = await firestoreService.findCandidatesByEmail(fromEmail);
      let handled = false;

      for (const candidate of candidates) {
        
        // Scenario A: Candidate is replying to Provisional Offer with Details
        if (candidate.offerReplyStatus === "pending") {
          const extracted = await extractCandidateDetailsAI(emailBody);
          
          // If Gemini successfully found a Date of Joining, we assume it's a valid acceptance
          if (extracted?.dateOfJoining) {
            console.log(`✅ Extracted details for ${candidate.name}. Moving to Formal Offer.`);
            
            await firestoreService.updateCandidate(candidate.id, { 
              parsedDetails: extracted, 
              offerReplyStatus: "accepted", 
              status: "Details Received", 
              dateOfJoining: extracted.dateOfJoining 
            });

            // Trigger the next step: Create Folder, Notify HR
            await sendFormalOfferAndDocRequest(candidate.id, candidate);
            handled = true; 
            break;
          }
        }
      }

      // Scenario B: Simple Acceptance (No JSON extracted, but keywords present)
      if (!handled && candidates.length > 0) {
        const candidate = candidates[0];
        if (ACCEPTANCE_KEYWORDS.some(k => emailBody.toLowerCase().includes(k))) {
          console.log(`✅ Detected acceptance keyword for ${candidate.name}.`);
          
          // Trigger document request / folder creation
          await requestCandidateDocuments(candidate.id, candidate);
          handled = true;
        }
      }

      // 🛑 NOTE: General Auto-Reply is REMOVED. 
      // Unhandled emails are simply marked as read and left for humans.

      // Mark the message as read so we don't process it infinitely
      await gmail.users.messages.modify({ userId: "me", id: msg.id, requestBody: { removeLabelIds: ["UNREAD"] } });
      
    } catch (err) { 
      console.error("❌ Mail processing error:", err.message); 
    }
  }
}

/**
 * Start the background polling loop
 */
export function startAutoReplyLoop() {
  autoReplyToNewMails();
  setInterval(autoReplyToNewMails, 60_000); // Check every 60 seconds
}