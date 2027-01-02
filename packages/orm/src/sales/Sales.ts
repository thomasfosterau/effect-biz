/**
 * Sales that is kept in the host's database: Postgres, SQLite or Cloudflare
 * D1. It provides the services of `@thomasfosterau/effect-biz/sales`.
 *
 * {@link module} is the tables, for the host's `Migrator.run`, and
 * {@link layer} the services over them.
 *
 * See {@link layer} for an example.
 *
 * @module
 */

import type * as Profiles from "@thomasfosterau/effect-biz/party/Profiles";
import type * as Products from "@thomasfosterau/effect-biz/catalogue/Products";
import { salesLookUp } from "./internal/lookUp.js";
import type { LookUp } from "../LookUp.js";
import { invoicing } from "./internal/invoicing.js";
import { quotations } from "./internal/quotations.js";
import { salesOrders } from "./internal/salesOrders.js";
import { salesReturns } from "./internal/salesReturns.js";
import { SalesStores, type WithoutSales } from "./internal/stores.js";
import * as Internal from "./internal/tables.js";
import type * as Auth from "@thomasfosterau/effect-auth";
import type * as Kits from "@thomasfosterau/effect-biz/catalogue/Kits";
import type * as Pricing from "@thomasfosterau/effect-biz/catalogue/Pricing";
import type * as Company from "@thomasfosterau/effect-biz/Company";
import type * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import type * as ExchangeRate from "@thomasfosterau/effect-biz/ExchangeRate";
import type * as Extension from "@thomasfosterau/effect-biz/Extension";
import type * as Id from "@thomasfosterau/effect-biz/Id";
import type * as NumberSequence from "@thomasfosterau/effect-biz/NumberSequence";
import type * as Parties from "@thomasfosterau/effect-biz/party/Parties";
import type * as ApprovalGate from "@thomasfosterau/effect-biz/sales/ApprovalGate";
import type * as CreditExposure from "@thomasfosterau/effect-biz/sales/CreditExposure";
import * as Invoicing from "@thomasfosterau/effect-biz/sales/Invoicing";
import * as Quotations from "@thomasfosterau/effect-biz/sales/Quotations";
import * as SalesOrders from "@thomasfosterau/effect-biz/sales/SalesOrders";
import * as SalesReturns from "@thomasfosterau/effect-biz/sales/SalesReturns";
import type * as TaxEstimates from "@thomasfosterau/effect-biz/sales/TaxEstimates";
import type * as Migrator from "../sql/Migrator.js";
import type * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

/** The services of sales. */
export type Services =
  | Invoicing.Invoicing
  | Quotations.Quotations
  | SalesOrders.SalesOrders
  | SalesReturns.SalesReturns;

/** The database, and what sales asks the host for. */
export type Dependencies =
  | WithoutSales<never>
  | UnitOfWork.UnitOfWork
  | ApprovalGate.ApprovalGate
  | Auth.Authorizer.Authorizer
  | Company.CompanyRepository
  | CreditExposure.CreditExposure
  | EventRecorder.EventRecorder
  | ExchangeRate.ExchangeRates
  | Extension.ExtensionRegistry
  | Id.IdGenerator
  | Kits.Kits
  | NumberSequence.NumberSequences
  | Parties.Parties
  | Pricing.Pricing
  | TaxEstimates.TaxEstimates
  | Profiles.Profiles
  | Products.Products;

/** What the module asks of others. Allow it with `LookUp.policies`. */
export const lookUp: LookUp = salesLookUp;

/** The tables of sales, for `Migrator.run`: list it with `Foundation.module`. */
export const module: Migrator.Module = Internal.module;

/**
 * The services of sales, over the tables of {@link module}.
 *
 * It numbers each kind of document by the company's `NumberSequence` for it.
 * `find` filters and sorts by the fields named here, and takes every
 * condition of `QuotationQuery` and `SalesOrderQuery`; any other field is a
 * `ValidationError`:
 *
 * - quotations and orders: company, customer, number, status, currency and
 *   the day they are priced on;
 * - quotations: the last day they can be accepted;
 * - orders: the invoicing policy;
 * - returns: company, customer, order, number and status.
 *
 * @example
 * ```ts
 * import { Effect, Layer } from "effect";
 * import * as Sales from "@thomasfosterau/effect-biz-orm/sales/Sales";
 * import * as Foundation from "@thomasfosterau/effect-biz-orm/sql/Foundation";
 * import * as Migrator from "@thomasfosterau/effect-biz-orm/sql/Migrator";
 *
 * // Run on the host's database, before anything uses sales.
 * export const migrate = Migrator.run([Foundation.module, Sales.module]);
 *
 * console.log(Sales.module.name, Layer.isLayer(Sales.layer), Effect.isEffect(migrate));
 * // "sales" true true
 * ```
 */
export const layer: Layer.Layer<Services, never, Dependencies> = Layer.mergeAll(
  Layer.effect(Invoicing.Invoicing, Effect.flatMap(invoicing, Invoicing.make)),
  Layer.effect(Quotations.Quotations, Effect.flatMap(quotations, Quotations.make)),
  Layer.effect(SalesOrders.SalesOrders, Effect.flatMap(salesOrders, SalesOrders.make)),
  Layer.effect(SalesReturns.SalesReturns, Effect.flatMap(salesReturns, SalesReturns.make)),
).pipe(Layer.provide(SalesStores.layer));
