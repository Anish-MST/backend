export const HTML_SIGNATURE = `
  <div style="margin-top: 30px; border-top: 1px solid #ddd; padding-top: 15px; font-family: Arial, sans-serif;">
    <p style="margin: 0; font-size: 15px; color: #333;">Thanks & regards,</p>
    <p style="margin: 5px 0 0 0; font-size: 16px; font-weight: bold; color: #1A73E8;">Day1AI</p>
    <p style="margin: 2px 0 0 0; font-size: 13px; color: #666;">
      A Mainstreamtek Agentic AI initiative | 
      <span style="color: #1A73E8;">Designed to think. Built to act.</span>
    </p>
  </div>
`;

export const TEXT_SIGNATURE = `\n\nThanks & regards,\nDay1AI\nA Mainstreamtek Agentic AI initiative | Designed to think. Built to act.`;


export function buildProvisionalOfferEmail(candidate) {
  const ctc = Number(candidate.salary || 0);
  const fixedCtc = Math.round(ctc / 12);

  // BASIC SALARY STRUCTURE
  const basic = Math.round(fixedCtc * 0.50);
  const hra = Math.round(basic * 0.50);

  // EMPLOYER CONTRIBUTIONS
  const pfWages = Math.min(basic, 25000);
  const employerPf = Math.round(pfWages * 0.13);

  // ESI eligibility
  const esiEligible = fixedCtc <= 21000;
  const employerEsic = esiEligible
    ? Math.round(basic * 0.0325)
    : 0;

  // GROSS SALARY
  const grossSalary = fixedCtc - employerPf - employerEsic;

  // CONVEYANCE ALLOWANCE (SUMMATIVE BALANCE)
  const conveyanceAllowance = grossSalary - basic - hra;

  // EMPLOYEE DEDUCTIONS
  const employeePf = Math.round(pfWages * 0.12);
  const vpf = Number(candidate.vpf || 0);

  const employeeEsic = esiEligible
    ? Math.round(basic * 0.0075)
    : 0;

  const professionalTax = 200;

  // Income tax to be calculated as per applicable income tax slabs
  const incomeTax = 0;

  const totalDeductions =
    employeePf +
    vpf +
    employeeEsic +
    professionalTax +
    incomeTax;

  // NET TAKE-HOME
  const estimatedTakeHome = grossSalary - totalDeductions;

  // MONTHLY AND YEARLY CTC
  const monthlyCtc = grossSalary + employerPf + employerEsic;
  const yearlyCtc = monthlyCtc * 12;

  const fmt = (num) =>
    Number(num).toLocaleString("en-IN", {
      minimumFractionDigits: 0,
      maximumFractionDigits: 2
    });

  function formatDOJ(dateString) {
    if (!dateString) return "To Be Confirmed";

    const date = new Date(dateString);
    const day = date.getDate();
    const month = date.toLocaleString("en-GB", { month: "long" });
    const year = date.getFullYear();

    const suffix = (d) => {
      if (d > 3 && d < 21) return "th";
      switch (d % 10) {
        case 1: return "st";
        case 2: return "nd";
        case 3: return "rd";
        default: return "th";
      }
    };

    return `${day}${suffix(day)} ${month} ${year}`;
  }

  // INCENTIVE SECTION
  const incentiveHtml = candidate.hasSpecialIncentive ? `
    <div style="background:#FFF9C4; padding:15px; border-left:4px solid #FBC02D; margin:20px 0; border-radius:5px; border:1px solid #FBC02D;">
      <p style="margin:0; font-weight:bold; color:#827717; font-size:14px; text-transform:uppercase;">Special Incentive Offered</p>
      <p style="margin:8px 0 0 0; color:#333; font-size:16px;">
        <b>Amount:</b> ₹${fmt(candidate.specialIncentiveAmount)}<br>
        <b>Type:</b> ${candidate.specialIncentiveDetail}
      </p>
      <p style="margin:8px 0 0 0; font-size:12px; color:#827717; font-style:italic;">
        *Note: This incentive is separate from the Annual CTC calculations shown above.
      </p>
    </div>
  ` : "";

  return `
  <html>
  <body style="font-family:Arial,sans-serif; background:#f7f9fb; padding:20px; color:#333;">
    <div style="max-width:700px; margin:auto; background:#fff; padding:30px; border-radius:10px; box-shadow:0 4px 15px rgba(0,0,0,0.08);">

      <h2 style="color:#1A73E8; margin-bottom:10px;">Dear ${candidate.name},</h2>

      <p style="font-size:15px; line-height:1.6;">
        We are pleased to share your <strong>Provisional Offer</strong>. Kindly review the details below.
      </p>

      <div style="background:#F1F8FF; padding:15px 20px; border-left:4px solid #1A73E8; margin:20px 0; border-radius:5px;">
        <p style="margin:6px 0;"><strong>Designation:</strong> ${candidate.role || "Not Specified"}</p>
        <p style="margin:6px 0;"><strong>Date of Joining:</strong> ${formatDOJ(candidate.dateOfJoining)}</p>
        <p style="margin:6px 0;"><strong>Annual CTC:</strong> ₹${fmt(ctc)}</p>
      </div>

      ${incentiveHtml}

      <h3 style="color:#1A73E8; margin-top:30px;">Monthly Salary Structure</h3>

      <table style="width:100%; border-collapse:collapse; margin-bottom:25px; font-size:14px;">
        <tr style="background:#E8F3FF;">
          <th style="padding:10px; text-align:left;">Component</th>
          <th style="padding:10px; text-align:right;">Amount (₹)</th>
          <th style="padding:10px; text-align:left;">Calculation</th>
        </tr>

        <tr>
          <td style="padding:10px; border-bottom:1px solid #eee;">Fixed CTC</td>
          <td style="padding:10px; text-align:right;">${fmt(fixedCtc)}</td>
          <td style="padding:10px;">Annual CTC / 12</td>
        </tr>

        <tr>
          <td style="padding:10px;">Basic Allowance</td>
          <td style="padding:10px; text-align:right;">${fmt(basic)}</td>
          <td style="padding:10px;">50% of Fixed CTC</td>
        </tr>

        <tr>
          <td style="padding:10px;">House Rent Allowance</td>
          <td style="padding:10px; text-align:right;">${fmt(hra)}</td>
          <td style="padding:10px;">50% of Basic</td>
        </tr>

        <tr>
          <td style="padding:10px;">Conveyance Allowance</td>
          <td style="padding:10px; text-align:right;">${fmt(conveyanceAllowance)}</td>
          <td style="padding:10px;">Summative Balance</td>
        </tr>

        <tr style="background:#F1F8FF; font-weight:bold;">
          <td style="padding:10px;">Gross Salary</td>
          <td style="padding:10px; text-align:right;">${fmt(grossSalary)}</td>
          <td style="padding:10px;">CTC - Employer Contributions</td>
        </tr>

        <tr>
          <td style="padding:10px;">Income Tax</td>
          <td style="padding:10px; text-align:right;">${fmt(incomeTax)}</td>
          <td style="padding:10px;">As per applicable Income Tax slabs</td>
        </tr>

        <tr>
          <td style="padding:10px;">Employee PF</td>
          <td style="padding:10px; text-align:right;">${fmt(employeePf)}</td>
          <td style="padding:10px;">12% of Basic, capped at ₹25,000 PF wages</td>
        </tr>

        <tr>
          <td style="padding:10px;">VPF</td>
          <td style="padding:10px; text-align:right;">${fmt(vpf)}</td>
          <td style="padding:10px;">As per employee requirement</td>
        </tr>

        <tr>
          <td style="padding:10px;">Employee ESI</td>
          <td style="padding:10px; text-align:right;">${fmt(employeeEsic)}</td>
          <td style="padding:10px;">0.75% of Basic; applicable salary eligibility limit ₹21,000</td>
        </tr>

        <tr>
          <td style="padding:10px;">Professional Tax</td>
          <td style="padding:10px; text-align:right;">${fmt(professionalTax)}</td>
          <td style="padding:10px;">As per applicable state tax slab</td>
        </tr>

        <tr style="background:#FFF3E0; font-weight:bold;">
          <td style="padding:10px;">Total Deductions</td>
          <td style="padding:10px; text-align:right;">${fmt(totalDeductions)}</td>
          <td style="padding:10px;"></td>
        </tr>

        <tr style="background:#E9F7EF; font-weight:bold;">
          <td style="padding:10px;">Net Pay</td>
          <td style="padding:10px; text-align:right; color:#059669;">${fmt(estimatedTakeHome)}</td>
          <td style="padding:10px;">Gross - Deductions</td>
        </tr>

        <tr>
          <td style="padding:10px;">Employer PF</td>
          <td style="padding:10px; text-align:right;">${fmt(employerPf)}</td>
          <td style="padding:10px;">13% of Basic, capped at ₹25,000 PF wages</td>
        </tr>

        <tr>
          <td style="padding:10px;">Employer ESIC</td>
          <td style="padding:10px; text-align:right;">${fmt(employerEsic)}</td>
          <td style="padding:10px;">3.25% of Basic; applicable salary eligibility limit ₹21,000</td>
        </tr>

        <tr style="background:#F1F8FF; font-weight:bold;">
          <td style="padding:10px;">Monthly CTC</td>
          <td style="padding:10px; text-align:right;">${fmt(monthlyCtc)}</td>
          <td style="padding:10px;">Gross + Employer Contributions</td>
        </tr>

        <tr style="background:#E8F3FF; font-weight:bold;">
          <td style="padding:10px;">Yearly CTC</td>
          <td style="padding:10px; text-align:right;">${fmt(yearlyCtc)}</td>
          <td style="padding:10px;">Monthly CTC × 12</td>
        </tr>
      </table>

      <h3 style="color:#1A73E8;">Estimated Take-Home</h3>

      <div style="background:#E9F7EF; padding:15px; border-radius:6px; border-left:4px solid #28A745;">
        <p style="font-size:20px; margin:0; font-weight:bold; color:#28A745;">
          ₹${fmt(estimatedTakeHome)} / Month
        </p>
      </div>

      <div style="background:#fff3cd; padding:20px; border:1px solid #ffeeba; margin-top:30px; border-radius:5px; color:#856404;">
        <h3 style="margin-top:0;">⚠️ Action Required: Acceptance</h3>
        <p>To accept this offer, please <strong>reply</strong> with these details:</p>
        <pre style="background:#fff; padding:10px; border:1px solid #ddd; font-family:monospace;">Name:
Location:
Address:
Date of Joining:
Notice period:</pre>
      </div>

      <p style="margin-top:25px; font-size:13px; color:#777;">
        Note: This is a provisional offer and not a formal contract. Salary components and statutory deductions are subject to applicable rules and final payroll verification.
      </p>

      ${HTML_SIGNATURE}

    </div>
  </body>
  </html>
  `;
}


export function buildHRNotificationHtml(candidate) {
  return `
    <div style="font-family: Arial, sans-serif; color: #333; max-width: 600px;">
      <h2 style="color: #1A73E8;">Action Required: Upload NDA Documents</h2>
      <p>Hi Jamuna,</p>
      <p>The candidate <b>${candidate.name}</b> has accepted the provisional offer for <b>${candidate.role || 'Software Engineer'}</b>.</p>
      
      <div style="background: #f1f8ff; padding: 20px; border-radius: 8px; border-left: 4px solid #1A73E8; margin: 20px 0;">
        <p style="margin: 0;"><strong>Next Step:</strong> Please upload the following files to the candidate's folder:</p>
        <ul style="margin-top: 10px;">
          <li><b>Unsigned NDA:</b> The blank template for the candidate to sign.</li>
          <li><b>Sample NDA:</b> A reference PDF showing correctly placed signatures.</li>
        </ul>
        <p style="margin: 10px 0 0 0;">The system will automatically notify the candidate once files are detected.</p>
      </div>

      <div style="text-align: center; margin-top: 25px;">
        <a href="${candidate.driveFolderWebViewLink}" 
           style="background: #1A73E8; color: white; padding: 12px 25px; text-decoration: none; border-radius: 5px; font-weight: bold;">
           Open Candidate Drive Folder
        </a>
      </div>
      ${HTML_SIGNATURE}
    </div>
  `;
}

export function buildCandidateDashboardHtml(candidate, docStatus) {
  const rows = Object.values(docStatus).map(doc => {
    let statusText = doc.verified ? "Approved" : doc.uploaded ? "Uploaded" : "Missing";
    let color = statusText === "Approved" ? "#059669" : statusText === "Uploaded" ? "#2563eb" : "#dc2626";
    return `<tr><td style="padding:10px; border-bottom:1px solid #eee;">${doc.name}</td><td style="padding:10px; border-bottom:1px solid #eee; text-align:right; color:${color}; font-weight:bold;">${statusText}</td></tr>`;
  }).join("");

  return `
    <div style="font-family: Arial, sans-serif; background: #f9f9f9; padding: 20px;">
      <div style="max-width: 600px; margin: auto; background: #fff; padding: 30px; border-radius: 8px; border: 1px solid #ddd;">
        <h2 style="color: #1A73E8;">Document Submission Required</h2>
        <p>Dear ${candidate.name},</p>
        
        <div style="background: #fff4e5; border-left: 4px solid #d97706; padding: 15px; margin: 20px 0;">
          <h3 style="margin:0 0 10px 0; color: #92400e;">⚠️ Important File Requirements</h3>
          <ul style="margin:0; padding-left:20px; color: #444;">
            <li><b>Format:</b> All documents MUST be in <b>PDF format</b> only.</li>
            <li><b>NDA:</b> Please sign the 'Unsigned NDA' provided in your folder.</li>
            <li><b>Reminders:</b> You will receive automated reminders at 10 AM and 2 PM daily until submission is complete.</li>
          </ul>
        </div>

        <table style="width: 100%; border-collapse: collapse;">
          <tr style="background: #f1f8ff;"><th style="padding:10px; text-align:left;">Document</th><th style="padding:10px; text-align:right;">Status</th></tr>
          ${rows}
        </table>

        <div style="text-align: center; margin-top: 25px;">
          <a href="${candidate.driveFolderWebViewLink}" style="background: #1A73E8; color: white; padding: 12px 25px; text-decoration: none; border-radius: 5px; font-weight: bold;">Access Your Folder</a>
        </div>
        ${HTML_SIGNATURE}
      </div>
    </div>`;
}