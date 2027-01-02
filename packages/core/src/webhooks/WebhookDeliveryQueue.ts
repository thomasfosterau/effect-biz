/**
 * The queue of webhook deliveries, which a provider implements: what
 * `./WebhookRoute` puts in and `./WebhookSender` takes out.
 *
 * @module
 */

import * as Context from "effect/Context";
import type * as Duration from "effect/Duration";
import type * as Effect from "effect/Effect";
import type * as Actor from "../Actor.js";
import type * as BizError from "../BizError.js";
import type * as DomainEvent from "../DomainEvent.js";
import type * as Tenancy from "../Tenancy.js";
import type * as WebhookDelivery from "./WebhookDelivery.js";
import type * as WebhookEndpoint from "./WebhookEndpoint.js";

/** An event to be sent to whichever of the tenant's endpoints want it. */
export interface Message extends WebhookEndpoint.Happening {
  /** Its id. */
  readonly eventId: DomainEvent.EventId;
  /** What is sent. */
  readonly body: string;
}

/** A delivery that is due, which the caller has to itself until its lease is over. */
export interface Claim {
  /** Whose it is. */
  readonly tenantId: Tenancy.TenantId;
  /** The delivery. */
  readonly delivery: WebhookDelivery.WebhookDelivery;
  /** Its endpoint, as it is now. */
  readonly endpoint: WebhookEndpoint.WebhookEndpoint;
}

/** What to claim. */
export interface ClaimRequest {
  /** The most deliveries to claim. */
  readonly limit: number;
  /** How long the caller has them for. One that it doesn't settle by then is due again. */
  readonly leaseFor: Duration.Input;
}

type Written = BizError.ConcurrencyConflict | BizError.Unavailable;
type WriteContext = Tenancy.TenantContext | Actor.CurrentActor;

/** The queue of webhook deliveries. It is for the host's own processes, and asks for no permission. */
export class WebhookDeliveryQueue extends Context.Service<
  WebhookDeliveryQueue,
  {
    /**
     * Starts a delivery of each event to each of the tenant's endpoints that
     * wants it (`WebhookEndpoint.wants`), all or none. One that was started
     * before is not started again.
     */
    readonly enqueue: (
      messages: ReadonlyArray<Message>,
    ) => Effect.Effect<void, Written, WriteContext>;
    /**
     * Claims deliveries that are due, of any tenant. Tenants take turns, and
     * so do the endpoints of each, so that no backlog holds up the others.
     */
    readonly claim: (
      request: ClaimRequest,
    ) => Effect.Effect<ReadonlyArray<Claim>, BizError.Unavailable>;
    /**
     * Stores a claimed delivery as it is next, and turns its endpoint off,
     * with an event, when `WebhookDelivery.verdictOf` calls for it. It fails
     * with `ConcurrencyConflict` when the delivery was settled by another
     * caller, after the lease was over.
     */
    readonly settle: (
      next: WebhookDelivery.WebhookDelivery,
    ) => Effect.Effect<void, Written, WriteContext>;
    /**
     * Deletes every tenant's deliveries that were settled longer ago than
     * this. Keep a week or more: what was delivered lately is how an
     * endpoint that fails on one event is told from one that always fails.
     */
    readonly purge: (olderThan: Duration.Input) => Effect.Effect<void, BizError.Unavailable>;
  }
>()("@effect-biz/webhooks/WebhookDeliveryQueue/WebhookDeliveryQueue") {}
