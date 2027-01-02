import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadBucketCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3"
import { getSignedUrl } from "@aws-sdk/s3-request-presigner"
import { contentDisposition } from "./content-disposition"
import { StorageKeyError, createStorageKey, isWorkspaceKey } from "./keys"

export type StorageConfig = {
  /** Where this server reaches the storage. */
  endpoint: string
  /**
   * Where browsers reach it, when that is another address. A signature covers
   * the host name, so a link only works at the address it was signed for.
   */
  publicEndpoint?: string
  region: string
  bucket: string
  accessKey: string
  secretKey: string
  forcePathStyle: boolean
}

/** An upload link: send exactly these bytes, with exactly these headers. */
export type SignedUpload = {
  url: string
  method: "PUT"
  headers: Record<string, string>
  expiresAt: Date
}

export type SignedDownload = { url: string; expiresAt: Date }

export type StoredObject = { sizeBytes: number; contentType: string | null }

/** The storage server could not be reached, or answered with an error of its own. */
export class StorageUnavailableError extends Error {
  readonly code = "STORAGE_UNAVAILABLE"
  constructor(cause: unknown) {
    super("storage: no usable answer from the storage server", { cause })
    this.name = "StorageUnavailableError"
  }
}

const CONNECT_TIMEOUT_MS = 3_000
const ANSWER_TIMEOUT_MS = 15_000

/**
 * S3-compatible object storage: AWS S3, Cloudflare R2, MinIO, Versity. File
 * bytes live here; PostgreSQL stores only what is known about them (spec
 * 01-architecture).
 *
 * Nothing can be read, written or signed without saying for which workspace:
 * see `forWorkspace`. Keep one of these per process. Each has its own
 * connections.
 */
export class StorageService {
  /** Requests this server makes itself. */
  private readonly client: S3Client
  /** Signs the links handed to browsers. Never connects to anything. */
  private readonly signer: S3Client

  constructor(private readonly config: StorageConfig) {
    const clientFor = (endpoint: string) =>
      new S3Client({
        endpoint,
        region: config.region,
        credentials: { accessKeyId: config.accessKey, secretAccessKey: config.secretKey },
        forcePathStyle: config.forcePathStyle,
        // The SDK would otherwise sign the checksum of an EMPTY file into every
        // upload link, which the storage then compares with the real one, and
        // send checksum headers that R2 and older S3-compatible servers refuse.
        requestChecksumCalculation: "WHEN_REQUIRED",
        responseChecksumValidation: "WHEN_REQUIRED",
        requestHandler: {
          connectionTimeout: CONNECT_TIMEOUT_MS,
          requestTimeout: ANSWER_TIMEOUT_MS,
          throwOnRequestTimeout: true,
        },
      })
    this.client = clientFor(config.endpoint)
    this.signer = config.publicEndpoint ? clientFor(config.publicEndpoint) : this.client
  }

  get bucket(): string {
    return this.config.bucket
  }

  get endpoint(): string {
    return this.config.endpoint
  }

  /** Everything one workspace may touch. Keys of others are refused. */
  forWorkspace(workspaceId: string): WorkspaceStorage {
    return new WorkspaceStorage(this.client, this.signer, this.config.bucket, workspaceId)
  }

  /**
   * Ask the storage server for the bucket itself. A wrong address, key or
   * bucket name fails here instead of at somebody's first upload. The key
   * needs permission to list the bucket (`s3:ListBucket`).
   */
  async healthcheck(timeoutMs = 2_000): Promise<{ ok: boolean; bucket: string }> {
    await this.client.send(new HeadBucketCommand({ Bucket: this.config.bucket }), {
      abortSignal: AbortSignal.timeout(timeoutMs),
    })
    return { ok: true, bucket: this.config.bucket }
  }

  /** Let go of the connections when the process stops. */
  close(): void {
    this.client.destroy()
    this.signer.destroy()
  }
}

/** The part of the bucket that belongs to one workspace. */
export class WorkspaceStorage {
  constructor(
    private readonly client: S3Client,
    private readonly signer: S3Client,
    private readonly bucket: string,
    private readonly workspaceId: string,
  ) {}

  /** A new place for a file. The only source of keys: clients never name one. */
  createKey(fileName: string): string {
    return createStorageKey(this.workspaceId, fileName)
  }

  /** Whether the key lies in this workspace's part of the bucket. */
  owns(key: string): boolean {
    return isWorkspaceKey(this.workspaceId, key)
  }

  /**
   * A link that stores one file without passing it through our servers. Size
   * and type are part of the signature: the storage refuses anything else.
   */
  async signUpload(input: {
    key: string
    contentType: string
    sizeBytes: number
    expiresInSeconds: number
  }): Promise<SignedUpload> {
    const headers = { "content-type": input.contentType }
    const url = await getSignedUrl(
      this.signer,
      new PutObjectCommand({
        ...this.locate(input.key),
        ContentType: input.contentType,
        ContentLength: input.sizeBytes,
      }),
      {
        expiresIn: input.expiresInSeconds,
        // Left to itself the SDK signs neither.
        signableHeaders: new Set(["host", "content-type", "content-length"]),
      },
    )
    return { url, method: "PUT", headers, expiresAt: inSeconds(input.expiresInSeconds) }
  }

  /** A link that opens one file for a short time, saved or shown under its own name. */
  async signDownload(input: {
    key: string
    fileName: string
    contentType: string
    disposition: "attachment" | "inline"
    expiresInSeconds: number
  }): Promise<SignedDownload> {
    const url = await getSignedUrl(
      this.signer,
      new GetObjectCommand({
        ...this.locate(input.key),
        ResponseContentDisposition: contentDisposition(input.disposition, input.fileName),
        ResponseContentType: input.contentType,
      }),
      { expiresIn: input.expiresInSeconds },
    )
    return { url, expiresAt: inSeconds(input.expiresInSeconds) }
  }

  /** What the storage knows about a file, or null when it is not there. */
  async head(key: string): Promise<StoredObject | null> {
    const command = new HeadObjectCommand(this.locate(key))
    try {
      const found = await this.client.send(command)
      return { sizeBytes: found.ContentLength ?? 0, contentType: found.ContentType ?? null }
    } catch (err) {
      if (isMissing(err)) return null
      throw new StorageUnavailableError(err)
    }
  }

  async put(input: { key: string; body: Uint8Array; contentType: string }): Promise<void> {
    const command = new PutObjectCommand({
      ...this.locate(input.key),
      Body: input.body,
      ContentType: input.contentType,
    })
    try {
      await this.client.send(command)
    } catch (err) {
      throw new StorageUnavailableError(err)
    }
  }

  /** The whole file, in memory. Null when it is not there. */
  async get(key: string): Promise<Uint8Array | null> {
    const command = new GetObjectCommand(this.locate(key))
    try {
      const found = await this.client.send(command)
      return found.Body ? await found.Body.transformToByteArray() : new Uint8Array()
    } catch (err) {
      if (isMissing(err)) return null
      throw new StorageUnavailableError(err)
    }
  }

  /** Removing a file that is not there is fine: clean-up may run twice. */
  async remove(key: string): Promise<void> {
    const command = new DeleteObjectCommand(this.locate(key))
    try {
      await this.client.send(command)
    } catch (err) {
      if (!isMissing(err)) throw new StorageUnavailableError(err)
    }
  }

  private locate(key: string): { Bucket: string; Key: string } {
    if (!this.owns(key)) throw new StorageKeyError()
    return { Bucket: this.bucket, Key: key }
  }
}

function inSeconds(seconds: number): Date {
  return new Date(Date.now() + seconds * 1_000)
}

/** HEAD has no body, so the SDK only has the status to go by. */
function isMissing(err: unknown): boolean {
  const { name, $metadata } = err as { name?: string; $metadata?: { httpStatusCode?: number } }
  return name === "NoSuchKey" || name === "NotFound" || $metadata?.httpStatusCode === 404
}

export function storageConfigFromEnv(env: {
  STORAGE_ENDPOINT: string
  STORAGE_PUBLIC_ENDPOINT?: string
  STORAGE_REGION: string
  STORAGE_BUCKET: string
  STORAGE_ACCESS_KEY: string
  STORAGE_SECRET_KEY: string
  STORAGE_FORCE_PATH_STYLE: boolean
}): StorageConfig {
  return {
    endpoint: env.STORAGE_ENDPOINT,
    publicEndpoint: env.STORAGE_PUBLIC_ENDPOINT,
    region: env.STORAGE_REGION,
    bucket: env.STORAGE_BUCKET,
    accessKey: env.STORAGE_ACCESS_KEY,
    secretKey: env.STORAGE_SECRET_KEY,
    forcePathStyle: env.STORAGE_FORCE_PATH_STYLE,
  }
}
