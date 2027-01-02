/**
 * Vendor-neutral payment intent resource.
 *
 * A payment intent tracks the lifecycle of collecting a payment from a
 * customer, from creation through confirmation to a terminal state.
 *
 * @module
 */

import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as Stream from "effect/Stream";
import * as Enumeration from "./Enumeration.js";
import { type Currency, Metadata } from "./Money.js";
import type { Page } from "./Page.js";
import { streamPages } from "./Page.internal.js";
import type { IdempotencyKey } from "./IdempotencyKey.js";
import type { PaymentsError } from "./PaymentsError.js";

/**
 * The lifecycle statuses of a payment intent that this library models,
 * normalized across providers.
 */
export const KnownPaymentStatus = Schema.Literals([
  "requires_payment_method",
  "requires_confirmation",
  "requires_action",
  "processing",
  "requires_capture",
  "canceled",
  "succeeded",
]);
export type KnownPaymentStatus = typeof KnownPaymentStatus.Type;

/**
 * The lifecycle status of a payment intent: a {@link KnownPaymentStatus}, or
 * `Other` carrying the raw status a provider sent that is not modelled.
 */
export const PaymentStatus = Enumeration.lenient(KnownPaymentStatus);
export type PaymentStatus = typeof PaymentStatus.Type;

/**
 * An attempt to collect a payment of a given amount and currency.
 */
export class PaymentIntent extends Schema.Class<PaymentIntent, { readonly brand: unique symbol }>(
  "@effect-biz/payments/PaymentIntent",
)({
  id: Schema.String,
  /** Amount in the smallest currency unit. */
  amount: Schema.Int,
  currency: Schema.String,
  status: PaymentStatus,
  customerId: Schema.OptionFromNullOr(Schema.String),
  paymentMethodId: Schema.OptionFromNullOr(Schema.String),
  /** Client secret used to complete the payment on the client side. */
  clientSecret: Schema.OptionFromNullOr(Schema.String),
  description: Schema.OptionFromNullOr(Schema.String),
  metadata: Metadata,
  /** Creation time as a Unix timestamp in seconds. */
  created: Schema.Int,
}) {}

/** Parameters for creating a payment intent. */
export interface CreateParams {
  /** Amount in the smallest currency unit (e.g. `2000` = $20.00). */
  readonly amount: number;
  /** Lower-case ISO 4217 currency code: `Money.Currency.make("usd")`. */
  readonly currency: Currency;
  readonly customer?: string;
  readonly paymentMethod?: string;
  readonly description?: string;
  readonly metadata?: Record<string, string>;
  /**
   * Makes this write safe to repeat: create one with `IdempotencyKey.generate`
   * before the first attempt and pass the same key on every retry (see
   * `IdempotencyKey` for the contract).
   */
  readonly idempotencyKey?: IdempotencyKey;
}

/** Parameters for updating a payment intent. */
export interface UpdateParams {
  /** Amount in the smallest currency unit (e.g. `2000` = $20.00). */
  readonly amount?: number;
  readonly description?: string;
  readonly metadata?: Record<string, string>;
}

/** Parameters for confirming a payment intent. */
export interface ConfirmParams {
  readonly paymentMethod?: string;
  /**
   * Makes this write safe to repeat: create one with `IdempotencyKey.generate`
   * before the first attempt and pass the same key on every retry (see
   * `IdempotencyKey` for the contract).
   */
  readonly idempotencyKey?: IdempotencyKey;
}

/** Parameters for listing payment intents. */
export interface ListParams {
  readonly limit?: number;
  readonly customer?: string;
  /**
   * The previous page's `nextCursor`, to list the page after it. A provider
   * whose cursor is an item id also takes any item id here.
   */
  readonly startingAfter?: string;
}

/**
 * The payment intent capability.
 */
export class PaymentIntents extends Context.Service<
  PaymentIntents,
  {
    readonly create: (params: CreateParams) => Effect.Effect<PaymentIntent, PaymentsError>;
    readonly retrieve: (id: string) => Effect.Effect<PaymentIntent, PaymentsError>;
    readonly update: (
      id: string,
      params: UpdateParams,
    ) => Effect.Effect<PaymentIntent, PaymentsError>;
    readonly confirm: (
      id: string,
      params?: ConfirmParams,
    ) => Effect.Effect<PaymentIntent, PaymentsError>;
    readonly cancel: (id: string) => Effect.Effect<PaymentIntent, PaymentsError>;
    readonly list: (params?: ListParams) => Effect.Effect<Page<PaymentIntent>, PaymentsError>;
  }
>()("@effect-biz/payments/PaymentIntents") {}

/** Create a payment intent. */
export const create = (
  params: CreateParams,
): Effect.Effect<PaymentIntent, PaymentsError, PaymentIntents> =>
  Effect.flatMap(PaymentIntents, (service) => service.create(params));
/** Retrieve a payment intent by id. */
export const retrieve = (id: string): Effect.Effect<PaymentIntent, PaymentsError, PaymentIntents> =>
  Effect.flatMap(PaymentIntents, (service) => service.retrieve(id));
/**
 * Update a payment intent. Fails with `PaymentInvalidRequestError` on a provider
 * without this operation.
 */
export const update = (
  id: string,
  params: UpdateParams,
): Effect.Effect<PaymentIntent, PaymentsError, PaymentIntents> =>
  Effect.flatMap(PaymentIntents, (service) => service.update(id, params));
/** Confirm a payment intent. */
export const confirm = (
  id: string,
  params?: ConfirmParams,
): Effect.Effect<PaymentIntent, PaymentsError, PaymentIntents> =>
  Effect.flatMap(PaymentIntents, (service) => service.confirm(id, params));
/**
 * Cancel a payment intent. Fails with `PaymentInvalidRequestError` on a provider
 * without this operation.
 */
export const cancel = (id: string): Effect.Effect<PaymentIntent, PaymentsError, PaymentIntents> =>
  Effect.flatMap(PaymentIntents, (service) => service.cancel(id));
/**
 * List payment intents. Fails with `PaymentInvalidRequestError` on a provider
 * without this operation.
 */
export const list = (
  params?: ListParams,
): Effect.Effect<Page<PaymentIntent>, PaymentsError, PaymentIntents> =>
  Effect.flatMap(PaymentIntents, (service) => service.list(params));
/**
 * Every one of the payment intents that match, page after page: `limit` is the size
 * of each page, which is asked for only when its items are wanted. A page that
 * fails ends the stream with its error, after the items of the pages before it.
 */
export const stream = (
  params: ListParams = {},
): Stream.Stream<PaymentIntent, PaymentsError, PaymentIntents> => streamPages(list, params);
