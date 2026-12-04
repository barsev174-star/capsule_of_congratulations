type EmailLink = { label: string; href: string };
type BrandedEmail = {
  subject: string;
  title: string;
  paragraphs: string[];
  action: EmailLink;
  extraLinks?: EmailLink[];
  footer?: string[];
  closing?: string[];
  giftIllustration?: boolean;
};

const colors = {
  background: "#f7f3ee", card: "#ffffff", border: "#dedfe3", text: "#202124",
  muted: "#5f6368", accent: "#e9652f"
};
const supportAddress = "support@slovesto.ru";

export const emailSite = () => new URL(process.env.NEXT_PUBLIC_SITE_URL?.trim() || "https://slovesto.ru").origin;
const escapeEmailHtml = (value: string) => value.replace(/[&<>"']/g, (character) => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
})[character]!);

function paragraph(text: string, bottom = 16) {
  return `<p style="margin:0 0 ${bottom}px;overflow-wrap:anywhere">${escapeEmailHtml(text).replace(/\r?\n/g, "<br>")}</p>`;
}

function link({ label, href }: EmailLink) {
  return `<a href="${escapeEmailHtml(href)}" style="color:${colors.text};text-decoration:underline">${escapeEmailHtml(label)}</a>`;
}

export function renderBrandedEmail(message: BrandedEmail, site = emailSite()) {
  const { action, extraLinks = [], footer = [], closing = [] } = message;
  const brandMark = escapeEmailHtml(new URL("/brand/email-mark.png", site).href);
  const giftArt = escapeEmailHtml(new URL("/brand/email-gift-envelope.png", site).href);
  const align = message.giftIllustration ? "center" : "left";
  const giftActionLayout = message.giftIllustration ? ' width="100%" align="center"' : "";
  const giftActionStyle = message.giftIllustration ? "width:100%;max-width:352px;margin:4px auto 0" : "margin:4px 0 0";
  const html = `<!doctype html>
<html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeEmailHtml(message.subject)}</title></head>
<body style="margin:0;padding:0;background-color:${colors.background};color:${colors.text}">
<table role="presentation" width="100%" bgcolor="${colors.background}" cellspacing="0" cellpadding="0" border="0" style="width:100%;background-color:${colors.background}">
<tr><td align="center" style="padding:24px 12px">
<!--[if mso]><table role="presentation" width="600" cellspacing="0" cellpadding="0" border="0"><tr><td><![endif]-->
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="width:100%;max-width:600px;font-family:Arial,Helvetica,sans-serif;color:${colors.text}">
<tr><td style="padding:0 12px 14px">
<img src="${brandMark}" alt="" width="36" style="display:inline-block;width:36px;height:auto;border:0;vertical-align:middle">
<span style="display:inline-block;vertical-align:middle;font:700 23px/32px Georgia,'Times New Roman',serif;color:${colors.text}">Slovesto</span></td></tr>
<tr><td align="${align}" bgcolor="${colors.card}" style="padding:24px;text-align:${align};background-color:${colors.card};border:1px solid ${colors.border};border-radius:20px">
${message.giftIllustration ? `<img src="${giftArt}" alt="" width="140" style="display:block;width:140px;max-width:100%;height:auto;margin:0 auto 16px;border:0">` : ""}
<h1 style="margin:0 0 16px;font-family:Georgia,'Times New Roman',serif;font-size:30px;line-height:1.13;color:${colors.text}">${escapeEmailHtml(message.title)}</h1>
<div style="font-size:16px;line-height:1.55">
${message.paragraphs.map((text) => paragraph(text)).join("")}
<table role="presentation"${giftActionLayout} cellspacing="0" cellpadding="0" border="0" style="${giftActionStyle}"><tr>
<td align="center" bgcolor="${colors.accent}" style="background-color:${colors.accent};border-radius:999px;mso-padding-alt:13px 18px">
<a href="${escapeEmailHtml(action.href)}" style="display:block;padding:13px 18px;mso-padding-alt:0;color:#ffffff;text-decoration:none;font-size:20px;font-weight:700;line-height:24px">${escapeEmailHtml(action.label)}</a>
</td></tr></table>
${extraLinks.map((item) => `<p style="margin:16px 0 0">${link(item)}</p>`).join("")}
${closing.length ? `<div style="padding-top:22px">${closing.map((text, index) => paragraph(text, index < closing.length - 1 ? 12 : 0)).join("")}</div>` : ""}
</div></td></tr>
<tr><td style="padding:16px 12px 0;font-size:14px;line-height:1.5;color:${colors.muted}">
${footer.map((text) => paragraph(text, 8)).join("")}
<p style="margin:0">${link({ label: supportAddress, href: "mailto:" + supportAddress })}</p></td></tr>
</table>
<!--[if mso]></td></tr></table><![endif]-->
</td></tr></table></body></html>`;
  const text = [
    message.title, ...message.paragraphs,
    ...[action, ...extraLinks].map(({ label, href }) => `${label}: ${href}`),
    ...closing, ...footer, `Поддержка: ${supportAddress}`
  ].join("\n\n");
  return { subject: message.subject, html, text };
}
