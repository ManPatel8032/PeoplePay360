/**
 * Payslip delivery through configured SMTP, optional Ethereal preview, or the local outbox.
 */
import nodemailer from 'nodemailer';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUTBOX = path.join(__dirname, '..', '..', 'outbox');

let activeTransport = null;
let activeTransportPromise = null;
let isEthereal = false;

const money = (n) => Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 });
const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => ({
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
})[char]);

/**
 * Initializes and caches the configured transport. Ethereal is opt-in because it
 * sends message contents to a third-party test inbox.
 */
export async function getTransport() {
  if (activeTransport) return { transport: activeTransport, isEthereal };
  if (activeTransportPromise) return activeTransportPromise;

  activeTransportPromise = (async () => {
    if (process.env.SMTP_HOST) {
      const port = Number(process.env.SMTP_PORT) || 587;
      activeTransport = nodemailer.createTransport({
        host: process.env.SMTP_HOST,
        port,
        secure: port === 465,
        requireTLS: port !== 465,
        auth: process.env.SMTP_USER
          ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS }
          : undefined,
      });
    } else if (process.env.MAIL_USE_ETHEREAL === 'true') {
      try {
        const account = await nodemailer.createTestAccount();
        activeTransport = nodemailer.createTransport({
          host: 'smtp.ethereal.email',
          port: 587,
          secure: false,
          auth: { user: account.user, pass: account.pass },
        });
        isEthereal = true;
        console.log(`[mail:ethereal] Initialized test account (${account.user})`);
      } catch (err) {
        console.warn(`[mail] Failed to initialize Ethereal: ${err.message}`);
      }
    }

    return { transport: activeTransport, isEthereal };
  })().finally(() => {
    activeTransportPromise = null;
  });

  return activeTransportPromise;
}

function renderPayslipHtml(slip) {
  const employeeName = escapeHtml(slip.employee_name);
  const periodStart = escapeHtml(slip.period_start);
  const periodEnd = escapeHtml(slip.period_end);
  const structureName = escapeHtml(slip.structure_name || 'Standard');

  return `
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Payslip — ${employeeName}</title>
</head>
<body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; background-color: #f1f5f9; margin: 0; padding: 24px; color: #1e293b;">
  <div style="max-width: 580px; margin: 0 auto; background: #ffffff; border-radius: 12px; overflow: hidden; border: 1px solid #e2e8f0; box-shadow: 0 4px 6px -1px rgba(0, 0, 0, 0.05);">
    <div style="background: linear-gradient(135deg, #1e293b 0%, #0f172a 100%); padding: 24px; text-align: left;">
      <div style="font-size: 20px; font-weight: 700; color: #ffffff; letter-spacing: -0.5px;">PeoplePay360</div>
      <div style="font-size: 13px; color: #94a3b8; margin-top: 4px;">Automated Payroll &amp; Compliance</div>
    </div>
    <div style="padding: 24px;">
      <h2 style="font-size: 18px; font-weight: 600; color: #0f172a; margin: 0 0 12px 0;">Payslip Notification</h2>
      <p style="font-size: 14px; line-height: 1.6; color: #475569; margin: 0 0 16px 0;">
        Hello <strong>${employeeName}</strong>,
      </p>
      <p style="font-size: 14px; line-height: 1.6; color: #475569; margin: 0 0 20px 0;">
        Your payslip for the pay period <strong>${periodStart}</strong> to <strong>${periodEnd}</strong> has been finalized and computed. Please find your detailed payslip attached as a PDF document.
      </p>

      <div style="background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 16px; margin-bottom: 24px;">
        <table style="width: 100%; border-collapse: collapse; font-size: 14px;">
          <tr>
            <td style="padding: 6px 0; color: #64748b;">Pay Period</td>
            <td style="padding: 6px 0; font-weight: 600; text-align: right; color: #0f172a;">${periodStart} → ${periodEnd}</td>
          </tr>
          <tr>
            <td style="padding: 6px 0; color: #64748b;">Salary Structure</td>
            <td style="padding: 6px 0; font-weight: 600; text-align: right; color: #0f172a;">${structureName}</td>
          </tr>
          <tr style="border-top: 1px solid #cbd5e1;">
            <td style="padding: 10px 0 4px 0; font-size: 15px; font-weight: 600; color: #0f172a;">Net Payable</td>
            <td style="padding: 10px 0 4px 0; font-size: 18px; font-weight: 700; text-align: right; color: #16a34a;">₹${money(slip.net)}</td>
          </tr>
        </table>
      </div>

      <p style="font-size: 13px; line-height: 1.5; color: #64748b; margin: 0;">
        If you have any questions regarding deductions, working schedule hours, or tax withholdings, please reach out to your HR / Payroll department.
      </p>
    </div>
    <div style="background: #f8fafc; border-top: 1px solid #e2e8f0; padding: 16px 24px; text-align: center; font-size: 12px; color: #94a3b8;">
      &copy; ${new Date().getFullYear()} PeoplePay360. All rights reserved. Confidential payroll document.
    </div>
  </div>
</body>
</html>
  `.trim();
}

export async function sendPayslipMail(slip, pdfBuffer) {
  const filename = `payslip-${slip.employee_name.replace(/\W+/g, '-')}-${slip.period_start}.pdf`;
  const targetRecipient = process.env.MAIL_REDIRECT_TO || slip.work_email;
  const isRedirected = Boolean(process.env.MAIL_REDIRECT_TO && process.env.MAIL_REDIRECT_TO !== slip.work_email);
  const subject = isRedirected
    ? `[Payslip: ${slip.employee_name}] ${slip.period_start} to ${slip.period_end}`
    : `Payslip — ${slip.period_start} to ${slip.period_end}`;
  const text = `Hi ${slip.employee_name},\n\nYour payslip for ${slip.period_start} – ${slip.period_end} is attached.\nNet payable: ₹${money(slip.net)}${isRedirected ? `\n\n(Original recipient: ${slip.work_email})` : ''}\n\n— PeoplePay360 Payroll`;

  const message = {
    from: process.env.MAIL_FROM || 'payroll@peoplepay360.example',
    to: targetRecipient,
    subject,
    text,
    html: renderPayslipHtml(slip),
    attachments: [{ filename, content: pdfBuffer, contentType: 'application/pdf' }],
  };

  try {
    const { transport, isEthereal: usingEthereal } = await getTransport();
    if (transport) {
      const info = await transport.sendMail(message);
      const previewUrl = usingEthereal ? nodemailer.getTestMessageUrl(info) : null;
      if (previewUrl) console.log(`[mail:preview] ${previewUrl}`);
      return {
        mode: usingEthereal ? 'ethereal' : 'smtp',
        to: targetRecipient,
        originalTo: slip.work_email,
        messageId: info.messageId,
        previewUrl: previewUrl || undefined,
      };
    }
  } catch (err) {
    console.warn(`[mail:error] SMTP delivery failed for ${targetRecipient}: ${err.message}. Falling back to outbox.`);
  }

  fs.mkdirSync(OUTBOX, { recursive: true });
  const file = path.join(OUTBOX, filename);
  fs.writeFileSync(file, pdfBuffer);
  console.log(`[mail:outbox] ${targetRecipient} <- ${filename}`);
  return { mode: 'outbox', to: targetRecipient, originalTo: slip.work_email, file };
}

export async function sendCustomMail({ to, subject, text, html, attachments = [] }) {
  const { transport, isEthereal: usingEthereal } = await getTransport();
  if (!transport) throw new Error('SMTP is not configured for sending custom email');

  const info = await transport.sendMail({
    from: process.env.MAIL_FROM || 'noreply@peoplepay360.example',
    to,
    subject,
    text,
    html,
    attachments,
  });
  const previewUrl = usingEthereal ? nodemailer.getTestMessageUrl(info) : null;
  return {
    mode: usingEthereal ? 'ethereal' : 'smtp',
    to,
    messageId: info.messageId,
    previewUrl: previewUrl || undefined,
  };
}
