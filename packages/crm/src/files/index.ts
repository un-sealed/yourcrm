export * from "./errors"
export { createFilesMaintenance } from "./maintenance"
export type { FilesMaintenance, FilesMaintenanceDeps, FilesMaintenanceResult } from "./maintenance"
export { cleanFileName, formatBytes, previewOf } from "./rules"
export {
  confirmUploadSchema,
  FILE_SUBJECT_TYPES,
  fileLimitsSchema,
  fileLinkSchema,
  fileQuerySchema,
  fileSchema,
  startedUploadSchema,
  startUploadSchema,
  updateFileSchema,
} from "./schemas"
export type {
  FileDto,
  FileLimits,
  FileLink,
  FileQuery,
  FileSubjectType,
  StartedUpload,
  StartUploadInput,
  UpdateFileInput,
} from "./schemas"
export {
  createFilesService,
  DEFAULT_FILE_LIMITS,
  OPEN_LINK_SECONDS,
  toFileDto,
  UPLOAD_LINK_SECONDS,
} from "./service"
export type { FilesService } from "./service"
export type {
  FileAuditInput,
  FilePatch,
  FileRecord,
  FileRecordPage,
  FilesMaintenanceStore,
  FilesServiceContext,
  FilesServiceDeps,
  FilesStore,
  FileStorage,
  NewFileRecord,
  WorkspaceFileStorage,
} from "./types"
// Shared across every CRM module — see ../ports.ts for why they live there.
export type { AuditWriter, EventEmitter } from "../ports"
