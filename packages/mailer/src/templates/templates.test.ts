import { describe, expect, test } from "bun:test"
import { createEmailTemplates } from "./index"
import { appLink, durationText, momentText, nameValue, oneLine, textValue } from "./values"

const APP = "https://crm.example.test"
const templates = createEmailTemplates(() => APP)
const url = "/somewhere#token=abc-123"

test("a long name or address cannot make an email wider than a phone", () => {
  for (const [name, { html }] of Object.entries(all("x".repeat(60)))) {
    const cells = html.match(/<td class="(?:card|foot)" style="[^"]*overflow-wrap:anywhere;"/g)
    expect([name, cells?.length]).toEqual([name, 2])
  }
})

/** One of each, filled with `value` wherever a person can type something. */
function all(value: string) {
  return {
    verifyEmail: templates.verifyEmail({ url, name: value, expiresInMinutes: 1440 }),
    changeEmail: templates.verifyEmail({
      url,
      name: value,
      expiresInMinutes: 60,
      purpose: "change",
    }),
    passwordReset: templates.passwordReset({ url, name: value, expiresInMinutes: 60 }),
    passwordChanged: templates.passwordChanged({
      resetUrl: url,
      name: value,
      changedAt: new Date("2027-01-02T05:44:00Z"),
    }),
    workspaceInvite: templates.workspaceInvite({
      url,
      workspaceName: value,
      inviterName: value,
      roleLabel: value,
      expiresInMinutes: 10_080,
    }),
    portalMagicLink: templates.portalMagicLink({
      url,
      workspaceName: value,
      name: value,
      expiresInMinutes: 15,
    }),
    notification: templates.notification({
      title: value,
      body: value,
      url,
      actionLabel: "Open the task",
      reason: value,
    }),
    welcome: templates.welcome({ name: value, workspaceName: value }),
  }
}

const hrefs = (html: string) => [...html.matchAll(/href="([^"]*)"/g)].map((match) => match[1] ?? "")

describe("mailer/templates: every email", () => {
  for (const [name, email] of Object.entries(all("Ada"))) {
    test(`${name}: subject, both versions, the reason, and links only to APP_URL`, () => {
      expect(email.subject).not.toBe("")
      expect(email.subject).not.toMatch(/[\r\n]/)
      for (const body of [email.html, email.text]) {
        expect(body).toContain("You got this email because")
        expect(body).toContain("Unsealed CRM")
      }
      const links = hrefs(email.html)
      expect(links.length).toBeGreaterThan(0)
      for (const link of links) expect(link.startsWith(`${APP}/`)).toBe(true)
      for (const [address] of email.text.matchAll(/https?:\/\/\S+/g)) {
        expect(address.startsWith(`${APP}/`)).toBe(true)
      }
      // Nothing in the page loads from anywhere, so opening it tells nobody.
      expect(email.html).not.toMatch(/<img|<script|@import|url\(|src=/i)
      expect(email.html).toContain('lang="en"')
      expect(email.html).toContain("prefers-color-scheme: dark")
    })
  }

  test("the token stays in the fragment, in both versions", () => {
    const email = templates.passwordReset({ url, expiresInMinutes: 60 })
    expect(hrefs(email.html)).toContain(`${APP}/somewhere#token=abc-123`)
    expect(email.text).toContain(`${APP}/somewhere#token=abc-123`)
  })

  test("the same input gives the same email, so a retry keeps its idempotency key", () => {
    expect(all("Ada")).toEqual(all("Ada"))
  })

  test("a portal email speaks for the workspace", () => {
    const email = templates.portalMagicLink({
      url,
      workspaceName: "Northwind",
      expiresInMinutes: 15,
    })
    expect(email.subject).toBe("Your sign-in link for Northwind")
    expect(email.text).toContain("Sent for Northwind with Unsealed CRM")
  })

  test("a notice nobody can switch off has no settings link", () => {
    const email = templates.notification({
      title: "Two-step sign-in was turned off",
      url: "/app/settings/account",
      reason: "the security settings of your account changed",
      preferencesUrl: null,
    })
    expect(hrefs(email.html)).toEqual([`${APP}/app/settings/account`])
    expect(email.text).not.toContain("Choose which emails")
  })
})

describe("mailer/templates: hostile values", () => {
  const attacks = [
    `<script>alert(1)</script>`,
    `"><img src=x onerror=alert(1)>`,
    `</title></style><svg onload=alert(1)>`,
    `{{constructor.constructor('alert(1)')()}}`,
    `&lt;b&gt; &#60;script&#62;`,
    `Click https://evil.example/login now`,
    `www.evil.example`,
    `evil.example\r\nBcc: victim@example.test`,
  ]
  for (const attack of attacks) {
    test(JSON.stringify(attack), () => {
      const clean = all("Ada")
      for (const [name, email] of Object.entries(all(attack))) {
        // The markup is exactly what a harmless value gives: same tags, same order.
        const tags = (html: string) =>
          (html.match(/<[a-z/!][^\s>]*/gi) ?? []).filter((t) => t !== "<br")
        expect(tags(email.html)).toEqual(tags(clean[name as keyof typeof clean].html))
        expect(hrefs(email.html)).toEqual(hrefs(clean[name as keyof typeof clean].html))
        expect(email.subject).not.toMatch(/[\r\n]/)
        // No text a mail app would turn into a link. The title is not shown.
        const shown = email.html.replace(/<title>.*?<\/title>/, "")
        expect(/evil\.example|:\/\/evil/.test(shown)).toBe(false)
        expect(/evil\.example|:\/\/evil/.test(email.text)).toBe(false)
      }
    })
  }

  test("marks that turn text around are removed", () => {
    expect(nameValue("Ada\u202egpj.exe")).toBe("Adagpj.\u200cexe")
    expect(oneLine("\u2066Ada\u2069", 20)).toBe("Ada")
  })

  test("long values are cut between characters and say so", () => {
    expect(nameValue("x".repeat(200), 10)).toBe(`${"x".repeat(9)}…`)
    expect(oneLine("🙂".repeat(20), 5)).toBe("🙂🙂🙂🙂…")
    expect(textValue("a\n\n\n b\r\nc")).toEqual(["a", "b\nc"])
  })

  test("ordinary names are left alone", () => {
    for (const name of ["Acme Inc.", "Zoë & Sons", "v1.5", "St. John's", "٣ شركة"]) {
      expect(nameValue(name)).toBe(name)
    }
  })
})

describe("mailer/templates: links and times", () => {
  test("only APP_URL is accepted", () => {
    expect(appLink("/a?b=c#d", APP)).toBe(`${APP}/a?b=c#d`)
    expect(appLink(`${APP}/a`, APP)).toBe(`${APP}/a`)
    for (const bad of [
      "https://evil.example/",
      "//evil.example/a",
      "javascript:alert(1)",
      "http://crm.example.test/",
      "https://crm.example.test@evil.example/",
      "https://user:pass@crm.example.test/",
      "\\\\evil.example",
    ]) {
      expect(() => appLink(bad, APP), bad).toThrow(TypeError)
    }
  })

  test("durations never promise more than there is", () => {
    const cases = {
      15: "15 minutes",
      1: "1 minute",
      60: "1 hour",
      90: "90 minutes",
      150: "2 hours",
    }
    for (const [minutes, text] of Object.entries(cases)) {
      expect(durationText(Number(minutes))).toBe(text)
    }
    expect(durationText(1440)).toBe("24 hours")
    expect(durationText(10_080)).toBe("7 days")
  })

  test("moments name their time zone", () => {
    expect(momentText(new Date("2027-01-02T05:44:30Z"))).toBe("2 January 2027 at 05:44 UTC")
  })
})
