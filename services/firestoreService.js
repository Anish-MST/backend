import { db, admin } from "../config/firebaseAdmin.js";
const candidatesCollection = db.collection("candidates");

export const createCandidate = async (candidateData) => {
  const timestamp = admin.firestore.FieldValue.serverTimestamp();

  const docRef = await candidatesCollection.add({
    ...candidateData,
    hasSpecialIncentive: candidateData.hasSpecialIncentive || false,
    specialIncentiveAmount: candidateData.specialIncentiveAmount || 0,
    specialIncentiveDetail: candidateData.specialIncentiveDetail || "",
    reminderTimes: [10, 14], 
    createdAt: timestamp,
    updatedAt: timestamp,
    status: "Initiated",
    offerReplyStatus: "pending",
    parsedDetails: null,
    driveFolderId: null,
    driveFolderWebViewLink: null,
    docStatus: null, // Will be initialized later
    lastDocReminderAt: null,
    docsSubmissionNotified: false, // NEW: To track if we sent the "All Docs" email
    verification: {
      panStatus: "Pending",
      aadhaarStatus: "Pending",
      overallStatus: "Pending"
    },
    log: [{ event: "Workflow Initiated", timestamp: new Date().toISOString() }]
  });

  return docRef.id;
};

export const updateCandidate = async (candidateId, data) => {
  const timestamp = admin.firestore.FieldValue.serverTimestamp();
  await candidatesCollection.doc(candidateId).set(
    { ...data, updatedAt: timestamp },
    { merge: true }
  );
};

export const addLog = async (candidateId, eventMessage) => {
  const logEntry = { event: eventMessage, timestamp: new Date().toISOString() };
  await candidatesCollection.doc(candidateId).update({
    log: admin.firestore.FieldValue.arrayUnion(logEntry),
    updatedAt: admin.firestore.FieldValue.serverTimestamp()
  });
};

export const getAllCandidates = async () => {
  const snapshot = await candidatesCollection.orderBy("createdAt", "desc").get();
  return snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
};

export const getCandidate = async (candidateId) => {
  const doc = await candidatesCollection.doc(candidateId).get();
  if (!doc.exists) return null;
  return { id: doc.id, ...doc.data() };
};

// ✅ FIX: Added this missing function
export const findCandidatesByEmail = async (email) => {
  if (!email) return [];
  // Normalize email to lowercase for better matching
  const snapshot = await candidatesCollection.where("email", "==", email.trim()).get();
  
  // Fallback: If strict match fails, try case-insensitive query (requires client-side filter)
  if (snapshot.empty) {
     const all = await candidatesCollection.get();
     return all.docs
       .map(doc => ({ id: doc.id, ...doc.data() }))
       .filter(c => c.email && c.email.toLowerCase() === email.toLowerCase());
  }

  return snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
};

// New Helper: Get logs for system reporting
export const getSystemLogs = async (fromDate) => {
    // This is an expensive query in NoSQL, so we iterate candidates
    const candidates = await getAllCandidates();
    let aggregatedLogs = [];
    
    candidates.forEach(c => {
        if(c.log) {
            c.log.forEach(l => {
                if(new Date(l.timestamp) >= fromDate) {
                    aggregatedLogs.push({ candidate: c.name, ...l });
                }
            });
        }
    });
    return aggregatedLogs;
};


export const deleteCandidate = async (candidateId) => {
  if (!candidateId) {
    throw new Error("Candidate ID is required");
  }

  await candidatesCollection.doc(candidateId).delete();

  return true;
};
