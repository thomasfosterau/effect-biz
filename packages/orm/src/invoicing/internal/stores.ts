/** The repositories of invoices and credit notes: they check no policy or rule and record no event. */

import type * as BizError from "@thomasfosterau/effect-biz/BizError";
import * as Entity from "@thomasfosterau/effect-biz/Entity";
import * as CreditNote from "@thomasfosterau/effect-biz/invoicing/CreditNote";
import * as Invoice from "@thomasfosterau/effect-biz/invoicing/Invoice";
import type * as Document from "@thomasfosterau/effect-biz/invoicing/Document";
import { Rules } from "@thomasfosterau/effect-biz/invoicing/ProviderInternal";
import type * as Page from "@thomasfosterau/effect-biz/Page";
import { conditions, when } from "../../sql/internal/conditions.js";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Repository from "../../Repository.js";
import { tables } from "./tables.js";

type Held = Pick<Invoice.InvoiceQuery, "numbers" | "sourceIds" | "requestKeys">;

/** The conditions of a query that are not on a field of their own. */
const holding = Effect.map(
  conditions,
  ({ amongTexts, insideAny }) =>
    ({ numbers, sourceIds, requestKeys }: Held) => [
      ...when(Option.fromUndefinedOr(numbers), (each) => amongTexts("document_number", each)),
      ...when(Option.fromUndefinedOr(sourceIds), (ids) =>
        insideAny("lines", [["source", "document", "entityId"]], ids),
      ),
      ...when(Option.fromUndefinedOr(requestKeys), (keys) => amongTexts("request_key", keys)),
    ],
);

const makeInvoices = Effect.fnUntraced(function* () {
  const held = yield* holding;
  const invoices = yield* Repository.make({
    table: (yield* tables).invoices,
    entity: Entity.make(Invoice.ENTITY, Invoice.Invoice),
    filterable: {
      companyId: "id",
      customerId: "id",
      status: "text",
      currency: "text",
      date: "text",
      dueOn: "text",
    },
  });

  return {
    ...invoices,
    find: (query: Invoice.InvoiceQuery, request: Page.Request = {}) =>
      invoices.findWhere(query, request, held(query)),
  };
});

/** The stored invoices. */
export const invoiceStore = makeInvoices();

const makeCreditNotes = Effect.fnUntraced(function* () {
  const held = yield* holding;
  const creditNotes = yield* Repository.make({
    table: (yield* tables).creditNotes,
    entity: Entity.make(CreditNote.ENTITY, CreditNote.CreditNote),
    filterable: {
      companyId: "id",
      invoiceId: "id",
      customerId: "id",
      status: "text",
      currency: "text",
      date: "text",
    },
  });

  return {
    ...creditNotes,
    find: (query: CreditNote.CreditNoteQuery, request: Page.Request = {}) =>
      creditNotes.findWhere(query, request, held(query)),
  };
});

/** The stored credit notes. */
export const creditNoteStore = makeCreditNotes();

/** Refuses a request that was answered already. Of two answers at once, the unique index refuses one. */
export const unraised = <E, R>(
  store: {
    readonly find: (
      query: Pick<Invoice.InvoiceQuery, "requestKeys" | "archived">,
    ) => Effect.Effect<{ readonly items: ReadonlyArray<unknown> }, E | BizError.ValidationError, R>;
  },
  { requestKey }: { readonly requestKey?: Document.RequestKey },
) =>
  requestKey === undefined
    ? Effect.void
    : store.find({ requestKeys: [requestKey], archived: "include" }).pipe(
        Effect.catchTag("ValidationError", Effect.die),
        Effect.flatMap(({ items }) =>
          Array.isReadonlyArrayNonEmpty(items) ? Rules.alreadyRaised(requestKey) : Effect.void,
        ),
      );
