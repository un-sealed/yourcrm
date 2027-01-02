import { formatBytes } from "./rules"

/** Everything here is shown to people as it is. */
export class FileError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message)
    this.name = new.target.name
  }
}

/** Also for a file the caller may not open: that it exists is not their business. */
export class FileNotFoundError extends FileError {
  constructor() {
    super("NOT_FOUND", "This file does not exist, or you do not have access to it.")
  }
}

export class FileSubjectNotFoundError extends FileError {
  constructor() {
    super("NOT_FOUND", "The record for this file does not exist, or you do not have access to it.")
  }
}

export class FileTooLargeError extends FileError {
  constructor(
    readonly sizeBytes: number,
    readonly maxBytes: number,
  ) {
    super(
      "FILE_TOO_LARGE",
      `This file is too large (${formatBytes(sizeBytes)}). A file can have up to ${formatBytes(maxBytes)}.`,
    )
  }
}

export class FileTypeNotAllowedError extends FileError {
  constructor() {
    super("FILE_TYPE_NOT_ALLOWED", "Programs and scripts cannot be uploaded.")
  }
}

export class StorageFullError extends FileError {
  constructor(limitBytes: number) {
    super(
      "STORAGE_FULL",
      `There is no room left for this file: your workspace can store ${formatBytes(limitBytes)}. ` +
        "An admin can make room by deleting files for good.",
    )
  }
}

/** Confirmed too early, or the upload broke off. */
export class UploadIncompleteError extends FileError {
  constructor() {
    super("UPLOAD_INCOMPLETE", "The file did not arrive. Please try again.")
  }
}

export class UploadMismatchError extends FileError {
  constructor() {
    super("UPLOAD_MISMATCH", "The file that arrived is not the one you chose. Please try again.")
  }
}

/** Canceled or renewed after the file was already there. */
export class UploadFinishedError extends FileError {
  constructor() {
    super("UPLOAD_FINISHED", "This file has already been uploaded.")
  }
}

/** The row is there, the stored object is not, or not where it may be read from. */
export class FileContentMissingError extends FileError {
  constructor() {
    super("FILE_CONTENT_MISSING", "This file is no longer in the storage. Please upload it again.")
  }
}

export class FilePreviewUnavailableError extends FileError {
  constructor() {
    super("PREVIEW_UNAVAILABLE", "This kind of file has no preview. Download it instead.")
  }
}
