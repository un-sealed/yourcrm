import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto"

/**
 * Encrypts what an account has to keep but the database must not reveal: the
 * secret shared with somebody's authenticator app.
 *
 * AES-256-GCM with a key derived from ENCRYPTION_KEY. `context` names who the
 * secret belongs to and is authenticated with it. A sealed secret copied into
 * another person's row therefore does not open, and nobody with write access
 * to the table can give themselves the code to another account.
 */
export type SecretBox = {
  seal(plaintext: string, context: string): string
  /** Throws when the key or the context is different, or the text was changed. */
  open(sealed: string, context: string): string
}

const VERSION = "v1"

export function createSecretBox(encryptionKey: string): SecretBox {
  if (encryptionKey.length < 32) throw new Error("ENCRYPTION_KEY must be at least 32 characters")
  const key = Buffer.from(
    hkdfSync("sha256", encryptionKey, "unsealed-crm:account-secrets", "aes-256-gcm", 32),
  )
  return {
    seal(plaintext, context) {
      const iv = randomBytes(12)
      const cipher = createCipheriv("aes-256-gcm", key, iv).setAAD(Buffer.from(context))
      const text = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()])
      return [VERSION, iv, text, cipher.getAuthTag()]
        .map((part) => (typeof part === "string" ? part : part.toString("base64url")))
        .join(".")
    },
    open(sealed, context) {
      const [version, iv, text, tag] = sealed.split(".")
      if (version !== VERSION || !iv || !text || !tag) throw new Error("not a sealed secret")
      const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(iv, "base64url"), {
        authTagLength: 16,
      })
        .setAAD(Buffer.from(context))
        .setAuthTag(Buffer.from(tag, "base64url"))
      return Buffer.concat([
        decipher.update(Buffer.from(text, "base64url")),
        decipher.final(),
      ]).toString("utf8")
    },
  }
}
