import nodemailer, { type Transporter } from "nodemailer";
import type { Email } from "./email-templates";

let transporter: Transporter | null = null;

function getTransporter() {
  if (!transporter) {
    transporter = nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port: Number(process.env.SMTP_PORT ?? 587),
      secure: Number(process.env.SMTP_PORT) === 465,
      auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS } : undefined,
    });
  }
  return transporter;
}

export async function sendEmail(to: string | string[], email: Email): Promise<boolean> {
  if (!process.env.SMTP_HOST) {
    console.warn(`[email] SMTP_HOST not set, skipping "${email.subject}" to ${to}`);
    return false;
  }
  await getTransporter().sendMail({
    from: process.env.MAIL_FROM ?? process.env.SMTP_USER,
    to,
    subject: email.subject,
    html: email.html,
    text: email.text,
  });
  return true;
}
