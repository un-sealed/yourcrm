import { escapeHtml } from "./values"

/**
 * One description of an email, rendered as HTML and as text. Both come from
 * the same words, so the text version can never fall behind.
 *
 * Strings are plain text here; the renderer escapes them. The colours are the
 * tokens of docs/design/DASHBOARD-REDESIGN.md, written out because mail apps
 * know no CSS variables. Layout is tables and inline styles for the same
 * reason; the style block only adds what an app may ignore without harm:
 * dark mode and tighter spacing on a phone.
 */
export type EmailContent = {
  subject: string
  /** What an inbox shows after the subject. */
  preview: string
  /** Shown at the top. Left out it is Unsealed CRM; a customer portal shows the workspace. */
  from?: string
  heading: string
  paragraphs: string[]
  action?: {
    label: string
    url: string
    /** Also print the address, for apps that block the button. For links people wait for. */
    printUrl?: boolean
  }
  /** Small print right under the button: how long the link works. */
  note?: string
  /** What to do when something is wrong, after the button. */
  closing?: string[]
  /** Why this person got the email, and what to do if they did not ask for it. */
  footer: string[]
  footerLink?: { label: string; url: string }
}

export type RenderedEmail = { subject: string; html: string; text: string }

const PRODUCT = "Unsealed CRM"
const FONT = "Manrope,-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif"

/**
 * A long web address or name has no place to break, and one of them would
 * make the whole email wider than a phone. Mail apps know one or the other.
 */
const BREAK_LONG_WORDS = "word-break:break-word;overflow-wrap:anywhere;"

export function renderEmail(content: EmailContent): RenderedEmail {
  return { subject: content.subject, html: renderHtml(content), text: renderText(content) }
}

function renderText(content: EmailContent): string {
  const blocks = [content.heading, ...content.paragraphs]
  if (content.action) blocks.push(`${content.action.label}:\n${content.action.url}`)
  if (content.note) blocks.push(content.note)
  blocks.push(...(content.closing ?? []), "-- ", ...content.footer)
  if (content.footerLink) blocks.push(`${content.footerLink.label}:\n${content.footerLink.url}`)
  blocks.push(signature(content))
  return `${blocks.join("\n\n")}\n`
}

function signature(content: EmailContent): string {
  return content.from ? `Sent for ${content.from} with ${PRODUCT}` : PRODUCT
}

function renderHtml(content: EmailContent): string {
  const body = [
    header(content.from),
    `<h1 class="ink" style="margin:0 0 16px;font-size:26px;line-height:1.25;font-weight:600;letter-spacing:-0.02em;color:#111113;">${escapeHtml(content.heading)}</h1>`,
    ...content.paragraphs.map((text) => paragraph(text)),
    content.action ? button(content.action) : "",
    content.note ? small(content.note, "0 0 16px") : "",
    content.action?.printUrl ? printedUrl(content.action.url) : "",
    ...(content.closing ?? []).map((text) => paragraph(text)),
  ]
  const footer = [
    ...content.footer.map((text) => small(text, "0 0 10px")),
    content.footerLink
      ? `<p class="soft" style="margin:0 0 10px;font-size:13px;line-height:1.55;color:#5c5c63;"><a class="ink" href="${escapeHtml(content.footerLink.url)}" style="color:#111113;text-decoration:underline;">${escapeHtml(content.footerLink.label)}</a></p>`
      : "",
    small(signature(content), "0"),
  ]

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<meta name="supported-color-schemes" content="light dark">
<meta name="format-detection" content="telephone=no, date=no, address=no, email=no, url=no">
<title>${escapeHtml(content.subject)}</title>
<style>
:root { color-scheme: light dark; supported-color-schemes: light dark; }
@media (max-width: 600px) {
  .page { padding: 16px 10px 28px !important; }
  .card { padding: 28px 22px 12px !important; border-radius: 20px !important; }
  .foot { padding: 20px 22px 0 !important; }
}
@media (prefers-color-scheme: dark) {
  .canvas { background: #0b0b0c !important; }
  .card { background: #161618 !important; border-color: #26262a !important; }
  .ink { color: #f4f4f5 !important; }
  .soft { color: #a3a3ab !important; }
  .ring { border-color: #f4f4f5 !important; }
  .button { background: #c8f135 !important; }
  .button a { color: #111113 !important; }
}
</style>
</head>
<body class="canvas" style="margin:0;padding:0;background:#eeeeec;">
<div style="display:none;max-height:0;overflow:hidden;mso-hide:all;">${escapeHtml(content.preview)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
<tr><td class="canvas page" align="center" style="padding:40px 16px;background:#eeeeec;font-family:${FONT};">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px;text-align:left;">
<tr><td class="card" style="padding:36px 40px 20px;background:#ffffff;border:1px solid #e6e6e2;border-radius:24px;${BREAK_LONG_WORDS}">
${body.filter(Boolean).join("\n")}
</td></tr>
<tr><td class="foot" style="padding:24px 40px 0;${BREAK_LONG_WORDS}">
${footer.filter(Boolean).join("\n")}
</td></tr>
</table>
</td></tr>
</table>
</body>
</html>
`
}

/**
 * The mark is drawn with borders: mail apps drop inline SVG, and a picture
 * would stay blank until the reader allows images.
 */
function header(from: string | undefined): string {
  const mark = from
    ? ""
    : `<span aria-hidden="true" style="display:inline-block;width:24px;height:22px;margin-right:8px;vertical-align:middle;line-height:0;mso-hide:all;"><span class="ring" style="display:inline-block;width:12px;height:12px;border:3px solid #111113;border-radius:50%;vertical-align:bottom;margin-top:4px;"></span><span style="display:inline-block;width:6px;height:6px;margin-left:-5px;border-radius:50%;background:#c8f135;vertical-align:top;margin-top:2px;"></span></span>`
  return `<p class="ink" style="margin:0 0 28px;font-size:15px;line-height:22px;font-weight:700;color:#111113;">${mark}<span style="vertical-align:middle;">${escapeHtml(from ?? PRODUCT)}</span></p>`
}

function paragraph(text: string): string {
  return `<p class="ink" style="margin:0 0 16px;font-size:16px;line-height:1.6;color:#111113;">${withBreaks(text)}</p>`
}

function small(text: string, margin: string): string {
  return `<p class="soft" style="margin:${margin};font-size:13px;line-height:1.55;color:#5c5c63;">${withBreaks(text)}</p>`
}

function button(action: { label: string; url: string }): string {
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:24px 0 20px;border-collapse:separate;"><tr><td class="button" style="border-radius:999px;background:#111113;"><a href="${escapeHtml(action.url)}" style="display:inline-block;padding:14px 28px;font-size:16px;line-height:1.25;font-weight:600;color:#ffffff;text-decoration:none;border-radius:999px;">${escapeHtml(action.label)}</a></td></tr></table>`
}

function printedUrl(url: string): string {
  const safe = escapeHtml(url)
  return `<p class="soft" style="margin:0 0 20px;font-size:13px;line-height:1.55;color:#5c5c63;">If the button does not work, copy this address into your browser:<br><a class="soft" href="${safe}" style="color:#5c5c63;text-decoration:underline;word-break:break-all;">${safe}</a></p>`
}

function withBreaks(text: string): string {
  return escapeHtml(text).replace(/\n/g, "<br>\n")
}
