/**
 * Vendor-neutral refund resource.
 *
 * @module
 */

import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as Stream from "effect/Stream";
import * as Enumeration from "./Enumeration.js";
import { Metadata } from "./Money.js";
import type { Page } from "./Page.js";
import { streamPages } from "./Page.internal.js";
import type { IdempotencyKey } from "./IdempotencyKey.js";
import type { PaymentsError } from "./PaymentsError.js";

/**
 * The refund statuses that this library models, normalized across providers.
 */
export const KnownRefundStatus = Schema.Literals([
  "pending",
  "requires_action",
  "succeeded",
  "failed",
  "canceled",
]);
export type KnownRefundStatus = typeof KnownRefundStatus.Type;

/**
 * The status of a refund: a {@link KnownRefundStatus}, or `Other` carrying the
 * raw status a provider sent that is not modelled.
 */
export const RefundStatus = Enumeration.lenient(KnownRefundStatus);
export type RefundStatus = typeof RefundStatus.Type;

/**
 * A refund of a previously captured payment.
 */
export class Refund extends Schema.Class<Refund, { readonly brand: unique symbol }>(
  "@effect-biz/payments/Refund",
)({
  id: Schema.String,
  /** Amount refunded in the smallest currency unit. */
  amount: Schema.Int,
  currency: Schema.String,
  status: RefundStatus,
  /** The payment intent being refunded, if the refund targets one. */
  paymentIntentId: Schema.OptionFromNullOr(Schema.String),
  /** The charge being refunded, if the refund targets one. */
  chargeId: Schema.OptionFromNullOr(Schema.String),
  reason: Schema.OptionFromNullOr(Schema.String),
  metadata: Metadata,
  /** Creation time as a Unix timestamp in seconds. */
  created: Schema.Int,
}) {}

/** Parameters for creating a refund. Provide either a payment intent or charge. */
export interface CreateParams {
  readonly paymentIntent?: string;
  readonly charge?: string;
  /** Amount to refund in the smallest currency unit; omit for a full refund. */
  readonly amount?: number;
  readonly reason?: string;
  readonly metadata?: Record<string, string>;
  /**
   * Makes this write safe to repeat: create one with `IdempotencyKey.generate`
   * before the first attempt and pass the same key on every retry (see
   * `IdempotencyKey` for the contract).
   */
  readonly idempotencyKey?: IdempotencyKey;
}

/** Parameters for updating a refund. */
export interface UpdateParams {
  readonly metadata?: Record<string, string>;
}

/** Parameters for listing refunds. */
export interface ListParams {
  readonly limit?: number;
  readonly paymentIntent?: string;
  readonly charge?: string;
  /**
   * The previous page's `nextCursor`, to list the page after it. A provider
   * whose cursor is an item id also takes any item id here.
   */
  readonly startingAfter?: string;
}

/**
 * The refund capability.
 */
export class Refunds extends Context.Service<
  Refunds,
  {
    readonly create: (params: CreateParams) => Effect.Effect<Refund, PaymentsError>;
    readonly retrieve: (id: string) => Effect.Effect<Refund, PaymentsError>;
    readonly update: (id: string, params: UpdateParams) => Effect.Effect<Refund, PaymentsError>;
    readonly list: (params?: ListParams) => Effect.Effect<Page<Refund>, PaymentsError>;
  }
>()("@effect-biz/payments/Refunds") {}

/**
 * Create a refund. Fails with `PaymentInvalidRequestError` when the provider
 * cannot refund the given reference (a `charge` where it needs a
 * `paymentIntent`, or a `paymentIntent` with nothing captured).
 */
export const create = (params: CreateParams): Effect.Effect<Refund, PaymentsError, Refunds> =>
  Effect.flatMap(Refunds, (service) => service.create(params));
/** Retrieve a refund by id. */
export const retrieve = (id: string): Effect.Effect<Refund, PaymentsError, Refunds> =>
  Effect.flatMap(Refunds, (service) => service.retrieve(id));
/**
 * Update a refund. Fails with `PaymentInvalidRequestError` on a provider
 * without this operation.
 */
export const update = (
  id: string,
  params: UpdateParams,
): Effect.Effect<Refund, PaymentsError, Refunds> =>
  Effect.flatMap(Refunds, (service) => service.update(id, params));
/**
 * List refunds. Fails with `PaymentInvalidRequestError` on a provider
 * without this operation.
 */
export const list = (params?: ListParams): Effect.Effect<Page<Refund>, PaymentsError, Refunds> =>
  Effect.flatMap(Refunds, (service) => service.list(params));
/**
 * Every one of the refunds that match, page after page: `limit` is the size
 * of each page, which is asked for only when its items are wanted. A page that
 * fails ends the stream with its error, after the items of the pages before it.
 */
export const stream = (params: ListParams = {}): Stream.Stream<Refund, PaymentsError, Refunds> =>
  streamPages(list, params);
