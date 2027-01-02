/**
 * Invoicing that is kept in the host's database: Postgres, SQLite
 * or Cloudflare D1. It provides the services of `@thomasfosterau/effect-biz/invoicing`.
 *
 * {@link module} is the tables, for the host's `Migrator.run`, and
 * {@link layer} the services over them.
 *
 * See {@link layer} for an example.
 *
 * @module
 */

import type * as Auth from "@thomasfosterau/effect-auth";
import type * as ProductRepository from "@thomasfosterau/effect-biz/catalogue/ProductRepository";
import type * as Company from "@thomasfosterau/effect-biz/Company";
import type * as EventRecorder from "@thomasfosterau/effect-biz/EventRecorder";
import type * as ExchangeRate from "@thomasfosterau/effect-biz/ExchangeRate";
import type * as Extension from "@thomasfosterau/effect-biz/Extension";
import type * as Id from "@thomasfosterau/effect-biz/Id";
import type * as InvoicePostings from "@thomasfosterau/effect-biz/invoicing/InvoicePostings";
import * as CreditNotes from "@thomasfosterau/effect-biz/invoicing/CreditNotes";
import * as Invoices from "@thomasfosterau/effect-biz/invoicing/Invoices";
import type * as NumberSequence from "@thomasfosterau/effect-biz/NumberSequence";
import type * as Parties from "@thomasfosterau/effect-biz/party/Parties";
import type * as PartyRepository from "@thomasfosterau/effect-biz/party/PartyRepository";
import type * as ProfileRepository from "@thomasfosterau/effect-biz/party/ProfileRepository";
import type * as PaymentTerms from "@thomasfosterau/effect-biz/payment-terms/PaymentTerms";
import type * as Dialect from "@thomasfosterau/effect-biz/sql/Dialect";
import type * as Migrator from "@thomasfosterau/effect-biz/sql/Migrator";
import type * as SqlUnitOfWork from "@thomasfosterau/effect-biz/sql/SqlUnitOfWork";
import type * as Taxes from "@thomasfosterau/effect-biz/tax/Taxes";
import type * as UnitOfWork from "@thomasfosterau/effect-biz/UnitOfWork";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as SqlClient from "effect/sql/SqlClient";
import { creditNotes } from "./internal/creditNotes.js";
import { invoices } from "./internal/invoices.js";
import * as Internal from "./internal/tables.js";
import * as Workings from "./internal/workings.js";

/** The services of the module. */
export type Services = Invoices.Invoices | CreditNotes.CreditNotes;

/** The database, and what the module asks the host for. */
export type Dependencies =
  | SqlClient.SqlClient
  | Dialect.Dialect
  | SqlUnitOfWork.Committer
  | UnitOfWork.UnitOfWork
  | Auth.Authorizer.Authorizer
  | Company.CompanyRepository
  | EventRecorder.EventRecorder
  | ExchangeRate.ExchangeRates
  | Extension.ExtensionRegistry
  | Id.IdGenerator
  | InvoicePostings.InvoicePostings
  | NumberSequence.NumberSequences
  | Parties.Parties
  | PartyRepository.PartyRepository
  | PaymentTerms.PaymentTerms
  | ProductRepository.ProductRepository
  | ProfileRepository.ProfileRepository
  | Taxes.Taxes;

/**
 * The name of the system principal that works out an invoice's tax and when it
 * is due. Allow it to read payment terms, and what `Taxes` reads: the tax codes
 * and settings. One that the host's policies don't allow is `Unavailable`.
 */
export const NAME = Workings.NAME;

/** The module's tables, for `Migrator.run`: list it with `Foundation.module`. */
export const module: Migrator.Module = Internal.module;

/**
 * The module's services, over the tables of {@link module}.
 *
 * Each company numbers its invoices by its `NumberSequence` for
 * `Invoice.documentType`, and its credit notes by that for
 * `CreditNote.documentType`, one in each unit of work.
 *
 * `InvoicePostings` is the ledger: `invoicing/LedgerLink` of core over
 * effect-biz's, or `InvoicePostings.layerNone` for a host that posts nothing.
 *
 * @example
 * ```ts
 * import { Effect, Layer } from "effect";
 * import * as Invoicing from "@thomasfosterau/effect-biz-orm/invoicing/Invoicing";
 * import * as Foundation from "@thomasfosterau/effect-biz/sql/Foundation";
 * import * as Migrator from "@thomasfosterau/effect-biz/sql/Migrator";
 *
 * // Run on the host's database, before anything uses the services.
 * export const migrate = Migrator.run([Foundation.module, Invoicing.module]);
 *
 * console.log(Invoicing.module.name, Layer.isLayer(Invoicing.layer), Effect.isEffect(migrate));
 * // "invoicing" true true
 * ```
 */
export const layer: Layer.Layer<Services, never, Dependencies> = Layer.merge(
  Layer.effect(Invoices.Invoices, Effect.flatMap(invoices, Invoices.make)),
  Layer.effect(CreditNotes.CreditNotes, Effect.flatMap(creditNotes, CreditNotes.make)),
);
