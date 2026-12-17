/**
 * The branded HTML shell shared by every email the app sends.
 *
 * Email clients are not browsers: layout is done with tables, styles are
 * inline, and the <style> block only adds what a client may safely ignore
 * (web font, small screens, dark mode). Every string passed in is plain text
 * and is escaped here.
 */
import { siteUrl } from "@/lib/env";

export type EmailTone = "danger" | "warning" | "accent" | "neutral";

export interface EmailSummaryRow {
  count: number;
  label: string;
  hint: string;
  tone: EmailTone;
}

export interface EmailContent {
  /** The preview line inboxes show next to the subject. */
  preheader: string;
  heading: string;
  greeting?: string;
  paragraphs: string[];
  summary?: EmailSummaryRow[];
  action?: { label: string; url: string };
  /** Print the action URL under the button, for links that must not be lost. */
  showActionUrl?: boolean;
  /** Small print under a divider, e.g. "you can ignore this email". */
  note?: string;
  /** Link to notification settings, for emails the reader can turn off. */
  showSettingsLink?: boolean;
  /** One-click unsubscribe, for mail the reader did not ask for this minute. */
  unsubscribeUrl?: string;
}

/** Who is writing, and how to reach them. Every message carries it. */
export function senderLine(): string {
  const address = process.env.MAIL_POSTAL_ADDRESS?.trim();

  return `Sent by Tattah Technologies${address ? `, ${address}` : ""}`;
}

// The light theme tokens from globals.css.
const PURPLE = "#21005D";
const INK = "#1A1A1A";
const MUTED = "#727272";
const PAGE = "#F4F4F4";
const LINE = "#EBEBEB";

const FONT = "Poppins,-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";

const TONES: Record<EmailTone, { text: string; background: string }> = {
  danger: { text: "#B3261E", background: "#FDECEC" },
  warning: { text: "#8A5A00", background: "#FFF4DC" },
  accent: { text: PURPLE, background: "#F4F0FB" },
  neutral: { text: "#4A4A4A", background: "#F4F4F4" },
};

export function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

export function renderEmail(content: EmailContent): string {
  const site = escapeHtml(siteUrl());
  const text = (value: string) =>
    `<p class="sm-ink" style="margin:0 0 16px;font-size:15px;line-height:1.65;color:${INK};">${escapeHtml(value)}</p>`;

  let body =
    `<h1 class="sm-heading" style="margin:0 0 20px;font-size:22px;line-height:1.35;font-weight:600;color:${PURPLE};">${escapeHtml(content.heading)}</h1>` +
    (content.greeting ? text(content.greeting) : "") +
    content.paragraphs.map(text).join("");

  if (content.summary?.length) {
    body += content.summary.map(summaryRow).join("");
  }

  if (content.action) {
    const url = escapeHtml(content.action.url);

    // The colour sits on the cell as well as the link so Outlook, which
    // ignores padding on links, still draws a solid button.
    body +=
      '<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:24px 0 8px;"><tr>' +
      `<td class="sm-button" align="center" bgcolor="${PURPLE}" style="border-radius:8px;background-color:${PURPLE};">` +
      `<a class="sm-button-link" href="${url}" target="_blank" style="display:inline-block;padding:13px 28px;font-family:${FONT};font-size:15px;font-weight:600;line-height:1.3;color:#FFFFFF;text-decoration:none;border-radius:8px;">${escapeHtml(content.action.label)}</a>` +
      "</td></tr></table>";

    if (content.showActionUrl) {
      body +=
        `<p class="sm-muted" style="margin:16px 0 0;font-size:12px;line-height:1.6;color:${MUTED};">Button not working? Paste this link into your browser:<br>` +
        `<a class="sm-link" href="${url}" style="color:${PURPLE};word-break:break-all;">${url}</a></p>`;
    }
  }

  if (content.note) {
    body += `<p class="sm-muted sm-rule" style="margin:24px 0 0;padding-top:16px;border-top:1px solid ${LINE};font-size:12px;line-height:1.6;color:${MUTED};">${escapeHtml(content.note)}</p>`;
  }

  const settings = content.showSettingsLink
    ? `<br><a class="sm-muted" href="${site}/settings" style="color:${MUTED};text-decoration:underline;">Change email notifications</a>`
    : "";

  const unsubscribe = content.unsubscribeUrl
    ? ` · <a class="sm-muted" href="${escapeHtml(content.unsubscribeUrl)}" style="color:${MUTED};text-decoration:underline;">Unsubscribe</a>`
    : "";

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light dark">
<meta name="supported-color-schemes" content="light dark">
<title>${escapeHtml(content.heading)}</title>
<style>
@font-face{font-family:Poppins;font-weight:400;src:url('${site}/assets/fonts/Poppins-400.woff2') format('woff2');}
@font-face{font-family:Poppins;font-weight:600;src:url('${site}/assets/fonts/Poppins-600.woff2') format('woff2');}
@media (max-width:600px){
.sm-outer{padding:12px 8px !important;}
.sm-pad{padding-left:22px !important;padding-right:22px !important;}
}
@media (prefers-color-scheme:dark){
.sm-page{background-color:#0E0E12 !important;}
.sm-card{background-color:#1A1A21 !important;border-color:#2A2A34 !important;}
.sm-ink{color:#F4F4F7 !important;}
.sm-heading,.sm-link{color:#B9A6F5 !important;}
.sm-muted{color:#9C9CA8 !important;}
.sm-rule{border-color:#2A2A34 !important;}
.sm-button{background-color:#B9A6F5 !important;}
.sm-button-link{color:#17003F !important;}
}
</style>
</head>
<body class="sm-page" style="margin:0;padding:0;background-color:${PAGE};">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;mso-hide:all;">${escapeHtml(content.preheader)}${"&#8199;&#847; ".repeat(60)}</div>
<table role="presentation" class="sm-page" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${PAGE}" style="background-color:${PAGE};">
<tr><td class="sm-outer" align="center" style="padding:32px 16px;font-family:${FONT};">
<table role="presentation" class="sm-card" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px;background-color:#FFFFFF;border:1px solid ${LINE};border-radius:12px;border-collapse:separate;text-align:left;">
<tr><td class="sm-pad" bgcolor="${PURPLE}" style="background-color:${PURPLE};padding:20px 36px;border-radius:11px 11px 0 0;">
<a href="${site}" target="_blank" style="text-decoration:none;"><img src="${site}/logo-wordmark-white.png" width="134" height="44" alt="Scrum Master" style="display:block;border:0;width:134px;height:44px;font-family:${FONT};font-size:18px;font-weight:600;color:#FFFFFF;"></a>
</td></tr>
<tr><td class="sm-pad" style="padding:32px 36px;font-family:${FONT};">${body}</td></tr>
</table>
<p class="sm-muted" style="max-width:560px;margin:18px auto 0;font-size:12px;line-height:1.8;color:${MUTED};text-align:center;"><a class="sm-muted" href="${site}" style="color:${MUTED};font-weight:600;text-decoration:none;">Scrum Master</a> · Tasks, sprints and reminders for you and your team${settings}${unsubscribe}<br>${escapeHtml(senderLine())}</p>
</td></tr>
</table>
</body>
</html>`;
}

function summaryRow(row: EmailSummaryRow): string {
  const tone = TONES[row.tone];

  return (
    `<table role="presentation" class="sm-rule" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 10px;border:1px solid ${LINE};border-radius:10px;border-collapse:separate;"><tr>` +
    '<td width="64" valign="middle" style="padding:12px 0 12px 12px;">' +
    `<div style="width:44px;height:44px;line-height:44px;border-radius:10px;background-color:${tone.background};color:${tone.text};font-size:18px;font-weight:600;text-align:center;">${row.count}</div>` +
    '</td><td valign="middle" style="padding:12px 14px 12px 4px;">' +
    `<div class="sm-ink" style="font-size:14px;font-weight:600;line-height:1.4;color:${INK};">${escapeHtml(row.label)}</div>` +
    `<div class="sm-muted" style="font-size:12px;line-height:1.5;color:${MUTED};">${escapeHtml(row.hint)}</div>` +
    "</td></tr></table>"
  );
}
