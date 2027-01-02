/**
 * Vendor-neutral product resource.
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
 * A sellable product. Prices are attached to products (see `Price`).
 */
export class Product extends Schema.Class<Product, { readonly brand: unique symbol }>(
  "@effect-biz/payments/Product",
)({
  id: Schema.String,
  name: Schema.String,
  description: Schema.OptionFromNullOr(Schema.String),
  active: Schema.Boolean,
  metadata: Metadata,
  /** Creation time as a Unix timestamp in seconds. */
  created: Schema.Int,
}) {}

/** Parameters for creating a product. */
export interface CreateParams {
  readonly name: string;
  readonly description?: string;
  readonly active?: boolean;
  readonly metadata?: Record<string, string>;
  /**
   * Makes this write safe to repeat: create one with `IdempotencyKey.generate`
   * before the first attempt and pass the same key on every retry (see
   * `IdempotencyKey` for the contract).
   */
  readonly idempotencyKey?: IdempotencyKey;
}

/** Parameters for updating a product. */
export interface UpdateParams {
  readonly name?: string;
  readonly description?: string;
  readonly active?: boolean;
  readonly metadata?: Record<string, string>;
}

/** Parameters for listing products. */
export interface ListParams {
  readonly limit?: number;
  readonly active?: boolean;
  /**
   * The previous page's `nextCursor`, to list the page after it. A provider
   * whose cursor is an item id also takes any item id here.
   */
  readonly startingAfter?: string;
}

/**
 * The product capability.
 */
export class Products extends Context.Service<
  Products,
  {
    readonly create: (params: CreateParams) => Effect.Effect<Product, PaymentsError>;
    readonly retrieve: (id: string) => Effect.Effect<Product, PaymentsError>;
    readonly update: (id: string, params: UpdateParams) => Effect.Effect<Product, PaymentsError>;
    readonly del: (id: string) => Effect.Effect<Deleted, PaymentsError>;
    readonly list: (params?: ListParams) => Effect.Effect<Page<Product>, PaymentsError>;
  }
>()("@effect-biz/payments/Products") {}

/** Create a product. */
export const create = (params: CreateParams): Effect.Effect<Product, PaymentsError, Products> =>
  Effect.flatMap(Products, (service) => service.create(params));
/** Retrieve a product by id. */
export const retrieve = (id: string): Effect.Effect<Product, PaymentsError, Products> =>
  Effect.flatMap(Products, (service) => service.retrieve(id));
/**
 * Update a product. Fails with `PaymentInvalidRequestError` on a provider that
 * cannot apply the given fields.
 */
export const update = (
  id: string,
  params: UpdateParams,
): Effect.Effect<Product, PaymentsError, Products> =>
  Effect.flatMap(Products, (service) => service.update(id, params));
/**
 * Delete a product. Fails with `PaymentInvalidRequestError` on a provider
 * without this operation.
 */
export const del = (id: string): Effect.Effect<Deleted, PaymentsError, Products> =>
  Effect.flatMap(Products, (service) => service.del(id));
/** List products. */
export const list = (params?: ListParams): Effect.Effect<Page<Product>, PaymentsError, Products> =>
  Effect.flatMap(Products, (service) => service.list(params));
/**
 * Every one of the products that match, page after page: `limit` is the size
 * of each page, which is asked for only when its items are wanted. A page that
 * fails ends the stream with its error, after the items of the pages before it.
 */
export const stream = (params: ListParams = {}): Stream.Stream<Product, PaymentsError, Products> =>
  streamPages(list, params);
