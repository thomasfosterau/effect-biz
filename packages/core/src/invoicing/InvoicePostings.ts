/**
 * What invoicing asks of the general ledger: whether an invoice could be
 * posted, before it is issued, and whether it was. `./LedgerLink` implements
 * it over effect-biz's ledger; a company that keeps its books elsewhere uses
 * {@link layerNone}.
 *
 * See {@link layerNone} for an example.
 *
 * @module
 */

import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type * as BizError from "../BizError.js";
import * as Journal from "../ledger/Journal.js";
import * as Outbox from "../Outbox.js";
import type * as Calculation from "../tax/Calculation.js";
import type * as Conversion from "../tax/Conversion.js";
import type * as Tenancy from "../Tenancy.js";
import type * as Invoice from "./Invoice.js";

/** How far an invoice is in the ledger. */
export const PostingStatus = Schema.Literals([
  /** There is nothing to post, or nobody posts it. */
  "none",
  /** It is still to be posted, or to be taken back. */
  "waiting",
  /** The ledger has it, and has taken it back if it was voided. */
  "posted",
  /** The ledger would not take it, and it was given up on until somebody has it sent again. */
  "refused",
]);

/** How far an invoice is in the ledger. */
export type PostingStatus = typeof PostingStatus.Type;

/** An invoice in the ledger. */
export const Posting = Schema.Struct({
  /** How far it is. */
  status: PostingStatus,
  /** Its journals: the one it was posted with, then the one that takes it back. */
  journalIds: Schema.Array(Journal.JournalId),
  /** Why it was refused, or what went wrong the last time it was tried. */
  error: Schema.OptionFromNullOr(Outbox.DeliveryError),
});

/** An invoice in the ledger. */
export type Posting = typeof Posting.Type;

/** What of an invoice is posted. */
export interface Billed extends Pick<Invoice.Invoice, "id" | "companyId" | "lines"> {
  /** The tax on it. */
  readonly tax: Calculation.Calculation;
  /** What it comes to in the company's own currency. */
  readonly base: Conversion.Conversion;
}

/** The port's shape. */
export interface Service {
  /**
   * Refuses an invoice that could not be posted as the company's accounts are
   * now, such as one without an account for what it sells
   * (`ledger.account-mapping-missing`).
   */
  readonly check: (
    billed: Billed,
  ) => Effect.Effect<
    void,
    BizError.BusinessRuleViolation | BizError.Unavailable,
    Tenancy.TenantContext
  >;
  /** How far an invoice is in the ledger. */
  readonly postingOf: (
    invoice: Invoice.Invoice,
  ) => Effect.Effect<Posting, BizError.Unavailable, Tenancy.TenantContext>;
}

/** The port to the ledger. */
export class InvoicePostings extends Context.Service<InvoicePostings, Service>()(
  "@effect-biz/invoicing/InvoicePostings/InvoicePostings",
) {}

/** Nothing in the ledger. */
export const none: Posting = { status: "none", journalIds: [], error: Option.none() };

/**
 * For a host that posts no invoices: any may be issued, and none is in the
 * ledger.
 *
 * @example
 * ```ts
 * import * as Layer from "effect/Layer";
 * import * as InvoicePostings from "@thomasfosterau/effect-biz/invoicing/InvoicePostings";
 *
 * console.log(Layer.isLayer(InvoicePostings.layerNone), InvoicePostings.none.status); // true "none"
 * ```
 */
export const layerNone: Layer.Layer<InvoicePostings> = Layer.succeed(InvoicePostings, {
  check: () => Effect.void,
  postingOf: () => Effect.succeed(none),
});
