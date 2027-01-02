import { describe, expect, test } from "bun:test"
import {
  emailDisplayText,
  emailHtmlToText,
  emailSnippetOf,
  isUnsafeEmailUrl,
  sanitizeEmailHtml,
} from "./sanitize"
import { deeplyNested, HTML_ATTACKS } from "./testing/html-attacks"

const ELEMENTS = new Set(
  "a abbr address b big blockquote br caption center cite code col colgroup dd del div dl dt em font h1 h2 h3 h4 h5 h6 hr i img ins kbd li ol p pre q s samp small span strike strong sub sup table tbody td tfoot th thead tr tt u ul".split(
    " ",
  ),
)
const ATTRIBUTES = new Set(
  "align alt bgcolor border cellpadding cellspacing color colspan data-remote-src dir face height href lang rel rowspan size span src start style target title type valign value width".split(
    " ",
  ),
)

/**
 * Holds the output against everything the sanitiser may write. This is a
 * grammar and not a search for bad words: markup we did not think of fails
 * as well.
 */
function problemsIn(html: string, remoteImages: "park" | "keep" = "park"): string[] {
  const problems: string[] = []
  const text = html.replace(
    /<\/?([a-z0-9]+)((?: [a-z-]+(?:="[^"<>]*")?)*)(?: \/)?>/g,
    (_, element: string, attributes: string) => {
      if (!ELEMENTS.has(element)) problems.push(`<${element}>`)
      for (const [, name = "", value = ""] of attributes.matchAll(/ ([a-z-]+)(?:="([^"<>]*)")?/g)) {
        const allowed: Record<string, RegExp> = {
          href: /^(?:https?:\/\/|mailto:|tel:)/i,
          src:
            remoteImages === "keep"
              ? /^(?:cid:|https?:\/\/|data:image\/(?:png|jpe?g|gif|webp);base64,)/i
              : /^(?:cid:|data:image\/(?:png|jpe?g|gif|webp);base64,)/i,
          "data-remote-src": /^https?:\/\//i,
          style: /^(?:[a-z-]+:[\w\s#%.,()'"&;-]+)*$/i,
        }
        if (!ATTRIBUTES.has(name) || (allowed[name] && !allowed[name].test(value))) {
          problems.push(`${name}="${value}"`)
        }
        if (
          name === "style" &&
          /url|expression|position|behavior|binding|var\(|image/i.test(value)
        ) {
          problems.push(`${name}="${value}"`)
        }
      }
      return ""
    },
  )
  if (/[<>]/.test(text)) problems.push(`markup outside of tags: ${text}`)
  return problems
}

describe("email/sanitize/attacks", () => {
  for (const [group, attacks] of Object.entries(HTML_ATTACKS)) {
    test(`${group}: ${attacks.length} strings`, () => {
      for (const attack of attacks) {
        for (const remoteImages of ["park", "keep"] as const) {
          // Alone, and where another element is open around it.
          for (const html of [
            attack,
            `<table><tr><td><a title="x">${attack}`,
            `<p>a</p>${attack}`,
          ]) {
            const clean = sanitizeEmailHtml(html, { remoteImages }) ?? ""
            expect(problemsIn(clean, remoteImages), html).toEqual([])
            // What is clean stays as it is. A second pass that still finds
            // something to change is how mutations begin.
            expect(sanitizeEmailHtml(clean, { remoteImages }) ?? "", html).toBe(clean)
          }
        }
      }
    })
  }

  test("nesting beyond what a browser keeps", () => {
    for (const depth of [100, 511, 513, 5_000]) {
      for (const html of deeplyNested(depth)) {
        const clean = sanitizeEmailHtml(html) ?? ""
        expect(problemsIn(clean)).toEqual([])
        let open = 0
        let deepest = 0
        for (const [tag] of clean.matchAll(/<\/?[a-z]/g)) {
          open += tag.startsWith("</") ? -1 : 1
          deepest = Math.max(deepest, open)
        }
        expect(deepest).toBeLessThan(300)
      }
    }
  })

  // At most a second or so each. Work that grew with the square of the length would take
  // many minutes, so the limit can leave a busy machine plenty of room and still
  // tell the two apart.
  const fill = (part: string) => part.repeat(Math.ceil(2_000_000 / part.length))
  for (const [name, hostile] of [
    ["styled tags", () => fill("<b style='color:#fff'>x</b>")],
    ["opening brackets", () => fill("<")],
    ["unclosed tags", () => fill("<b>")],
    ["unclosed comments", () => fill("<!--")],
    ["unclosed frames", () => fill("<iframe>")],
    ["unclosed addresses", () => fill("<a href='")],
    ["ampersands", () => fill("&")],
    ["spaces", () => fill(" ")],
    ["line breaks", () => fill("<br> ")],
    ["one long style", () => `<p style="${fill("color:#fff;")}">x</p>`],
    ["one long colour", () => `<p style="color:${fill("rgb(1 ")}">x</p>`],
  ] as const) {
    test(`two megabytes of ${name} are done in time`, () => {
      const html = hostile()
      const started = performance.now()
      sanitizeEmailHtml(html)
      emailHtmlToText(html, { linkTargets: true })
      expect(performance.now() - started).toBeLessThan(20_000)
    }, 30_000)
  }
})

describe("email/sanitize/images", () => {
  const pixel = `<img src="https://news.test/open.gif?id=7" alt="Logo" width="40" />`

  test("in mail we receive, images on other servers wait", () => {
    expect(sanitizeEmailHtml(pixel)).toBe(
      `<img alt="Logo" width="40" data-remote-src="https://news.test/open.gif?id=7" />`,
    )
    expect(sanitizeEmailHtml(pixel)).not.toContain(" src=")
  })

  test("in mail we send they stay, also when a parked one is quoted", () => {
    expect(sanitizeEmailHtml(pixel, { remoteImages: "keep" })).toContain(
      `src="https://news.test/open.gif?id=7"`,
    )
    expect(sanitizeEmailHtml(sanitizeEmailHtml(pixel), { remoteImages: "keep" })).toContain(
      ` src="https://news.test/open.gif?id=7"`,
    )
  })

  test("images inside the email stay, drawings that can hold scripts do not", () => {
    const png = "data:image/png;base64,iVBORw0KGgo="
    expect(sanitizeEmailHtml(`<img src="${png}">`)).toBe(`<img src="${png}" />`)
    expect(sanitizeEmailHtml(`<img src="cid:logo@example.org">`)).toBe(
      `<img src="cid:logo@example.org" />`,
    )
    expect(sanitizeEmailHtml(`<img src="data:image/svg+xml;base64,PHN2Zz4=">`)).toBeNull()
    expect(sanitizeEmailHtml(`<img src="data:image/svg+xml;base64,PHN2Zz4=" alt="Logo">`)).toBe(
      `<img alt="Logo" />`,
    )
  })
})

describe("email/sanitize/html", () => {
  test("script elements are removed with their contents", () => {
    const out = sanitizeEmailHtml("<p>hi</p><script>alert(document.cookie)</script>")
    expect(out).toBe("<p>hi</p>")
    expect(out).not.toContain("alert")
  })

  test("style, iframe, object, svg and noscript are removed with their contents", () => {
    for (const tag of ["style", "iframe", "object", "svg", "math", "noscript", "template"]) {
      const out = sanitizeEmailHtml(`<p>keep</p><${tag}>danger</${tag}>`) ?? ""
      expect(out, tag).toBe("<p>keep</p>")
    }
  })

  test("embed, meta, link and base have no contents and leave nothing", () => {
    for (const tag of ["embed", "meta", "link", "base"]) {
      expect(sanitizeEmailHtml(`<p>keep</p><${tag} src="x" href="x">`), tag).toBe("<p>keep</p>")
    }
  })

  // Some programs put the whole email into a form.
  test("a form loses its fields and keeps its words", () => {
    expect(
      sanitizeEmailHtml(
        `<form action="https://evil.test"><p>Your order</p><input name=password><select><option>a</option></select></form>`,
      ),
    ).toBe("<p>Your order</p>")
  })

  test("unclosed dangerous tags are removed too", () => {
    expect(sanitizeEmailHtml("<p>a</p><iframe src=//evil.test>")).toBe("<p>a</p>")
  })

  test("comments (including conditional comments) are removed", () => {
    expect(sanitizeEmailHtml("<p>a</p><!--[if IE]><script>x()</script><![endif]-->")).toBe(
      "<p>a</p>",
    )
  })

  test("event handler attributes are stripped", () => {
    const out = sanitizeEmailHtml(`<img src="cid:x" onerror="steal()" ONLOAD='go()'>`) ?? ""
    expect(out).toBe(`<img src="cid:x" />`)
  })

  test("a link to javascript:, data: or a place inside the app is only its text", () => {
    for (const href of ["javascript:alert(1)", "data:text/html,x", "/app/settings", "#top"]) {
      expect(sanitizeEmailHtml(`<a href="${href}">x</a>`), href).toBe("x")
    }
  })

  test("web links open elsewhere and do not say where they were clicked", () => {
    expect(sanitizeEmailHtml(`<a href="https://a.test/?x=1&amp;y=2" target="_top">x</a>`)).toBe(
      `<a href="https://a.test/?x=1&amp;y=2" target="_blank" rel="noopener noreferrer">x</a>`,
    )
    expect(sanitizeEmailHtml(`<a href="mailto:ada@example.com">x</a>`)).toBe(
      `<a href="mailto:ada@example.com">x</a>`,
    )
  })

  test("obfuscated javascript urls are still caught", () => {
    expect(isUnsafeEmailUrl("java\tscript:alert(1)")).toBe(true)
    expect(isUnsafeEmailUrl("JaVaScRiPt&#58;alert(1)")).toBe(true)
    expect(isUnsafeEmailUrl(" vbscript:msgbox(1)")).toBe(true)
    expect(isUnsafeEmailUrl("https://example.com/safe")).toBe(false)
    expect(isUnsafeEmailUrl("mailto:ada@example.com")).toBe(false)
  })

  test("styles that lay an email out stay, the rest of the same attribute goes", () => {
    expect(
      sanitizeEmailHtml(
        `<td style="padding: 0 12px; color:#1A2b3c; background:url(//evil.test/p); font-family:'Inter', Arial, sans-serif; border:1px solid rgba(0, 0, 0, .1) !important">x</td>`,
      ),
    ).toBe(
      `<td style="padding:0 12px;color:#1A2b3c;font-family:'Inter', Arial, sans-serif;border:1px solid rgba(0, 0, 0, .1) !important">x</td>`,
    )
  })

  test("style attributes that reach script are dropped", () => {
    const out = sanitizeEmailHtml(`<div style="width:expression(alert(1))">a</div>`) ?? ""
    expect(out).not.toContain("expression")
    expect(out).not.toContain("style=")
  })

  test("srcdoc and formaction are dropped", () => {
    const out = sanitizeEmailHtml(
      `<button formaction="javascript:x()" srcdoc="<script>">b</button>`,
    )
    expect(out ?? "").not.toContain("srcdoc")
    expect(out ?? "").not.toContain("formaction")
  })

  test("ordinary formatting survives", () => {
    const html = `<p><strong>Hi</strong> <em>there</em></p><ul><li>one</li></ul><h2>x &amp; y</h2>`
    expect(sanitizeEmailHtml(html)).toBe(html)
  })

  test("empty input yields null", () => {
    expect(sanitizeEmailHtml(null)).toBeNull()
    expect(sanitizeEmailHtml("   ")).toBeNull()
    expect(sanitizeEmailHtml("<script>x()</script>")).toBeNull()
  })
})

describe("email/sanitize/text", () => {
  test("html flattens to readable text with script bodies dropped", () => {
    const text = emailHtmlToText("<div>Hello <b>Ada</b><script>alert(1)</script></div><p>Bye</p>")
    expect(text).toBe("Hello Ada\nBye")
    expect(text).not.toContain("alert")
  })

  test("block elements and <br> become line breaks", () => {
    expect(emailHtmlToText("a<br>b<br/>c")).toBe("a\nb\nc")
    expect(emailHtmlToText("<ul><li>one</li><li>two</li></ul>")).toBe("one\ntwo")
  })

  test("entities decode, and no control character comes out of one", () => {
    expect(emailHtmlToText("<p>a &amp; b &lt;tag&gt; &nbsp;c &#39;q&#39;</p>")).toBe(
      "a & b <tag> c 'q'",
    )
    expect(emailHtmlToText("<p>x&#0;y&#8;z</p>")).not.toMatch(/[^\P{Cc}\n]/u)
    // Written twice as an entity, it is text about an entity.
    expect(emailHtmlToText("<p>&amp;lt;b&amp;gt;</p>")).toBe("&lt;b&gt;")
  })

  test("white space follows the browser, not the source", () => {
    expect(emailHtmlToText("<p>one\n  two</p>\n\n<p>three</p>")).toBe("one two\nthree")
    expect(emailHtmlToText("<div>Hi</div><div><br></div><div>Bye</div>")).toBe("Hi\n\nBye")
    expect(emailHtmlToText("<div>Hi<br></div><div>Bye<br></div>")).toBe("Hi\nBye")
    expect(emailHtmlToText("a<br><br><br><br>b")).toBe("a\n\nb")
    expect(emailHtmlToText("<table><tr><td>a</td><td>b</td></tr><tr><td>c</td></tr></table>")).toBe(
      "a b\nc",
    )
    expect(emailHtmlToText("<pre>a\n  b\nc</pre>")).toBe("a\nb\nc")
  })

  test("links can be written out for readers who only get the text", () => {
    const html = `<p><a href="https://a.test/x?y=1&amp;z=2">Read more</a> or write to <a href="mailto:ada@a.test">ada@a.test</a>. <a href="javascript:x()">No</a></p>`
    expect(emailHtmlToText(html)).toBe("Read more or write to ada@a.test. No")
    expect(emailHtmlToText(html, { linkTargets: true })).toBe(
      "Read more (https://a.test/x?y=1&z=2) or write to ada@a.test. No",
    )
  })

  test("characters the database cannot store are gone from both", () => {
    expect(emailDisplayText("a\0b\r\nc\x08", null)).toBe("ab\nc")
    expect(emailDisplayText(null, "<p>a\0b</p>")).toBe("ab")
    expect(sanitizeEmailHtml("<p>a\0b</p>")).toBe("<p>ab</p>")
  })

  test("the text part wins over html when both are present", () => {
    expect(emailDisplayText("plain body", "<p>html body</p>")).toBe("plain body")
  })

  test("html is flattened when there is no text part", () => {
    expect(emailDisplayText(null, "<p>html body</p>")).toBe("html body")
    expect(emailDisplayText("   ", "<p>html body</p>")).toBe("html body")
    expect(emailDisplayText(null, null)).toBe("")
  })

  test("snippets collapse whitespace and clamp to the column width", () => {
    expect(emailSnippetOf("  hello\n\n  world  ")).toBe("hello world")
    expect(emailSnippetOf("x".repeat(400))?.length).toBe(280)
    expect(emailSnippetOf("")).toBeNull()
    expect(emailSnippetOf(null, "<p>from html</p>")).toBe("from html")
  })
})
