/**
 * The invoice service, which a provider implements: it drafts invoices,
 * issues them and voids them.
 *
 * See {@link Invoices} for an example.
 *
 * @module
 */

import * as Auth from "@thomasfosterau/effect-auth";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Authorization from "../Authorization.js";
import type * as BizError from "../BizError.js";
import type { CallContext, CommandError, Crud } from "../internal/crud.js";
import { authorizing, validated } from "../internal/service.js";
import type * as Tenancy from "../Tenancy.js";
import * as Invoice from "./Invoice.js";
import type * as InvoicePostings from "./InvoicePostings.js";

/** What a caller may do with invoices, and with credit notes. `raise` is to answer a request with one, and `record-paid` to say that one is paid. */
export const verbs = [
  "create",
  "raise",
  "read",
  "list",
  "update",
  "issue",
  "void",
  "record-paid",
  "archive",
  "restore",
] as const;

/** What a caller may do with invoices. */
export type Verb = (typeof verbs)[number];

/** The actions this service authorises, on `Invoice::"<id>"` or `Invoice::"*"`, for the host's `AuthorizationModel`. */
export const actions: Authorization.Catalogue<"invoice", Verb> = Authorization.catalogue({
  resource: "invoice",
  entityType: Invoice.ENTITY,
  verbs,
});

/** What a command may fail with. */
export type ChangeError = CommandError | BizError.BusinessRuleViolation;

type Changed = Effect.Effect<Invoice.Invoice, ChangeError, CallContext>;

/** The invoice service's methods. A command given a `version` refuses any other. */
export interface Service extends Omit<
  Crud<Invoice.Invoice, Invoice.InvoiceId, Invoice.InvoiceQuery>,
  "archive" | "restore"
> {
  /**
   * Drafts an invoice of the current company's. Its tax and its due days are
   * worked out as if it were issued today. A request that has one already is
   * refused (`invoicing.already-raised`).
   */
  readonly create: (
    input: Invoice.CreateInput,
  ) => Effect.Effect<Invoice.Invoice, ChangeError, CallContext | Tenancy.CompanyContext>;
  /** Changes a draft, and works its tax and due days out again. */
  readonly update: (id: Invoice.InvoiceId, input: Invoice.UpdateInput, version?: number) => Changed;
  /**
   * Issues a draft: takes the next number, and works out the tax, what is due
   * when and the amounts in the company's own currency for the invoice's day.
   * From then on it is as it was sent.
   *
   * It is refused without lines (`invoicing.no-lines`), a tax code for each
   * (`tax.no-code`) and its rate (`tax.no-rate`), or an exchange rate
   * (`core.no-exchange-rate`), and by what `InvoicePostings` would not post,
   * such as one that an account is missing for (`ledger.account-mapping-missing`).
   */
  readonly issue: (id: Invoice.InvoiceId, input?: Invoice.IssueInput, version?: number) => Changed;
  /**
   * Takes back an invoice that was issued. It keeps its number, and the number
   * is not used again. It is not voided on a day before its own
   * (`invoicing.void-before-date`), nor while it has a credit note that is
   * issued (`invoicing.credited`): void that first.
   */
  readonly void: (id: Invoice.InvoiceId, input?: Invoice.VoidInput, version?: number) => Changed;
  /**
   * Says on which day an invoice that is issued was paid, or that it is not,
   * or no longer. It is for whatever keeps the payments, as nothing here knows
   * of them. Saying the same again changes nothing.
   */
  readonly recordPaid: (
    id: Invoice.InvoiceId,
    input: Invoice.PaidInput,
    version?: number,
  ) => Changed;
  /** Archives a draft that is not wanted, or an invoice that was voided. */
  readonly archive: (id: Invoice.InvoiceId, version?: number) => Changed;
  /**
   * Restores an archived one, but for a draft that was raised for a request
   * (`invoicing.request-closed`): whoever asked was told that there is none.
   */
  readonly restore: (id: Invoice.InvoiceId, version?: number) => Changed;
  /** Whether an invoice is in the general ledger yet, as `InvoicePostings` says. */
  readonly posting: (
    id: Invoice.InvoiceId,
  ) => Effect.Effect<
    InvoicePostings.Posting,
    BizError.Forbidden | BizError.NotFound | BizError.Unavailable,
    CallContext
  >;
}

/**
 * The {@link Invoices} service.
 *
 * @example
 * ```ts
 * import { Effect } from "effect";
 * import * as Currency from "@thomasfosterau/effect-biz/Currency";
 * import * as Decimal from "@thomasfosterau/effect-biz/Decimal";
 * import * as Invoices from "@thomasfosterau/effect-biz/invoicing/Invoices";
 * import * as Money from "@thomasfosterau/effect-biz/Money";
 * import type * as Party from "@thomasfosterau/effect-biz/party/Party";
 *
 * // Bills a customer for a day's work, due on the terms they have.
 * export const billDay = Effect.fnUntraced(function* (customerId: Party.PartyId) {
 *   const invoices = yield* Invoices.Invoices;
 *   const amount = Money.make(Decimal.make("960"), Currency.make("AUD"));
 *   const { id } = yield* invoices.create({
 *     customerId,
 *     lines: [{ description: "Consulting, one day", amount }],
 *   });
 *   return yield* invoices.issue(id);
 * });
 *
 * console.log(Invoices.actions.action("issue")); // "invoice:issue"
 * ```
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class Invoices extends Context.Service<Invoices, Service>()(
  "@effect-biz/invoicing/Invoices/Invoices",
) {}

/**
 * What a provider writes of {@link Invoices}. It keeps the caller's permission
 * in its signature, as it reads the customer in the caller's name.
 */
export type Implementation = Service;

/** The service over a provider's implementation: it checks the input and the caller first. */
export const make = (
  provider: Implementation,
): Effect.Effect<Service, never, Auth.Authorizer.Authorizer> =>
  Effect.map(Effect.service(Auth.Authorizer.Authorizer), (authorizer) => {
    const authorize = authorizing(authorizer, actions);
    return {
      create: Effect.fn("Invoices.create")(function* (raw) {
        const input = yield* validated(Invoice.CreateInput, raw);
        yield* authorize("create", "*");
        if (input.requestKey !== undefined) yield* authorize("raise", "*");
        return yield* provider.create(input);
      }),
      update: Effect.fn("Invoices.update")(function* (id, raw, version) {
        const input = yield* validated(Invoice.UpdateInput, raw);
        yield* authorize("update", id);
        return yield* provider.update(id, input, version);
      }),
      issue: Effect.fn("Invoices.issue")(function* (id, raw = {}, version) {
        const input = yield* validated(Invoice.IssueInput, raw);
        yield* authorize("issue", id);
        return yield* provider.issue(id, input, version);
      }),
      void: Effect.fn("Invoices.void")(function* (id, raw = {}, version) {
        const input = yield* validated(Invoice.VoidInput, raw);
        yield* authorize("void", id);
        return yield* provider.void(id, input, version);
      }),
      recordPaid: Effect.fn("Invoices.recordPaid")(function* (id, raw, version) {
        const input = yield* validated(Invoice.PaidInput, raw);
        yield* authorize("record-paid", id);
        return yield* provider.recordPaid(id, input, version);
      }),
      archive: Effect.fn("Invoices.archive")(function* (id, version) {
        yield* authorize("archive", id);
        return yield* provider.archive(id, version);
      }),
      restore: Effect.fn("Invoices.restore")(function* (id, version) {
        yield* authorize("restore", id);
        return yield* provider.restore(id, version);
      }),
      get: Effect.fn("Invoices.get")(function* (id) {
        yield* authorize("read", id);
        return yield* provider.get(id);
      }),
      posting: Effect.fn("Invoices.posting")(function* (id) {
        yield* authorize("read", id);
        return yield* provider.posting(id);
      }),
      find: Effect.fn("Invoices.find")(function* (query, request) {
        yield* authorize("list", "*");
        return yield* provider.find(query, request);
      }),
    };
  });
