import sanitizeHtml, { type Attributes, type IOptions } from "sanitize-html"

/**
 * Email HTML (spec 14-email §17).
 *
 * THE POSTURE: whoever can send us an email decides what is in it. The app
 * shows the TEXT of a message and never its HTML, so nothing in the browser
 * depends on this file today. It makes the two things that do touch the HTML
 * safe:
 *
 * - `sanitizeEmailHtml()` cleans the copy in `email_messages.body_html`, and
 *   the HTML of every email we send. A view that shows it later starts from
 *   a clean copy. It should still put it into a sandboxed frame.
 * - `emailHtmlToText()` derives the text when an email only has HTML.
 *
 * HOW: a parser takes the markup apart and only what is listed below is
 * written again, with every value escaped. Nothing is searched for and cut
 * out. That is also the answer to "mutation XSS", where markup is harmless
 * until a browser repairs it: those tricks need an element whose content is
 * not parsed as HTML (`style`, `noscript`, `textarea`, `svg`, `math`, …), and
 * none of them is ever written.
 *
 * IMAGES ON OTHER SERVERS tell the sender when and where an email was opened.
 * In mail we receive they are parked: the address moves to `data-remote-src`,
 * so nothing loads until somebody asks for it. Images inside the email
 * (`cid:` and small `data:` ones) stay.
 */

const TEXT_TAGS = [
  ...["a", "abbr", "b", "big", "br", "cite", "code", "del", "em", "font", "i", "ins", "kbd", "q"],
  ...["s", "samp", "small", "span", "strike", "strong", "sub", "sup", "tt", "u"],
]
const BLOCK_TAGS = [
  ...["address", "blockquote", "center", "dd", "div", "dl", "dt", "h1", "h2", "h3", "h4", "h5"],
  ...["h6", "hr", "li", "ol", "p", "pre", "table", "tr", "ul"],
]
const TABLE_PARTS = ["caption", "col", "colgroup", "tbody", "td", "tfoot", "th", "thead"]

/**
 * Dropped together with what is in them. All other unknown elements lose
 * only their tags, so that an email never disappears because of its wrapper.
 */
const DROPPED_WITH_CONTENT = [
  ...["applet", "audio", "iframe", "math", "noembed", "noframes", "noscript", "object", "option"],
  ...["script", "style", "svg", "template", "textarea", "title", "video", "xmp"],
]

const ALLOWED_ATTRIBUTES: Record<string, string[]> = {
  "*": ["align", "bgcolor", "dir", "height", "lang", "style", "title", "valign", "width"],
  a: ["href", "rel", "target"],
  col: ["span"],
  colgroup: ["span"],
  font: ["color", "face", "size"],
  img: ["alt", "data-remote-src", "src"],
  li: ["value"],
  ol: ["start", "type"],
  table: ["border", "cellpadding", "cellspacing"],
  td: ["colspan", "rowspan"],
  th: ["colspan", "rowspan"],
}

/**
 * Inline styles are how emails are laid out. These properties cannot load
 * anything and cannot put the email on top of the page around it.
 */
const SAFE_STYLES = [
  ...["background", "background-color", "color", "opacity"],
  ...["font-size", "font-style", "font-weight", "letter-spacing", "line-height"],
  ...["text-align", "text-decoration", "text-indent", "text-transform", "vertical-align"],
  ...["direction", "overflow-wrap", "white-space", "word-break", "word-wrap"],
  ...["height", "max-height", "max-width", "min-height", "min-width", "overflow", "width"],
  ...["clear", "display", "float", "list-style-type", "table-layout"],
  ...["margin", "margin-bottom", "margin-left", "margin-right", "margin-top"],
  ...["padding", "padding-bottom", "padding-left", "padding-right", "padding-top"],
  ...["border", "border-bottom", "border-left", "border-right", "border-top"],
  ...["border-collapse", "border-color", "border-radius", "border-spacing", "border-style"],
  "border-width",
]

const STYLE_TOKEN =
  "(?:(?:\\d{1,5}|\\d{0,5}\\.\\d{1,5})(?:px|pt|em|rem|ex|ch|%)?|#[\\da-f]{3,8}|(?:rgb|hsl)a?\\([\\d\\s.,%/]{1,60}\\)|[a-z][a-z-]{1,30})"
/** One to four sizes, colours or keywords. No `url()`, no functions, no negative sizes. */
const SAFE_STYLE_VALUE = new RegExp(`^${STYLE_TOKEN}(?:\\s+${STYLE_TOKEN}){0,3}$`, "i")

/**
 * Deeper than any real email, and well below the 512 levels at which
 * browsers start to move elements around.
 */
const NESTING_LIMIT = 250

const SAFE_IMAGE_DATA = /^data:image\/(?:png|jpe?g|gif|webp);base64,[a-z\d+/=\s]+$/i

/** Nothing relative: in the app that would be a link to ourselves. */
const LINK_PROTOCOLS = ["http:", "https:", "mailto:", "tel:"]

/** Control characters, except for line breaks and tabs. Postgres cannot store the first of them. */
const CONTROL_CHARACTERS = /[^\P{Cc}\n\t]/gu

export type EmailHtmlOptions = {
  /**
   * `park` is for mail we receive, and the default: images on other servers
   * do not load. `keep` is for mail we send.
   */
  remoteImages?: "park" | "keep"
}

/** True unless the value is a whole web, mail or phone address. */
export function isUnsafeEmailUrl(value: string): boolean {
  return protocolOf(value, LINK_PROTOCOLS) === null
}

/** Read the way a browser reads it, so that hidden characters cannot hide a scheme. */
function protocolOf(value: string, allowed: readonly string[]): string | null {
  try {
    const { protocol } = new URL(value)
    return allowed.includes(protocol) ? protocol : null
  } catch {
    return null
  }
}

function without(attributes: Attributes, names: readonly string[]): Attributes {
  return Object.fromEntries(Object.entries(attributes).filter(([name]) => !names.includes(name)))
}

function linkAttributes(attributes: Attributes): Attributes {
  const rest = without(attributes, ["href", "target", "rel"])
  const href = attributes.href ?? ""
  const protocol = protocolOf(href, LINK_PROTOCOLS)
  if (protocol === null) return rest
  return protocol.startsWith("http")
    ? { ...rest, href, target: "_blank", rel: "noopener noreferrer" }
    : { ...rest, href }
}

function imageAttributes(attributes: Attributes, remoteImages: "park" | "keep"): Attributes {
  const rest = without(attributes, ["src", "data-remote-src"])
  // An email that was cleaned before comes back with its images parked.
  for (const address of [attributes.src, attributes["data-remote-src"]]) {
    const value = address?.trim() ?? ""
    if (/^cid:[^\s<>"']+$/i.test(value) || SAFE_IMAGE_DATA.test(value))
      return { ...rest, src: value }
    if (protocolOf(value, ["http:", "https:"])) {
      return { ...rest, [remoteImages === "keep" ? "src" : "data-remote-src"]: value }
    }
  }
  return rest
}

function htmlOptions(remoteImages: "park" | "keep"): IOptions {
  return {
    allowedTags: [...TEXT_TAGS, ...BLOCK_TAGS, ...TABLE_PARTS, "img"],
    nonTextTags: DROPPED_WITH_CONTENT,
    allowedAttributes: ALLOWED_ATTRIBUTES,
    allowedStyles: {
      "*": {
        ...Object.fromEntries(SAFE_STYLES.map((property) => [property, [SAFE_STYLE_VALUE]])),
        "font-family": [/^[\w\s,'"-]{1,200}$/],
      },
    },
    // Checked again by the library, after the functions below did it.
    allowedSchemes: ["http", "https", "mailto", "tel"],
    allowedSchemesByTag: { img: ["http", "https", "cid", "data"] },
    allowProtocolRelative: false,
    nestingLimit: NESTING_LIMIT,
    transformTags: {
      a: (tagName, attribs) => ({ tagName, attribs: linkAttributes(attribs) }),
      img: (tagName, attribs) => ({ tagName, attribs: imageAttributes(attribs, remoteImages) }),
    },
    exclusiveFilter: ({ tag, attribs }) => {
      // A link that leads nowhere is only its text, an image that shows nothing is nothing.
      if (tag === "a") return attribs.href ? false : "excludeTag"
      return tag === "img" && !attribs.src && !attribs["data-remote-src"] && !attribs.alt
    },
  }
}

const PARK_IMAGES = htmlOptions("park")
const KEEP_IMAGES = htmlOptions("keep")

/** A clean copy of an email's HTML. Null when nothing is left. */
export function sanitizeEmailHtml(
  html: string | null | undefined,
  options: EmailHtmlOptions = {},
): string | null {
  if (typeof html !== "string") return null
  const clean = sanitizeHtml(
    html.replace(CONTROL_CHARACTERS, ""),
    options.remoteImages === "keep" ? KEEP_IMAGES : PARK_IMAGES,
  )
    // Entities like `&#8;` bring new ones in.
    .replace(CONTROL_CHARACTERS, "")
    .trim()
  return clean === "" ? null : clean
}

/**
 * Stand-ins while HTML is turned into text, from the range Unicode leaves to
 * private use: the edge of a block, and a line break somebody asked for.
 */
const BLOCK_EDGE = "\uE000"
const LINE_BREAK = "\uE001"
const STAND_INS = new RegExp(`[${BLOCK_EDGE}${LINE_BREAK}]`, "g")
const BREAK_RUN = new RegExp(
  `[ ${BLOCK_EDGE}${LINE_BREAK}]*[${BLOCK_EDGE}${LINE_BREAK}][ ${BLOCK_EDGE}${LINE_BREAK}]*`,
  "g",
)

export type EmailTextOptions = {
  /** Write the address of a link behind its words, for readers who only see the text. */
  linkTargets?: boolean
}

const TEXT_OPTIONS: IOptions = {
  allowedTags: [...BLOCK_TAGS, "article", "br", "section", "td", "th"],
  allowedAttributes: {},
  nonTextTags: DROPPED_WITH_CONTENT,
  nestingLimit: NESTING_LIMIT,
}
const TEXT_AND_LINKS_OPTIONS: IOptions = {
  ...TEXT_OPTIONS,
  allowedTags: [...(TEXT_OPTIONS.allowedTags || []), "a"],
  allowedAttributes: { a: ["href"] },
  transformTags: PARK_IMAGES.transformTags,
  exclusiveFilter: PARK_IMAGES.exclusiveFilter,
  allowedSchemes: PARK_IMAGES.allowedSchemes,
}

/**
 * The readable text of an HTML body, laid out the way a browser would: white
 * space means nothing, blocks start on a new line and `<br>` breaks one. The
 * result is plain text, which the app escapes like any other.
 */
export function emailHtmlToText(
  html: string | null | undefined,
  options: EmailTextOptions = {},
): string {
  if (typeof html !== "string" || html === "") return ""
  // From here on the only tags are bare block tags (and links), and the only
  // entities are the three the library writes.
  const marked = sanitizeHtml(
    html.replace(CONTROL_CHARACTERS, "").replace(STAND_INS, ""),
    options.linkTargets ? TEXT_AND_LINKS_OPTIONS : TEXT_OPTIONS,
  )
  return (
    marked
      .replace(/<a href="([^"]*)">([\s\S]*?)<\/a>/g, (_, href: string, label: string) => {
        const target = href.replace(/^(?:mailto|tel):/, "")
        return label.includes(target) ? label : `${label} (${target})`
      })
      // Links inside links, which the line above reads as one.
      .replace(/<\/?a\b[^>]*>/g, "")
      .replace(/<pre>[\s\S]*?<\/pre>/g, (block) => block.replace(/\n/g, LINE_BREAK))
      .replace(/\s+/g, " ")
      .replace(/<br \/>/g, LINE_BREAK)
      .replace(/<\/?t[dh]>/g, " ")
      .replace(/<[^>]*>/g, BLOCK_EDGE)
      .replace(/ {2,}/g, " ")
      .replace(BREAK_RUN, (run) => {
        const breaks = run.split(LINE_BREAK).length - 1
        // A `<br>` at the very end of a block adds no line of its own.
        const ownLine = run.includes(BLOCK_EDGE) && !run.trimStart().startsWith(LINE_BREAK) ? 1 : 0
        return "\n".repeat(Math.min(Math.max(breaks + ownLine, 1), 2))
      })
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&quot;/g, '"')
      .replace(/&amp;/g, "&")
      .replace(CONTROL_CHARACTERS, "")
      .trim()
  )
}

/**
 * The body text to store and show: the email's own text part when it has one,
 * otherwise the text of its HTML.
 */
export function emailDisplayText(
  bodyText: string | null | undefined,
  bodyHtml: string | null | undefined,
  options: EmailTextOptions = {},
): string {
  const text = (bodyText ?? "").replace(/\r\n?/g, "\n").replace(CONTROL_CHARACTERS, "").trim()
  return text === "" ? emailHtmlToText(bodyHtml, options) : text
}

/** Single-line preview for thread lists. Never longer than the column. */
export function emailSnippetOf(
  bodyText: string | null | undefined,
  bodyHtml?: string | null,
): string | null {
  const text = emailDisplayText(bodyText, bodyHtml).replace(/\s+/g, " ").trim()
  return text.length === 0 ? null : text.slice(0, 280)
}
