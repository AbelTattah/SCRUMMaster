/** The small page behind the links in our emails. A button, not the link itself,
 * makes the change, so a mail scanner that opens every link changes nothing. */
import { escapeHtml } from "@/lib/emailLayout";

export function emailPage(title: string, text: string, button?: string, status = 200): Response {
  const form = button
    ? `<form method="post"><button style="font:600 15px system-ui;padding:12px 20px;border:0;border-radius:8px;background:#21005D;color:#fff;cursor:pointer">${escapeHtml(button)}</button></form>`
    : "";

  return new Response(
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${escapeHtml(title)}</title></head>` +
      `<body style="font-family:system-ui,sans-serif;max-width:460px;margin:15vh auto;padding:0 20px;color:#1a1a1a">` +
      `<h1 style="font-size:22px;color:#21005D">${escapeHtml(title)}</h1><p style="line-height:1.6">${escapeHtml(text)}</p>${form}` +
      `<p style="margin-top:24px"><a href="/settings" style="color:#21005D">Notification settings</a></p></body></html>`,
    { status, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } },
  );
}
