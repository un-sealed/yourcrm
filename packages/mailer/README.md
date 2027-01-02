# `@unsealed-crm/mailer`

System email: password resets, invites, portal sign-in links, notifications.
It is sent from the product's own address and set up with environment
variables. Email that people write to their contacts is something else: it goes
through the provider their workspace connected (`packages/crm/src/email`), which
is built on the SMTP and Resend clients in here.

```ts
import { emailTemplates, getMailer } from "@unsealed-crm/mailer"

const email = emailTemplates.passwordReset({
  url: `/reset-password#token=${token}`,
  name: user.name,
  expiresInMinutes: 60,
})
await getMailer().send({
  to: user.email,
  ...email,
  tag: "password_reset",
  idempotencyKey: `password-reset:${tokenId}`,
})
```

- **Transport.** `MAIL_TRANSPORT` wins, else Resend when `RESEND_API_KEY` is
  set, else SMTP when `SMTP_HOST` is set. With neither, development prints mail
  to the log and production turns it off. `loadEnv()` refuses a setup that
  cannot work, such as a missing `EMAIL_FROM`.
- **Errors.** `MailNotConfiguredError` (`MAIL_NOT_CONFIGURED`) and
  `MailSendError` (`MAIL_SEND_FAILED`, with `retryable` and
  `retryAfterSeconds`). Their messages never contain the recipient or the text,
  so they are safe to log.
- **Nothing delivers?** `getMailer().delivers` is false for `console` and
  `disabled`. Offer another way then, such as a link to copy.
- **Retries.** Give every email an `idempotencyKey`, and build a retry from the
  same input. Resend drops a repeat for 24 hours. SMTP cannot, so there the key
  becomes the Message-ID.
- **Links.** Templates take a path or an address on `APP_URL` and throw on
  anything else. Put tokens in the `#fragment`: browsers never send it to a
  server, so it stays out of logs.
- **Values.** Templates escape everything and break up addresses inside names,
  because our address delivers what a stranger typed as their workspace name.
- **Shutdown.** Call `closeMailer()` to let go of open SMTP connections.

Tests never reach a real service. `TEST_MAIL_CATCHER_URL` runs every template
through a real SMTP server, see `src/mail-catcher.integration.test.ts`.

Start Mailpit with `MP_SMTP_DISABLE_RDNS=true`. Before it greets, it looks up
the name of whoever connects, and where no name server answers for private
addresses that takes longer than the 15 seconds we wait for a mail server:
mail then fails with "The mail server did not answer in time".
