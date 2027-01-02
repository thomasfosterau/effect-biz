/**
 * The credit note service, which a provider implements: it drafts what is
 * credited of an invoice, issues it and voids it.
 *
 * See {@link CreditNotes} for an example.
 *
 * @module
 */

import * as Auth from "@thomasfosterau/effect-auth";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Authorization from "../Authorization.js";
import type * as BizError from "../BizError.js";
import type { CallContext, Crud } from "../internal/crud.js";
import { authorizing, validated } from "../internal/service.js";
import type * as Provider from "../Provider.js";
import * as CreditNote from "./CreditNote.js";
import * as Invoice from "./Invoice.js";
import type * as InvoicePostings from "./InvoicePostings.js";
import * as Invoices from "./Invoices.js";

/** The actions this service authorises, on `CreditNote::"<id>"` or `CreditNote::"*"`, for the host's `AuthorizationModel`. */
export const actions: Authorization.Catalogue<"credit-note", Invoices.Verb> =
  Authorization.catalogue({
    resource: "credit-note",
    entityType: CreditNote.ENTITY,
    verbs: Invoices.verbs,
  });

type Changed = Effect.Effect<CreditNote.CreditNote, Invoices.ChangeError, CallContext>;

/** The credit note service's methods. A command given a `version` refuses any other. */
export interface Service extends Omit<
  Crud<CreditNote.CreditNote, CreditNote.CreditNoteId, CreditNote.CreditNoteQuery>,
  "archive" | "restore"
> {
  /**
   * Drafts a credit note for an invoice that is issued, which the caller may
   * read: for some of its lines, or for all that is left of it.
   *
   * More than is left of a line is refused (`invoicing.over-credited`), and so is a
   * credit note for an invoice that nothing is left of
   * (`invoicing.fully-credited`), or for a request that has one already
   * (`invoicing.already-raised`).
   */
  readonly create: (input: CreditNote.CreateInput) => Changed;
  /** Changes a draft, and works its amounts out again. */
  readonly update: (
    id: CreditNote.CreditNoteId,
    input: CreditNote.UpdateInput,
    version?: number,
  ) => Changed;
  /**
   * Issues a draft: takes the next number, and the amount off the invoice.
   * From then on it is as it was sent.
   *
   * It is refused without lines (`invoicing.no-lines`), for more than is by
   * now left of a line (`invoicing.over-credited`), on a day before the invoice's
   * (`invoicing.credit-before-invoice`), and by what `InvoicePostings` would
   * not post.
   */
  readonly issue: (
    id: CreditNote.CreditNoteId,
    input?: Invoice.IssueInput,
    version?: number,
  ) => Changed;
  /**
   * Takes back a credit note that was issued, so that the customer owes the
   * amount again. It keeps its number, and is not voided on a day before its
   * own (`invoicing.void-before-date`).
   */
  readonly void: (
    id: CreditNote.CreditNoteId,
    input?: Invoice.VoidInput,
    version?: number,
  ) => Changed;
  /** Archives a draft that is not wanted, or a credit note that was voided. */
  readonly archive: (id: CreditNote.CreditNoteId, version?: number) => Changed;
  /** Restores an archived one. */
  readonly restore: (id: CreditNote.CreditNoteId, version?: number) => Changed;
  /** Whether a credit note is in the general ledger yet, as `InvoicePostings` says. */
  readonly posting: (
    id: CreditNote.CreditNoteId,
  ) => Effect.Effect<
    InvoicePostings.Posting,
    BizError.Forbidden | BizError.NotFound | BizError.Unavailable,
    CallContext
  >;
}

/**
 * The {@link CreditNotes} service.
 *
 * @example
 * ```ts
 * import { Effect } from "effect";
 * import * as CreditNotes from "@thomasfosterau/effect-biz/invoicing/CreditNotes";
 * import type * as Invoice from "@thomasfosterau/effect-biz/invoicing/Invoice";
 *
 * // Takes back whatever is left of an invoice.
 * export const creditAll = Effect.fnUntraced(function* (invoiceId: Invoice.InvoiceId) {
 *   const creditNotes = yield* CreditNotes.CreditNotes;
 *   const { id } = yield* creditNotes.create({ invoiceId, reason: "Cancelled" });
 *   return yield* creditNotes.issue(id);
 * });
 *
 * console.log(CreditNotes.actions.action("issue")); // "credit-note:issue"
 * ```
 *
 * @effect-expect-leaking CurrentPrincipal
 */
export class CreditNotes extends Context.Service<CreditNotes, Service>()(
  "@effect-biz/invoicing/CreditNotes/CreditNotes",
) {}

/** What a provider writes of {@link CreditNotes}. */
export type Implementation = Provider.Methods<Service>;

/** The service over a provider's implementation: it checks the input and the caller first. */
export const make = (
  provider: Implementation,
): Effect.Effect<Service, never, Auth.Authorizer.Authorizer> =>
  Effect.map(Effect.service(Auth.Authorizer.Authorizer), (authorizer) => {
    const authorize = authorizing(authorizer, actions);
    const authorizeInvoice = authorizing(authorizer, Invoices.actions);
    return {
      create: Effect.fn("CreditNotes.create")(function* (raw) {
        const input = yield* validated(CreditNote.CreateInput, raw);
        yield* authorizeInvoice("read", input.invoiceId);
        yield* authorize("create", "*");
        if (input.requestKey !== undefined) yield* authorize("raise", "*");
        return yield* provider.create(input);
      }),
      update: Effect.fn("CreditNotes.update")(function* (id, raw, version) {
        const input = yield* validated(CreditNote.UpdateInput, raw);
        yield* authorize("update", id);
        return yield* provider.update(id, input, version);
      }),
      issue: Effect.fn("CreditNotes.issue")(function* (id, raw = {}, version) {
        const input = yield* validated(Invoice.IssueInput, raw);
        yield* authorize("issue", id);
        return yield* provider.issue(id, input, version);
      }),
      void: Effect.fn("CreditNotes.void")(function* (id, raw = {}, version) {
        const input = yield* validated(Invoice.VoidInput, raw);
        yield* authorize("void", id);
        return yield* provider.void(id, input, version);
      }),
      archive: Effect.fn("CreditNotes.archive")(function* (id, version) {
        yield* authorize("archive", id);
        return yield* provider.archive(id, version);
      }),
      restore: Effect.fn("CreditNotes.restore")(function* (id, version) {
        yield* authorize("restore", id);
        return yield* provider.restore(id, version);
      }),
      get: Effect.fn("CreditNotes.get")(function* (id) {
        yield* authorize("read", id);
        return yield* provider.get(id);
      }),
      posting: Effect.fn("CreditNotes.posting")(function* (id) {
        yield* authorize("read", id);
        return yield* provider.posting(id);
      }),
      find: Effect.fn("CreditNotes.find")(function* (query, request) {
        yield* authorize("list", "*");
        return yield* provider.find(query, request);
      }),
    };
  });
