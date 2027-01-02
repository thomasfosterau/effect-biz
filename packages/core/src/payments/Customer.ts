/**
 * Vendor-neutral customer resource.
 *
 * Defines the neutral {@link Customer} entity, the {@link Customers} capability
 * (an abstract service that a provider implements), and accessor functions that
 * dispatch to whichever provider has been supplied to the environment.
 *
 * See {@link create} for an example.
 *
 * @module
 */

import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as Stream from "effect/Stream";
import { Metadata } from "./Money.js";
import type { Page, Deleted } from "./Page.js";
import { streamPages } from "./Page.internal.js";
import type { IdempotencyKey } from "./IdempotencyKey.js";
import type { PaymentsError } from "./PaymentsError.js";

/**
 * A customer of the payments platform.
 */
export class Customer extends Schema.Class<Customer, { readonly brand: unique symbol }>(
  "@effect-biz/payments/Customer",
)({
  id: Schema.String,
  email: Schema.OptionFromNullOr(Schema.String),
  name: Schema.OptionFromNullOr(Schema.String),
  phone: Schema.OptionFromNullOr(Schema.String),
  description: Schema.OptionFromNullOr(Schema.String),
  metadata: Metadata,
  /** Creation time as a Unix timestamp in seconds. */
  created: Schema.Int,
  /** Whether the customer exists in live (non-test) mode. */
  livemode: Schema.Boolean,
}) {}

/** Parameters for creating a customer. */
export interface CreateParams {
  readonly email?: string;
  readonly name?: string;
  readonly phone?: string;
  readonly description?: string;
  readonly metadata?: Record<string, string>;
  /**
   * Makes this write safe to repeat: create one with `IdempotencyKey.generate`
   * before the first attempt and pass the same key on every retry (see
   * `IdempotencyKey` for the contract).
   */
  readonly idempotencyKey?: IdempotencyKey;
}

/** Parameters for updating a customer. */
export interface UpdateParams {
  readonly email?: string;
  readonly name?: string;
  readonly phone?: string;
  readonly description?: string;
  readonly metadata?: Record<string, string>;
}

/** Parameters for listing customers. */
export interface ListParams {
  readonly limit?: number;
  readonly email?: string;
  /**
   * The previous page's `nextCursor`, to list the page after it. A provider
   * whose cursor is an item id also takes any item id here.
   */
  readonly startingAfter?: string;
}

/**
 * The customer capability. A provider supplies a `Layer` implementing this
 * service; programs depend only on this abstract interface.
 */
export class Customers extends Context.Service<
  Customers,
  {
    readonly create: (params: CreateParams) => Effect.Effect<Customer, PaymentsError>;
    readonly retrieve: (id: string) => Effect.Effect<Customer, PaymentsError>;
    readonly update: (id: string, params: UpdateParams) => Effect.Effect<Customer, PaymentsError>;
    readonly del: (id: string) => Effect.Effect<Deleted, PaymentsError>;
    readonly list: (params?: ListParams) => Effect.Effect<Page<Customer>, PaymentsError>;
  }
>()("@effect-biz/payments/Customers") {}

/**
 * Create a customer.
 *
 * @example
 * ```typescript
 * import { Effect } from "effect";
 * import { Customer } from "@thomasfosterau/effect-biz/Payments";
 *
 * const program = Effect.gen(function* () {
 *   const customer = yield* Customer.create({ email: "jane@example.com" });
 *   return customer;
 * });
 * // Provide a concrete implementation, e.g. the Stripe provider, to run it.
 * ```
 */
export const create = (params: CreateParams): Effect.Effect<Customer, PaymentsError, Customers> =>
  Effect.flatMap(Customers, (service) => service.create(params));
/** Retrieve a customer by id. */
export const retrieve = (id: string): Effect.Effect<Customer, PaymentsError, Customers> =>
  Effect.flatMap(Customers, (service) => service.retrieve(id));
/** Update a customer. */
export const update = (
  id: string,
  params: UpdateParams,
): Effect.Effect<Customer, PaymentsError, Customers> =>
  Effect.flatMap(Customers, (service) => service.update(id, params));
/**
 * Delete a customer. Fails with `PaymentInvalidRequestError` on a provider
 * without this operation.
 */
export const del = (id: string): Effect.Effect<Deleted, PaymentsError, Customers> =>
  Effect.flatMap(Customers, (service) => service.del(id));
/** List customers. */
export const list = (
  params?: ListParams,
): Effect.Effect<Page<Customer>, PaymentsError, Customers> =>
  Effect.flatMap(Customers, (service) => service.list(params));
/**
 * Every one of the customers that match, page after page: `limit` is the size
 * of each page, which is asked for only when its items are wanted. A page that
 * fails ends the stream with its error, after the items of the pages before it.
 */
export const stream = (
  params: ListParams = {},
): Stream.Stream<Customer, PaymentsError, Customers> => streamPages(list, params);
