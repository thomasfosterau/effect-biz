/**
 * The events a queue's commands record, each at version 1. A payload carries
 * ids, never a name.
 *
 * See {@link Created} for an example.
 *
 * @module
 */

import * as Schema from "effect/Schema";
import * as AuditTrail from "../AuditTrail.js";
import * as DomainEvent from "../DomainEvent.js";
import * as Tenancy from "../Tenancy.js";
import * as Queue from "./Queue.js";

/** What every event of a queue carries. */
export const Payload = Schema.Struct({
  /** The queue. */
  queueId: Queue.QueueId,
  /** The company whose tickets it has. */
  companyId: Tenancy.CompanyId,
});

/** What every event of a queue carries. */
export type Payload = typeof Payload.Type;

/** The payload of a queue's events. */
export const payloadOf = ({ id, companyId }: Pick<Queue.Queue, "id" | "companyId">): Payload => ({
  queueId: id,
  companyId,
});

/**
 * A queue was created.
 *
 * @example
 * ```ts
 * import * as QueueEvent from "@thomasfosterau/effect-biz/service/QueueEvent";
 *
 * console.log(QueueEvent.Created.type, QueueEvent.Created.version); // "service.queue.created" 1
 * ```
 */
export const Created = DomainEvent.make("service.queue.created", Payload);

/** A queue's name, members or way of giving out tickets changed. */
export const Updated = DomainEvent.make("service.queue.updated", Payload);

/** A queue was archived. */
export const Archived = DomainEvent.make("service.queue.archived", Payload);

/** A queue was restored. */
export const Restored = DomainEvent.make("service.queue.restored", Payload);

/** Every event of a queue, for `AuditTrail.subscriber`. */
export const auditTrail: ReadonlyArray<AuditTrail.Tracked> = AuditTrail.trackedAll([
  Created,
  Updated,
  Archived,
  Restored,
]);
