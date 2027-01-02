/**
 * What every server process shares: the connections to Redis, the queues, the
 * event path, live updates, and the services that more than one process needs.
 *
 * Apps import this package. Domain packages never do. See README.md for how to
 * add a service, a job, an event subscriber or a schedule.
 */
export { closeAllRedis, createRedis } from "./redis"
export type { RedisPurpose } from "./redis"
export { closeQueues, enqueueJob, getQueue } from "./queues"
export type { EnqueueOptions } from "./queues"

export { attachEventPublisher } from "./events/producer"
export { createEventConsumer } from "./events/consumer"
export type { EventConsumer, EventSubscriber } from "./events/consumer"
export { relayOutbox } from "./events/outbox"

export { attachRealtimePublisher, publishToUser, subscribeRealtime } from "./realtime"
export type { RealtimeDelivery, RealtimeMessage } from "./realtime"

export { jobHandlers } from "./jobs"
export { bindJob, JobNotBoundError, notBoundYet } from "./jobs/job"
export type { JobContext, JobHandler, JobSummary } from "./jobs/job"
export { ensureSchedules, schedules } from "./schedule"
export type { Schedule } from "./schedule"

export { WORKER_HEARTBEAT_EVERY_MS, WORKER_HEARTBEAT_KEY, writeWorkerHeartbeat } from "./heartbeat"
export { createShutdown, isShuttingDown } from "./shutdown"
export type { ShutdownOptions } from "./shutdown"

export { createDefaultApiWebhooksService, getApiWebhooksService } from "./services/api-webhooks"
export { createDefaultAutomationService, getAutomationService } from "./services/automation"
export {
  createDefaultEmailService,
  getEmailService,
  registerEmailProviders,
} from "./services/email"
export { createDefaultFilesService, getFilesService, getStorage } from "./services/files"
export {
  createDefaultNotificationsService,
  getNotificationsService,
} from "./services/notifications"
export { createDefaultTasksService, getTasksService } from "./services/tasks"
export { currentRoleOf } from "./services/members"
export type { LazyService } from "./services/lazy"
