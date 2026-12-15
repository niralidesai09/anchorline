import nodemailer, { type Transporter } from "nodemailer";
import { env, opt } from "./env";

let transport: Transporter | null = null;

export function emailConfigured() {
  return !!(opt("GMAIL_USER") && opt("GMAIL_APP_PASSWORD"));
}

function tx() {
  if (!transport) {
    transport = nodemailer.createTransport({
      host: "smtp.gmail.com", port: 465, secure: true,
      auth: { user: env.gmailUser(), pass: env.gmailAppPassword() },
    });
  }
  return transport;
}

export async function sendEmail(o: { to: string; subject: string; text: string; html?: string; inReplyTo?: string }) {
  const info = await tx().sendMail({
    from: `Anchorline Pilot <${env.gmailUser()}>`,
    to: o.to,
    subject: o.subject,
    text: o.text,
    html: o.html,
    ...(o.inReplyTo ? { inReplyTo: o.inReplyTo, references: [o.inReplyTo] } : {}),
  });
  return info.messageId as string;
}

export const escapeHtml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
