import { createSign, generateKeyPairSync, randomBytes, type KeyObject } from "node:crypto"

/**
 * Throwaway certificates for the TLS tests. Built here because Node can read
 * X.509 but not write it, and because a key checked into the repository would
 * sooner or later be mistaken for a real one.
 */

export type TestAuthority = { certificate: string; name: string; key: KeyObject }
export type TestCertificate = { certificate: string; key: string }

export function createTestAuthority(name = "Test Authority"): TestAuthority {
  const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" })
  const certificate = buildCertificate({
    subject: name,
    issuer: name,
    publicKey,
    signingKey: privateKey,
    extensions: [
      // basicConstraints: this certificate may sign others.
      extension([0x55, 0x1d, 0x13], der(0x30, der(0x01, Buffer.from([0xff]))), true),
    ],
  })
  return { certificate, name, key: privateKey }
}

export function issueTestCertificate(
  authority: TestAuthority,
  hostName: string,
  options: { expired?: boolean } = {},
): TestCertificate {
  const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" })
  const certificate = buildCertificate({
    subject: hostName,
    issuer: authority.name,
    publicKey,
    signingKey: authority.key,
    expired: options.expired,
    extensions: [
      // subjectAltName with one dNSName, the only name clients still check.
      extension([0x55, 0x1d, 0x11], der(0x30, der(0x82, Buffer.from(hostName, "ascii")))),
    ],
  })
  return { certificate, key: privateKey.export({ type: "pkcs8", format: "pem" }).toString() }
}

const DAY = 24 * 60 * 60 * 1000

function buildCertificate(input: {
  subject: string
  issuer: string
  publicKey: KeyObject
  signingKey: KeyObject
  extensions: Buffer[]
  expired?: boolean
}): string {
  const now = Date.now()
  const [from, until] = input.expired ? [now - 2 * DAY, now - DAY] : [now - DAY, now + DAY]
  // ecdsa-with-SHA256
  const algorithm = der(0x30, der(0x06, Buffer.from([0x2a, 0x86, 0x48, 0xce, 0x3d, 4, 3, 2])))
  const body = der(
    0x30,
    der(0xa0, der(0x02, Buffer.from([2]))),
    der(0x02, Buffer.concat([Buffer.from([1]), randomBytes(8)])),
    algorithm,
    commonName(input.issuer),
    der(0x30, utcTime(from), utcTime(until)),
    commonName(input.subject),
    input.publicKey.export({ type: "spki", format: "der" }),
    der(0xa3, der(0x30, ...input.extensions)),
  )
  const signature = createSign("SHA256").update(body).sign(input.signingKey)
  const certificate = der(
    0x30,
    body,
    algorithm,
    der(0x03, Buffer.concat([Buffer.from([0]), signature])),
  )
  const lines = certificate.toString("base64").match(/.{1,64}/g) ?? []
  return ["-----BEGIN CERTIFICATE-----", ...lines, "-----END CERTIFICATE-----", ""].join("\n")
}

/** One DER value: tag, length, content. DER allows only the shortest form of a length. */
function der(tag: number, ...parts: Buffer[]): Buffer {
  const content = Buffer.concat(parts)
  const size = content.length
  const length =
    size < 0x80 ? [size] : size < 0x100 ? [0x81, size] : [0x82, size >> 8, size & 0xff]
  return Buffer.concat([Buffer.from([tag, ...length]), content])
}

function commonName(name: string): Buffer {
  const attribute = der(0x30, der(0x06, Buffer.from([0x55, 4, 3])), der(0x0c, Buffer.from(name)))
  return der(0x30, der(0x31, attribute))
}

function utcTime(time: number): Buffer {
  const text = new Date(time).toISOString().replace(/[-:T]|\.\d+/g, "")
  return der(0x17, Buffer.from(text.slice(2), "ascii"))
}

function extension(oid: number[], value: Buffer, critical = false): Buffer {
  return der(
    0x30,
    der(0x06, Buffer.from(oid)),
    ...(critical ? [der(0x01, Buffer.from([0xff]))] : []),
    der(0x04, value),
  )
}
